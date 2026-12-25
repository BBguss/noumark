#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod pdf;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use noumark_core::document::{self, Document, Outcome};
use noumark_core::error::{from_io, REFUSED};
use noumark_core::fsutil::{moved, write_atomic};
use noumark_core::links::{self, Link};
use noumark_core::paths::{self, normalize, percent_decode};
use noumark_core::scan::{scan, Limits, Scan};
use noumark_core::text::Encoding;
use noumark_core::window::{parse_hex_color, WinState};
use tauri::utils::config::{Color, WindowConfig};
use tauri::webview::PageLoadEvent;
use tauri::{http, AppHandle, Emitter, Manager, State, WebviewWindow, Window, WindowEvent};

#[derive(Default)]
struct AppState {
    /// Files to open that arrived before the frontend was listening:
    /// (frontend ready, queued paths).
    pending: Mutex<(bool, Vec<String>)>,
    /// The document on screen and what watches its folder.
    watcher: Mutex<Option<(PathBuf, RecommendedWatcher)>>,
    /// Background colour of the active theme, reported by the frontend and
    /// persisted so the next launch paints the window in the right colour.
    background: Mutex<[u8; 3]>,
    /// Number of the newest folder scan; an older one stops when it changes.
    scan: AtomicU64,
    /// Network shares the user opened documents from. Documents may only use
    /// these; any other network path is never accessed.
    shares: Mutex<Vec<String>>,
}

fn file_from_args<I: IntoIterator<Item = String>>(args: I, cwd: &Path) -> Option<String> {
    args.into_iter()
        .skip(1)
        .filter(|a| !a.starts_with("--"))
        .find_map(|a| {
            let p = PathBuf::from(&a);
            let p = normalize(&if p.is_absolute() { p } else { cwd.join(p) });
            p.is_file().then(|| p.to_string_lossy().into_owned())
        })
}

/// Same location Tauri uses for `app_config_dir` on Windows, but available
/// before the app is built so the window can be created at its saved size.
fn win_state_file(identifier: &str) -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join(identifier).join("window.json"))
}

fn read_win_state(file: &Path) -> Option<WinState> {
    serde_json::from_str(&fs::read_to_string(file).ok()?).ok()
}

fn apply_win_state(cfg: &mut WindowConfig, st: &WinState) {
    if st.width >= 300.0 && st.height >= 200.0 {
        cfg.width = st.width;
        cfg.height = st.height;
        cfg.x = Some(st.x);
        cfg.y = Some(st.y);
        cfg.center = false;
    }
    cfg.maximized = st.maximized;
}

/// A saved position can point at a monitor that is no longer connected.
fn ensure_on_screen(win: &WebviewWindow) {
    let Ok(pos) = win.outer_position() else {
        return;
    };
    // The title bar area just right of the window's top-left must be reachable.
    let (gx, gy) = (pos.x + 120, pos.y + 20);
    let reachable = win
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .any(|m| {
            let (p, s) = (m.position(), m.size());
            gx >= p.x && gy >= p.y && gx < p.x + s.width as i32 && gy < p.y + s.height as i32
        });
    if !reachable {
        let _ = win.center();
    }
    // Never leave the window larger than its monitor (e.g. after a resolution change).
    if let (Ok(Some(m)), Ok(size)) = (win.current_monitor(), win.outer_size()) {
        if size.width > m.size().width || size.height > m.size().height {
            let _ = win.maximize();
        }
    }
}

fn save_window(win: &Window) {
    let Some(file) = win_state_file(&win.app_handle().config().identifier) else {
        return;
    };
    if win.is_minimized().unwrap_or(false) {
        return;
    }
    let mut st = read_win_state(&file).unwrap_or_default();
    st.maximized = win.is_maximized().unwrap_or(false);
    if !st.maximized {
        let scale = win.scale_factor().unwrap_or(1.0);
        if let (Ok(size), Ok(pos)) = (win.inner_size(), win.outer_position()) {
            let size = size.to_logical::<f64>(scale);
            let pos = pos.to_logical::<f64>(scale);
            st = WinState {
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
                ..st
            };
        }
    }
    st.background = Some(*win.state::<AppState>().background.lock().unwrap());
    if let Some(dir) = file.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(json) = serde_json::to_string(&st) {
        let _ = write_atomic(&file, json.as_bytes());
    }
}

/// Called once by the frontend after its listeners are registered: returns any
/// queued paths and switches to emitting "open-file" events directly.
#[tauri::command]
fn take_pending(state: State<AppState>) -> Vec<String> {
    let mut p = state.pending.lock().unwrap();
    p.0 = true;
    std::mem::take(&mut p.1)
}

