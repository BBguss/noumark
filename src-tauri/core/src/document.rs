//! Reading and saving a document without losing anybody's work: a save names the
//! version it is based on, and never replaces a version the user hasn't seen.

use std::collections::hash_map::DefaultHasher;
use std::fs::{self, File, OpenOptions};
use std::hash::{Hash, Hasher};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use serde::Serialize;

use crate::error;
use crate::fsutil::{create_new, fill, now_ms, short_name, temp_path, write_atomic};
use crate::paths::workspace_root;
use crate::text::{decode, encode, Encoding};

/// Far more than any Markdown file; opening something larger would only freeze the app.
const MAX_SIZE: u64 = 64 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
pub enum ReadOnly {
    /// The file has the read-only attribute.
    Attribute,
    /// Not text, or damaged: writing it back would lose data.
    Undecodable,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub text: String,
    pub encoding: Encoding,
    /// Identifies this exact content; pass it to [`save`].
    pub stamp: String,
    pub read_only: Option<ReadOnly>,
    /// Folder that "/…" links and images start from.
    pub root: String,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum Outcome {
    /// The file now has this content.
    Saved { stamp: String },
    /// The file was changed since the version the save is based on. Not written.
    Conflict { disk: Document },
    /// The file was moved or deleted. Not written.
    Missing,
    /// The file's encoding doesn't have this character. Not written.
    Unencodable { character: char },
}

fn stamp(bytes: &[u8]) -> String {
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    format!("{:x}-{:016x}", bytes.len(), h.finish())
}

fn read_bytes(path: &Path) -> io::Result<Vec<u8>> {
    let size = fs::metadata(path)?.len();
    if size > MAX_SIZE {
        return Err(io::Error::other(error::TOO_LARGE));
    }
    fs::read(path)
}

fn document(path: &Path, bytes: &[u8]) -> Document {
    let d = decode(bytes);
    let locked = fs::metadata(path).is_ok_and(|m| m.permissions().readonly());
    Document {
        read_only: if d.lossy {
            Some(ReadOnly::Undecodable)
        } else {
            locked.then_some(ReadOnly::Attribute)
        },
        text: d.text,
        encoding: d.encoding,
        stamp: stamp(bytes),
        root: workspace_root(path).to_string_lossy().into_owned(),
    }
}

pub fn read(path: &Path) -> io::Result<Document> {
    Ok(document(path, &read_bytes(path)?))
}

/// Saves `text`. `base` is the stamp of the version it was made from, or `None`
/// if the file is expected not to exist.
///
/// `copies` is a folder of the app. It holds the text while a file is written
/// whose own folder takes no new files. [`error::copy_of`] tells where the
/// complete text is after an error.
pub fn save(
    path: &Path,
    text: &str,
    encoding: Encoding,
    base: Option<&str>,
    copies: &Path,
) -> io::Result<Outcome> {
    let bytes = match encode(text, encoding) {
        Ok(bytes) => bytes,
        Err(character) => return Ok(Outcome::Unencodable { character }),
    };
    let saved = Outcome::Saved {
        stamp: stamp(&bytes),
    };
    let check = || settled(path, &bytes, base);
    if let Some(outcome) = check()? {
        return Ok(outcome);
    }
    Ok(write(path, &bytes, copies, &check, replace)?.unwrap_or(saved))
}

/// Compares the file with the version a save is based on. `None` when it may
/// be written, otherwise how the save ends.
fn settled(path: &Path, bytes: &[u8], base: Option<&str>) -> io::Result<Option<Outcome>> {
    let current = || match read_bytes(path) {
        Ok(b) => Ok(Some(b)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    };
    let mut disk = current()?;
    if base.is_some() && disk.as_ref().map_or(true, |d| d.is_empty()) {
        // Another program may be halfway through replacing the file.
        std::thread::sleep(Duration::from_millis(150));
        disk = current()?;
    }
    Ok(match (&disk, base) {
        (Some(d), _) if d == bytes => Some(Outcome::Saved { stamp: stamp(d) }),
        (Some(d), base) if Some(stamp(d).as_str()) != base => Some(Outcome::Conflict {
            disk: document(path, d),
        }),
        (None, Some(_)) => Some(Outcome::Missing),
        _ => None,
    })
}

/// Saves `text` next to `path` under a name that is still free, such as
/// "notes (label).md", and returns that path.
pub fn save_copy(path: &Path, text: &str, encoding: Encoding, label: &str) -> io::Result<PathBuf> {
    let bytes = encode(text, encoding).unwrap_or_else(|_| text.as_bytes().to_vec());
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    let label: String = label
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == ' ' || *c == '-')
        .collect();
    let mut n = 1;
    loop {
        let number = if n == 1 {
            String::new()
        } else {
            format!(" {n}")
        };
        let copy = path.with_file_name(format!("{stem} ({label}{number}){ext}"));
        match create_new(&copy, &bytes) {
            Ok(()) => return Ok(copy),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && n < 1000 => n += 1,
            Err(e) => return Err(e),
        }
    }
}

/// Replaces the content of a file. At every moment a complete version is on
/// the disk, the old or the new one, whatever goes wrong.
///
/// `check` runs again when the new version is complete, right before it takes
/// the place of the old one: writing takes time, and another program can save
/// the file meanwhile. What it returns ends the save.
fn write(
    path: &Path,
    bytes: &[u8],
    copies: &Path,
    check: &dyn Fn() -> io::Result<Option<Outcome>>,
    swap: impl Fn(&Path, &Path) -> io::Result<()>,
) -> io::Result<Option<Outcome>> {
    // Write to the file a link points to; don't replace the link itself.
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let Ok(meta) = fs::metadata(&target) else {
        if let Some(outcome) = check()? {
            return Ok(Some(outcome));
        }
        return create_new(&target, bytes).map(|()| None);
    };
    if meta.permissions().readonly() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let temp = temp_path(&target);
    match OpenOptions::new().write(true).create_new(true).open(&temp) {
        Ok(file) => fill(file, &temp, bytes)?,
        Err(e) if no_new_files(&e) => return write_with_copy(&target, bytes, copies, check),
        Err(e) => return Err(e),
    }
    let checked = check();
    if !matches!(checked, Ok(None)) {
        let _ = fs::remove_file(&temp);
        return checked;
    }
    let done = swap(&target, &temp).or_else(|e| {
        if target.exists() {
            // Another program has the file open, but may let it be written to.
            write_in_place(&target, bytes)
        } else {
            // The old file is gone but the new one didn't take its name yet.
            fs::rename(&temp, &target).map_err(|_| e)
        }
    });
    settle(target, temp, done).map(|()| None)
}

/// Whether the folder takes no new files, although a file in it may still be
/// writable. Any other error, such as a full disk, is no reason to touch it.
fn no_new_files(e: &io::Error) -> bool {
    // What a network drive or the root of an old disk can answer instead.
    const NETWORK_ACCESS_DENIED: i32 = 65;
    const CANNOT_MAKE: i32 = 82;
    e.kind() == io::ErrorKind::PermissionDenied
        || cfg!(windows) && matches!(e.raw_os_error(), Some(NETWORK_ACCESS_DENIED | CANNOT_MAKE))
}

/// Writes to the file itself, with the new text safe in the folder `copies`.
fn write_with_copy(
    target: &Path,
    bytes: &[u8],
    copies: &Path,
    check: &dyn Fn() -> io::Result<Option<Outcome>>,
) -> io::Result<Option<Outcome>> {
    if free_space(target).is_some_and(|free| free < bytes.len() as u64) {
        return Err(error::disk_full());
    }
    fs::create_dir_all(copies)?;
    let copy = copies.join(format!("{}-{}", now_ms(), short_name(target)));
    write_atomic(&copy, bytes)?;
    let checked = check();
    if !matches!(checked, Ok(None)) {
        let _ = fs::remove_file(&copy);
        return checked;
    }
    settle(target.to_path_buf(), copy, write_in_place(target, bytes)).map(|()| None)
}

/// The end of a save for which the complete text is in `copy`. The copy goes
/// when the file has the text. After an error it stays and the error names it;
/// the next save of the file replaces it, so that retries don't pile up.
fn settle(target: PathBuf, copy: PathBuf, done: io::Result<()>) -> io::Result<()> {
    static KEPT: Mutex<Vec<(PathBuf, PathBuf)>> = Mutex::new(Vec::new());
    let mut kept = KEPT.lock().unwrap_or_else(PoisonError::into_inner);
    kept.retain(|(file, old)| {
        let other = *file != target;
        if !other {
            let _ = fs::remove_file(old);
        }
        other
    });
    match done {
        Ok(()) => {
            let _ = fs::remove_file(copy);
            Ok(())
        }
        Err(e) => {
            kept.push((target, copy.clone()));
            Err(error::with_copy(e, copy))
        }
    }
}

/// Only for when a complete copy of `bytes` is somewhere else on the disk.
fn write_in_place(target: &Path, bytes: &[u8]) -> io::Result<()> {
    // Not `fs::write`: Windows refuses to "create" over a hidden file.
    let mut file = OpenOptions::new().read(true).write(true).open(target)?;
    let mut old = Vec::new();
    file.read_to_end(&mut old)?;
    let done = overwrite(&mut file, bytes);
    if done.is_err() {
        // The space it needs is still there.
        let _ = overwrite(&mut file, &old);
    }
    done
}

fn overwrite(file: &mut File, bytes: &[u8]) -> io::Result<()> {
    let len = bytes.len() as u64;
    if len > file.metadata()?.len() {
        // Takes the space first: a full disk shows before anything is lost.
        file.set_len(len)?;
    }
    file.seek(SeekFrom::Start(0))?;
    file.write_all(bytes)?;
    file.set_len(len)?;
    file.sync_all()
}

#[cfg(windows)]
fn wide(p: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    p.as_os_str().encode_wide().chain(Some(0)).collect()
}

/// Bytes the user can still write on the disk of a file, if that is known.
#[cfg(windows)]
fn free_space(file: &Path) -> Option<u64> {
    use std::ptr::null_mut;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

    // A network share needs the separator at the end.
    let dir = wide(&file.parent()?.join(""));
    let mut free = 0;
    // SAFETY: the path is NUL-terminated and outlives the call, `free` is a
    // valid place for the answer, and the other two pointers are optional.
    let ok = unsafe { GetDiskFreeSpaceExW(dir.as_ptr(), &mut free, null_mut(), null_mut()) };
    (ok != 0).then_some(free)
}

#[cfg(not(windows))]
fn free_space(_: &Path) -> Option<u64> {
    None
}

/// Puts `temp` in the place of `target`. ReplaceFileW keeps the attributes,
/// permissions, creation time and alternate streams of the file it replaces.
#[cfg(windows)]
fn replace(target: &Path, temp: &Path) -> io::Result<()> {
    use std::ptr::null;
    use windows_sys::Win32::Storage::FileSystem::ReplaceFileW;

    let (target, temp) = (wide(target), wide(temp));
    // SAFETY: both paths are NUL-terminated and outlive the call; the other
    // pointers are optional.
    let ok = unsafe { ReplaceFileW(target.as_ptr(), temp.as_ptr(), null(), 0, null(), null()) };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(not(windows))]
fn replace(target: &Path, temp: &Path) -> io::Result<()> {
    fs::set_permissions(temp, fs::metadata(target)?.permissions())?;
    fs::rename(temp, target)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    const UTF8: Encoding = Encoding::Utf8;

    fn is_saved(o: &Outcome) -> bool {
        matches!(o, Outcome::Saved { .. })
    }

    /// Saves with a folder for copies that must end up empty.
    fn save(p: &Path, text: &str, encoding: Encoding, base: Option<&str>) -> io::Result<Outcome> {
        let app = TestDir::new();
        let done = super::save(p, text, encoding, base, app.path());
        assert_eq!(names(app.path()), [""; 0]);
        done
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn lock(p: &Path, locked: bool) {
        let mut perm = fs::metadata(p).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        perm.set_readonly(locked);
        fs::set_permissions(p, perm).unwrap();
    }

    /// The folder takes no new files. False when that doesn't bind this user.
    #[cfg(unix)]
    fn close(dir: &Path) -> bool {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o555)).unwrap();
        File::create(dir.join("probe")).is_err()
    }

