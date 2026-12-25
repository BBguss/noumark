//! Writes the page as a PDF with the print engine of WebView2.

use std::io;
use std::path::PathBuf;
use std::sync::Mutex;

use noumark_core::error;
use noumark_core::fsutil::Pending;
use serde::Deserialize;
use tauri::{State, WebviewWindow};

type Res<T> = Result<T, String>;

/// Sizes in millimetres, for paper held upright.
#[derive(Deserialize)]
pub struct Paper {
    width: f64,
    height: f64,
    margin: f64,
    landscape: bool,
}

/// The PDF that was written last, until the frontend says whether to keep it.
#[derive(Default)]
pub struct Printed(Mutex<Option<Pending>>);

/// `path` comes from the save dialog, which asked about replacing a file. The
/// frontend prepares the page first, see print.js, and calls `finish_pdf` after.
#[tauri::command]
pub async fn export_pdf(
    window: WebviewWindow,
    printed: State<'_, Printed>,
    path: PathBuf,
    paper: Paper,
) -> Res<()> {
    let is_pdf = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
    if !is_pdf || !path.is_absolute() {
        return Err(error::INVALID.into());
    }
    // The print engine writes bit by bit, so it gets a file of its own. A PDF
    // that is replaced stays as it is until the new one is complete.
    let pdf = Pending::new(&path, "pdf");
    print(&window, pdf.temp().to_path_buf(), paper).await?;
    *printed.0.lock().unwrap() = Some(pdf);
    Ok(())
}

/// Gives the PDF its name, or deletes it because it shows another document than
/// it was meant for. The page can't name a file here.
#[tauri::command]
pub async fn finish_pdf(printed: State<'_, Printed>, keep: bool) -> Res<()> {
    let pdf = printed.0.lock().unwrap().take();
    match pdf {
        Some(pdf) if keep => pdf.keep().map_err(|e| match e.kind() {
            // 32: used by another program.
            io::ErrorKind::PermissionDenied => error::PDF.into(),
            _ if e.raw_os_error() == Some(32) => error::PDF.into(),
            _ => error::from_io(&e),
        }),
        None if keep => Err(error::INVALID.into()),
        _ => Ok(()),
    }
}

#[cfg(windows)]
async fn print(window: &WebviewWindow, path: PathBuf, paper: Paper) -> Res<()> {
    let (done, result) = std::sync::mpsc::channel::<Res<()>>();
    window
        .with_webview(move |webview| {
            let failed = done.clone();
            if let Err(e) = start(&webview, &path, &paper, done) {
                let _ = failed.send(Err(e.message()));
            }
        })
        .map_err(|e| e.to_string())?;
    // Ends as well when the window closes, because that drops the sender.
    tauri::async_runtime::spawn_blocking(move || result.recv())
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|_| Err(error::PDF.into()))
}

#[cfg(windows)]
fn start(
    webview: &tauri::webview::PlatformWebview,
    path: &std::path::Path,
    paper: &Paper,
    done: std::sync::mpsc::Sender<Res<()>>,
) -> windows_core::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2_7, COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE,
        COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT,
    };
    use webview2_com::PrintToPdfCompletedHandler;
    use windows_core::{Interface, HSTRING};

    let inches = |mm: f64| mm / 25.4;
    let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, written| {
        let _ = done.send(match result {
            Ok(()) if written => Ok(()),
            // No reason is given.
            Ok(()) => Err(error::PDF.into()),
            Err(e) => Err(e.message()),
        });
        Ok(())
    }));
    // SAFETY: with_webview runs this on the thread of the webview, and the
    // interfaces are kept alive by reference counting.
    unsafe {
        let page = webview
            .controller()
            .CoreWebView2()?
            .cast::<ICoreWebView2_7>()?;
        let settings = webview
            .environment()
            .cast::<ICoreWebView2Environment6>()?
            .CreatePrintSettings()?;
        settings.SetOrientation(if paper.landscape {
            COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE
        } else {
            COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT
        })?;
        settings.SetPageWidth(inches(paper.width))?;
        settings.SetPageHeight(inches(paper.height))?;
        settings.SetMarginTop(inches(paper.margin))?;
        settings.SetMarginBottom(inches(paper.margin))?;
        settings.SetMarginLeft(inches(paper.margin))?;
        settings.SetMarginRight(inches(paper.margin))?;
        settings.SetShouldPrintBackgrounds(true)?;
        settings.SetShouldPrintHeaderAndFooter(false)?;
        page.PrintToPdf(&HSTRING::from(path.as_os_str()), &settings, &handler)
    }
}

#[cfg(not(windows))]
async fn print(_: &WebviewWindow, _: PathBuf, _: Paper) -> Res<()> {
    Err(error::PDF.into())
}
