//! Drafts: text that has no file yet, or could not be saved to its file.
//! They live in the app data folder and are only deleted when the document is
//! saved or the user discards it.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error;
use crate::fsutil::write_atomic;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    #[serde(default = "version")]
    pub v: u32,
    pub id: String,
    #[serde(default)]
    pub title: String,
    /// Set when this is unsaved work on an existing file.
    #[serde(default)]
    pub path: Option<String>,
    /// The text of that file when it was last read or saved, so that the draft
    /// can be merged if the file has changed since.
    #[serde(default)]
    pub base: Option<String>,
    /// The line ending of that file, for when it can't be read any more or has
    /// changed.
    #[serde(default)]
    pub eol: Option<String>,
    #[serde(default)]
    pub saved_at: u64,
    #[serde(default)]
    pub content: String,
}

fn version() -> u32 {
    1
}

/// A draft without its text, for lists.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DraftInfo {
    pub id: String,
    pub title: String,
    pub path: Option<String>,
    pub saved_at: u64,
    pub size: usize,
    /// The first line with text.
    pub preview: String,
}

pub struct Drafts {
    dir: PathBuf,
}

impl Drafts {
    pub fn new(app_data: &Path) -> Self {
        Self {
            dir: app_data.join("drafts"),
        }
    }

    /// Where texts are kept while their files are written, see `document::save`.
    pub fn copies(&self) -> PathBuf {
        self.dir.join("copies")
    }

    fn file(&self, id: &str) -> Result<PathBuf, String> {
        let valid = (1..=64).contains(&id.len())
            && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
        if !valid {
            return Err(error::INVALID.into());
        }
        Ok(self.dir.join(format!("{id}.json")))
    }

    pub fn save(&self, draft: &Draft) -> Result<(), String> {
        let file = self.file(&draft.id)?;
        fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let json = serde_json::to_vec(draft).map_err(|e| e.to_string())?;
        write_atomic(&file, &json).map_err(|e| error::from_io(&e))
    }

    pub fn load(&self, id: &str) -> Result<Draft, String> {
        let bytes = fs::read(self.file(id)?).map_err(|e| error::from_io(&e))?;
        let mut draft: Draft =
            serde_json::from_slice(&bytes).map_err(|_| error::DRAFT_DAMAGED.to_string())?;
        draft.id = id.to_string();
        Ok(draft)
    }

    /// Newest first. Damaged files are left in place and not listed.
    pub fn list(&self) -> Vec<DraftInfo> {
        let mut out: Vec<DraftInfo> = fs::read_dir(&self.dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                let d = self.load(name.strip_suffix(".json")?).ok()?;
                let line = d.content.lines().map(str::trim).find(|l| !l.is_empty());
                Some(DraftInfo {
                    preview: line.unwrap_or("").chars().take(120).collect(),
                    size: d.content.len(),
                    id: d.id,
                    title: d.title,
                    path: d.path,
                    saved_at: d.saved_at,
                })
            })
            .collect();
        out.sort_by(|a, b| b.saved_at.cmp(&a.saved_at).then(a.id.cmp(&b.id)));
        out
    }

    pub fn discard(&self, id: &str) -> Result<(), String> {
        match fs::remove_file(self.file(id)?) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    fn draft(id: &str, saved_at: u64, content: &str) -> Draft {
        Draft {
            v: 1,
            id: id.into(),
            title: "Untitled".into(),
            path: None,
            base: None,
            eol: None,
            saved_at,
            content: content.into(),
        }
    }

    #[test]
    fn save_list_load_discard() {
        let d = TestDir::new();
        let s = Drafts::new(d.path());
        assert!(s.list().is_empty());
        s.save(&draft("a", 1, "\n  # Old\ntext")).unwrap();
        s.save(&draft("b", 2, "new")).unwrap();
        s.save(&draft("a", 3, "\n  # Changed\ntext")).unwrap();
        let list = s.list();
        assert_eq!(
            list.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(),
            ["a", "b"]
        );
        assert_eq!(list[0].preview, "# Changed");
        assert_eq!(s.load("b").unwrap().content, "new");
        s.discard("b").unwrap();
        s.discard("b").unwrap();
        assert!(s.load("b").is_err());
    }

    #[test]
    fn damaged_drafts_are_skipped_but_not_deleted() {
        let d = TestDir::new();
        let s = Drafts::new(d.path());
        s.save(&draft("ok", 1, "x")).unwrap();
        d.file("drafts/bad.json", "{ half a fi");
        assert_eq!(s.list().len(), 1);
        assert!(d.path().join("drafts/bad.json").exists());
    }

    #[test]
    fn older_or_newer_fields_do_not_break_loading() {
        let d = TestDir::new();
        d.file(
            "drafts/x.json",
            r#"{"id":"x","content":"hi","future":true}"#,
        );
        let got = Drafts::new(d.path()).load("x").unwrap();
        assert_eq!((got.v, got.content.as_str(), got.path), (1, "hi", None));
    }

    /// The page sends and gets a draft as JSON; every field has to come back.
    #[test]
    fn what_the_page_stores_comes_back() {
        let d = TestDir::new();
        let s = Drafts::new(d.path());
        let sent = serde_json::json!({
            "v": 1, "id": "x", "title": "a.md", "path": "C:\\a.md", "base": null,
            "eol": "\r\n", "savedAt": 5, "content": "one\ntwo\n",
        });
        s.save(&serde_json::from_value(sent.clone()).unwrap())
            .unwrap();
        assert_eq!(serde_json::to_value(s.load("x").unwrap()).unwrap(), sent);
    }

    #[test]
    fn ids_are_not_paths() {
        let s = Drafts::new(Path::new("/nowhere"));
        for id in ["", "../x", "a/b", "a.b", "a\\b"] {
            assert!(s.save(&draft(id, 1, "x")).is_err());
            assert!(s.load(id).is_err());
        }
    }
}
