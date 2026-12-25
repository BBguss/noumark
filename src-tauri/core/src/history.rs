//! Local version history: a copy of a document each time it is saved, in the
//! app data folder, limited by age, number and size.
//!
//! Layout: `history/<hash of the path>/` holds `doc.json` (the path) and one
//! `<time in ms>-<kind>.md` per version. The names carry all the metadata, so
//! there is no index that could get out of step with the files.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};

use crate::error::{self, from_io};
use crate::fsutil::{moved, path_key, write_atomic};

/// The limits the user can change.
#[derive(Deserialize, Clone, Copy, Debug)]
pub struct Keep {
    /// Versions of each document. 0: store no new ones.
    pub versions: usize,
    pub days: u64,
}

impl Default for Keep {
    fn default() -> Self {
        Self {
            versions: 50,
            days: 30,
        }
    }
}

/// The limits that are fixed.
#[derive(Clone, Copy, Debug)]
pub struct Policy {
    pub max_doc_bytes: u64,
    pub max_total_bytes: u64,
    /// Larger documents get no history.
    pub max_version_bytes: u64,
    /// Automatic saves closer together than this become one version.
    pub merge_ms: u64,
}

const DAY: u64 = 24 * 60 * 60 * 1000;
const MB: u64 = 1024 * 1024;

