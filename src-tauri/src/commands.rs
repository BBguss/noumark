//! Commands for the features whose logic lives in the `noumark-core` crate.
//! They only move data between the page and that crate; anything worth testing
//! belongs there, where tests run without a window.
//!
//! All of them run on a blocking worker thread, so a slow disk or a large
//! folder never holds up the window or other commands.

use std::path::{Path, PathBuf};
use std::sync::Once;
use std::time::Duration;

use noumark_core::check::{self, Checker, FileReport, Report};
use noumark_core::drafts::{Draft, DraftInfo, Drafts};
use noumark_core::files::{self, Renamed};
use noumark_core::history::{self, History, Keep, Policy, Saved, Version};
use noumark_core::index::{self, Affected, Backlink};
use noumark_core::jobs::Jobs;
use noumark_core::paths::percent_decode;
use noumark_core::probe::Probe;
use noumark_core::search::{self, FileMatches, Query};
use noumark_core::{assets, error, fsutil};
use serde::Serialize;
use tauri::ipc::{Channel, InvokeBody, Request};
use tauri::{AppHandle, Manager};

type Res<T> = Result<T, String>;

pub struct Features {
    jobs: Jobs,
    index: index::Current,
    history: History,
    drafts: Drafts,
    clean_history: Once,
    probe: Probe,
}

impl Features {
    /// Drafts and versions stay on this computer: the local app data folder
    /// is not copied to other computers of the same account.
    pub fn new(identifier: &str) -> Self {
        let dir = std::env::var_os("LOCALAPPDATA")
            .map_or_else(std::env::temp_dir, PathBuf::from)
            .join(identifier);
        Self {
            jobs: Jobs::default(),
            index: index::Current::default(),
            history: History::new(&dir, Policy::default()),
            drafts: Drafts::new(&dir),
            clean_history: Once::new(),
            probe: Probe::default(),
        }
    }

    pub fn copies(&self) -> PathBuf {
        self.drafts.copies()
    }

    /// Ends the work on the links of any other folder.
    pub fn folder_opened(&self, root: &str) {
        self.index.open(Path::new(root));
    }
}

async fn run<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Features) -> Res<T> + Send + 'static,
) -> Res<T> {
    tauri::async_runtime::spawn_blocking(move || work(&app.state::<Features>()))
        .await
        .map_err(|e| e.to_string())?
}

fn text(p: PathBuf) -> String {
    p.to_string_lossy().into_owned()
}

// ───────── drafts ─────────

#[tauri::command]
pub async fn draft_save(app: AppHandle, draft: Draft) -> Res<()> {
    run(app, move |f| f.drafts.save(&draft)).await
}

#[tauri::command]
pub async fn draft_list(app: AppHandle) -> Res<Vec<DraftInfo>> {
    run(app, |f| Ok(f.drafts.list())).await
}

#[tauri::command]
pub async fn draft_load(app: AppHandle, id: String) -> Res<Draft> {
    run(app, move |f| f.drafts.load(&id)).await
}

#[tauri::command]
pub async fn draft_discard(app: AppHandle, id: String) -> Res<()> {
    run(app, move |f| f.drafts.discard(&id)).await
}

// ───────── version history ─────────

/// `before` is what the file held before this save, and `keep` the settings for
/// how much to store. The answer tells what became of both texts.
#[tauri::command]
pub async fn history_save(
    app: AppHandle,
    path: String,
    content: String,
    before: Option<String>,
    manual: bool,
    keep: Keep,
) -> Res<Saved> {
    run(app, move |f| {
        let now = fsutil::now_ms();
        f.history.set_keep(keep);
        f.clean_history.call_once(|| f.history.clean(now));
        let kind = if manual {
            history::Kind::Manual
        } else {
            history::Kind::Auto
        };
        f.history
            .save(Path::new(&path), &content, before.as_deref(), kind, now)
    })
    .await
}

#[tauri::command]
pub async fn history_list(app: AppHandle, path: String) -> Res<Vec<Version>> {
    run(app, move |f| Ok(f.history.list(Path::new(&path)))).await
}

#[tauri::command]
pub async fn history_read(app: AppHandle, path: String, id: String) -> Res<String> {
    run(app, move |f| f.history.read(Path::new(&path), &id)).await
}

/// Deletes all stored versions of a document.
#[tauri::command]
pub async fn history_forget(app: AppHandle, path: String) -> Res<()> {
    run(app, move |f| f.history.forget(Path::new(&path))).await
}

