//! Knows which Markdown file links to which: wiki link lookup, backlinks, and
//! the edits needed when a file is renamed or moved.

use std::cell::Cell;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;

use crate::document::{self, Document, Outcome};
use crate::error;
use crate::fsutil::{decode_text, moved, path_key, relative};
use crate::links::Finder;
use crate::markdown::{self, encode_dest, locate, split_suffix, target_of, Kind, Link, Target};
use crate::paths::{is_markdown, normalize, percent_decode};
use crate::walk::{self, Stop};

const MAX_BYTES: u64 = 4 * 1024 * 1024;

/// Finds the page a wiki link means by its file name.
#[derive(Default)]
pub struct Pages {
    root: PathBuf,
    by_name: HashMap<String, Vec<PathBuf>>,
    complete: bool,
}

impl Pages {
    /// `complete` tells whether `files` are all Markdown files of the folder.
    pub fn new<'a>(
        root: &Path,
        files: impl IntoIterator<Item = &'a PathBuf>,
        complete: bool,
    ) -> Self {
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
            complete,
        }
    }

    /// Whether a page that isn't found doesn't exist.
    pub fn complete(&self) -> bool {
        self.complete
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

/// How much work one refresh may be.
#[derive(Clone, Copy)]
struct Limits {
    walk: walk::Limits,
    read: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            walk: walk::Limits::default(),
            read: Duration::from_secs(10),
        }
    }
}

#[derive(Default)]
struct Entry {
    /// `None` when the file has to be read again.
    modified: Option<SystemTime>,
    len: u64,
    links: Vec<(Link, String)>,
    /// Too large, or refused: what it links to is not known.
    unread: bool,
}

/// All links in the Markdown files of a folder. `refresh` only reads files that
/// changed since the last time.
#[derive(Default)]
pub struct LinkIndex {
    root: PathBuf,
    limits: Limits,
    files: BTreeMap<PathBuf, Entry>,
    pages: Pages,
    disk: Finder,
    stopped: Option<Stop>,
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

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct FileRef {
    pub path: String,
    pub rel: String,
}

/// What a rename means for the links in the folder.
#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Affected {
    pub links: Vec<FileCount>,
    /// False when the folder is so large that some files were not looked at.
    pub complete: bool,
    /// Files that are too large or can't be read. They may have such links too.
    pub unchecked: Vec<FileRef>,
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

    /// Brings the index up to date. After a limit it goes on with what is
    /// there, and the next refresh reads files this one had no time for.
    pub fn refresh(&mut self, root: &Path, cancel: &AtomicBool) -> Option<Stop> {
        if self.root != root {
            *self = Self {
                root: root.to_path_buf(),
                limits: self.limits,
                ..Default::default()
            };
        }
        let (files, stop) = walk::markdown_files(root, self.limits.walk, cancel);
        if stop == Some(Stop::Cancelled) {
            return stop;
        }
        self.stopped = stop;
        self.disk = Finder::new(root);
        let started = Instant::now();
        let mut old = std::mem::take(&mut self.files);
        for path in files {
            if cancel.load(Ordering::Relaxed) {
                // Keep what was known; the next refresh continues from there.
                self.files.append(&mut old);
                return Some(Stop::Cancelled);
            }
            let known = old.remove(&path);
            if started.elapsed() >= self.limits.read {
                self.stopped = self.stopped.or(Some(Stop::TimeLimit));
                self.files.insert(path, known.unwrap_or_default());
                continue;
            }
            let Ok(meta) = fs::metadata(&path) else {
                continue;
            };
            let (modified, len) = (meta.modified().ok(), meta.len());
            let entry = match known {
                Some(e) if e.modified == modified && e.len == len && modified.is_some() => e,
                _ => {
                    let links = read_links(&path, len);
                    Entry {
                        modified: modified.filter(|_| links.is_some() || len > MAX_BYTES),
                        len,
                        unread: links.is_none(),
                        links: links.unwrap_or_default(),
                    }
                }
            };
            self.files.insert(path, entry);
        }
        self.pages = Pages::new(root, self.files.keys(), stop.is_none());
        self.stopped
    }

    /// Whether every link of the folder is known.
    pub fn complete(&self) -> bool {
        self.stopped.is_none() && !self.files.values().any(|e| e.unread)
    }