    #[cfg(unix)]
    fn open_again(dir: &Path) {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn saves_on_top_of_the_version_it_was_made_from() {
        let t = TestDir::new();
        let p = t.file("a.md", "one\n");
        let doc = read(&p).unwrap();
        let Outcome::Saved { stamp } = save(&p, "two\n", UTF8, Some(&doc.stamp)).unwrap() else {
            panic!("not saved");
        };
        assert_eq!(fs::read(&p).unwrap(), b"two\n");
        assert_eq!(read(&p).unwrap().stamp, stamp);
        assert!(is_saved(&save(&p, "three\n", UTF8, Some(&stamp)).unwrap()));
        assert_eq!(
            names(t.path()),
            ["a.md"],
            "a temporary file was left behind"
        );
    }

    #[test]
    fn never_replaces_a_version_nobody_saw() {
        let t = TestDir::new();
        let p = t.file("a.md", "one\n");
        let base = read(&p).unwrap().stamp;
        t.file("a.md", "theirs\n");
        for base in [Some(base.as_str()), None] {
            match save(&p, "mine\n", UTF8, base).unwrap() {
                Outcome::Conflict { disk } => assert_eq!(disk.text, "theirs\n"),
                other => panic!("{other:?}"),
            }
        }
        assert_eq!(fs::read(&p).unwrap(), b"theirs\n");
        // The same change made on both sides is no conflict.
        assert!(is_saved(&save(&p, "theirs\n", UTF8, Some(&base)).unwrap()));
    }

    #[test]
    fn a_deleted_file_comes_back_only_on_request() {
        let t = TestDir::new();
        let p = t.file("a.md", "one\n");
        let base = read(&p).unwrap().stamp;
        fs::remove_file(&p).unwrap();
        assert_eq!(
            save(&p, "two\n", UTF8, Some(&base)).unwrap(),
            Outcome::Missing
        );
        assert!(!p.exists());
        assert!(is_saved(&save(&p, "two\n", UTF8, None).unwrap()));
        assert_eq!(fs::read(&p).unwrap(), b"two\n");
    }

    #[test]
    fn keeps_the_encoding() {
        let t = TestDir::new();
        let p = t.file("a.md", b"caf\xE9\r\n");
        let doc = read(&p).unwrap();
        assert_eq!(doc.encoding, Encoding::Windows1252);
        let o = save(&p, "th\u{e9}\r\n", doc.encoding, Some(&doc.stamp)).unwrap();
        assert!(is_saved(&o));
        assert_eq!(fs::read(&p).unwrap(), b"th\xE9\r\n");
        let base = read(&p).unwrap().stamp;
        let o = save(&p, "\u{2192}", doc.encoding, Some(&base)).unwrap();
        assert_eq!(
            o,
            Outcome::Unencodable {
                character: '\u{2192}'
            }
        );
        assert_eq!(fs::read(&p).unwrap(), b"th\xE9\r\n");
    }

    #[test]
    fn binary_files_and_locked_files_are_read_only() {
        let t = TestDir::new();
        let p = t.file("a.md", b"\x89PNG\0");
        assert_eq!(read(&p).unwrap().read_only, Some(ReadOnly::Undecodable));
        let p = t.file("b.md", "text");
        assert_eq!(read(&p).unwrap().read_only, None);
        lock(&p, true);
        let doc = read(&p).unwrap();
        assert_eq!(doc.read_only, Some(ReadOnly::Attribute));
        let e = save(&p, "other", UTF8, Some(&doc.stamp)).unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::PermissionDenied);
        assert_eq!(fs::read(&p).unwrap(), b"text");
        assert_eq!(names(t.path()), ["a.md", "b.md"]);
        lock(&p, false); // so Windows lets the test folder go
    }

