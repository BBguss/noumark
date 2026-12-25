//! Small file-system helpers shared by the other modules.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::error;
use crate::paths::normalize;
use crate::text::decode;

static TMP_SEQ: AtomicU32 = AtomicU32::new(0);

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// A form of the path that is equal for two spellings of the same file.
/// Windows file names are case-insensitive.
pub fn path_key(p: &Path) -> String {
    let s = normalize(p).to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        s.to_lowercase()
    } else {
        s
    }
}

/// Where `path` is after `old` became `new`. `None` when it is neither `old`
/// nor something inside it.
pub fn moved(path: &Path, old: &Path, new: &Path) -> Option<PathBuf> {
    let (path, old) = (normalize(path), normalize(old));
    let mut rest = path.components();
    for part in old.components() {
        if path_key(rest.next()?.as_ref()) != path_key(part.as_ref()) {
            return None;
        }
    }
    let rest = rest.as_path();
    Some(if rest.as_os_str().is_empty() {
        new.to_path_buf()
    } else {
        new.join(rest)
    })
}

/// The name of the file, cut to a length that leaves room for additions.
pub fn short_name(path: &Path) -> String {
    let part = |s: Option<&std::ffi::OsStr>, n: usize| -> String {
        s.unwrap_or_default()
            .to_string_lossy()
            .chars()
            .take(n)
            .collect()
    };
    let name = part(path.file_name(), usize::MAX);
    if name.len() <= 160 {
        return name;
    }
    let stem = part(path.file_stem(), 30);
    format!("{stem}.{}", part(path.extension(), 10))
}

/// A free name next to `path` for a file that will take its place.
pub fn temp_path(path: &Path) -> PathBuf {
    free_name(path, "tmp")
}

fn free_name(path: &Path, ext: &str) -> PathBuf {
    let name = short_name(path);
    loop {
        let n = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let temp = path.with_file_name(format!(".{name}.{}-{n}.{ext}", std::process::id()));
        // One that an earlier run left may be the only copy of a text.
        if !temp.exists() {
            return temp;
        }
    }
}

/// Puts the finished file `temp` in the place of `path`. It is on the disk
/// before that, so even a power cut leaves the old or the new file.
pub fn put(temp: &Path, path: &Path) -> io::Result<()> {
    OpenOptions::new().write(true).open(temp)?.sync_all()?;
    fs::rename(temp, path)
}

/// A file that something else writes, and that may take the place of `path`
/// when it is finished. Until then it has a name of its own next to it. It is
/// removed when it is dropped, and `path` stays as it is.
pub struct Pending {
    temp: PathBuf,
    path: PathBuf,
}

impl Pending {
    pub fn new(path: &Path, ext: &str) -> Self {
        Self {
            temp: free_name(path, ext),
            path: path.to_path_buf(),
        }
    }

    /// Where to write it.
    pub fn temp(&self) -> &Path {
        &self.temp
    }

    pub fn keep(self) -> io::Result<()> {
        put(&self.temp, &self.path)
    }
}

impl Drop for Pending {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.temp);
    }
}

/// Writes through a temporary file in the same folder, so a crash or a full
/// disk leaves either the old or the new content, never half of it.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let temp = temp_path(path);
    create_new(&temp, bytes)?;
    let done = fs::rename(&temp, path);
    if done.is_err() {
        let _ = fs::remove_file(&temp);
    }
    done
}

/// Creates a file that must not exist yet. Never overwrites, and leaves no
/// file when it can't be written completely.
pub fn create_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let file = OpenOptions::new().write(true).create_new(true).open(path)?;
    fill(file, path, bytes)
}

/// Writes the content of the new file `path`, or removes it.
pub fn fill(mut file: File, path: &Path, bytes: &[u8]) -> io::Result<()> {
    let done = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    if done.is_err() {
        let _ = fs::remove_file(path);
    }
    done
}

const RESERVED: [&str; 22] = [
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
    "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

fn is_reserved(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end();
    RESERVED.contains(&stem.to_ascii_lowercase().as_str())
}

fn is_forbidden(c: char) -> bool {
    c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
}

/// Checks a name typed by the user against the Windows rules.
pub fn check_file_name(name: &str) -> Result<(), String> {
    if name.trim().is_empty() {
        return Err(error::NAME_EMPTY.into());
    }
    if name.chars().any(is_forbidden) {
        return Err(error::NAME_CHARS.into());
    }
    if name.ends_with('.') || name.ends_with(' ') || name.starts_with(' ') {
        return Err(error::NAME_EDGES.into());
    }
    if is_reserved(name) {
        return Err(error::NAME_RESERVED.into());
    }
    if name.encode_utf16().count() > 200 {
        return Err(error::NAME_LONG.into());
    }
    Ok(())
}

/// Turns any text into a usable file name stem.
pub fn sanitize_stem(text: &str, fallback: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        let c = if is_forbidden(c) || c.is_whitespace() {
            '-'
        } else {
            c
        };
        if c == '-' && (out.is_empty() || out.ends_with('-')) {
            continue;
        }
        out.push(c);
        if out.chars().count() >= 80 {
            break;
        }
    }
    let out = out.trim_matches(|c| c == '-' || c == '.').to_string();
    if out.is_empty() || is_reserved(&out) {
        fallback.to_string()
    } else {
        out
    }
}