    /// The page a wiki link in `from` leads to. An error when there is none
    /// that is known, but one could exist.
    pub fn page(&self, from: &Path, dest: &str) -> Result<Option<PathBuf>, String> {
        let found = self.pages.find(from, split_wiki(dest).0);
        if found.is_none() && !self.pages.complete() {
            return Err(error::UNSURE.into());
        }
        Ok(found.map(Path::to_path_buf))
    }

    /// Where a link in `from` leads, if it leads to a file.
    pub fn resolve(&self, from: &Path, link: &Link) -> Option<PathBuf> {
        if link.kind == Kind::Wiki {
            let (name, _) = split_wiki(&link.dest);
            if name.is_empty() {
                return Some(from.to_path_buf());
            }
            return self.pages.find(from, name).map(Path::to_path_buf);
        }
        match target_of(&link.dest, from) {
            Target::File { path, rooted, .. } => {
                locate(&self.disk, &path, rooted, &link.dest, Some(&self.root))
            }
            Target::Anchor(_) | Target::External => None,
        }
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

    /// What the user should know before `old` becomes `new`.
    pub fn affected(&self, old: &Path, new: &Path) -> Affected {
        let own = path_key(old);
        let unread = self.files.iter().filter(|(_, e)| e.unread);
        Affected {
            links: self.links_to_update(old, new),
            complete: self.stopped.is_none(),
            unchecked: unread
                // A file with a new name still finds everything it links to.
                .filter(|(path, _)| path_key(path) != own)
                .map(|(path, _)| FileRef {
                    path: path.to_string_lossy().into_owned(),
                    rel: walk::rel(&self.root, path),
                })
                .collect(),
        }
    }

    /// The files with links that have to change when `old` becomes `new`, and
    /// how many of them. Both can be a file or a folder.
    pub fn links_to_update(&self, old: &Path, new: &Path) -> Vec<FileCount> {
        let rename = Rename::new(self, old, new);
        self.files
            .iter()
            .filter_map(|(path, entry)| {
                let links = entry
                    .links
                    .iter()
                    .filter(|(l, _)| rename.change(path, l).is_some())
                    .count();
                (links > 0).then(|| FileCount {
                    path: path.to_string_lossy().into_owned(),
                    rel: walk::rel(&self.root, path),
                    links,
                })
            })
            .collect()
    }

    /// Computes new contents for every file with links to `old`, which is about
    /// to become `new`. Nothing is written, so call it before the rename and
    /// `apply` the result after it.
    pub fn plan_rename(&self, old: &Path, new: &Path) -> RenamePlan {
        let rename = Rename::new(self, old, new);
        let mut plan = RenamePlan::default();
        for file in self.links_to_update(old, new) {
            let path = PathBuf::from(file.path);
            let doc = document::read(&path).ok().filter(|d| d.read_only.is_none());
            let Some(doc) = doc else {
                plan.failed.push(rename.place(&path));
                continue;
            };
            let stuck = Cell::new(false);
            let after = rewrite(&doc.text, |link| match rename.change(&path, link)? {
                Change::To(dest) => Some(dest),
                Change::Impossible => {
                    stuck.set(true);
                    None
                }
            });
            if stuck.get() {
                plan.failed.push(rename.place(&path));
            }
            if after != doc.text {
                plan.edits.push(FileEdit {
                    path: rename.place(&path),
                    before: doc,
                    after,
                });
            }
        }
        plan
    }
}

/// The index of the folder that is open now, for commands that run at the same
/// time.
#[derive(Default)]
pub struct Current(Mutex<Arc<Folder>>);

/// Requests for one folder wait for each other instead of doing the same work
/// twice. Nobody waits for the work of another folder.
#[derive(Default)]
struct Folder {
    root: PathBuf,
    /// Another folder was opened, so nobody needs this one.
    left: AtomicBool,
    index: Mutex<Walked>,
}

#[derive(Default)]
struct Walked {
    index: LinkIndex,
    /// When the last refresh started.
    at: Option<Instant>,
}

impl Current {
    /// Ends the work on any other folder.
    pub fn open(&self, root: &Path) {
        self.folder(root);
    }

