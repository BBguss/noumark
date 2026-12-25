//! Finds links and images that lead nowhere. Only local targets are checked:
//! nothing is requested over the network.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;

use crate::fsutil::decode_text;
use crate::index::{split_wiki, Pages};
use crate::links::Finder;
use crate::markdown::{self, fold_anchor, locate, target_of, Kind, Link, Target};
use crate::paths::is_markdown;
use crate::walk::{self, Stop};

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    EmptyLink,
    MissingFile,
    MissingImage,
    MissingHeading,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    pub reason: Reason,
    pub kind: Kind,
    pub dest: String,
    pub text: String,
    /// Zero-based line, and column and length in UTF-16 units, as a text area
    /// counts them.
    pub line: usize,
    pub column: usize,
    pub length: usize,
}

#[derive(Serialize, Debug, Default, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub problems: Vec<Problem>,
    pub checked: usize,
    /// Web links and other targets that are not checked.
    pub external: usize,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileReport {
    pub path: String,
    pub rel: String,
    #[serde(flatten)]
    pub report: Report,
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub files: usize,
    pub checked: usize,
    pub external: usize,
    pub problems: usize,
    pub stopped: Option<Stop>,
}

pub struct Checker<'a> {
    root: &'a Path,
    pages: &'a Pages,
    anchors: HashMap<PathBuf, HashSet<String>>,
    disk: Finder,
}

impl<'a> Checker<'a> {
    pub fn new(root: &'a Path, pages: &'a Pages) -> Self {
        Self {
            root,
            pages,
            anchors: HashMap::new(),
            disk: Finder::new(root),
        }
    }

    /// Checks one document. `source` can be newer than the file on disk.
    pub fn check(&mut self, path: &Path, source: &str) -> Report {
        let starts = markdown::line_starts(source);
        let own = markdown::anchors(source);
        let mut report = Report::default();
        for link in markdown::scan(source) {
            let reason = match self.verdict(path, &link, &own) {
                Verdict::Unchecked => {
                    report.external += 1;
                    continue;
                }
                Verdict::Fine => {
                    report.checked += 1;
                    continue;
                }
                Verdict::Broken(r) => r,
            };
            report.checked += 1;
            let line_start = starts[link.line];
            report.problems.push(Problem {
                reason,
                kind: link.kind,
                column: source[line_start..link.range.start].encode_utf16().count(),
                length: link.dest.encode_utf16().count(),
                line: link.line,
                dest: link.dest,
                text: link.text,
            });
        }
        report
    }

    fn verdict(&mut self, path: &Path, link: &Link, own: &HashSet<String>) -> Verdict {
        let missing = if link.image {
            Reason::MissingImage
        } else {
            Reason::MissingFile
        };
        let (file, anchor) = if link.kind == Kind::Wiki {
            let (name, anchor) = split_wiki(&link.dest);
            let anchor = anchor.trim_start_matches('#').to_string();
            if name.is_empty() {
                (None, anchor)
            } else {
                match self.pages.find(path, name) {
                    Some(p) => (Some(p.to_path_buf()), anchor),
                    None if self.pages.complete() => return Verdict::Broken(missing),
                    // It can be in a part of the folder that wasn't looked at.
                    None => return Verdict::Unchecked,
                }
            }
        } else {
            match target_of(&link.dest, path) {
                Target::External => return Verdict::Unchecked,
                Target::Anchor(a) if a.is_empty() && link.dest.is_empty() => {
                    return Verdict::Broken(Reason::EmptyLink)
                }
                Target::Anchor(a) => (None, a),
                Target::File {
                    path: p,
                    anchor,
                    rooted,
                } => match locate(&self.disk, &p, rooted, &link.dest, Some(self.root)) {
                    Some(p) => (Some(p), anchor.unwrap_or_default()),
                    None if self.disk.real(&p).is_none() => return Verdict::Unchecked,
                    None => return Verdict::Broken(missing),
                },
            }
        };
        let anchor = fold_anchor(&anchor);
        if anchor.is_empty() || anchor == "top" {
            return Verdict::Fine;
        }
        let found = match file {
            None => own.contains(&anchor),
            Some(p) if !is_markdown(&p) => true,
            Some(p) => self.anchors_of(&p).contains(&anchor),
        };
        if found {
            Verdict::Fine
        } else {
            Verdict::Broken(Reason::MissingHeading)
        }
    }

    fn anchors_of(&mut self, path: &Path) -> &HashSet<String> {
        self.anchors.entry(path.to_path_buf()).or_insert_with(|| {
            fs::read(path)
                .ok()
                .and_then(|b| decode_text(&b))
                .map(|s| markdown::anchors(&s))
                .unwrap_or_default()
        })
    }
}

enum Verdict {
    Unchecked,
    Fine,
    Broken(Reason),
}

