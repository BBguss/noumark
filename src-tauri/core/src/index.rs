//! Knows which Markdown file links to which: wiki link lookup, backlinks, and
//! the edits needed when a file is renamed or moved.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::SystemTime;

use serde::Serialize;

use crate::document::{self, Document, Outcome};
use crate::fsutil::{decode_text, path_key, relative};
use crate::markdown::{self, encode_dest, locate, split_suffix, target_of, Kind, Link, Target};
use crate::paths::{is_markdown, normalize, percent_decode};
use crate::walk::{self, Stop};

const MAX_BYTES: u64 = 4 * 1024 * 1024;

/// Finds the page a wiki link means by its file name.
#[derive(Default)]
pub struct Pages {
    root: PathBuf,
    by_name: HashMap<String, Vec<PathBuf>>,
}

impl Pages {
    pub fn new<'a>(root: &Path, files: impl IntoIterator<Item = &'a PathBuf>) -> Self {
        let mut by_name: HashMap<String, Vec<PathBuf>> = HashMap::new();
        for f in files {
            by_name.entry(page_name(f)).or_default().push(f.clone());
        }
        for list in by_name.values_mut() {
            // The page closest to the root wins, then alphabetical order.
            list.sort_by_key(|p| (p.components().count(), path_key(p)));
        }
        Self {
            root: root.to_path_buf(),
            by_name,
        }
    }

    /// `name` is the part of `[[name#heading|text]]` before "#".
    pub fn find(&self, from: &Path, name: &str) -> Option<&Path> {
        let name = name.trim().replace('\\', "/");
        let name = name.trim_start_matches('/');
        let list = self.by_name.get(&page_name(Path::new(name)))?;
        if name.contains('/') {
            let want = strip_md(name).to_lowercase();
            let ends = |p: &&PathBuf| {
                let key = strip_md(&walk::rel(&self.root, p)).to_lowercase();
                key == want || key.ends_with(&format!("/{want}"))
            };
            return list.iter().find(ends).map(PathBuf::as_path);
        }
        list.iter()
            .find(|p| p.parent() == from.parent())
            .or(list.first())
            .map(PathBuf::as_path)
    }

    fn is_unique(&self, name: &str) -> bool {
        self.by_name.get(name).map_or(true, |l| l.len() < 2)
    }
}

fn strip_md(name: &str) -> String {
    if is_markdown(Path::new(name)) {
        name[..name.rfind('.').unwrap_or(name.len())].to_string()
    } else {
        name.to_string()
    }
}

fn page_name(p: &Path) -> String {
    strip_md(&p.file_name().unwrap_or_default().to_string_lossy()).to_lowercase()
}

struct Entry {
    modified: Option<SystemTime>,
    len: u64,
    links: Vec<(Link, String)>,
}