    #[cfg(unix)]
    #[test]
    fn keeps_permissions_and_symbolic_links() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let t = TestDir::new();
        let real = t.file("real.md", "one");
        fs::set_permissions(&real, fs::Permissions::from_mode(0o640)).unwrap();
        let link = t.path().join("link.md");
        symlink(&real, &link).unwrap();
        let base = read(&link).unwrap().stamp;
        assert!(is_saved(&save(&link, "two", UTF8, Some(&base)).unwrap()));
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!(fs::read(&real).unwrap(), b"two");
        assert_eq!(
            fs::metadata(&real).unwrap().permissions().mode() & 0o777,
            0o640
        );
    }

    const OLD: &[u8] = &[b'o'; 9_000];
    const NEW: &[u8] = &[b'n'; 65_536];

    /// A limit on the size of files stands in for the full disk. It counts for
    /// the whole process, so the test starts itself again with that limit.
    #[cfg(unix)]
    #[test]
    fn a_full_disk_leaves_the_old_version() {
        const NAME: &str = "document::tests::a_full_disk_leaves_the_old_version";
        if std::env::var_os("NOUMARK_FULL_DISK").is_none() {
            let out = std::process::Command::new("sh")
                .args(["-c", "trap '' XFSZ; ulimit -f 30; exec \"$0\" \"$@\""])
                .arg(std::env::current_exe().unwrap())
                .args(["--exact", NAME, "--nocapture"])
                .env("NOUMARK_FULL_DISK", "1")
                .output()
                .unwrap();
            let text = String::from_utf8_lossy(&out.stdout);
            let errors = String::from_utf8_lossy(&out.stderr);
            assert!(
                out.status.success() && text.contains("1 passed"),
                "{text}{errors}"
            );
            return;
        }
        let new = String::from_utf8(NEW.to_vec()).unwrap();
        let t = TestDir::new();
        let p = t.file("a.md", OLD);
        assert!(fs::write(t.path().join("probe"), NEW).is_err(), "no limit");
        fs::remove_file(t.path().join("probe")).unwrap();
        let base = read(&p).unwrap().stamp;

        let e = save(&p, &new, UTF8, Some(&base)).unwrap_err();
        assert_eq!(error::copy_of(&e), None);
        assert!(save(&t.path().join("new.md"), &new, UTF8, None).is_err());
        assert!(save_copy(&p, &new, UTF8, "copy").is_err());
        assert!(write_atomic(&p, NEW).is_err());
        assert!(write_in_place(&p, NEW).is_err());
        assert_eq!(fs::read(&p).unwrap(), OLD);
        assert_eq!(names(t.path()), ["a.md"]);

        // Without room for the copy, the file itself isn't touched.
        if close(t.path()) {
            assert!(save(&p, &new, UTF8, Some(&base)).is_err());
            assert_eq!(fs::read(&p).unwrap(), OLD);
        }
        open_again(t.path());
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_without_write_access_still_takes_a_save() {
        let (t, app) = (TestDir::new(), TestDir::new());
        let copies = app.path().join("copies");
        let p = t.file("a.md", OLD);
        if !close(t.path()) {
            return open_again(t.path());
        }
        let mut base = read(&p).unwrap().stamp;
        // Longer and shorter than before.
        for text in ["n".repeat(65_536), "n".into()] {
            let done = super::save(&p, &text, UTF8, Some(&base), &copies).unwrap();
            let Outcome::Saved { stamp } = done else {
                panic!("not saved");
            };
            base = stamp;
            assert_eq!(fs::read_to_string(&p).unwrap(), text);
            assert_eq!(names(&copies), [""; 0]);
        }
        // Nowhere to keep a copy: the file stays as it is.
        let no_folder = app.file("file", "");
        assert!(super::save(&p, "x", UTF8, Some(&base), &no_folder).is_err());
        assert_eq!(fs::read(&p).unwrap(), b"n");

        // The file refuses as well: the copy stays, and only the latest one.
        let locked = |_: &Path, _: &Path| -> io::Result<()> { unreachable!() };
        for text in ["one", "two"] {
            use std::os::unix::fs::PermissionsExt;
            // Writable for others only, so not a "read-only" file.
            fs::set_permissions(&p, fs::Permissions::from_mode(0o446)).unwrap();
            let e = write(&p, text.as_bytes(), &copies, &|| Ok(None), locked).unwrap_err();
            assert_eq!(e.kind(), io::ErrorKind::PermissionDenied);
            let copy = error::copy_of(&e).unwrap();
            assert_eq!(fs::read_to_string(copy).unwrap(), text);
            assert!(copy.starts_with(&copies) && copy.to_string_lossy().ends_with("-a.md"));
            assert_eq!(names(&copies).len(), 1);
            assert_eq!(fs::read(&p).unwrap(), b"n");
        }
        open_again(t.path());
    }

    #[test]
    fn a_failing_swap_loses_nothing() {
        let (t, app) = (TestDir::new(), TestDir::new());
        let p = t.file("a.md", OLD);
        let refused = || io::Error::other("refused");
        let write = |bytes: &[u8], swap: &dyn Fn(&Path)| {
            let done = write(&p, bytes, app.path(), &|| Ok(None), |target, temp| {
                assert_eq!(fs::read(temp).unwrap(), bytes);
                swap(target);
                Err(refused())
            });
            done.map(|outcome| assert_eq!(outcome, None))
        };
        // The file can't be replaced, only written to.
        write(NEW, &|_| {}).unwrap();
        assert_eq!(fs::read(&p).unwrap(), NEW);
        write(b"short", &|_| {}).unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"short");
        // Windows removed the old file and then failed to rename the new one.
        write(NEW, &|target| fs::remove_file(target).unwrap()).unwrap();
        assert_eq!(fs::read(&p).unwrap(), NEW);
        assert_eq!(names(t.path()), ["a.md"]);

        // It can't be written to either: the complete text stays next to it.
        for text in ["one", "two"] {
            let Err(e) = write(text.as_bytes(), &|target| lock(target, true)) else {
                return lock(&p, false); // this user may write to any file
            };
            lock(&p, false);
            assert_eq!(e.kind(), io::ErrorKind::PermissionDenied);
            assert_eq!(
                fs::read_to_string(error::copy_of(&e).unwrap()).unwrap(),
                text
            );
            assert_eq!(fs::read(&p).unwrap(), NEW);
            assert_eq!(names(t.path()).len(), 2);
        }
        write(b"three", &|_| {}).unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"three");
        assert_eq!(names(t.path()), ["a.md"]);
        assert_eq!(names(app.path()), [""; 0]);
    }

    #[test]
    fn a_change_made_while_the_new_version_is_written_is_kept() {
        let (t, app) = (TestDir::new(), TestDir::new());
        let p = t.file("a.md", OLD);
        let base = read(&p).unwrap().stamp;
        let save = |meanwhile: &dyn Fn()| {
            let check = || {
                let temp = names(t.path()).remove(0);
                assert_eq!(fs::read(t.path().join(temp)).unwrap(), NEW);
                meanwhile();
                settled(&p, NEW, Some(&base))
            };
            let swap = |_: &Path, _: &Path| -> io::Result<()> { panic!("replaced") };
            let outcome = write(&p, NEW, app.path(), &check, swap).unwrap().unwrap();
            assert!(names(t.path()).iter().all(|n| n == "a.md"));
            outcome
        };
        match save(&|| fs::write(&p, "theirs").unwrap()) {
            Outcome::Conflict { disk } => assert_eq!(disk.text, "theirs"),
            other => panic!("{other:?}"),
        }
        assert_eq!(fs::read(&p).unwrap(), b"theirs");
        assert_eq!(save(&|| fs::remove_file(&p).unwrap()), Outcome::Missing);
        assert!(!p.exists());
        // Gone before the new version was started.
        let check = || settled(&p, NEW, Some(&base));
        let done = write(&p, NEW, app.path(), &check, replace).unwrap();
        assert_eq!(done, Some(Outcome::Missing));
        assert!(!p.exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_change_made_while_the_copy_is_written_is_kept() {
        let (t, app) = (TestDir::new(), TestDir::new());
        let p = t.file("a.md", OLD);
        if close(t.path()) {
            let base = read(&p).unwrap().stamp;
            let check = || {
                assert_eq!(names(app.path()).len(), 1);
                fs::write(&p, "theirs").unwrap();
                settled(&p, NEW, Some(&base))
            };
            let done = write(&p, NEW, app.path(), &check, replace).unwrap();
            assert!(matches!(done, Some(Outcome::Conflict { .. })));
            assert_eq!(fs::read(&p).unwrap(), b"theirs");
            assert_eq!(names(app.path()), [""; 0]);
        }
        open_again(t.path());
    }

    /// 1 lets others read, 2 write and 4 delete or replace the file.
    #[cfg(windows)]
    #[test]
    fn a_file_that_another_program_holds_open() {
        use std::os::windows::fs::OpenOptionsExt;
        let t = TestDir::new();
        let p = t.file("a.md", "one");
        let base = read(&p).unwrap().stamp;
        let hold = |share| OpenOptions::new().read(true).share_mode(share).open(&p);

        let held = hold(1).unwrap();
        let e = save(&p, "two", UTF8, Some(&base)).unwrap_err();
        assert_eq!(fs::read(&p).unwrap(), b"one");
        assert_eq!(fs::read(error::copy_of(&e).unwrap()).unwrap(), b"two");
        assert!(error::from_io(&e).starts_with("kept:"));
        drop(held);

        let held = hold(1 | 2).unwrap();
        assert!(is_saved(&save(&p, "two", UTF8, Some(&base)).unwrap()));
        drop(held);
        assert_eq!(fs::read(&p).unwrap(), b"two");
        assert_eq!(names(t.path()), ["a.md"]);
        assert!(free_space(&p).unwrap() > 0);
    }

    #[test]
    fn long_names_can_be_saved() {
        let t = TestDir::new();
        let p = t.file(&format!("{}.md", "a".repeat(240)), "one");
        let base = read(&p).unwrap().stamp;
        assert!(is_saved(&save(&p, "two", UTF8, Some(&base)).unwrap()));
        assert_eq!(fs::read(&p).unwrap(), b"two");
    }

    #[test]
    fn copies_never_replace_a_file() {
        let t = TestDir::new();
        let p = t.file("notes.md", "one");
        let a = save_copy(&p, "mine", UTF8, "my version").unwrap();
        let b = save_copy(&p, "mine 2", UTF8, "my/version").unwrap();
        let c = save_copy(&p, "\u{2192}", Encoding::Windows1252, "my version").unwrap();
        assert_eq!(a, t.path().join("notes (my version).md"));
        assert_eq!(b, t.path().join("notes (myversion).md"));
        assert_eq!(c, t.path().join("notes (my version 2).md"));
        assert_eq!(fs::read(&a).unwrap(), b"mine");
        assert_eq!(fs::read(&c).unwrap(), "\u{2192}".as_bytes());
    }

    #[test]
    fn json_shape() {
        let json = |o: &Outcome| serde_json::to_value(o).unwrap();
        assert_eq!(json(&Outcome::Missing)["status"], "missing");
        let disk = document(Path::new("x"), b"\xEF\xBB\xBFa");
        let v = json(&Outcome::Conflict { disk });
        assert_eq!(v["status"], "conflict");
        assert_eq!(v["disk"]["encoding"], "utf-8-bom");
        assert!(v["disk"]["readOnly"].is_null());
    }
}
