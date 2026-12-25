//! File actions: new, rename, move to the Recycle Bin.

use std::path::{Path, PathBuf};
use std::time::Duration;
use std::{fs, io, thread};

use serde::Serialize;

use crate::error::{self, from_io};
use crate::fsutil::{check_file_name, create_new, moved, path_key};
use crate::history::{History, Kind};
use crate::index::LinkIndex;
use crate::links::ensure_reachable;
use crate::paths::is_markdown;

/// Adds ".md" to a name without a Markdown or text extension.
pub fn with_extension(name: &str) -> String {
    let name = name.trim();
    let p = Path::new(name);
    let txt = p.extension().is_some_and(|e| e.eq_ignore_ascii_case("txt"));
    if is_markdown(p) || txt {
        name.to_string()
    } else {
        format!("{name}.md")
    }
}

/// Creates a new document. An existing file is never touched. `shares` is
/// explained at [`crate::links::allowed`], here and below.
pub fn create(dir: &Path, name: &str, content: &str, shares: &[String]) -> Result<PathBuf, String> {
    let name = with_extension(name);
    check_file_name(&name)?;
    ensure_reachable(dir, shares)?;
    let path = dir.join(&name);
    create_new(&path, content.as_bytes()).map_err(|e| from_io(&e))?;
    Ok(path)
}

/// Creates a folder. An existing file or folder is never touched.
pub fn create_folder(dir: &Path, name: &str, shares: &[String]) -> Result<PathBuf, String> {
    let name = name.trim();
    check_file_name(name)?;
    ensure_reachable(dir, shares)?;
    let path = dir.join(name);
    fs::create_dir(&path).map_err(|e| from_io(&e))?;
    Ok(path)
}

/// The path a file or folder gets when renamed, after checking that it is free.
/// `root` is the open folder, which can't be renamed itself.
pub fn rename_target(
    path: &Path,
    new_name: &str,
    root: &Path,
    shares: &[String],
) -> Result<PathBuf, String> {
    ensure_reachable(path, shares)?;
    let name = new_name.trim();
    let ext = path.extension().filter(|_| !path.is_dir());
    let name = match (Path::new(name).extension(), ext) {
        (None, Some(ext)) => format!("{name}.{}", ext.to_string_lossy()),
        _ => name.to_string(),
    };
    check_file_name(&name)?;
    let target = path.parent().ok_or(error::INVALID)?.join(&name);
    if moved(root, path, &target).is_some() {
        return Err(error::INVALID.into());
    }
    ensure_reachable(&target, shares)?;
    // Changing only upper and lower case is a rename to the same file.
    let same_file = path_key(&target) == path_key(path);
    if !same_file && target.exists() {
        return Err(error::EXISTS.into());
    }
    Ok(target)
}

