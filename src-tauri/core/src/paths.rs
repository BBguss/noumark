//! Path helpers.

use std::path::{Component, Path, PathBuf};

const MD_EXT: [&str; 4] = ["md", "markdown", "mdown", "mkd"];

pub fn is_markdown(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| MD_EXT.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Lexically resolves `.` and `..` without touching the filesystem
/// (canonicalize would add the `\\?\` prefix on Windows).
pub fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// The nearest ancestor containing `.git` (up to 5 levels), else the file's folder.
/// `.git` can be a symbolic link, which is not followed.
pub fn workspace_root(file: &Path) -> &Path {
    let dir = file.parent().unwrap_or(file);
    dir.ancestors()
        .take(5)
        .find(|a| a.join(".git").symlink_metadata().is_ok())
        .unwrap_or(dir)
}

fn hex(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    #[test]
    fn markdown_extensions() {
        for ok in ["a.md", "a.MD", "a.markdown", "b/c.mkd"] {
            assert!(is_markdown(Path::new(ok)), "{ok}");
        }
        for no in ["a.txt", "md", "a.md.exe", ".md"] {
            assert!(!is_markdown(Path::new(no)), "{no}");
        }
    }

    #[test]
    fn normalize_resolves_dots() {
        assert_eq!(normalize(Path::new("a/./b/../c")), Path::new("a/c"));
    }

    #[test]
    fn percent_decoding() {
        assert_eq!(percent_decode("a%20b%20"), "a b ");
        assert_eq!(percent_decode("caf%C3%A9"), "café");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("%zz"), "%zz");
    }

    #[cfg(unix)]
    #[test]
    fn looking_for_the_repository_follows_no_link() {
        let t = TestDir::new();
        let doc = t.file("repo/docs/a.md", "");
        t.link_far("repo/.git", Path::new("/gone/share"));
        assert_eq!(workspace_root(&doc), t.path().join("repo"));
    }

    #[test]
    fn root_is_the_repository_or_the_folder() {
        let t = TestDir::new();
        let doc = t.file("repo/docs/guide/a.md", "");
        assert_eq!(workspace_root(&doc), doc.parent().unwrap());
        t.file("repo/.git/HEAD", "");
        assert_eq!(workspace_root(&doc), t.path().join("repo"));
    }
}
