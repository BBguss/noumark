//! Finds the Markdown files of a folder for the sidebar.

use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::paths::is_markdown;

pub(crate) const SKIP_DIRS: [&str; 8] = [
    "node_modules",
    "target",
    "dist",
    "build",
    "vendor",
    "__pycache__",
    "venv",
    "bin",
];

/// A document can sit in a home folder or a drive root, so the amount of work
/// is limited, not only the number of files found.
pub struct Limits {
    pub files: usize,
    pub entries: usize,
    pub depth: usize,
    pub time: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            files: 3000,
            entries: 150_000,
            depth: 6,
            time: Duration::from_secs(5),
        }
    }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    pub path: String,
    /// Relative to the scanned folder, with `/` between the parts.
    pub rel: String,
}

#[derive(Serialize, Debug, Default)]
pub struct Scan {
    pub files: Vec<Entry>,
    /// A limit was reached, so there can be more files than these.
    pub truncated: bool,
    /// Folders below the deepest level were left out.
    pub deeper: bool,
}

/// Lists the Markdown files under `root`, nearest folders first, so whatever a
/// limit cuts off is the deepest part. Returns `None` when `cancelled` says so.
pub fn scan(root: &Path, limits: &Limits, cancelled: impl Fn() -> bool) -> Option<Scan> {
    let started = Instant::now();
    let mut out = Scan::default();
    let mut entries = 0;
    let mut queue = VecDeque::from([(root.to_path_buf(), 0)]);
    while let Some((dir, depth)) = queue.pop_front() {
        if cancelled() {
            return None;
        }
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            entries += 1;
            // Checked per entry: one folder alone can hold a huge number of files.
            if entries % 256 == 0 && cancelled() {
                return None;
            }
            if entries > limits.entries
                || out.files.len() >= limits.files
                || started.elapsed() > limits.time
            {
                out.truncated = true;
                return Some(out);
            }
            let name = e.file_name().to_string_lossy().into_owned();
            let Ok(ft) = e.file_type() else { continue };
            if name.starts_with('.') || is_hidden(&e) {
                continue;
            }
            let p = e.path();
            if ft.is_dir() {
                if SKIP_DIRS.contains(&name.to_ascii_lowercase().as_str()) {
                    continue;
                }
                if depth < limits.depth {
                    queue.push_back((p, depth + 1));
                } else {
                    out.deeper = true;
                }
            } else if is_markdown(&p) {
                out.files.push(entry(root, p));
            }
        }
    }
    Some(out)
}

fn entry(root: &Path, p: PathBuf) -> Entry {
    let rel = p.strip_prefix(root).unwrap_or(&p).to_string_lossy();
    Entry {
        rel: rel.replace('\\', "/"),
        path: p.to_string_lossy().into_owned(),
    }
}

/// Hidden and system entries, such as `AppData` or the recycle bin.
#[cfg(windows)]
pub(crate) fn is_hidden(e: &fs::DirEntry) -> bool {
    use std::os::windows::fs::MetadataExt;
    const HIDDEN: u32 = 0x2;
    const SYSTEM: u32 = 0x4;
    e.metadata()
        .map(|m| m.file_attributes() & (HIDDEN | SYSTEM) != 0)
        .unwrap_or(false)
}

#[cfg(not(windows))]
pub(crate) fn is_hidden(_: &fs::DirEntry) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;
    use std::cell::Cell;

    fn rels(s: &Scan) -> Vec<&str> {
        let mut v: Vec<_> = s.files.iter().map(|f| f.rel.as_str()).collect();
        v.sort();
        v
    }

    #[test]
    fn finds_markdown_and_skips_noise() {
        let t = TestDir::new();
        t.file("a.md", "");
        t.file("docs/b.markdown", "");
        t.file("docs/c.txt", "");
        t.file(".git/d.md", "");
        t.file("node_modules/x/e.md", "");
        let s = scan(t.path(), &Limits::default(), || false).unwrap();
        assert_eq!(rels(&s), ["a.md", "docs/b.markdown"]);
        assert!(!s.truncated);
    }

    #[test]
    fn stops_after_a_number_of_entries_even_without_markdown() {
        let t = TestDir::new();
        for i in 0..50 {
            t.file(&format!("d{i}/x.txt"), "");
        }
        let limits = Limits {
            entries: 20,
            ..Default::default()
        };
        let s = scan(t.path(), &limits, || false).unwrap();
        assert!(s.truncated);
        assert!(s.files.is_empty());
    }

    #[test]
    fn a_limit_cuts_off_the_deepest_files() {
        let t = TestDir::new();
        t.file("a/b/c/deep.md", "");
        t.file("z.md", "");
        t.file("a/near.md", "");
        let limits = Limits {
            files: 2,
            ..Default::default()
        };
        let s = scan(t.path(), &limits, || false).unwrap();
        assert_eq!(rels(&s), ["a/near.md", "z.md"]);
        assert!(s.truncated);
    }

    #[test]
    fn says_when_folders_were_too_deep() {
        let t = TestDir::new();
        t.file("a/b/deep.md", "");
        for (depth, deeper) in [(1, true), (2, false)] {
            let limits = Limits {
                depth,
                ..Default::default()
            };
            let s = scan(t.path(), &limits, || false).unwrap();
            assert_eq!((s.files.len(), s.deeper), (usize::from(!deeper), deeper));
            assert!(!s.truncated);
        }
    }

    #[test]
    fn stops_when_time_is_up() {
        let t = TestDir::new();
        t.file("a.md", "");
        let limits = Limits {
            time: Duration::ZERO,
            ..Default::default()
        };
        assert!(scan(t.path(), &limits, || false).unwrap().truncated);
    }

    #[test]
    fn can_be_cancelled() {
        let t = TestDir::new();
        t.file("a/b/c.md", "");
        let calls = Cell::new(0);
        let cancelled = || {
            calls.set(calls.get() + 1);
            calls.get() > 1
        };
        assert!(scan(t.path(), &Limits::default(), cancelled).is_none());
    }
}
