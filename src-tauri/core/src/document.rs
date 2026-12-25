//! Reading and saving a document without losing anybody's work: a save names the
//! version it is based on, and never replaces a version the user hasn't seen.

use std::collections::hash_map::DefaultHasher;
use std::fs::{self, File, OpenOptions};
use std::hash::{Hash, Hasher};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use serde::Serialize;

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
        let msg = format!("the file is larger than {} MB", MAX_SIZE / 1024 / 1024);
        return Err(io::Error::new(io::ErrorKind::Other, msg));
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
pub fn save(
    path: &Path,
    text: &str,
    encoding: Encoding,
    base: Option<&str>,
) -> io::Result<Outcome> {
    let bytes = match encode(text, encoding) {
        Ok(bytes) => bytes,
        Err(character) => return Ok(Outcome::Unencodable { character }),
    };
    let saved = Outcome::Saved {
        stamp: stamp(&bytes),
    };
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
    match (&disk, base) {
        (Some(d), _) if *d == bytes => return Ok(saved),
        (Some(d), base) if Some(stamp(d).as_str()) != base => {
            return Ok(Outcome::Conflict {
                disk: document(path, d),
            })
        }
        (None, Some(_)) => return Ok(Outcome::Missing),
        _ => {}
    }
    write(path, &bytes)?;
    Ok(saved)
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
        match OpenOptions::new().write(true).create_new(true).open(&copy) {
            Ok(mut f) => {
                f.write_all(&bytes)?;
                f.sync_all()?;
                return Ok(copy);
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && n < 1000 => n += 1,
            Err(e) => return Err(e),
        }
    }
}

/// Replaces the content of a file in one step, so a crash or a full disk leaves
/// the old version, never half of the new one.
fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    // Write to the file a link points to; don't replace the link itself.
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    if !target.exists() {
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)?;
        f.write_all(bytes)?;
        return f.sync_all();
    }
    let Ok(temp) = write_temp(&target, bytes) else {
        // No new files allowed in this folder.
        return write_in_place(&target, bytes);
    };
    let done = replace(&target, &temp).or_else(|e| {
        if target.exists() {
            write_in_place(&target, bytes)
        } else {
            // The old file is gone but the new one didn't take its name yet.
            fs::rename(&temp, &target).map_err(|_| e)
        }
    });
    if done.is_ok() || target.exists() {
        let _ = fs::remove_file(&temp);
    }
    done
}

fn write_temp(target: &Path, bytes: &[u8]) -> io::Result<PathBuf> {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let name = target.file_name().unwrap_or_default().to_string_lossy();
    let temp = target.with_file_name(format!(".{name}.{}-{id}.tmp", std::process::id()));
    let result = File::create(&temp).and_then(|mut f| {
        f.write_all(bytes)?;
        f.sync_all()
    });
    if let Err(e) = result {
        let _ = fs::remove_file(&temp);
        return Err(e);
    }
    Ok(temp)
}

fn write_in_place(target: &Path, bytes: &[u8]) -> io::Result<()> {
    // Not `fs::write`: Windows refuses to "create" over a hidden file.
    let mut f = OpenOptions::new().write(true).truncate(true).open(target)?;
    f.write_all(bytes)?;
    f.sync_all()
}

/// Puts `temp` in the place of `target`. ReplaceFileW keeps the attributes,
/// permissions, creation time and alternate streams of the file it replaces.
#[cfg(windows)]
fn replace(target: &Path, temp: &Path) -> io::Result<()> {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::null_mut;

    #[link(name = "kernel32")]
    extern "system" {
        fn ReplaceFileW(
            replaced: *const u16,
            replacement: *const u16,
            backup: *const u16,
            flags: u32,
            exclude: *mut c_void,
            reserved: *mut c_void,
        ) -> i32;
    }
    let wide = |p: &Path| -> Vec<u16> { p.as_os_str().encode_wide().chain(Some(0)).collect() };
    let (target, temp) = (wide(target), wide(temp));
    // SAFETY: both paths are NUL-terminated and outlive the call; the optional
    // pointers are null.
    let ok = unsafe {
        ReplaceFileW(
            target.as_ptr(),
            temp.as_ptr(),
            std::ptr::null(),
            0,
            null_mut(),
            null_mut(),
        )
    };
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
        let left: Vec<_> = fs::read_dir(t.path()).unwrap().collect();
        assert_eq!(left.len(), 1, "a temporary file was left behind");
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
        let mut perm = fs::metadata(&p).unwrap().permissions();
        perm.set_readonly(true);
        fs::set_permissions(&p, perm.clone()).unwrap();
        assert_eq!(read(&p).unwrap().read_only, Some(ReadOnly::Attribute));
        #[allow(clippy::permissions_set_readonly_false)]
        perm.set_readonly(false); // so Windows lets the test folder go
        fs::set_permissions(&p, perm).unwrap();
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