pub fn rename(path: &Path, target: &Path) -> Result<(), String> {
    if path_key(target) != path_key(path) && target.exists() {
        return Err(error::EXISTS.into());
    }
    if !path.is_dir() {
        return fs::rename(path, target).map_err(|e| from_io(&e));
    }
    // Windows does not rename a folder while anything in it is in use. That
    // often lasts a moment only: a virus scanner, or the app's own watcher,
    // which stops in the background.
    for _ in 0..10 {
        if fs::rename(path, target).is_ok() {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(50));
    }
    fs::rename(path, target).map_err(|e| match e.kind() {
        // 32: used by another program.
        io::ErrorKind::PermissionDenied => error::FOLDER_BUSY.into(),
        _ if e.raw_os_error() == Some(32) => error::FOLDER_BUSY.into(),
        _ => from_io(&e),
    })
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Renamed {
    pub path: String,
    /// Files whose links were rewritten.
    pub updated: Vec<String>,
    /// Files with links to the old name that could not be rewritten.
    pub failed: Vec<String>,
}

/// Renames a document or folder and, only when asked, the links that lead to
/// it. Each file that gets edited is stored in the version history first.
/// `target` comes from [`rename_target`], and `copies` is explained at
/// [`crate::document::save`].
pub fn rename_document(
    index: &LinkIndex,
    history: &History,
    copies: &Path,
    path: &Path,
    target: &Path,
    update_links: bool,
    now: u64,
) -> Result<Renamed, String> {
    let plan = update_links.then(|| index.plan_rename(path, target));
    rename(path, target)?;
    // The rename is done at this point, so problems with the history are
    // not a reason to report a failure.
    let _ = history.renamed(path, target);
    let (updated, failed) = plan.map_or_else(Default::default, |plan| {
        for e in &plan.edits {
            let _ = history.save(&e.path, &e.after, Some(&e.before.text), Kind::Manual, now);
        }
        plan.apply(copies)
    });
    let text = |list: Vec<PathBuf>| {
        list.into_iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect()
    };
    Ok(Renamed {
        path: target.to_string_lossy().into_owned(),
        updated: text(updated),
        failed: text(failed),
    })
}

/// Moves a file to the Recycle Bin. Returns false when the user kept it.
pub fn trash(path: &Path, shares: &[String]) -> Result<bool, String> {
    ensure_reachable(path, shares)?;
    recycle(path)
}

/// Windows asks first when a file can't be recycled, for example on a network
/// drive, so nothing is ever deleted for good without a question.
#[cfg(windows)]
fn recycle(path: &Path) -> Result<bool, String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED,
    };
    use windows_sys::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT,
        FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW,
    };

    if !path.is_absolute() || !path.is_file() {
        return Err(error::GONE.into());
    }
    // The list of paths ends with an extra NUL. A "/" would not be understood.
    let from: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .map(|c| {
            if c == u16::from(b'/') {
                u16::from(b'\\')
            } else {
                c
            }
        })
        .chain([0, 0])
        .collect();
    // Shell extensions expect COM on the calling thread, so use a fresh one.
    let result = std::thread::spawn(move || {
        // SAFETY: all fields are plain data for which zero is a valid value.
        let mut op: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
        op.wFunc = FO_DELETE;
        op.pFrom = from.as_ptr();
        op.fFlags =
            (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING | FOF_SILENT | FOF_NOERRORUI)
                as _;
        // SAFETY: `from` outlives the call and ends with two NULs; COM is
        // initialised and released on this same thread.
        unsafe {
            let com = CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32);
            let code = SHFileOperationW(&mut op);
            if com >= 0 {
                CoUninitialize();
            }
            (code, op.fAnyOperationsAborted != 0)
        }
    })
    .join()
    .map_err(|_| error::TRASH.to_string())?;
    match result {
        (0, aborted) => Ok(!aborted),
        // DE_OPCANCELLED and ERROR_CANCELLED
        (0x75 | 1223, _) => Ok(false),
        _ => Err(error::TRASH.into()),
    }
}