#[tauri::command]
fn set_background(state: State<AppState>, color: String) -> Result<(), String> {
    let rgb = parse_hex_color(&color).ok_or("expected a #rrggbb colour")?;
    *state.background.lock().unwrap() = rgb;
    Ok(())
}

// File-system commands are async so they run on a worker thread instead of
// blocking the main (window) thread.
#[tauri::command]
async fn read_document(app: AppHandle, path: String) -> Result<Document, String> {
    let doc = document::read(Path::new(&path)).map_err(|e| from_io(&e))?;
    if let Some(share) = links::network_share(&path) {
        let state = app.state::<AppState>();
        let mut shares = state.shares.lock().unwrap();
        if !shares.contains(&share) {
            shares.push(share);
        }
    }
    Ok(doc)
}

/// Saves a document, unless the file is no longer the version `base`.
#[tauri::command]
async fn save_document(
    app: AppHandle,
    path: String,
    text: String,
    encoding: Encoding,
    base: Option<String>,
) -> Result<Outcome, String> {
    let copies = app.state::<commands::Features>().copies();
    document::save(Path::new(&path), &text, encoding, base.as_deref(), &copies)
        .map_err(|e| from_io(&e))
}

/// Saves the text next to the document under a new name, and returns its path.
#[tauri::command]
async fn save_copy(
    path: String,
    text: String,
    encoding: Encoding,
    label: String,
) -> Result<PathBuf, String> {
    document::save_copy(Path::new(&path), &text, encoding, &label).map_err(|e| from_io(&e))
}

/// Watches the parent directory (not the file) so atomic-rename saves from
/// other editors and tools are still picked up.
#[tauri::command]
fn watch_file(app: AppHandle, path: PathBuf) -> Result<(), String> {
    watch(&app, path)
}