/// Deletes the stored versions of all documents.
#[tauri::command]
pub async fn history_clear(app: AppHandle) -> Res<()> {
    run(app, |f| f.history.clear()).await
}

// ───────── folder-wide work ─────────

/// Sends each file with matches to `on_file` as soon as it is searched.
/// Starting a search with the same `job` cancels the previous one.
#[tauri::command]
pub async fn search_folder(
    app: AppHandle,
    job: String,
    root: String,
    query: Query,
    on_file: Channel<FileMatches>,
) -> Res<search::Summary> {
    run(app, move |f| {
        let job = f.jobs.start(&job);
        search::search(
            Path::new(&root),
            &query,
            &search::Limits::default(),
            job.flag(),
            &mut |m| {
                let _ = on_file.send(m);
            },
        )
    })
    .await
}

/// Sends each file with broken links or images to `on_file`.
#[tauri::command]
pub async fn check_folder(
    app: AppHandle,
    job: String,
    root: String,
    on_file: Channel<FileReport>,
) -> Res<check::Summary> {
    run(app, move |f| {
        let job = f.jobs.start(&job);
        Ok(check::check_folder(
            Path::new(&root),
            job.flag(),
            &mut |r| {
                let _ = on_file.send(r);
            },
        ))
    })
    .await
}

#[tauri::command]
pub async fn cancel_job(app: AppHandle, job: String) -> Res<bool> {
    run(app, move |f| Ok(f.jobs.cancel(&job))).await
}

/// Checks the text as it is in the editor, which may be newer than the file.
#[tauri::command]
pub async fn check_document(
    app: AppHandle,
    root: String,
    path: String,
    source: String,
) -> Res<Report> {
    run(app, move |f| {
        let root = Path::new(&root);
        f.index.read(root, |index| {
            Checker::new(root, index.pages()).check(Path::new(&path), &source)
        })
    })
    .await
}

// ───────── wiki links and backlinks ─────────

#[derive(Serialize)]
pub struct Backlinks {
    links: Vec<Backlink>,
    /// False when some files of the folder were not looked at.
    complete: bool,
}

#[tauri::command]
pub async fn backlinks(app: AppHandle, root: String, path: String) -> Res<Backlinks> {
    run(app, move |f| {
        f.index.read(Path::new(&root), |index| Backlinks {
            links: index.backlinks(Path::new(&path)),
            complete: index.complete(),
        })
    })
    .await
}

/// The file a `[[page]]` in `from` leads to. Null: there is no such page. When
/// that isn't sure, because the folder is too large, it is an error.
#[tauri::command]
pub async fn resolve_wiki(
    app: AppHandle,
    root: String,
    from: String,
    page: String,
) -> Res<Option<String>> {
    run(app, move |f| {
        let find = |index: &index::LinkIndex| index.page(Path::new(&from), &page);
        Ok(f.index.read(Path::new(&root), find)??.map(text))
    })
    .await
}

// ───────── file actions ─────────

/// Creates a document without ever replacing a file. Returns its path.
#[tauri::command]
pub async fn create_file(
    app: AppHandle,
    dir: String,
    name: String,
    content: String,
) -> Res<String> {
    let shares = crate::shares(&app);
    run(app, move |_| {
        files::create(Path::new(&dir), &name, &content, &shares).map(text)
    })
    .await
}

#[tauri::command]
pub async fn create_folder(app: AppHandle, dir: String, name: String) -> Res<String> {
    let shares = crate::shares(&app);
    run(app, move |_| {
        files::create_folder(Path::new(&dir), &name, &shares).map(text)
    })
    .await
}

/// Whether each file is still there. Null: no answer in time, or a network
/// share that no document was opened from.
#[tauri::command]
pub async fn paths_exist(app: AppHandle, paths: Vec<String>) -> Res<Vec<Option<bool>>> {
    let shares = crate::shares(&app);
    run(app, move |f| {
        Ok(f.probe.check(&paths, &shares, Duration::from_millis(1500)))
    })
    .await
}

#[derive(Serialize)]
pub struct RenamePreview {
    path: String,
    #[serde(flatten)]
    affected: Affected,
}

/// What renaming a file or folder would do: the new path and the files with
/// links that would break, so the user can be asked whether to update them.
#[tauri::command]
pub async fn rename_preview(
    app: AppHandle,
    root: String,
    path: String,
    name: String,
) -> Res<RenamePreview> {
    let shares = crate::shares(&app);
    run(app, move |f| {
        let path = Path::new(&path);
        let root = Path::new(&root);
        let target = files::rename_target(path, &name, root, &shares)?;
        Ok(RenamePreview {
            affected: f.index.read(root, |index| index.affected(path, &target))?,
            path: text(target),
        })
    })
    .await
}