/// All links in the Markdown files of a folder. `refresh` only reads files that
/// changed since the last time.
#[derive(Default)]
pub struct LinkIndex {
    root: PathBuf,
    files: BTreeMap<PathBuf, Entry>,
    pages: Pages,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Backlink {
    pub path: String,
    pub rel: String,
    pub line: usize,
    pub kind: Kind,
    /// The source line around the link.
    pub context: String,
    /// What the link shows.
    pub text: String,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileCount {
    pub path: String,
    pub rel: String,
    pub links: usize,
}

fn context(src: &str, starts: &[usize], line: usize) -> String {
    let end = starts.get(line + 1).copied().unwrap_or(src.len());
    src[starts[line]..end].trim().chars().take(240).collect()
}

impl LinkIndex {
    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn pages(&self) -> &Pages {
        &self.pages
    }

    pub fn refresh(&mut self, root: &Path, cancel: &AtomicBool) -> Option<Stop> {
        if self.root != root {
            *self = Self {
                root: root.to_path_buf(),
                ..Default::default()
            };
        }
        let (files, stop) = walk::markdown_files(root, cancel);
        if stop == Some(Stop::Cancelled) {
            return stop;
        }
        let mut old = std::mem::take(&mut self.files);
        for path in files {
            if cancel.load(Ordering::Relaxed) {
                // Keep what was known; the next refresh continues from there.
                self.files.append(&mut old);
                return Some(Stop::Cancelled);
            }
            let Ok(meta) = fs::metadata(&path) else {
                continue;
            };
            let (modified, len) = (meta.modified().ok(), meta.len());
            let entry = match old.remove(&path) {
                Some(e) if e.modified == modified && e.len == len && modified.is_some() => e,
                _ => Entry {
                    modified,
                    len,
                    links: read_links(&path, len),
                },
            };
            self.files.insert(path, entry);
        }
        self.pages = Pages::new(root, self.files.keys());
        stop
    }

    /// Where a link in `from` leads, if it leads to a file.
    pub fn resolve(&self, from: &Path, link: &Link) -> Option<PathBuf> {
        resolve(from, link, &self.root, &self.pages)
    }

    /// Every link in the folder that leads to `target`, except its own.
    pub fn backlinks(&self, target: &Path) -> Vec<Backlink> {
        let key = path_key(target);
        let mut out = Vec::new();
        for (path, entry) in &self.files {
            if path_key(path) == key {
                continue;
            }
            for (link, context) in &entry.links {
                if self
                    .resolve(path, link)
                    .is_some_and(|p| path_key(&p) == key)
                {
                    out.push(Backlink {
                        path: path.to_string_lossy().into_owned(),
                        rel: walk::rel(&self.root, path),
                        line: link.line,
                        kind: link.kind,
                        context: context.clone(),
                        text: link.text.clone(),
                    });
                }
            }
        }
        out
    }

    /// The files that link to `target`, itself included, and how often.
    pub fn linking_files(&self, target: &Path) -> Vec<FileCount> {
        let key = path_key(target);
        self.files
            .iter()
            .filter_map(|(path, entry)| {
                let links = entry
                    .links
                    .iter()
                    .filter(|(l, _)| self.resolve(path, l).is_some_and(|p| path_key(&p) == key))
                    .count();
                (links > 0).then(|| FileCount {
                    path: path.to_string_lossy().into_owned(),
                    rel: walk::rel(&self.root, path),
                    links,
                })
            })
            .collect()
    }

    /// Computes new contents for every file that links to `old`, which is about
    /// to become `new`. Nothing is written, so call it before the rename and
    /// `apply` the result after it.
    pub fn plan_rename(&self, old: &Path, new: &Path) -> RenamePlan {
        let (old, new) = (normalize(old), normalize(new));
        let old_key = path_key(&old);
        let mut paths: Vec<PathBuf> = self
            .linking_files(&old)
            .into_iter()
            .map(|f| PathBuf::from(f.path))
            .collect();
        let moved = old.parent().map(path_key) != new.parent().map(path_key);
        if moved && !paths.iter().any(|p| path_key(p) == old_key) {
            paths.push(old.clone());
        }
        let mut plan = RenamePlan::default();
        for path in paths {
            let is_self = path_key(&path) == old_key;
            let doc = document::read(&path).ok().filter(|d| d.read_only.is_none());
            let Some(doc) = doc else {
                plan.unreadable.push(path);
                continue;
            };
            let after_path = if is_self { &new } else { &path };
            let after = rewrite(&doc.text, |link| {
                let hit = self
                    .resolve(&path, link)
                    .is_some_and(|p| path_key(&p) == old_key);
                if hit {
                    self.retarget(link, after_path, &old, &new)
                } else if is_self && moved {
                    rebased(link, &old, &new)
                } else {
                    None
                }
            });
            if after != doc.text {
                plan.edits.push(FileEdit {
                    path: after_path.clone(),
                    before: doc,
                    after,
                });
            }
        }
        plan
    }

    fn retarget(&self, link: &Link, from: &Path, old: &Path, new: &Path) -> Option<String> {
        if link.kind == Kind::Wiki {
            let (name, suffix) = split_wiki(&link.dest);
            let has_ext = is_markdown(Path::new(name));
            let unique = self.pages.is_unique(&page_name(new));
            let page = if name.contains(['/', '\\']) || !unique {
                walk::rel(&self.root, new)
            } else {
                new.file_name()?.to_string_lossy().into_owned()
            };
            let page = if has_ext { page } else { strip_md(&page) };
            return Some(format!("{page}{suffix}"));
        }
        let (written, suffix) = split_suffix(&link.dest);
        let mut path = if matches!(
            target_of(&link.dest, from),
            Target::File { rooted: true, .. }
        ) {
            format!("/{}", walk::rel(&self.root, new))
        } else {
            dest_from(written, from, new)
        };
        let short = is_markdown(old) && !is_markdown(Path::new(&percent_decode(written)));
        if short && is_markdown(Path::new(&path)) {
            path = strip_md(&path);
        }
        Some(finish_dest(link, &path, suffix))
    }
}

fn read_links(path: &Path, len: u64) -> Vec<(Link, String)> {
    if len > MAX_BYTES {
        return Vec::new();
    }
    let Some(src) = fs::read(path).ok().and_then(|b| decode_text(&b)) else {
        return Vec::new();
    };
    let starts = markdown::line_starts(&src);
    markdown::scan(&src)
        .into_iter()
        .map(|l| {
            let c = context(&src, &starts, l.line);
            (l, c)
        })
        .collect()
}

pub fn split_wiki(dest: &str) -> (&str, &str) {
    dest.split_at(dest.find('#').unwrap_or(dest.len()))
}

pub fn resolve(from: &Path, link: &Link, root: &Path, pages: &Pages) -> Option<PathBuf> {
    if link.kind == Kind::Wiki {
        let (name, _) = split_wiki(&link.dest);
        if name.is_empty() {
            return Some(from.to_path_buf());
        }
        return pages.find(from, name).map(Path::to_path_buf);
    }
    match target_of(&link.dest, from) {
        Target::File { path, rooted, .. } => locate(&path, rooted, &link.dest, Some(root)),
        Target::Anchor(_) | Target::External => None,
    }
}

// ───────── edits ─────────

pub struct FileEdit {
    pub path: PathBuf,
    pub before: Document,
    pub after: String,
}

#[derive(Default)]
pub struct RenamePlan {
    pub edits: Vec<FileEdit>,
    /// Files with links that can't be read or written.
    pub unreadable: Vec<PathBuf>,
}

impl RenamePlan {
    /// Writes the edits. A file that changed since the plan was made is left
    /// alone and reported, together with files that could not be written.
    pub fn apply(&self) -> (Vec<PathBuf>, Vec<PathBuf>) {
        let mut updated = Vec::new();
        let mut failed = self.unreadable.clone();
        for e in &self.edits {
            let base = Some(e.before.stamp.as_str());
            let saved = document::save(&e.path, &e.after, e.before.encoding, base);
            if matches!(saved, Ok(Outcome::Saved { .. })) {
                updated.push(e.path.clone());
            } else {
                failed.push(e.path.clone());
            }
        }
        (updated, failed)
    }
}

/// Replaces the destination of each link for which `f` returns a new one.
fn rewrite(src: &str, f: impl Fn(&Link) -> Option<String>) -> String {
    let mut out = String::with_capacity(src.len());
    let mut at = 0;
    for link in markdown::scan(src) {
        if link.range.start < at {
            continue;
        }
        if let Some(dest) = f(&link) {
            out.push_str(&src[at..link.range.start]);
            out.push_str(&dest);
            at = link.range.end;
        }
    }
    out.push_str(&src[at..]);
    out
}

/// A path to `target` in the style the destination was written in.
fn dest_from(written: &str, from: &Path, target: &Path) -> String {
    let dir = from.parent().unwrap_or(from);
    match relative(dir, target) {
        Some(rel) if written.starts_with("./") && !rel.starts_with("../") => format!("./{rel}"),
        Some(rel) => rel,
        None => target.to_string_lossy().replace('\\', "/"),
    }
}

fn finish_dest(link: &Link, path: &str, suffix: &str) -> String {
    let path = if link.angle && !path.contains(['<', '>']) {
        path.replace('%', "%25")
            .replace('#', "%23")
            .replace('?', "%3F")
    } else {
        encode_dest(path)
    };
    format!("{path}{suffix}")
}

/// The new destination of a relative link in a document that moves.
fn rebased(link: &Link, old_doc: &Path, new_doc: &Path) -> Option<String> {
    if link.kind == Kind::Wiki {
        return None;
    }
    let Target::File { path, rooted, .. } = target_of(&link.dest, old_doc) else {
        return None;
    };
    let (written, suffix) = split_suffix(&link.dest);
    let absolute = Path::new(&percent_decode(written)).is_absolute();
    if rooted || absolute || locate(&path, false, &link.dest, None).is_none() {
        // Links that were already broken keep their text.
        return None;
    }
    let dest = finish_dest(link, &dest_from(written, new_doc, &path), suffix);
    (dest != link.dest).then_some(dest)
}

/// Rewrites relative links so a copy of `old_doc` saved as `new_doc` still
/// points at the same files. `count` tells how many links changed.
pub fn rebase(source: &str, old_doc: &Path, new_doc: &Path) -> (String, usize) {
    let count = std::cell::Cell::new(0);
    let out = rewrite(source, |link| {
        let dest = rebased(link, old_doc, new_doc)?;
        count.set(count.get() + 1);
        Some(dest)
    });
    (out, count.get())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    fn index(d: &TestDir) -> LinkIndex {
        let mut ix = LinkIndex::default();
        assert_eq!(ix.refresh(d.path(), &AtomicBool::new(false)), None);
        ix
    }

    #[test]
    fn wiki_pages_prefer_the_same_folder_then_the_shortest_path() {
        let d = TestDir::new();
        let a = d.file("x/a.md", "");
        let near = d.file("x/Page.md", "");
        let top = d.file("page.md", "");
        let deep = d.file("y/z/Page.md", "");
        let ix = index(&d);
        assert_eq!(ix.pages().find(&a, "PAGE"), Some(near.as_path()));
        assert_eq!(
            ix.pages().find(&deep.with_file_name("b.md"), "page.md"),
            Some(deep.as_path())
        );
        assert_eq!(
            ix.pages().find(&d.path().join("q/b.md"), "page"),
            Some(top.as_path())
        );
        assert_eq!(ix.pages().find(&a, "z/page"), Some(deep.as_path()));
        assert_eq!(ix.pages().find(&a, "missing"), None);
    }

    #[test]
    fn backlinks_cover_every_kind_and_follow_changes() {
        let d = TestDir::new();
        let target = d.file("docs/setup.md", "[me](setup.md)");
        d.file("a.md", "intro\n\nSee [setup](docs/setup.md#x) now.");
        d.file("b.md", "[[setup|here]] and `[[setup]]`");
        d.file("docs/c.md", "[no ext](./setup)");
        d.file("d.md", "[other](docs/c.md) https://x.y/setup.md");
        let mut ix = index(&d);
        let hits: Vec<_> = ix
            .backlinks(&target)
            .into_iter()
            .map(|b| (b.rel, b.line))
            .collect();
        assert_eq!(
            hits,
            [
                ("a.md".into(), 2),
                ("b.md".into(), 0),
                ("docs/c.md".into(), 0)
            ]
        );
        let first = &ix.backlinks(&target)[0];
        assert_eq!(first.context, "See [setup](docs/setup.md#x) now.");
        assert_eq!(first.text, "setup");

        d.file("a.md", "no more links in here, really none");
        fs::remove_file(d.path().join("b.md")).unwrap();
        ix.refresh(d.path(), &AtomicBool::new(false));
        assert_eq!(ix.backlinks(&target).len(), 1);
    }

    #[test]
    fn a_cancelled_refresh_keeps_the_old_index() {
        let d = TestDir::new();
        let t = d.file("t.md", "");
        d.file("a.md", "[t](t.md)");
        let mut ix = index(&d);
        assert_eq!(
            ix.refresh(d.path(), &AtomicBool::new(true)),
            Some(Stop::Cancelled)
        );
        assert_eq!(ix.backlinks(&t).len(), 1);
    }

    #[test]
    fn rename_updates_links_and_nothing_else() {
        let d = TestDir::new();
        let old = d.file("docs/old name.md", "[self](<old name.md#a>)");
        d.file("a.md", "\u{feff}[x](docs/old%20name.md#part \"T\")\r\n`docs/old%20name.md`\r\n[[old name#p|t]] [[docs/old name]]\r\n");
        d.file("docs/b.md", "[x](./old%20name) ![i](i.png)");
        d.file("c.md", "[rooted](/docs/old%20name.md)");
        let ix = index(&d);
        let new = d.path().join("docs/new (1).md");
        assert_eq!(
            ix.linking_files(&old)
                .iter()
                .map(|f| f.links)
                .sum::<usize>(),
            6
        );
        let plan = ix.plan_rename(&old, &new);
        fs::rename(&old, &new).unwrap();
        let (updated, failed) = plan.apply();
        assert_eq!((updated.len(), failed.len()), (4, 0));
        assert_eq!(
            d.read("a.md"),
            "\u{feff}[x](docs/new%20%281%29.md#part \"T\")\r\n`docs/old%20name.md`\r\n[[new (1)#p|t]] [[docs/new (1)]]\r\n"
        );
        assert_eq!(d.read("docs/b.md"), "[x](./new%20%281%29) ![i](i.png)");
        assert_eq!(d.read("c.md"), "[rooted](/docs/new%20%281%29.md)");
        assert_eq!(d.read("docs/new (1).md"), "[self](<new (1).md#a>)");
    }

    #[test]
    fn moving_a_file_also_rebases_its_own_links() {
        let d = TestDir::new();
        d.file("docs/img/i.png", "x");
        d.file("docs/b.md", "");
        let old = d.file(
            "docs/a.md",
            "![i](img/i.png) [b](b.md) [gone](gone.md) [w](https://x.y)",
        );
        d.file("sub/keep.md", "");
        let ix = index(&d);
        let new = d.path().join("sub/a.md");
        let plan = ix.plan_rename(&old, &new);
        fs::rename(&old, &new).unwrap();
        assert_eq!(plan.apply().0.len(), 1);
        assert_eq!(
            d.read("sub/a.md"),
            "![i](../docs/img/i.png) [b](../docs/b.md) [gone](gone.md) [w](https://x.y)"
        );
    }

    #[test]
    fn a_plan_never_overwrites_newer_content() {
        let d = TestDir::new();
        let old = d.file("old.md", "");
        let a = d.file("a.md", "[x](old.md)");
        // Damaged UTF-8: writing it back would lose the damaged part.
        d.file("bad.md", b"[x](old.md) \xc3\xa9 \xff");
        let ix = index(&d);
        let plan = ix.plan_rename(&old, &d.path().join("new.md"));
        d.file("a.md", "[x](old.md) edited meanwhile");
        let (updated, failed) = plan.apply();
        assert!(updated.is_empty());
        assert_eq!(failed.len(), 2);
        assert!(failed.contains(&a));
        assert_eq!(d.read("a.md"), "[x](old.md) edited meanwhile");
    }

    #[test]
    fn a_rename_keeps_the_encoding_of_other_files() {
        let d = TestDir::new();
        let old = d.file("old.md", "");
        let a = d.file("a.md", b"caf\xe9 [x](old.md)\r\n");
        let plan = index(&d).plan_rename(&old, &d.path().join("new.md"));
        assert_eq!(plan.apply().1, Vec::<PathBuf>::new());
        assert_eq!(fs::read(a).unwrap(), b"caf\xe9 [x](new.md)\r\n");
    }

    #[test]
    fn rebase_for_save_as() {
        let d = TestDir::new();
        d.file("docs/i.png", "x");
        let (old, new) = (d.path().join("docs/a.md"), d.path().join("out/deep/a.md"));
        let (out, n) = rebase("![i](i.png) [[Wiki]] [a](#x) [g](gone.md)", &old, &new);
        assert_eq!(
            (out.as_str(), n),
            ("![i](../../docs/i.png) [[Wiki]] [a](#x) [g](gone.md)", 1)
        );
    }
}