fn watch(app: &AppHandle, target: PathBuf) -> Result<(), String> {
    let dir = target
        .parent()
        .ok_or("file has no parent directory")?
        .to_path_buf();
    let name = target.file_name().map(|n| n.to_ascii_lowercase());
    let emit_path = target.clone();
    let emitter = app.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(ev) = res else { return };
        if !matches!(ev.kind, EventKind::Modify(_) | EventKind::Create(_)) {
            return;
        }
        if ev
            .paths
            .iter()
            .any(|p| p.file_name().map(|n| n.to_ascii_lowercase()) == name)
        {
            let _ = emitter.emit("file-changed", &emit_path);
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(&dir, RecursiveMode::NonRecursive)
        .map_err(|e| e.to_string())?;
    *app.state::<AppState>().watcher.lock().unwrap() = Some((target, watcher));
    Ok(())
}

/// Windows can't rename a folder while something below it is watched. If that
/// is so, stops watching and returns the document, to be watched again.
fn stop_watching(app: &AppHandle, folder: &Path) -> Option<PathBuf> {
    let state = app.state::<AppState>();
    let mut watcher = state.watcher.lock().unwrap();
    let (doc, _) = watcher.as_ref()?;
    moved(doc, folder, folder)?;
    watcher.take().map(|(doc, _)| doc)
}

#[tauri::command]
async fn workspace_root(path: String) -> String {
    paths::workspace_root(Path::new(&path))
        .to_string_lossy()
        .into_owned()
}

/// The Markdown files of a folder, or nothing if a newer scan was started.
#[tauri::command]
async fn list_markdown(app: AppHandle, root: String) -> Option<Scan> {
    app.state::<commands::Features>().folder_opened(&root);
    let state = app.state::<AppState>();
    let id = state.scan.fetch_add(1, Ordering::Relaxed) + 1;
    scan(Path::new(&root), &Limits::default(), || {
        state.scan.load(Ordering::Relaxed) != id
    })
}

fn shares(app: &AppHandle) -> Vec<String> {
    app.state::<AppState>().shares.lock().unwrap().clone()
}

#[tauri::command]
async fn resolve_link(app: AppHandle, from: String, href: String) -> Link {
    links::resolve_link(&from, &href, &shares(&app))
}

/// Starts Explorer, which opens files and URLs with their default app.
fn explorer(argument: &str) -> Result<(), String> {
    let mut cmd = std::process::Command::new("explorer");
    // Always quoted: Explorer splits an unquoted argument at commas.
    #[cfg(windows)]
    std::os::windows::process::CommandExt::raw_arg(&mut cmd, argument);
    #[cfg(not(windows))]
    cmd.arg(argument);
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Opens a web address, a mail address or the default-apps settings page.
#[tauri::command]
fn open_external(target: String) -> Result<(), String> {
    if !links::is_web_url(&target) {
        return Err(REFUSED.into());
    }
    explorer(&format!("\"{target}\""))
}

/// Opens a folder, or a file of a safe type, with its default app.
#[tauri::command]
async fn open_path(app: AppHandle, path: String) -> Result<(), String> {
    if !links::can_open(&path, &shares(&app)) {
        return Err(REFUSED.into());
    }
    explorer(&format!("\"{path}\""))
}

#[tauri::command]
fn reveal(app: AppHandle, path: String) -> Result<(), String> {
    if path.contains('"') || !links::allowed(&path, &shares(&app)) {
        return Err(REFUSED.into());
    }
    explorer(&format!("/select,\"{path}\""))
}

/// Answers `docimg://` requests: the images a document shows. Tauri's own asset
/// protocol isn't used because it looks at the path on disk before it applies
/// its rules, which for a network path already contacts the other computer.
fn doc_image(app: &AppHandle, uri: &http::Uri) -> http::Response<Vec<u8>> {
    let path = percent_decode(uri.path().strip_prefix('/').unwrap_or_default());
    let found = links::image_type(&path, &shares(app))
        .filter(|_| Path::new(&path).is_absolute())
        .and_then(|mime| Some((mime, fs::read(&path).ok()?)));
    let (status, mime, body) = match found {
        Some((mime, body)) => (http::StatusCode::OK, mime, body),
        None => (http::StatusCode::NOT_FOUND, "text/plain", Vec::new()),
    };
    http::Response::builder()
        .status(status)
        .header(http::header::CONTENT_TYPE, mime)
        .header(http::header::CACHE_CONTROL, "no-cache")
        .header(http::header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(body)
        .expect("valid response")
}

fn main() {
    let cwd = std::env::current_dir().unwrap_or_default();
    let initial = file_from_args(std::env::args(), &cwd);

    // Configure the window before it exists: saved geometry, and a background
    // in the theme colour so there is no white frame before the page paints.
    let mut context = tauri::generate_context!();
    let identifier = context.config().identifier.clone();
    let saved = win_state_file(&identifier).and_then(|f| read_win_state(&f));
    let background = saved
        .as_ref()
        .and_then(|s| s.background)
        .unwrap_or([18, 18, 21]);
    if let Some(cfg) = context.config_mut().app.windows.get_mut(0) {
        let [r, g, b] = background;
        cfg.background_color = Some(Color(r, g, b, 255));
        if let Some(st) = &saved {
            apply_win_state(cfg, st);
        }
    }

    tauri::Builder::default()
        .manage(commands::Features::new(&identifier))
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(p) = file_from_args(args, Path::new(&cwd)) {
                let state = app.state::<AppState>();
                let mut pending = state.pending.lock().unwrap();
                if pending.0 {
                    let _ = app.emit("open-file", p);
                } else {
                    pending.1.push(p);
                }
            }
            // The window may not exist yet if we are still starting up; the
            // queued path is picked up by the frontend once it is ready.
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("docimg", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(doc_image(&app, request.uri()));
            });
        })
        .manage(AppState {
            pending: Mutex::new((false, initial.into_iter().collect())),
            background: Mutex::new(background),
            ..Default::default()
        })
        .setup(|app| {
            let win = app.get_webview_window("main").expect("main window");
            ensure_on_screen(&win);
            // Last-resort: never stay invisible, whatever happens in the page.
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(6));
                if !win.is_visible().unwrap_or(true) {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            });
            Ok(())
        })
        // Show as soon as WebView2 has loaded the page; this does not depend
        // on the frontend's startup code succeeding.
        .on_page_load(|webview, payload| {
            if payload.event() == PageLoadEvent::Finished {
                let win = webview.window();
                let _ = win.show();
                let _ = win.set_focus();
            }
        })
        .on_window_event(|w, e| match e {
            WindowEvent::CloseRequested { .. } => save_window(w),
            WindowEvent::Destroyed if w.label() == "main" => w.app_handle().exit(0),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::draft_save,
            commands::draft_list,
            commands::draft_load,
            commands::draft_discard,
            commands::history_save,
            commands::history_list,
            commands::history_read,
            commands::history_forget,
            commands::history_clear,
            commands::search_folder,
            commands::check_folder,
            commands::cancel_job,
            commands::check_document,
            commands::backlinks,
            commands::resolve_wiki,
            commands::create_file,
            commands::create_folder,
            commands::paths_exist,
            commands::rename_preview,
            commands::rename_file,
            commands::trash_file,
            commands::rebase_links,
            commands::save_image,
            commands::add_image,
            commands::image_data,
            commands::save_png,
            pdf::export_pdf,
            take_pending,
            set_background,
            read_document,
            save_document,
            save_copy,
            watch_file,
            workspace_root,
            list_markdown,
            resolve_link,
            open_external,
            open_path,
            reveal
        ])
        .run(context)
        .expect("error while running Noumark");
}
