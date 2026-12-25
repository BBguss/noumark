//! Walks a folder in a stable order, within a budget.

use std::collections::VecDeque;
use std::fs;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::paths::is_markdown;
use crate::scan::{self, is_hidden, SKIP_DIRS};

/// Why a walk, search or check ended before it saw everything.
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Stop {
    Cancelled,
    FileLimit,
    DepthLimit,
    TimeLimit,
    MatchLimit,
}

/// A document can sit in a home folder or a drive root, so the amount of work
/// is limited, not only the number of files found.
#[derive(Clone, Copy)]
pub struct Limits {
    pub max_files: usize,
    /// Files and folders of any kind.
    pub max_entries: usize,
    pub max_depth: usize,
    /// For the walk with everything `visit` does.
    pub max_time: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        let scan = scan::Limits::default();
        Self {
            max_files: 5000,
            max_entries: scan.entries,
            // The others end the walk; this one is only for safety.
            max_depth: 32,
            max_time: scan.time,
        }
    }
}

/// Path below `root` with forward slashes.
pub fn rel(root: &Path, p: &Path) -> String {
    p.strip_prefix(root)
        .unwrap_or(p)
        .to_string_lossy()
        .replace('\\', "/")
}

/// Calls `visit` for every file that passes `filter`, nearest folders first, so
/// whatever a limit cuts off is the deepest part. Hidden entries, build folders
/// and symbolic links are skipped.
pub fn walk(
    root: &Path,
    limits: Limits,
    cancel: &AtomicBool,
    filter: &dyn Fn(&Path) -> bool,
    visit: &mut dyn FnMut(&Path) -> ControlFlow<Stop>,
) -> Option<Stop> {
    let started = Instant::now();
    let over = || {
        if cancel.load(Ordering::Relaxed) {
            Some(Stop::Cancelled)
        } else {
            (started.elapsed() >= limits.max_time).then_some(Stop::TimeLimit)
        }
    };
    let (mut seen, mut entries) = (0, 0);
    let mut stop = None;
    let mut too_deep = None;
    let mut queue = VecDeque::from([(root.to_path_buf(), 0)]);
    while let Some((path, depth)) = queue.pop_front() {
        let Ok(rd) = fs::read_dir(&path) else {
            continue;
        };
        let mut files = Vec::new();
        let mut dirs = Vec::new();
        for e in rd.flatten() {
            // Checked per entry: one folder alone can hold a huge number of files.
            entries += 1;
            stop = over().or((entries > limits.max_entries).then_some(Stop::FileLimit));
            if stop.is_some() {
                break;
            }
            let name = e.file_name().to_string_lossy().to_lowercase();
            if name.starts_with('.') || is_hidden(&e) {
                continue;
            }
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() {
                if !SKIP_DIRS.contains(&name.as_str()) {
                    dirs.push((name, e.path()));
                }
            } else if ft.is_file() && filter(&e.path()) {
                files.push((name, e.path()));
            }
        }
        files.sort();
        dirs.sort();
        for (_, p) in files {
            let full = (seen >= limits.max_files).then_some(Stop::FileLimit);
            if let Some(stop) = over().or(full) {
                return Some(stop);
            }
            seen += 1;
            if let ControlFlow::Break(stop) = visit(&p) {
                return Some(stop);
            }
        }
        if stop.is_some() {
            return stop;
        }
        if depth < limits.max_depth {
            queue.extend(dirs.into_iter().map(|(_, p)| (p, depth + 1)));
        } else if !dirs.is_empty() {
            too_deep = Some(Stop::DepthLimit);
        }
    }
    too_deep
}

/// Every Markdown file below `root`.
pub fn markdown_files(
    root: &Path,
    limits: Limits,
    cancel: &AtomicBool,
) -> (Vec<PathBuf>, Option<Stop>) {
    let mut out = Vec::new();
    let stop = walk(root, limits, cancel, &is_markdown, &mut |p| {
        out.push(p.to_path_buf());
        ControlFlow::Continue(())
    });
    (out, stop)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    fn found(d: &TestDir, limits: Limits) -> (Vec<String>, Option<Stop>) {
        let (files, stop) = markdown_files(d.path(), limits, &AtomicBool::new(false));
        (files.iter().map(|p| rel(d.path(), p)).collect(), stop)
    }
    fn rels(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn finds_markdown_in_a_stable_order_and_skips_noise() {
        let d = TestDir::new();
        for f in [
            "b.md",
            "A.md",
            "sub/c.markdown",
            "note.txt",
            ".git/x.md",
            "node_modules/y.md",
        ] {
            d.file(f, "x");
        }
        assert_eq!(
            found(&d, Limits::default()),
            (rels(&["A.md", "b.md", "sub/c.markdown"]), None)
        );
    }

    #[test]
    fn stops_at_the_file_limit_and_on_cancel() {
        let d = TestDir::new();
        for i in 0..5 {
            d.file(&format!("{i}.md"), "x");
        }
        let limits = Limits {
            max_files: 3,
            ..Default::default()
        };
        let mut n = 0;
        let mut count = |_: &Path| {
            n += 1;
            ControlFlow::Continue(())
        };
        let go = AtomicBool::new(false);
        assert_eq!(
            walk(d.path(), limits, &go, &is_markdown, &mut count),
            Some(Stop::FileLimit)
        );
        assert_eq!(n, 3);
        let (files, stop) = markdown_files(d.path(), limits, &AtomicBool::new(true));
        assert!(files.is_empty());
        assert_eq!(stop, Some(Stop::Cancelled));
    }

    #[test]
    fn a_limit_cuts_off_the_deepest_files() {
        let d = TestDir::new();
        d.file("a/b/c/deep.md", "");
        d.file("a/near.md", "");
        d.file("z.md", "");
        let limits = Limits {
            max_files: 2,
            ..Default::default()
        };
        let near = rels(&["z.md", "a/near.md"]);
        assert_eq!(found(&d, limits), (near.clone(), Some(Stop::FileLimit)));
        // Folders that are too deep are named as the reason, but the walk goes on.
        d.file("b/also near.md", "");
        let limits = Limits {
            max_depth: 1,
            ..Default::default()
        };
        assert_eq!(
            found(&d, limits),
            (
                [near, rels(&["b/also near.md"])].concat(),
                Some(Stop::DepthLimit)
            )
        );
    }

    #[test]
    fn stops_after_a_number_of_entries_or_a_time_even_without_markdown() {
        let d = TestDir::new();
        d.file("a.md", "");
        for i in 0..50 {
            d.file(&format!("d{i}/x.txt"), "");
        }
        let limits = Limits {
            max_entries: 60,
            ..Default::default()
        };
        assert_eq!(found(&d, limits), (rels(&["a.md"]), Some(Stop::FileLimit)));
        let limits = Limits {
            max_time: Duration::ZERO,
            ..Default::default()
        };
        assert_eq!(found(&d, limits), (vec![], Some(Stop::TimeLimit)));
    }
}
