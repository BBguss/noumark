//! Walks a folder in a stable order, within a budget.

use std::fs;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;

pub const MD_EXT: [&str; 4] = ["md", "markdown", "mdown", "mkd"];
pub const SKIP_DIRS: [&str; 8] = [
    "node_modules",
    "target",
    "dist",
    "build",
    "vendor",
    "__pycache__",
    "venv",
    "bin",
];

/// Why a walk, search or check ended before it saw everything.
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Stop {
    Cancelled,
    FileLimit,
    TimeLimit,
    MatchLimit,
}

#[derive(Clone, Copy)]
pub struct Limits {
    pub max_files: usize,
    pub max_depth: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_files: 5000,
            max_depth: 8,
        }
    }
}

pub fn is_markdown(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| MD_EXT.contains(&e.to_ascii_lowercase().as_str()))
}

/// Path below `root` with forward slashes.
pub fn rel(root: &Path, p: &Path) -> String {
    p.strip_prefix(root)
        .unwrap_or(p)
        .to_string_lossy()
        .replace('\\', "/")
}

/// Calls `visit` for every file that passes `filter`. Hidden entries, build
/// folders and symbolic links are skipped.
pub fn walk(
    root: &Path,
    limits: Limits,
    cancel: &AtomicBool,
    filter: &dyn Fn(&Path) -> bool,
    visit: &mut dyn FnMut(&Path) -> ControlFlow<Stop>,
) -> Option<Stop> {
    let mut seen = 0;
    match dir(root, 0, &limits, cancel, filter, visit, &mut seen) {
        ControlFlow::Break(stop) => Some(stop),
        ControlFlow::Continue(()) => None,
    }
}

fn dir(
    path: &Path,
    depth: usize,
    limits: &Limits,
    cancel: &AtomicBool,
    filter: &dyn Fn(&Path) -> bool,
    visit: &mut dyn FnMut(&Path) -> ControlFlow<Stop>,
    seen: &mut usize,
) -> ControlFlow<Stop> {
    let Ok(rd) = fs::read_dir(path) else {
        return ControlFlow::Continue(());
    };
    let mut files = Vec::new();
    let mut dirs = Vec::new();
    for e in rd.flatten() {
        if cancel.load(Ordering::Relaxed) {
            return ControlFlow::Break(Stop::Cancelled);
        }
        let name = e.file_name().to_string_lossy().to_lowercase();
        if name.starts_with('.') {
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
        if cancel.load(Ordering::Relaxed) {
            return ControlFlow::Break(Stop::Cancelled);
        }
        if *seen >= limits.max_files {
            return ControlFlow::Break(Stop::FileLimit);
        }
        *seen += 1;
        visit(&p)?;
    }
    if depth < limits.max_depth {
        for (_, p) in dirs {
            dir(&p, depth + 1, limits, cancel, filter, visit, seen)?;
        }
    }
    ControlFlow::Continue(())
}

/// Every Markdown file below `root`.
pub fn markdown_files(root: &Path, cancel: &AtomicBool) -> (Vec<PathBuf>, Option<Stop>) {
    let mut out = Vec::new();
    let stop = walk(root, Limits::default(), cancel, &is_markdown, &mut |p| {
        out.push(p.to_path_buf());
        ControlFlow::Continue(())
    });
    (out, stop)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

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
        let (files, stop) = markdown_files(d.path(), &AtomicBool::new(false));
        let rels: Vec<_> = files.iter().map(|p| rel(d.path(), p)).collect();
        assert_eq!(rels, ["A.md", "b.md", "sub/c.markdown"]);
        assert_eq!(stop, None);
    }

    #[test]
    fn stops_at_the_file_limit_and_on_cancel() {
        let d = TestDir::new();
        for i in 0..5 {
            d.file(&format!("{i}.md"), "x");
        }
        let limits = Limits {
            max_files: 3,
            max_depth: 1,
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
        let (files, stop) = markdown_files(d.path(), &AtomicBool::new(true));
        assert!(files.is_empty());
        assert_eq!(stop, Some(Stop::Cancelled));
    }
}