impl Default for Policy {
    fn default() -> Self {
        Self {
            max_doc_bytes: 20 * MB,
            max_total_bytes: 200 * MB,
            max_version_bytes: 5 * MB,
            merge_ms: 2 * 60 * 1000,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// The document as it was before Noumark changed it.
    Original,
    /// An automatic save. A later one can replace it within `merge_ms`.
    Auto,
    /// Kept as its own version: Ctrl+S, before a restore, before a rename.
    Manual,
}

impl Kind {
    fn letter(self) -> char {
        match self {
            Kind::Original => 'o',
            Kind::Auto => 'a',
            Kind::Manual => 'm',
        }
    }

    fn from_letter(s: &str) -> Option<Self> {
        match s {
            "o" => Some(Kind::Original),
            "a" => Some(Kind::Auto),
            "m" => Some(Kind::Manual),
            _ => None,
        }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub id: String,
    pub time: u64,
    pub kind: Kind,
    pub size: u64,
}

/// What became of a text that was offered to the history.
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Fate {
    /// It is in the history, from now or from before.
    Kept,
    /// The history is switched off.
    Off,
    TooLarge,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
pub struct Saved {
    pub text: Fate,
    /// The text from before the save. `None` when there was none.
    pub before: Option<Fate>,
}

#[derive(Serialize, Deserialize)]
struct Doc {
    v: u32,
    path: String,
}

pub struct History {
    dir: PathBuf,
    policy: Policy,
    keep: Mutex<Keep>,
}

/// FNV-1a: stable across versions of the app, unlike the hasher in std.
fn hash(s: &str) -> u64 {
    s.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

fn parse(name: &str) -> Option<(u64, Kind)> {
    let (time, kind) = name.strip_suffix(".md")?.split_once('-')?;
    Some((time.parse().ok()?, Kind::from_letter(kind)?))
}

impl History {
    pub fn new(app_data: &Path, policy: Policy) -> Self {
        Self {
            dir: app_data.join("history"),
            policy,
            keep: Mutex::default(),
        }
    }

    /// Follows the settings. Switching the history off keeps the versions there
    /// are until they are too old.
    pub fn set_keep(&self, keep: Keep) {
        *self.keep.lock().unwrap_or_else(PoisonError::into_inner) = keep;
    }

    fn keep(&self) -> Keep {
        *self.keep.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The most versions of one document.
    fn most(&self) -> usize {
        match self.keep().versions {
            0 => usize::MAX,
            n => n,
        }
    }

    fn is_old(&self, v: &Version, now: u64) -> bool {
        now.saturating_sub(v.time) > self.keep().days.max(1).saturating_mul(DAY)
    }

    /// The folders of all documents.
    fn dirs(&self) -> impl Iterator<Item = PathBuf> {
        let entries = fs::read_dir(&self.dir).into_iter().flatten().flatten();
        entries.map(|e| e.path())
    }

    /// The folder of a document. Two paths with the same hash get their own.
    fn doc_dir(&self, path: &Path) -> PathBuf {
        let key = path_key(path);
        let base = format!("{:016x}", hash(&key));
        for n in 0.. {
            let dir = self.dir.join(if n == 0 {
                base.clone()
            } else {
                format!("{base}-{n}")
            });
            match read_doc(&dir) {
                Some(doc) if path_key(Path::new(&doc.path)) != key => continue,
                _ => return dir,
            }
        }
        unreachable!()
    }

    fn versions(dir: &Path) -> Vec<Version> {
        let mut out: Vec<Version> = fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let id = e.file_name().to_string_lossy().into_owned();
                let (time, kind) = parse(&id)?;
                let size = e.metadata().ok()?.len();
                Some(Version {
                    id,
                    time,
                    kind,
                    size,
                })
            })
            .collect();
        out.sort_by(|a, b| (b.time, &b.id).cmp(&(a.time, &a.id)));
        out
    }

    /// Newest first.
    pub fn list(&self, path: &Path) -> Vec<Version> {
        Self::versions(&self.doc_dir(path))
    }

    pub fn read(&self, path: &Path, id: &str) -> Result<String, String> {
        // Only names this module writes are accepted, never a path.
        parse(id).ok_or(error::INVALID)?;
        fs::read_to_string(self.doc_dir(path).join(id)).map_err(|_| error::GONE.into())
    }

    /// Stores a version. `before` is what the file held before this save; it is
    /// stored too when it is not in the history yet, so the state from before
    /// the first edit is never lost.
    pub fn save(
        &self,
        path: &Path,
        content: &str,
        before: Option<&str>,
        kind: Kind,
        now: u64,
    ) -> Result<Saved, String> {
        let fate = |text: &str| match text.len() as u64 {
            _ if self.keep().versions == 0 => Fate::Off,
            size if size > self.policy.max_version_bytes => Fate::TooLarge,
            _ => Fate::Kept,
        };
        let saved = Saved {
            text: fate(content),
            before: before.filter(|t| !t.is_empty()).map(fate),
        };
        if saved.text != Fate::Kept && saved.before != Some(Fate::Kept) {
            return Ok(saved);
        }
        let dir = self.doc_dir(path);
        fs::create_dir_all(&dir).map_err(|e| from_io(&e))?;
        if read_doc(&dir).is_none() {
            let doc = Doc {
                v: 1,
                path: path.to_string_lossy().into_owned(),
            };
            let json = serde_json::to_vec(&doc).map_err(|e| e.to_string())?;
            write_atomic(&dir.join("doc.json"), &json).map_err(|e| from_io(&e))?;
        }
        let versions = Self::versions(&dir);
        let is = |v: &Version, text: &str| {
            v.size == text.len() as u64
                && fs::read(dir.join(&v.id)).is_ok_and(|b| b == text.as_bytes())
        };
        let mut latest = versions.first().cloned();
        let mut time = now.max(latest.as_ref().map_or(0, |v| v.time + 1));
        if let Some(text) = before.filter(|_| saved.before == Some(Fate::Kept)) {
            if text != content && !latest.as_ref().is_some_and(|v| is(v, text)) {
                latest = Some(self.write(&dir, time, Kind::Original, text)?);
                time += 1;
            }
        }
        if saved.text != Fate::Kept {
            self.trim_doc(&dir, now);
            return Ok(saved);
        }
        if let Some(v) = &latest {
            if is(v, content) {
                if kind == Kind::Manual && v.kind == Kind::Auto {
                    // Same text, but now it must not be merged away.
                    let _ = fs::rename(dir.join(&v.id), dir.join(name(v.time, Kind::Manual)));
                }
                return Ok(saved);
            }
        }
        self.write(&dir, time, kind, content)?;
        if let Some(v) = latest.filter(|v| self.merges(v, now)) {
            // The merged version keeps the time of the first save, so a long
            // stretch of typing still leaves a version every few minutes.
            let _ = fs::remove_file(dir.join(&v.id));
            let _ = fs::rename(dir.join(name(time, kind)), dir.join(name(v.time, kind)));
        }
        self.trim_doc(&dir, now);
        Ok(saved)
    }

    fn merges(&self, v: &Version, now: u64) -> bool {
        v.kind == Kind::Auto && now.saturating_sub(v.time) < self.policy.merge_ms
    }

    fn write(&self, dir: &Path, time: u64, kind: Kind, text: &str) -> Result<Version, String> {
        let id = name(time, kind);
        write_atomic(&dir.join(&id), text.as_bytes()).map_err(|e| from_io(&e))?;
        Ok(Version {
            id,
            time,
            kind,
            size: text.len() as u64,
        })
    }

    /// Drops versions over the limits. The newest one always stays.
    fn trim_doc(&self, dir: &Path, now: u64) {
        let most = self.most();
        let mut bytes = 0;
        for (i, v) in Self::versions(dir).iter().enumerate() {
            bytes += v.size;
            let old = self.is_old(v, now);
            if i > 0 && (old || i >= most || bytes > self.policy.max_doc_bytes) {
                let _ = fs::remove_file(dir.join(&v.id));
            }
        }
    }

    /// Applies the limits to all documents. Meant to run once per start.
    pub fn clean(&self, now: u64) {
        let mut all = Vec::new();
        for dir in self.dirs() {
            let versions = Self::versions(&dir);
            if versions.iter().all(|v| self.is_old(v, now)) {
                let _ = remove_doc(&dir);
                continue;
            }
            self.trim_doc(&dir, now);
            all.extend(
                Self::versions(&dir)
                    .into_iter()
                    .map(|v| (v.time, v.size, dir.join(v.id))),
            );
        }
        all.sort_by_key(|(time, _, _)| std::cmp::Reverse(*time));
        let mut bytes = 0;
        for (_, size, file) in all {
            bytes += size;
            if bytes > self.policy.max_total_bytes {
                let _ = fs::remove_file(file);
            }
        }
    }

    /// Keeps the history of a file, or of all files in a folder, that was
    /// renamed or moved.
    pub fn renamed(&self, old: &Path, new: &Path) -> Result<(), String> {
        let docs: Vec<_> = self
            .dirs()
            .filter_map(|dir| {
                let from = PathBuf::from(read_doc(&dir)?.path);
                let to = moved(&from, old, new)?;
                Some((from, to))
            })
            .collect();
        let mut result = Ok(());
        for (from, to) in docs {
            result = result.and(self.move_doc(&from, &to));
        }
        result
    }

    fn move_doc(&self, old: &Path, new: &Path) -> Result<(), String> {
        if path_key(old) == path_key(new) {
            return Ok(());
        }
        let (from, to) = (self.doc_dir(old), self.doc_dir(new));
        // The versions of an earlier file at the new path join these, because
        // they may be all that is left of it. When that is more than the limits
        // allow, its older ones go, not those of the document in hand.
        let own = Self::versions(&from);
        let mut bytes: u64 = own.iter().map(|v| v.size).sum();
        for (i, v) in Self::versions(&to).into_iter().enumerate() {
            bytes += v.size;
            if i > 0 && (own.len() + i >= self.most() || bytes > self.policy.max_doc_bytes) {
                break;
            }
            // The next automatic save must not replace its last version.
            let kind = match v.kind {
                Kind::Auto if i == 0 => Kind::Manual,
                kind => kind,
            };
            let mut time = v.time;
            while from.join(name(time, kind)).exists() {
                time += 1;
            }
            fs::rename(to.join(&v.id), from.join(name(time, kind))).map_err(|e| from_io(&e))?;
        }
        remove_doc(&to)?;
        fs::rename(&from, &to).map_err(|e| from_io(&e))?;
        let doc = Doc {
            v: 1,
            path: new.to_string_lossy().into_owned(),
        };
        let json = serde_json::to_vec(&doc).map_err(|e| e.to_string())?;
        write_atomic(&to.join("doc.json"), &json).map_err(|e| from_io(&e))
    }

    /// Deletes all versions of a document.
    pub fn forget(&self, path: &Path) -> Result<(), String> {
        remove_doc(&self.doc_dir(path))
    }

    /// Deletes all versions of all documents. What can't be deleted is an
    /// error, because the user has to know that something is left.
    pub fn clear(&self) -> Result<(), String> {
        let mut result = Ok(());
        for dir in self.dirs() {
            result = result.and(remove_doc(&dir));
        }
        result
    }
}

/// Removes the files this module wrote, and the folder if nothing else is in it.
fn remove_doc(dir: &Path) -> Result<(), String> {
    let mut result = Ok(());
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        // What a crash left behind has text of the document too.
        let unfinished = name.starts_with('.') && name.ends_with(".tmp");
        if parse(&name).is_some() || unfinished {
            result = result.and(fs::remove_file(e.path()));
        }
    }
    result.map_err(|e| from_io(&e))?;
    let _ = fs::remove_file(dir.join("doc.json"));
    let _ = fs::remove_dir(dir);
    Ok(())
}

fn name(time: u64, kind: Kind) -> String {
    format!("{time}-{}.md", kind.letter())
}

fn read_doc(dir: &Path) -> Option<Doc> {
    serde_json::from_slice(&fs::read(dir.join("doc.json")).ok()?).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    const T: u64 = 1_800_000_000_000;
    const MIN: u64 = 60_000;

    fn texts(h: &History, p: &Path) -> Vec<(Kind, String)> {
        h.list(p)
            .into_iter()
            .map(|v| (v.kind, h.read(p, &v.id).unwrap()))
            .collect()
    }
    fn auto(h: &History, p: &Path, before: &str, text: &str, now: u64) {
        h.save(p, text, Some(before), Kind::Auto, now).unwrap();
    }

    #[test]
    fn keeps_the_original_and_merges_quick_saves() {
        let d = TestDir::new();
        let h = History::new(d.path(), Policy::default());
        let p = Path::new("/n/a.md");
        auto(&h, p, "one", "two", T);
        auto(&h, p, "two", "three", T + 1000);
        auto(&h, p, "three", "four", T + 2000);
        assert_eq!(
            texts(&h, p),
            [(Kind::Auto, "four".into()), (Kind::Original, "one".into())]
        );
        auto(&h, p, "four", "five", T + 5 * MIN);
        assert_eq!(texts(&h, p).len(), 3);
    }

    #[test]
    fn steady_typing_still_leaves_versions() {
        let d = TestDir::new();
        let h = History::new(d.path(), Policy::default());
        let p = Path::new("/n/a.md");
        for i in 0..60 {
            auto(&h, p, &i.to_string(), &(i + 1).to_string(), T + i * 10_000);
        }
        // Ten minutes of typing, one version every two minutes and the original.
        assert_eq!(h.list(p).len(), 6);
        assert_eq!(texts(&h, p)[0].1, "60");
    }

    #[test]
    fn manual_versions_are_never_merged_and_equal_text_is_not_stored_twice() {
        let d = TestDir::new();
        let h = History::new(d.path(), Policy::default());
        let p = Path::new("/n/a.md");
        h.save(p, "a", None, Kind::Manual, T).unwrap();
        h.save(p, "a", Some("a"), Kind::Manual, T + 1).unwrap();
        assert_eq!(h.list(p).len(), 1);
        auto(&h, p, "a", "b", T + 2);
        h.save(p, "b", Some("b"), Kind::Manual, T + 3).unwrap();
        auto(&h, p, "b", "c", T + 4);
        let kinds: Vec<_> = h.list(p).iter().map(|v| v.kind).collect();
        assert_eq!(kinds, [Kind::Auto, Kind::Manual, Kind::Manual]);
    }

    #[test]
    fn changes_made_by_other_programs_are_kept() {
        let d = TestDir::new();
        let h = History::new(d.path(), Policy::default());
        let p = Path::new("/n/a.md");
        auto(&h, p, "one", "two", T);
        auto(&h, p, "from git pull", "edited", T + 10 * MIN);
        let all: Vec<_> = texts(&h, p).into_iter().map(|t| t.1).collect();
        assert_eq!(all, ["edited", "from git pull", "two", "one"]);
        // Also right after a save, when the user chose to replace their version.
        auto(&h, p, "from a sync tool", "mine", T + 10 * MIN + 1000);
        assert!(texts(&h, p).contains(&(Kind::Original, "from a sync tool".into())));
    }

    #[test]
    fn limits_by_number_size_and_age() {
        let d = TestDir::new();
        let policy = Policy {
            max_doc_bytes: 25,
            max_version_bytes: 20,
            ..Default::default()
        };
        let h = History::new(d.path(), policy);
        h.set_keep(Keep {
            versions: 3,
            days: 30,
        });
        let p = Path::new("/n/a.md");
        for i in 0..6 {
            h.save(p, &format!("v{i}"), None, Kind::Manual, T + i)
                .unwrap();
        }
        assert_eq!(h.list(p).len(), 3);
        h.save(p, &"x".repeat(20), None, Kind::Manual, T + 10)
            .unwrap();
        h.save(p, &"y".repeat(20), None, Kind::Manual, T + 11)
            .unwrap();
        assert_eq!(h.list(p).len(), 1);
        let large = "z".repeat(21);
        let saved = h.save(p, &large, None, Kind::Manual, T + 12).unwrap();
        assert_eq!(saved.text, Fate::TooLarge);
        assert_eq!(h.list(p).len(), 1);
        h.save(p, "new", None, Kind::Manual, T + 40 * DAY).unwrap();
        assert_eq!(texts(&h, p), [(Kind::Manual, "new".into())]);
    }

    #[test]
    fn a_smaller_number_applies_at_the_next_save_and_off_deletes_nothing() {
        let d = TestDir::new();
        let h = History::new(d.path(), Policy::default());
        let keep = |versions, days| h.set_keep(Keep { versions, days });
        let p = Path::new("/n/a.md");
        let save = |i: u64| h.save(p, &format!("v{i}"), None, Kind::Manual, T + i);
        for i in 0..60 {
            save(i).unwrap();
        }
        assert_eq!(h.list(p).len(), 50);
        keep(0, 30);
        assert_eq!(save(60).unwrap().text, Fate::Off);
        h.clean(T + 61);
        assert_eq!(h.list(p).len(), 50);
        keep(20, 30);
        assert_eq!(save(61).unwrap().text, Fate::Kept);
        assert_eq!(h.list(p).len(), 20);
        keep(0, 30);
        h.clean(T + 31 * DAY);
        assert!(h.list(p).is_empty());

        keep(20, 7);
        save(62).unwrap();
        h.clean(T + 6 * DAY);
        assert_eq!(h.list(p).len(), 1);
        h.clean(T + 8 * DAY);
        assert!(h.list(p).is_empty());
    }

    #[test]
    fn a_save_tells_what_became_of_each_text() {
        let d = TestDir::new();
        let policy = Policy {
            max_version_bytes: 5,
            ..Default::default()
        };
        let h = History::new(d.path(), policy);
        let p = Path::new("/n/a.md");
        let save = |text: &str, before: Option<&str>| {
            let saved = h.save(p, text, before, Kind::Manual, T).unwrap();
            (saved.text, saved.before)
        };
        assert_eq!(save("one", None), (Fate::Kept, None));
        assert_eq!(save("one", Some("")), (Fate::Kept, None));
        assert_eq!(save("two", Some("one")), (Fate::Kept, Some(Fate::Kept)));
        assert_eq!(h.list(p).len(), 2);
        assert_eq!(save("too large", None), (Fate::TooLarge, None));
        assert_eq!(h.list(p).len(), 2);
        // The text from before the first edit counts on its own.
        let kept = Some(Fate::Kept);
        assert_eq!(save("too large", Some("three")), (Fate::TooLarge, kept));
        assert_eq!(texts(&h, p)[0], (Kind::Original, "three".into()));
        let large = Some(Fate::TooLarge);
        assert_eq!(save("four", Some("too large")), (Fate::Kept, large));
        assert_eq!(h.list(p).len(), 4);

        let saved = h.save(p, "large", Some("one"), Kind::Auto, T).unwrap();
        let json = serde_json::to_value(saved).unwrap();
        assert_eq!(json, serde_json::json!({"text": "kept", "before": "kept"}));
        assert_eq!(serde_json::to_value(Fate::TooLarge).unwrap(), "tooLarge");
        h.set_keep(Keep {
            versions: 0,
            days: 30,
        });
        assert_eq!(save("five", Some("six")), (Fate::Off, Some(Fate::Off)));
        // No folder to keep it in.
        let h = History::new(&d.file("file", ""), Policy::default());
        assert!(h.save(p, "one", None, Kind::Manual, T).is_err());
    }

    #[test]
    fn clearing_leaves_nothing_of_any_document() {
        let d = TestDir::new();
        let h = History::new(d.path(), Policy::default());
        assert_eq!(h.clear(), Ok(()));
        let (a, b) = (Path::new("/n/a.md"), Path::new("/n/b.md"));
        for p in [a, b] {
            h.save(p, "text", Some("older"), Kind::Auto, T).unwrap();
        }
        fs::write(h.doc_dir(a).join(".x.md.1-1.tmp"), "text").unwrap();
        assert_eq!(h.clear(), Ok(()));
        assert_eq!(fs::read_dir(d.path().join("history")).unwrap().count(), 0);
        h.save(a, "new", None, Kind::Auto, T + 1).unwrap();
        assert_eq!(h.list(a).len(), 1);
    }

    #[test]
    fn cleaning_removes_old_documents_and_caps_the_total() {
        let d = TestDir::new();
        let policy = Policy {
            max_total_bytes: 10,
            ..Default::default()
        };
        let h = History::new(d.path(), policy);
        let (old, a, b) = (
            Path::new("/n/old.md"),
            Path::new("/n/a.md"),
            Path::new("/n/b.md"),
        );
        h.save(old, "old", None, Kind::Manual, T - 31 * DAY)
            .unwrap();
        h.save(a, "aaaaaa", None, Kind::Manual, T).unwrap();
        h.save(b, "bbbbbb", None, Kind::Manual, T + 1).unwrap();
        h.clean(T + 2);
        assert_eq!(
            (h.list(old).len(), h.list(a).len(), h.list(b).len()),
            (0, 0, 1)
        );
        assert_eq!(fs::read_dir(d.path().join("history")).unwrap().count(), 2);
    }

    #[test]
    fn history_follows_a_rename() {
        let d = TestDir::new();
        let h = History::new(d.path(), Policy::default());
        let (a, b) = (Path::new("/n/a.md"), Path::new("/n/b.md"));
        h.save(a, "a", None, Kind::Manual, T).unwrap();
        h.renamed(a, b).unwrap();
        assert!(h.list(a).is_empty());
        assert_eq!(texts(&h, b), [(Kind::Manual, "a".into())]);
        h.renamed(Path::new("/n/none.md"), a).unwrap();
        h.forget(b).unwrap();
        assert!(h.list(b).is_empty());
    }

    #[test]
    fn a_rename_keeps_the_history_of_an_earlier_file_with_that_name() {
        let d = TestDir::new();
        let h = History::new(d.path(), Policy::default());
        let (a, b) = (Path::new("/n/a.md"), Path::new("/n/b.md"));
        h.save(b, "earlier 1", None, Kind::Manual, T).unwrap();
        h.save(b, "earlier 2", None, Kind::Auto, T + 5).unwrap();
        h.save(a, "a 1", None, Kind::Manual, T).unwrap();
        h.save(a, "a 2", None, Kind::Manual, T + 1).unwrap();
        h.renamed(a, b).unwrap();
        assert!(h.list(a).is_empty());
        let all = |p| {
            let mut all: Vec<_> = texts(&h, p).into_iter().map(|t| t.1).collect();
            all.sort();
            all
        };
        assert_eq!(all(b), ["a 1", "a 2", "earlier 1", "earlier 2"]);
        // Also after the next automatic save, which merges with recent ones.
        h.save(b, "a 3", None, Kind::Auto, T + 6).unwrap();
        assert_eq!(all(b), ["a 1", "a 2", "a 3", "earlier 1", "earlier 2"]);
        assert_eq!(fs::read_dir(d.path().join("history")).unwrap().count(), 1);
    }

    #[test]
    fn a_renamed_document_keeps_its_own_history_before_that_of_an_earlier_file() {
        let (a, b) = (Path::new("/n/a.md"), Path::new("/n/b.md"));
        let renamed = |policy: Policy, own: u64| {
            let d = TestDir::new();
            let h = History::new(d.path(), policy);
            let save = |p: &Path, text: &str, now| {
                h.save(p, text, None, Kind::Manual, now).unwrap();
            };
            for i in 0..50 {
                if i < own {
                    save(a, &format!("own {i:02}"), T + i);
                }
                save(b, &format!("old {i:02}"), T + 100 + i);
            }
            h.renamed(a, b).unwrap();
            let count = || {
                let all = texts(&h, b);
                let of = |s: &str| all.iter().filter(|t| t.1.starts_with(s)).count();
                assert_eq!(all[0].1, "old 49");
                (of("own"), of("old"))
            };
            let before = count();
            save(b, "new", T + 200);
            (before, texts(&h, b))
        };
        // The last version of the earlier file stays in any case.
        let (count, all) = renamed(Policy::default(), 50);
        assert_eq!(count, (50, 1));
        let own = all.iter().filter(|t| t.1.starts_with("own")).count();
        assert_eq!((all.len(), own), (50, 48));

        let (count, _) = renamed(Policy::default(), 30);
        assert_eq!(count, (30, 20));
        let policy = Policy {
            max_doc_bytes: 6 * 40,
            ..Default::default()
        };
        assert_eq!(renamed(policy, 30).0, (30, 10));
    }

    #[test]
    fn version_ids_are_not_paths() {
        let d = TestDir::new();
        let h = History::new(d.path(), Policy::default());
        for id in ["../doc.json", "doc.json", "1-m.md/../x", "", "1-x.md"] {
            assert!(h.read(Path::new("/n/a.md"), id).is_err(), "{id}");
        }
    }
}