/// Checks every Markdown file below `root` and reports the files with problems.
pub fn check_folder(
    root: &Path,
    cancel: &AtomicBool,
    on_file: &mut dyn FnMut(FileReport),
) -> Summary {
    let (files, mut stopped) = walk::markdown_files(root, Default::default(), cancel);
    let pages = Pages::new(root, &files, stopped.is_none());
    let mut checker = Checker::new(root, &pages);
    let mut sum = Summary::default();
    for path in &files {
        if cancel.load(Ordering::Relaxed) {
            stopped = Some(Stop::Cancelled);
            break;
        }
        let Some(source) = fs::read(path).ok().and_then(|b| decode_text(&b)) else {
            continue;
        };
        let report = checker.check(path, &source);
        sum.files += 1;
        sum.checked += report.checked;
        sum.external += report.external;
        sum.problems += report.problems.len();
        if !report.problems.is_empty() {
            on_file(FileReport {
                path: path.to_string_lossy().into_owned(),
                rel: walk::rel(root, path),
                report,
            });
        }
    }
    sum.stopped = stopped;
    sum
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    fn check(d: &TestDir, rel: &str, src: &str) -> Vec<(Reason, String)> {
        let go = AtomicBool::new(false);
        let (files, _) = walk::markdown_files(d.path(), Default::default(), &go);
        let pages = Pages::new(d.path(), &files, true);
        let mut c = Checker::new(d.path(), &pages);
        let r = c.check(&d.path().join(rel), src);
        r.problems.into_iter().map(|p| (p.reason, p.dest)).collect()
    }

    #[test]
    fn good_links_pass() {
        let d = TestDir::new();
        d.file("docs/b.md", "# Part One\n");
        d.file("img/x y.png", "");
        let src = "# Top\n[a](b.md) [b](b#part-one) [c](#top) [d](../img/x%20y.png) ![e](<../img/x y.png>)\n\
                   [f](/docs/b.md) [g](https://x.y) [[b#Part One]] [[#Top]] [h](.) [i](mailto:a@b.c)";
        assert_eq!(check(&d, "docs/a.md", src), []);
    }

    #[test]
    fn broken_links_are_named() {
        let d = TestDir::new();
        d.file("b.md", "# Part");
        let src =
            "[a](gone.md) ![b](gone.png) [c](b.md#nope) [d](#nope) [[Gone]] [e]() `[x](gone.md)`";
        let want = [
            (Reason::MissingFile, "gone.md"),
            (Reason::MissingImage, "gone.png"),
            (Reason::MissingHeading, "b.md#nope"),
            (Reason::MissingHeading, "#nope"),
            (Reason::MissingFile, "Gone"),
            (Reason::EmptyLink, ""),
        ];
        assert_eq!(
            check(&d, "a.md", src),
            want.map(|(r, s)| (r, s.to_string()))
        );
    }

    #[test]
    fn a_page_is_not_missing_when_not_every_file_is_known() {
        let d = TestDir::new();
        let path = d.path().join("a.md");
        let report = |complete| {
            let pages = Pages::new(d.path(), &[], complete);
            Checker::new(d.path(), &pages).check(&path, "[[Page]] [a](no.md)")
        };
        assert_eq!((report(true).problems.len(), report(true).external), (2, 0));
        assert_eq!(report(false).problems[0].dest, "no.md");
        assert_eq!(
            (report(false).problems.len(), report(false).external),
            (1, 1)
        );
    }

    #[cfg(unix)]
    #[test]
    fn what_is_on_another_computer_is_not_checked() {
        let d = TestDir::new();
        std::os::unix::fs::symlink("//evil/share", d.path().join("far")).unwrap();
        let pages = Pages::default();
        let r = Checker::new(d.path(), &pages).check(
            &d.path().join("a.md"),
            "[a](far/a.md) ![b](far/b.png) [c](no.md)",
        );
        assert_eq!((r.problems.len(), r.external), (1, 2));
    }

    #[test]
    fn positions_count_utf16_units() {
        let d = TestDir::new();
        let pages = Pages::default();
        let r = Checker::new(d.path(), &pages)
            .check(&d.path().join("a.md"), "x\n\u{1f600}\u{e9} [a](no.md)");
        let p = &r.problems[0];
        assert_eq!((p.line, p.column, p.length), (1, 8, 5));
    }

    #[test]
    fn folder_check_reports_files_with_problems() {
        let d = TestDir::new();
        d.file("a.md", "[b](b.md) [w](https://x.y)");
        d.file("b.md", "[no](no.md)");
        let mut seen = Vec::new();
        let sum = check_folder(d.path(), &AtomicBool::new(false), &mut |f| seen.push(f.rel));
        assert_eq!(seen, ["b.md"]);
        assert_eq!(
            (sum.files, sum.checked, sum.external, sum.problems),
            (2, 2, 1, 1)
        );
        assert_eq!(sum.stopped, None);
        let sum = check_folder(d.path(), &AtomicBool::new(true), &mut |_| {
            panic!("cancelled")
        });
        assert_eq!(sum.stopped, Some(Stop::Cancelled));
    }
}