    fn folder(&self, root: &Path) -> Arc<Folder> {
        let mut open = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if open.root != root {
            open.left.store(true, Ordering::Relaxed);
            *open = Arc::new(Folder {
                root: root.to_path_buf(),
                ..Default::default()
            });
        }
        open.clone()
    }

    /// Runs `work` with the index, brought up to date.
    pub fn read<T>(&self, root: &Path, work: impl FnOnce(&LinkIndex) -> T) -> Result<T, String> {
        let asked = Instant::now();
        let folder = self.folder(root);
        let walked = folder.refreshed(asked)?;
        Ok(work(&walked.index))
    }

    /// Like `read`, for work that changes files.
    pub fn change<T>(&self, root: &Path, work: impl FnOnce(&LinkIndex) -> T) -> Result<T, String> {
        let asked = Instant::now();
        let folder = self.folder(root);
        let mut walked = folder.refreshed(asked)?;
        let result = work(&walked.index);
        walked.at = None;
        Ok(result)
    }
}

impl Folder {
    /// The index with everything that was on the disk at the time `asked`.
    fn refreshed(&self, asked: Instant) -> Result<MutexGuard<'_, Walked>, String> {
        let mut walked = self.index.lock().unwrap_or_else(PoisonError::into_inner);
        if !walked.at.is_some_and(|at| at >= asked) {
            let at = Instant::now();
            if walked.index.refresh(&self.root, &self.left) == Some(Stop::Cancelled) {
                return Err(error::FOLDER_CHANGED.into());
            }
            walked.at = Some(at);
        }
        Ok(walked)
    }
}

/// What has to happen to a link so that it still leads to its file.
#[derive(PartialEq)]
enum Change {
    To(String),
    /// No wiki link can name the page now, so the link stays as it is.
    Impossible,
}

/// What a rename or move of a file or folder means for each link.
struct Rename<'a> {
    index: &'a LinkIndex,
    old: PathBuf,
    new: PathBuf,
    /// The pages as they are after the rename.
    pages: Pages,
}

impl<'a> Rename<'a> {
    fn new(index: &'a LinkIndex, old: &Path, new: &Path) -> Self {
        let (old, new) = (normalize(old), normalize(new));
        let place = |p: &PathBuf| moved(p, &old, &new).unwrap_or_else(|| p.clone());
        let files = index.files.keys().map(place).filter(|p| is_markdown(p));
        let files: Vec<PathBuf> = files.collect();
        let pages = Pages::new(&index.root, &files, index.pages.complete());
        Self {
            index,
            old,
            new,
            pages,
        }
    }

    /// Where a file is after the rename.
    fn place(&self, path: &Path) -> PathBuf {
        moved(path, &self.old, &self.new).unwrap_or_else(|| path.to_path_buf())
    }

    /// Whether two paths are the same file. When only upper and lower case
    /// changes, links should follow that too: other systems tell them apart.
    fn same(&self, a: &Path, b: &Path) -> bool {
        if path_key(&self.old) == path_key(&self.new) {
            a == b
        } else {
            path_key(a) == path_key(b)
        }
    }

    /// The change for a link in `doc`, a path from before the rename. `None`
    /// when the link still leads to its file, or was broken already.
    fn change(&self, doc: &Path, link: &Link) -> Option<Change> {
        let target = self.index.resolve(doc, link)?;
        let (from, to) = (self.place(doc), self.place(&target));
        let change = if link.kind == Kind::Wiki {
            self.wiki_change(link, &from, &target, &to)?
        } else {
            Change::To(self.path_dest(link, &from, &target, &to)?)
        };
        (change != Change::To(link.dest.clone())).then_some(change)
    }

    fn wiki_change(&self, link: &Link, from: &Path, target: &Path, to: &Path) -> Option<Change> {
        let (name, suffix) = split_wiki(&link.dest);
        if to == target || name.is_empty() {
            return None;
        }
        let finds = |name: &str| {
            self.pages
                .find(from, name)
                .is_some_and(|p| self.same(p, to))
        };
        let renamed = path_key(target) == path_key(&self.old);
        if !renamed && finds(name) {
            return None;
        }
        let mut pages = [
            to.file_name()?.to_string_lossy().into_owned(),
            walk::rel(&self.index.root, to),
        ];
        if name.contains(['/', '\\']) {
            pages.reverse();
        }
        let has_ext = is_markdown(Path::new(name));
        let pages = pages.map(|p| if has_ext { p } else { strip_md(&p) });
        let page = pages.into_iter().find(|p| is_wiki_name(p) && finds(p));
        Some(page.map_or(Change::Impossible, |p| Change::To(format!("{p}{suffix}"))))
    }