/// Relative link from a folder to a file, with forward slashes. `None` when
/// they are on different drives.
pub fn relative(from_dir: &Path, target: &Path) -> Option<String> {
    let split = |p: &Path| -> Vec<String> {
        normalize(p)
            .to_string_lossy()
            .replace('\\', "/")
            .split('/')
            .map(str::to_string)
            .collect()
    };
    let same = |a: &str, b: &str| {
        if cfg!(windows) {
            a.to_lowercase() == b.to_lowercase()
        } else {
            a == b
        }
    };
    let (a, b) = (split(from_dir), split(target));
    let a: Vec<_> = a.into_iter().filter(|s| !s.is_empty()).collect();
    let b: Vec<_> = b.into_iter().filter(|s| !s.is_empty()).collect();
    if cfg!(windows) && !matches!((a.first(), b.first()), (Some(x), Some(y)) if same(x, y)) {
        return None;
    }
    let mut i = 0;
    while i < a.len() && i + 1 < b.len() && same(&a[i], &b[i]) {
        i += 1;
    }
    let mut parts = vec!["..".to_string(); a.len() - i];
    parts.extend(b[i..].iter().cloned());
    Some(parts.join("/"))
}

/// The text of a file for searching and scanning, in any encoding the app can
/// open. Returns `None` for binary content.
pub fn decode_text(bytes: &[u8]) -> Option<String> {
    let utf16 = bytes.starts_with(&[0xff, 0xfe]) || bytes.starts_with(&[0xfe, 0xff]);
    if !utf16 && bytes[..bytes.len().min(8192)].contains(&0) {
        return None;
    }
    Some(decode(bytes).text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    #[test]
    fn paths_follow_a_renamed_folder() {
        let to = |p: &str| {
            moved(Path::new(p), Path::new("/n/docs"), Path::new("/n/new"))
                .map(|p| p.to_string_lossy().replace('\\', "/"))
        };
        assert_eq!(to("/n/docs").as_deref(), Some("/n/new"));
        assert_eq!(to("/n/docs/a/b.md").as_deref(), Some("/n/new/a/b.md"));
        assert_eq!(to("/n/x/../docs/b.md").as_deref(), Some("/n/new/b.md"));
        assert_eq!(
            (to("/n/docs2/b.md"), to("/n/docs.md"), to("/n")),
            (None, None, None)
        );
        assert_eq!(to("/n/DOCS/b.md").is_some(), cfg!(windows));
    }

    #[test]
    fn atomic_write_replaces_and_leaves_no_temp_file() {
        let d = TestDir::new();
        let p = d.file("a.md", "old");
        write_atomic(&p, b"new").unwrap();
        assert_eq!(d.read("a.md"), "new");
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_pending_file_takes_its_place_only_when_it_is_kept() {
        let d = TestDir::new();
        let p = d.file("a.pdf", "old");
        let write = |text: &str| {
            let pending = Pending::new(&p, "pdf");
            assert_eq!(pending.temp().extension().unwrap(), "pdf");
            fs::write(pending.temp(), text).unwrap();
            assert_eq!(d.read("a.pdf"), "old");
            pending
        };
        let files = || fs::read_dir(d.path()).unwrap().count();
        drop(write("wrong"));
        assert_eq!((d.read("a.pdf").as_str(), files()), ("old", 1));
        write("new").keep().unwrap();
        assert_eq!((d.read("a.pdf").as_str(), files()), ("new", 1));
        // Nothing was written.
        assert!(Pending::new(&p, "pdf").keep().is_err());
        assert_eq!((d.read("a.pdf").as_str(), files()), ("new", 1));
    }

    #[test]
    fn create_new_never_overwrites() {
        let d = TestDir::new();
        let p = d.file("a.md", "old");
        let e = create_new(&p, b"new").unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(d.read("a.md"), "old");
    }

    #[test]
    fn file_names_follow_the_windows_rules() {
        for ok in [
            "notes.md",
            "Catatan rapat.md",
            "a.b.c.md",
            "日本.md",
            ".hidden.md",
        ] {
            assert!(check_file_name(ok).is_ok(), "{ok}");
        }
        for bad in [
            "", "  ", "a/b.md", "a\\b.md", "a:b", "nul", "NUL.md", "com1.txt", "x.", "x ", " x",
            "a?b",
        ] {
            assert!(check_file_name(bad).is_err(), "{bad}");
        }
        assert!(check_file_name(&"x".repeat(300)).is_err());
    }

    #[test]
    fn stems_are_sanitized() {
        assert_eq!(sanitize_stem("My  photo: 1/2", "image"), "My-photo-1-2");
        assert_eq!(sanitize_stem("../..", "image"), "image");
        assert_eq!(sanitize_stem("con", "image"), "image");
        assert_eq!(sanitize_stem("", "image"), "image");
        assert!(sanitize_stem(&"x".repeat(500), "i").len() <= 80);
    }

    #[test]
    fn relative_paths() {
        let root = if cfg!(windows) { "C:/n" } else { "/n" };
        let r = |a: &str, b: &str| {
            relative(
                Path::new(&format!("{root}/{a}")),
                Path::new(&format!("{root}/{b}")),
            )
        };
        assert_eq!(r("docs", "docs/a.md").as_deref(), Some("a.md"));
        assert_eq!(r("docs/x", "docs/a.md").as_deref(), Some("../a.md"));
        assert_eq!(r("docs", "img/a b.png").as_deref(), Some("../img/a b.png"));
    }

    #[test]
    fn text_decoding() {
        assert_eq!(decode_text(b"\xef\xbb\xbfhi").as_deref(), Some("hi"));
        assert_eq!(decode_text(b"\xff\xfeh\0i\0").as_deref(), Some("hi"));
        assert_eq!(decode_text(b"\xfe\xff\0h\0i").as_deref(), Some("hi"));
        assert_eq!(decode_text(b"caf\xe9").as_deref(), Some("café"));
        assert_eq!(decode_text(b"PK\x03\x04\0\0"), None);
        assert_eq!(decode_text(b"").as_deref(), Some(""));
    }
}