#[cfg(not(windows))]
fn recycle(_path: &Path) -> Result<bool, String> {
    Err(error::TRASH.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    fn rename_to(
        index: &LinkIndex,
        history: &History,
        copies: &Path,
        path: &Path,
        name: &str,
        update_links: bool,
        now: u64,
    ) -> Result<Renamed, String> {
        let target = rename_target(path, name, index.root(), &[])?;
        rename_document(index, history, copies, path, &target, update_links, now)
    }

    #[cfg(unix)]
    #[test]
    fn no_file_action_follows_a_link_to_another_computer() {
        let (d, other) = (TestDir::new(), TestDir::new());
        let a = d.file("a.md", "");
        other.file("page.md", "");
        let opened = d.link_far("far", other.path());
        d.link_far("page.md", &other.path().join("page.md"));
        let far = d.path().join("far");
        let page = far.join("page.md");

        let refused = Err(error::INVALID.to_string());
        assert_eq!(create(&far, "b", "", &[]), refused);
        assert_eq!(create_folder(&far, "sub", &[]), refused);
        assert_eq!(rename_target(&page, "b", d.path(), &[]), refused);
        assert_eq!(rename_target(&a, "page", d.path(), &[]), refused);
        // Also not to find out whether it is a folder.
        let link = d.path().join("page.md");
        assert_eq!(rename_target(&link, "b", d.path(), &[]), refused);
        assert_eq!(trash(&page, &[]).unwrap_err(), error::INVALID);
        assert_eq!(fs::read_dir(other.path()).unwrap().count(), 1);

        let made = create(&far, "b", "", &opened).unwrap();
        assert_eq!(made, far.join("b.md"));
        assert!(create_folder(&far, "sub", &opened).is_ok());
        assert!(rename_target(&page, "c", d.path(), &opened).is_ok());
        let taken = rename_target(&a, "page", d.path(), &opened);
        assert_eq!(taken, Err(error::EXISTS.into()));
        assert_eq!(fs::read_dir(other.path()).unwrap().count(), 3);
    }

    #[test]
    fn new_files_get_an_extension_and_never_overwrite() {
        let d = TestDir::new();
        assert_eq!(
            create(d.path(), "Notes v1.2", "x", &[]).unwrap(),
            d.path().join("Notes v1.2.md")
        );
        assert_eq!(
            create(d.path(), "a.markdown", "", &[]).unwrap(),
            d.path().join("a.markdown")
        );
        assert_eq!(
            create(d.path(), "a.txt", "", &[]).unwrap(),
            d.path().join("a.txt")
        );
        assert!(create(d.path(), "Notes v1.2.md", "y", &[]) == Err(error::EXISTS.into()));
        assert_eq!(d.read("Notes v1.2.md"), "x");
        assert!(create(d.path(), "../a", "", &[]).is_err());
        assert!(create(&d.path().join("none"), "a", "", &[]).is_err());
    }

    #[test]
    fn new_folders_never_replace_anything_or_leave_their_place() {
        let d = TestDir::new();
        let made = create_folder(d.path(), " plans ", &[]).unwrap();
        assert_eq!(made, d.path().join("plans"));
        assert!(made.is_dir());
        assert_eq!(
            create_folder(d.path(), "plans", &[]),
            Err(error::EXISTS.into())
        );
        for bad in ["", "..", "a/b", "con"] {
            assert!(create_folder(d.path(), bad, &[]).is_err(), "{bad}");
        }
    }

    #[test]
    fn rename_checks_the_new_name() {
        let d = TestDir::new();
        let a = d.file("a.md", "x");
        d.file("b.md", "y");
        assert_eq!(
            rename_target(&a, "c", d.path(), &[]).unwrap(),
            d.path().join("c.md")
        );
        assert_eq!(
            rename_target(&a, "c.txt", d.path(), &[]).unwrap(),
            d.path().join("c.txt")
        );
        assert!(rename_target(&a, "b.md", d.path(), &[]).is_err());
        assert!(rename_target(&a, "x/y.md", d.path(), &[]).is_err());
        assert!(rename_target(&a, "a.md", d.path(), &[]).is_ok());
        assert!(rename(&a, &d.path().join("b.md")).is_err());
        rename(&a, &d.path().join("c.md")).unwrap();
        assert_eq!(
            (d.read("c.md").as_str(), d.read("b.md").as_str()),
            ("x", "y")
        );
    }

    #[test]
    fn folders_are_created_once_and_not_recycled() {
        let d = TestDir::new();
        let made = create_folder(d.path(), " Meeting notes ", &[]).unwrap();
        assert_eq!(made, d.path().join("Meeting notes"));
        d.file("Meeting notes/a.md", "x");
        assert_eq!(
            create_folder(d.path(), "Meeting notes", &[]),
            Err(error::EXISTS.into())
        );
        assert_eq!(d.read("Meeting notes/a.md"), "x");
        assert!(create_folder(d.path(), "a/b", &[]).is_err());
        assert!(create_folder(&d.path().join("none"), "a", &[]).is_err());
        assert!(trash(&made, &[]).is_err());
        assert!(made.is_dir());
    }

    #[test]
    fn a_folder_takes_its_history_along_and_the_root_stays() {
        use crate::history::Policy;
        use std::sync::atomic::AtomicBool;

        let (d, app) = (TestDir::new(), TestDir::new());
        let history = History::new(app.path(), Policy::default());
        let copies = app.path().join("copies");
        let doc = d.file("v1.2/sub/a.md", "[b](../../b.md)");
        let near = d.file("v1.2 old/a.md", "near");
        d.file("b.md", "[a](v1.2/sub/a.md)");
        for (p, text) in [(&doc, "older a"), (&near, "older near")] {
            history.save(p, text, None, Kind::Manual, 1_000).unwrap();
        }
        let mut index = LinkIndex::default();
        index.refresh(d.path(), &AtomicBool::new(false));

        let rename =
            |path: &Path, name: &str| rename_to(&index, &history, &copies, path, name, true, 2_000);
        assert_eq!(rename(d.path(), "x"), Err(error::INVALID.into()));
        let old = d.path().join("v1.2");
        assert_eq!(rename(&old, "v1.2 old"), Err(error::EXISTS.into()));
        assert_eq!(rename(&old, "a/b"), Err(error::NAME_CHARS.into()));
        let r = rename(&old, "v2").unwrap();
        assert_eq!(r.path, d.path().join("v2").to_string_lossy());
        assert_eq!((r.updated.len(), r.failed.len()), (1, 0));
        assert_eq!(d.read("b.md"), "[a](v2/sub/a.md)");
        assert_eq!(d.read("v2/sub/a.md"), "[b](../../b.md)");
        let versions = |p: &Path| history.list(p).len();
        assert_eq!(versions(&d.path().join("v2/sub/a.md")), 1);
        assert_eq!((versions(&doc), versions(&near)), (0, 1));
    }

    #[test]
    fn renaming_edits_links_only_when_asked_and_keeps_the_old_text() {
        use crate::history::Policy;
        use std::sync::atomic::AtomicBool;

        let d = TestDir::new();
        let app = TestDir::new();
        let history = History::new(app.path(), Policy::default());
        let copies = app.path().join("copies");
        let doc = d.file("setup.md", "# Setup");
        let other = d.file("a.md", "[s](setup.md) [[setup]]");
        history
            .save(&doc, "# Setup", None, Kind::Manual, 1_000)
            .unwrap();
        let mut index = LinkIndex::default();
        index.refresh(d.path(), &AtomicBool::new(false));

        let r = rename_to(&index, &history, &copies, &doc, "install", false, 2_000).unwrap();
        assert_eq!((r.updated.len(), r.failed.len()), (0, 0));
        assert_eq!(d.read("a.md"), "[s](setup.md) [[setup]]");
        let doc = d.path().join("install.md");
        assert_eq!(r.path, doc.to_string_lossy());
        assert_eq!(history.list(&doc).len(), 1);

        d.file("a.md", "[s](install.md) [[install]]");
        index.refresh(d.path(), &AtomicBool::new(false));
        let r = rename_to(&index, &history, &copies, &doc, "guide.md", true, 3_000).unwrap();
        assert_eq!(r.updated, [other.to_string_lossy()]);
        assert_eq!(d.read("a.md"), "[s](guide.md) [[guide]]");
        let versions = history.list(&other);
        assert!(versions
            .iter()
            .any(|v| history.read(&other, &v.id).unwrap() == "[s](install.md) [[install]]"));

        d.file("taken.md", "");
        let doc = d.path().join("guide.md");
        assert_eq!(
            rename_to(&index, &history, &copies, &doc, "taken", true, 4_000),
            Err(error::EXISTS.into())
        );
        assert_eq!(d.read("a.md"), "[s](guide.md) [[guide]]");
    }
}