    fn path_dest(&self, link: &Link, from: &Path, target: &Path, to: &Path) -> Option<String> {
        let Target::File { path, rooted, .. } = target_of(&link.dest, from) else {
            return None;
        };
        let with_md = || PathBuf::from(format!("{}.md", path.to_string_lossy()));
        let still_right = if rooted {
            to == target
        } else {
            self.same(&path, to) || self.same(&with_md(), to)
        };
        if still_right {
            return None;
        }
        let (written, suffix) = split_suffix(&link.dest);
        let mut path = if rooted {
            format!("/{}", walk::rel(&self.index.root, to))
        } else {
            dest_from(written, from, to)
        };
        let short = is_markdown(target) && !is_markdown(Path::new(&percent_decode(written)));
        if short && is_markdown(Path::new(&path)) {
            path = strip_md(&path);
        }
        if written.ends_with('/') {
            path.push('/');
        }
        Some(finish_dest(link, &path, suffix))
    }
}

/// `None` when the file is too large or can't be read.
fn read_links(path: &Path, len: u64) -> Option<Vec<(Link, String)>> {
    if len > MAX_BYTES {
        return None;
    }
    let Some(src) = decode_text(&fs::read(path).ok()?) else {
        return Some(Vec::new());
    };
    let starts = markdown::line_starts(&src);
    let links = markdown::scan(&src).into_iter().map(|l| {
        let c = context(&src, &starts, l.line);
        (l, c)
    });
    Some(links.collect())
}

/// Whether a wiki link can name this page: "#", "|" and brackets have a meaning
/// of their own there.
fn is_wiki_name(page: &str) -> bool {
    let links = markdown::scan(&format!("[[{page}]]"));
    matches!(&links[..], [l] if l.kind == Kind::Wiki && split_wiki(&l.dest) == (page, ""))
}

pub fn split_wiki(dest: &str) -> (&str, &str) {
    dest.split_at(dest.find('#').unwrap_or(dest.len()))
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
    /// Files that can't be changed, or with links that can't be.
    pub failed: Vec<PathBuf>,
}