#[tauri::command]
pub async fn rename_file(
    app: AppHandle,
    root: String,
    path: String,
    name: String,
    update_links: bool,
    keep: Keep,
) -> Res<Renamed> {
    let shares = crate::shares(&app);
    run(app.clone(), move |f| {
        f.history.set_keep(keep);
        let path = Path::new(&path);
        let root = Path::new(&root);
        // First of all: this makes sure that the path may be accessed.
        let target = files::rename_target(path, &name, root, &shares)?;
        f.index.change(root, |index| {
            let watched = path
                .is_dir()
                .then(|| crate::stop_watching(&app, path))
                .flatten();
            let now = fsutil::now_ms();
            let result = files::rename_document(
                index,
                &f.history,
                &f.copies(),
                path,
                &target,
                update_links,
                now,
            );
            if let Some(doc) = watched {
                let new = result.as_ref().map_or(path, |r| Path::new(&r.path));
                let doc = fsutil::moved(&doc, path, new).unwrap_or(doc);
                let _ = crate::watch(&app, doc);
            }
            result
        })?
    })
    .await
}

/// Moves a file to the Recycle Bin. False means the user decided to keep it.
#[tauri::command]
pub async fn trash_file(app: AppHandle, path: String) -> Res<bool> {
    let shares = crate::shares(&app);
    run(app, move |_| files::trash(Path::new(&path), &shares)).await
}

#[derive(Serialize)]
pub struct Rebased {
    source: String,
    links: usize,
}

/// Adjusts relative links in a document that is saved under another path.
#[tauri::command]
pub async fn rebase_links(
    app: AppHandle,
    source: String,
    from: String,
    to: String,
) -> Res<Rebased> {
    run(app, move |_| {
        let (source, links) = index::rebase(&source, Path::new(&from), Path::new(&to));
        Ok(Rebased { source, links })
    })
    .await
}

// ───────── images and binary files ─────────

/// Binary data travels as the raw request body, with percent-encoded text in
/// headers, because a JSON array of numbers is several times larger.
fn raw<const N: usize>(request: &Request<'_>, headers: [&str; N]) -> Res<(Vec<u8>, [String; N])> {
    let bytes = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        // Used when the custom protocol for commands is not available.
        InvokeBody::Json(v) => serde_json::from_value(v.clone()).map_err(|e| e.to_string())?,
    };
    let header = |name: &str| {
        let value = request.headers().get(name).and_then(|v| v.to_str().ok());
        percent_decode(value.unwrap_or_default())
    };
    Ok((bytes, headers.map(header)))
}

/// Body: the image. Headers: `x-document` (path), `x-folder` (where to put it,
/// relative to the document) and `x-name` (file name).
#[tauri::command]
pub async fn save_image(app: AppHandle, request: Request<'_>) -> Res<assets::Saved> {
    let (bytes, [document, folder, name]) = raw(&request, ["x-document", "x-folder", "x-name"])?;
    let shares = crate::shares(&app);
    run(app, move |_| {
        assets::save_image(Path::new(&document), &folder, &name, &bytes, &shares)
    })
    .await
}

/// Links an image file that was dropped or picked, copying it when needed.
#[tauri::command]
pub async fn add_image(
    app: AppHandle,
    document: String,
    folder: String,
    source: String,
) -> Res<assets::Saved> {
    let shares = crate::shares(&app);
    run(app, move |_| {
        assets::add_image(Path::new(&document), &folder, Path::new(&source), &shares)
    })
    .await
}

/// An image file as a `data:` address, for the standalone HTML export.
#[tauri::command]
pub async fn image_data(app: AppHandle, path: String) -> Res<String> {
    let shares = crate::shares(&app);
    run(app, move |_| assets::data_uri(Path::new(&path), &shares)).await
}

/// Writes an exported PNG to the path chosen in the save dialog.
/// Body: the image. Header: `x-path`.
#[tauri::command]
pub async fn save_png(app: AppHandle, request: Request<'_>) -> Res<()> {
    let (bytes, [path]) = raw(&request, ["x-path"])?;
    run(app, move |_| {
        let path = PathBuf::from(path);
        let is_png = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("png"));
        if !is_png || !path.is_absolute() || assets::image_type(&bytes) != Some("png") {
            return Err(error::INVALID.into());
        }
        fsutil::write_atomic(&path, &bytes).map_err(|e| error::from_io(&e))
    })
    .await
}