impl RenamePlan {
    /// Writes the edits. A file that changed since the plan was made is left
    /// alone and reported, together with files that could not be written.
    /// `copies` is explained at [`document::save`].
    pub fn apply(&self, copies: &Path) -> (Vec<PathBuf>, Vec<PathBuf>) {
        let mut updated = Vec::new();
        let mut failed = self.failed.clone();
        for e in &self.edits {
            let base = Some(e.before.stamp.as_str());
            let saved = document::save(&e.path, &e.after, e.before.encoding, base, copies);
            if matches!(saved, Ok(Outcome::Saved { .. })) {
                updated.push(e.path.clone());
                continue;
            }
            if !failed.contains(&e.path) {
                failed.push(e.path.clone());
            }
            // A copy with other links is of no use while the file is as it was.
            let intact = || document::read(&e.path).is_ok_and(|d| d.stamp == e.before.stamp);
            if let Some(copy) = saved.as_ref().err().and_then(error::copy_of) {
                if intact() {
                    let _ = fs::remove_file(copy);
                }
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
fn rebased(disk: &Finder, link: &Link, old_doc: &Path, new_doc: &Path) -> Option<String> {
    if link.kind == Kind::Wiki {
        return None;
    }
    let Target::File { path, rooted, .. } = target_of(&link.dest, old_doc) else {
        return None;
    };
    let (written, suffix) = split_suffix(&link.dest);
    let absolute = Path::new(&percent_decode(written)).is_absolute();
    if rooted || absolute || locate(disk, &path, false, &link.dest, None).is_none() {
        // Links that were already broken keep their text.
        return None;
    }
    let dest = finish_dest(link, &dest_from(written, new_doc, &path), suffix);
    (dest != link.dest).then_some(dest)
}

/// Rewrites relative links so a copy of `old_doc` saved as `new_doc` still
/// points at the same files. `count` tells how many links changed.
pub fn rebase(source: &str, old_doc: &Path, new_doc: &Path) -> (String, usize) {
    let count = Cell::new(0);
    let disk = Finder::new(old_doc);
    let out = rewrite(source, |link| {
        let dest = rebased(&disk, link, old_doc, new_doc)?;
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
    fn an_index_with_missing_files_says_so() {
        let d = TestDir::new();
        let old = d.file("old.md", "");
        d.file("a.md", "[x](old.md)");
        d.file("sub/far.md", "[x](../old.md)");
        let new = d.path().join("new.md");
        let ix = index(&d);
        assert!(ix.complete() && ix.affected(&old, &new).complete);
        assert_eq!(ix.page(&old, "gone#x"), Ok(None));

        let mut ix = LinkIndex::default();
        ix.limits.walk.max_files = 2;
        let go = AtomicBool::new(false);
        assert_eq!(ix.refresh(d.path(), &go), Some(Stop::FileLimit));
        let affected = ix.affected(&old, &new);
        assert_eq!((affected.links.len(), affected.complete), (1, false));
        assert!(!ix.complete());
        assert_eq!(ix.page(&old, "a#x"), Ok(Some(d.path().join("a.md"))));
        assert_eq!(ix.page(&old, "far"), Err(error::UNSURE.into()));

        // No time to read: the pages are known, the links come next time.
        let mut ix = LinkIndex::default();
        ix.limits.read = Duration::ZERO;
        assert_eq!(ix.refresh(d.path(), &go), Some(Stop::TimeLimit));
        assert!(!ix.affected(&old, &new).complete);
        assert_eq!(ix.page(&old, "gone"), Ok(None));
        ix.limits = Limits::default();
        assert_eq!(ix.refresh(d.path(), &go), None);
        assert_eq!(ix.affected(&old, &new).links.len(), 2);
    }

    #[test]
    fn files_that_are_too_large_are_named_before_a_rename() {
        let d = TestDir::new();
        let old = d.file("old.md", "");
        let big = "x".repeat(MAX_BYTES as usize + 1);
        let path = d.file("sub/big.md", format!("[x](../old.md)\n{big}"));
        d.file("binary.md", b"\0\x01");
        let mut ix = index(&d);
        assert!(!ix.complete());
        let affected = ix.affected(&old, &d.path().join("new.md"));
        assert_eq!((affected.links.len(), affected.complete), (0, true));
        assert_eq!(affected.unchecked.len(), 1);
        assert_eq!(affected.unchecked[0].rel, "sub/big.md");
        let same = ix.affected(&path, &d.path().join("sub/other.md"));
        assert_eq!(same.unchecked, []);

        d.file("sub/big.md", "[x](../old.md)");
        assert_eq!(ix.refresh(d.path(), &AtomicBool::new(false)), None);
        assert!(ix.complete());
        assert_eq!(ix.backlinks(&old).len(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_file_that_cannot_be_read_is_tried_again() {
        use std::os::unix::fs::PermissionsExt;
        let d = TestDir::new();
        let old = d.file("old.md", "");
        let a = d.file("a.md", "[x](old.md)");
        let mode = |mode| fs::set_permissions(&a, fs::Permissions::from_mode(mode)).unwrap();
        mode(0);
        if fs::read(&a).is_ok() {
            return; // this user may read any file
        }
        let mut ix = index(&d);
        let affected = ix.affected(&old, &d.path().join("new.md"));
        assert_eq!(affected.unchecked[0].rel, "a.md");
        mode(0o644);
        ix.refresh(d.path(), &AtomicBool::new(false));
        assert_eq!(ix.backlinks(&old).len(), 1);
    }

    #[test]
    fn work_on_a_folder_that_was_left_ends_and_holds_up_nobody() {
        let (a, b) = (TestDir::new(), TestDir::new());
        a.file("a.md", "");
        b.file("b.md", "");
        let current = Current::default();
        let root = |ix: &LinkIndex| ix.root().to_path_buf();
        // B is opened while a command still works with A.
        let inner = current.read(a.path(), |_| current.read(b.path(), root));
        assert_eq!(inner, Ok(Ok(b.path().to_path_buf())));

        let left = current.folder(a.path());
        assert!(!left.left.load(Ordering::Relaxed));
        current.open(a.path());
        assert!(left.refreshed(Instant::now()).is_ok());
        current.open(b.path());
        let ended = left.refreshed(Instant::now()).err();
        assert_eq!(ended.as_deref(), Some(error::FOLDER_CHANGED));
        assert_eq!(current.read(a.path(), root), Ok(a.path().to_path_buf()));
    }

    #[test]
    fn requests_that_waited_share_a_walk_unless_files_were_changed() {
        let d = TestDir::new();
        d.file("a.md", "");
        let current = Current::default();
        let files = |ix: &LinkIndex| ix.files.len();
        let folder = current.folder(d.path());
        let asked = Instant::now();
        assert_eq!(current.read(d.path(), files), Ok(1));
        d.file("b.md", "");
        assert_eq!(folder.refreshed(asked).unwrap().index.files.len(), 1);
        assert_eq!(current.read(d.path(), files), Ok(2));
        let asked = Instant::now();
        assert_eq!(current.change(d.path(), files), Ok(2));
        d.file("c.md", "");
        assert_eq!(folder.refreshed(asked).unwrap().index.files.len(), 3);
    }

    #[cfg(unix)]
    #[test]
    fn a_symbolic_link_to_another_computer_is_not_looked_up() {
        let d = TestDir::new();
        let a = d.file("a.md", "[x](far/x.md)");
        std::os::unix::fs::symlink("//evil/share", d.path().join("far")).unwrap();
        let ix = index(&d);
        let (link, _) = &ix.files[&a].links[0];
        assert_eq!(ix.resolve(&a, link), None);
        assert_eq!(ix.disk.real(&d.path().join("far/x.md")), None);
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
            ix.links_to_update(&old, &new)
                .iter()
                .map(|f| f.links)
                .sum::<usize>(),
            6
        );
        let plan = ix.plan_rename(&old, &new);
        fs::rename(&old, &new).unwrap();
        let (updated, failed) = plan.apply(&d.path().join("copies"));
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
        assert_eq!(plan.apply(&d.path().join("copies")).0.len(), 1);
        assert_eq!(
            d.read("sub/a.md"),
            "![i](../docs/img/i.png) [b](../docs/b.md) [gone](gone.md) [w](https://x.y)"
        );
    }

    #[test]
    fn renaming_a_folder_updates_only_links_that_would_break() {
        let d = TestDir::new();
        d.file("docs/img/i.png", "x");
        let inner = "![i](img/i.png) [b](sub/b.md) [up](../a.md) [round](../docs/sub/b.md)";
        d.file("docs/a.md", inner);
        d.file(
            "docs/sub/b.md",
            "[root](/docs/a.md) [a](../a.md) [[docs/a]]",
        );
        d.file(
            "a.md",
            "[a](./docs/a#x) ![i](<docs/img/i.png>) [dir](docs/) [[b]] [[sub/b]] [[docs/sub/b|t]]",
        );
        d.file("docs2/c.md", "[c](c.md) [gone](../docs/gone.md)");
        let ix = index(&d);
        let (old, new) = (d.path().join("docs"), d.path().join("my notes"));
        let counts: Vec<_> = ix
            .links_to_update(&old, &new)
            .into_iter()
            .map(|f| (f.rel, f.links))
            .collect();
        assert_eq!(
            counts,
            [
                ("a.md".into(), 4),
                ("docs/a.md".into(), 1),
                ("docs/sub/b.md".into(), 2)
            ]
        );
        let plan = ix.plan_rename(&old, &new);
        fs::rename(&old, &new).unwrap();
        let (updated, failed) = plan.apply(&d.path().join("copies"));
        assert_eq!((updated.len(), failed.len()), (3, 0));
        assert_eq!(
            d.read("a.md"),
            "[a](./my%20notes/a#x) ![i](<my notes/img/i.png>) [dir](my%20notes/) [[b]] [[sub/b]] [[my notes/sub/b|t]]"
        );
        assert_eq!(
            d.read("my notes/a.md"),
            "![i](img/i.png) [b](sub/b.md) [up](../a.md) [round](sub/b.md)"
        );
        assert_eq!(
            d.read("my notes/sub/b.md"),
            "[root](/my%20notes/a.md) [a](../a.md) [[my notes/a]]"
        );
        assert_eq!(d.read("docs2/c.md"), "[c](c.md) [gone](../docs/gone.md)");
        // Nothing left to do afterwards.
        assert_eq!(index(&d).links_to_update(&old, &new), []);
    }

    #[test]
    fn a_page_name_that_would_mean_another_page_gets_its_folder() {
        let d = TestDir::new();
        d.file("a/Page.md", "");
        d.file("b/Page.md", "");
        d.file("x.md", "[[Page]] [[b/Page]]");
        let plan = index(&d).plan_rename(&d.path().join("a"), &d.path().join("c"));
        assert_eq!(plan.edits[0].after, "[[c/Page]] [[b/Page]]");
    }

    /// Renames and returns the files that were updated and those that failed.
    fn renamed(d: &TestDir, old: &Path, new: &str) -> (Vec<String>, Vec<String>) {
        let ix = index(d);
        let new = old.with_file_name(new);
        let counted: Vec<_> = ix.links_to_update(old, &new).into_iter().collect();
        let plan = ix.plan_rename(old, &new);
        fs::rename(old, &new).unwrap();
        let (updated, failed) = plan.apply(&d.path().join("copies"));
        let rels = |l: Vec<PathBuf>| l.iter().map(|p| walk::rel(d.path(), p)).collect();
        let (updated, failed): (Vec<String>, Vec<String>) = (rels(updated), rels(failed));
        for f in counted {
            assert!(updated.contains(&f.rel) || failed.contains(&f.rel));
        }
        (updated, failed)
    }

    #[test]
    fn a_wiki_link_that_cannot_name_the_new_page_stays_and_is_reported() {
        for new in ["C# Notes.md", "Plan [draft].md", "^a.md", "a.txt"] {
            let d = TestDir::new();
            let old = d.file("Notes.md", "");
            d.file("a.md", "[[Notes]] [n](Notes.md) [[Notes#Part|t]]");
            d.file("b.md", "[[Notes|n]]");
            d.file("C.md", "");
            let (updated, failed) = renamed(&d, &old, new);
            assert_eq!(
                (updated, failed),
                (vec!["a.md".into()], vec!["a.md".into(), "b.md".into()]),
                "{new}"
            );
            assert!(d.read("a.md").starts_with("[[Notes]] [n]("), "{new}");
            assert!(d.read("a.md").ends_with(") [[Notes#Part|t]]"), "{new}");
            assert_eq!(d.read("b.md"), "[[Notes|n]]");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_wiki_link_cannot_name_a_page_with_a_pipe() {
        let d = TestDir::new();
        let old = d.file("Notes.md", "");
        d.file("b.md", "[[Notes]]");
        assert_eq!(renamed(&d, &old, "a|b.md"), (vec![], vec!["b.md".into()]));
        assert_eq!(d.read("b.md"), "[[Notes]]");
    }

    #[test]
    fn the_short_name_of_a_page_avoids_a_folder_that_cannot_be_written() {
        let d = TestDir::new();
        d.file("docs/Page.md", "");
        d.file("a.md", "[[docs/Page#x]] [[Page]]");
        let (updated, failed) = renamed(&d, &d.path().join("docs"), "C# docs");
        assert_eq!((updated.len(), failed.len()), (1, 0));
        assert_eq!(d.read("a.md"), "[[Page#x]] [[Page]]");
        // Another page has the same name, so the folder is needed.
        d.file("Page.md", "");
        d.file("a.md", "[[C# docs/Page]]");
        d.file("b/Page.md", "");
        d.file("b/a.md", "[[Page]]");
        assert_eq!(renamed(&d, &d.path().join("b"), "[b]").1, [""; 0]);
        assert_eq!(d.read("[b]/a.md"), "[[Page]]");
        d.file("b.md", "[[c/Page]]");
        d.file("c/Page.md", "");
        assert_eq!(renamed(&d, &d.path().join("c"), "#c").1, ["b.md"]);
        assert_eq!(d.read("b.md"), "[[c/Page]]");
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
        let (updated, failed) = plan.apply(&d.path().join("copies"));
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
        assert_eq!(
            plan.apply(&d.path().join("copies")).1,
            Vec::<PathBuf>::new()
        );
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
