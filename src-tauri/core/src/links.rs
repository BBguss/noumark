//! What a link or image in a document may lead to.
//!
//! A document can be hostile. Following a link must never start a program, and
//! merely showing a document must never contact another computer on the
//! network. All checks on the text of a path come before the first access to
//! the file system, because even asking whether `\\server\share\x` exists
//! already contacts that server. Symbolic links are read one at a time for the
//! same reason: the system would follow them all at once.

use std::cell::RefCell;
use std::collections::HashMap;
use std::ffi::OsString;
use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;

use crate::error;
use crate::paths::{is_markdown, percent_decode, workspace_root};

/// Files that open directly in their default app: documents, data and media
/// that don't run code by themselves. Everything else is only shown in its folder.
const OPEN_EXT: [&str; 48] = [
    "pdf", "txt", "log", "csv", "tsv", "json", "yaml", "yml", "toml", "docx", "xlsx", "pptx",
    "odt", "ods", "odp", "epub", "png", "jpg", "jpeg", "jfif", "gif", "webp", "bmp", "avif", "ico",
    "tif", "tiff", "heic", "mp3", "wav", "ogg", "oga", "opus", "flac", "m4a", "aac", "weba", "mp4",
    "m4v", "webm", "ogv", "mov", "mkv", "avi", "srt", "vtt", "ics", "bib",
];

/// Image types a document can show.
const IMAGE_TYPES: [(&str, &str); 11] = [
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("jfif", "image/jpeg"),
    ("gif", "image/gif"),
    ("svg", "image/svg+xml"),
    ("webp", "image/webp"),
    ("bmp", "image/bmp"),
    ("avif", "image/avif"),
    ("apng", "image/apng"),
    ("ico", "image/x-icon"),
];

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    /// A Markdown file: opens in Noumark.
    Markdown,
    /// A folder, or a file of a safe type: opens with its default app.
    Open,
    /// Anything that could run code or is unknown: only shown in its folder.
    Reveal,
    /// On another computer. Not touched at all.
    Network,
    Missing,
}

#[derive(Serialize, Debug)]
pub struct Link {
    pub kind: Kind,
    pub path: String,
}

/// `\\server\share` of a network path, in lower case.
pub fn network_share(path: &str) -> Option<String> {
    let p = path.replace('/', "\\");
    let rest = p.strip_prefix("\\\\")?;
    let mut parts = rest.split('\\').filter(|s| !s.is_empty());
    let (server, share) = (parts.next()?, parts.next()?);
    (!matches!(server, "?" | "."))
        .then(|| format!("\\\\{}\\{}", server.to_lowercase(), share.to_lowercase()))
}

/// Whether a path starts with two slashes: a network share or a device.
fn leaves_this_computer(path: &str) -> bool {
    let mut c = path.chars();
    let slash = |c: Option<char>| matches!(c, Some('\\' | '/'));
    slash(c.next()) && slash(c.next())
}

/// Whether `path` may be accessed: anything on this computer, plus the network
/// shares the user opened documents from.
pub fn allowed(path: &str, shares: &[String]) -> bool {
    !leaves_this_computer(path) || network_share(path).is_some_and(|s| shares.contains(&s))
}

/// Where a symbolic link or junction leads, without the prefixes Windows uses
/// inside of them. `None` for a disk that is mounted in a folder.
fn link_target(target: &str) -> Option<String> {
    let rest = target
        .strip_prefix(r"\\?\")
        .or_else(|| target.strip_prefix(r"\??\"));
    let Some(rest) = rest else {
        return Some(target.to_string());
    };
    let starts = |s: &str| {
        rest.get(..s.len())
            .is_some_and(|r| r.eq_ignore_ascii_case(s))
    };
    if starts("Volume{") {
        None
    } else if starts(r"UNC\") {
        Some(format!(r"\\{}", &rest[4..]))
    } else if rest.as_bytes().get(1) == Some(&b':') {
        Some(rest.to_string())
    } else {
        Some(format!(r"\\?\{rest}"))
    }
}

/// Finds out where `path` really is, by following each symbolic link and
/// junction on the way. `may` sees every step before the disk does; when it
/// says no, nothing there is touched and the answer is `None`. `path` starts
/// from the folder `real`, for which this is done.
fn follow(mut real: PathBuf, path: &Path, may: &mut dyn FnMut(&str) -> bool) -> Option<PathBuf> {
    // The parts that are still to go, the next one at the end.
    fn parts(p: &Path) -> impl Iterator<Item = OsString> + '_ {
        p.components().rev().map(|c| c.as_os_str().to_os_string())
    }
    let mut rest: Vec<OsString> = parts(path).collect();
    let mut links = 0;
    while let Some(part) = rest.pop() {
        if part == ".." {
            real.pop();
            continue;
        }
        let next = real.join(part);
        if !may(&next.to_string_lossy()) {
            return None;
        }
        // Windows takes "C:" alone for the folder the app was started in.
        let drive = matches!(next.components().next_back(), Some(Component::Prefix(_)));
        let is_link = !drive && fs::symlink_metadata(&next).is_ok_and(|m| m.is_symlink());
        if !is_link {
            real = next;
            continue;
        }
        links += 1;
        let target = fs::read_link(&next).ok().filter(|_| links <= 40)?;
        let Some(target) = link_target(&target.to_string_lossy()) else {
            real = next;
            continue;
        };
        let target = real.join(target);
        if !may(&target.to_string_lossy()) {
            return None;
        }
        rest.extend(parts(&target));
        real = PathBuf::new();
    }
    Some(real)
}

/// The place `path` leads to, or `None` when that may not be accessed.
pub fn reachable(path: &Path, shares: &[String]) -> Option<PathBuf> {
    follow(PathBuf::new(), path, &mut |p| allowed(p, shares))
}

/// For everything that changes files: an error when `path` is in a place that
/// may not be accessed.
pub fn ensure_reachable(path: &Path, shares: &[String]) -> Result<(), String> {
    match reachable(path, shares) {
        Some(_) => Ok(()),
        None => Err(error::INVALID.into()),
    }
}

/// The network shares a document was opened from: by its path, or because a
/// symbolic link leads there.
pub fn shares_of(path: &Path) -> Vec<String> {
    let mut shares = Vec::new();
    follow(PathBuf::new(), path, &mut |p| {
        shares.extend(network_share(p).filter(|s| !shares.contains(s)));
        true
    });
    shares
}

/// Looks for the files that links lead to, under the same rule. It remembers
/// where folders lead, so use a new one for each piece of work.
#[derive(Default)]
pub struct Finder {
    shares: Vec<String>,
    folders: RefCell<HashMap<PathBuf, Option<PathBuf>>>,
}

impl Finder {
    /// `opened` is the folder or document the user works with.
    pub fn new(opened: &Path) -> Self {
        Self {
            shares: shares_of(opened),
            ..Default::default()
        }
    }

    /// Where `path` leads, whether that exists or not. `None`: elsewhere.
    pub fn real(&self, path: &Path) -> Option<PathBuf> {
        let (Some(dir), Some(name)) = (path.parent(), path.file_name()) else {
            return reachable(path, &self.shares);
        };
        let known = self.folders.borrow().get(dir).cloned();
        let real = known.unwrap_or_else(|| {
            let real = reachable(dir, &self.shares);
            let mut folders = self.folders.borrow_mut();
            folders.insert(dir.to_path_buf(), real.clone());
            real
        })?;
        follow(real, name.as_ref(), &mut |p| allowed(p, &self.shares))
    }

    pub fn exists(&self, path: &Path) -> bool {
        self.real(path).is_some_and(|p| p.exists())
    }

    pub fn is_file(&self, path: &Path) -> bool {
        self.real(path).is_some_and(|p| p.is_file())
    }
}

/// Resolves `rel` as written in a document in `dir`, purely as text. A leading
/// slash means the root of the repository, like on GitHub.
fn resolve_text(dir: &str, root: &str, rel: &str) -> Option<String> {
    // Windows paths are recognised on any system, so the rules can be tested anywhere.
    let windows = leaves_this_computer(dir) || dir.as_bytes().get(1) == Some(&b':');
    let sep = if windows { '\\' } else { '/' };
    let rel = if windows {
        rel.replace('/', "\\")
    } else {
        rel.to_string()
    };
    let b = rel.as_bytes();
    let has_drive = windows && b.len() > 1 && b[0].is_ascii_alphabetic() && b[1] == b':';
    let full = if leaves_this_computer(&rel) {
        rel
    } else if has_drive {
        // "C:file" depends on the current folder of a drive, so it means nothing here.
        if b.get(2) != Some(&b'\\') {
            return None;
        }
        rel
    } else if rel.starts_with(sep) {
        format!("{root}{rel}")
    } else {
        format!("{dir}{sep}{rel}")
    };

    // The part ".." can't leave: "C:", "\\server\share", or nothing.
    let keep = if leaves_this_computer(&full) {
        let mut slashes = full.match_indices(sep).map(|(i, _)| i).skip(3);
        slashes.next().unwrap_or(full.len())
    } else if windows {
        2
    } else {
        0
    };
    let (prefix, tail) = full.split_at(keep);
    let mut parts: Vec<&str> = Vec::new();
    for part in tail.split(sep) {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            _ => parts.push(part),
        }
    }
    Some(format!("{prefix}{sep}{}", parts.join(&sep.to_string())))
}

/// A name that isn't what it looks like: an alternate data stream
/// (`a.pdf:b.exe`), or trailing dots and spaces, which Windows drops.
fn odd_name(path: &str) -> bool {
    let name = path.rsplit(['\\', '/']).next().unwrap_or(path);
    name.contains([':', '"']) || name.ends_with(['.', ' ']) || name.contains(".{")
}

fn extension(path: &str) -> String {
    Path::new(path)
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default()
}

/// Decides what may happen with an existing file or folder.
fn kind_of(path: &str) -> Kind {
    let Ok(meta) = fs::metadata(path) else {
        return Kind::Missing;
    };
    if odd_name(path) {
        Kind::Reveal
    } else if meta.is_dir() || OPEN_EXT.contains(&extension(path).as_str()) {
        Kind::Open
    } else if is_markdown(Path::new(path)) {
        Kind::Markdown
    } else {
        Kind::Reveal
    }
}

/// Finds out where a link in the document `from` leads.
pub fn resolve_link(from: &str, href: &str, shares: &[String]) -> Link {
    let missing = |path: String| Link {
        kind: Kind::Missing,
        path,
    };
    let doc = Path::new(from);
    let (Some(dir), root) = (doc.parent(), workspace_root(doc)) else {
        return missing(href.into());
    };
    let (dir, root) = (dir.to_string_lossy(), root.to_string_lossy());
    let file = href.split('?').next().unwrap_or_default();
    let trim = |s: &str| s.trim_end_matches(['\\', '/']).to_string();
    let Some(path) = resolve_text(&trim(&dir), &trim(&root), &percent_decode(file)) else {
        return missing(href.into());
    };
    let mut shares = shares.to_vec();
    shares.extend(network_share(from));
    if reachable(Path::new(&path), &shares).is_none() {
        return Link {
            kind: Kind::Network,
            path,
        };
    }
    let kind = kind_of(&path);
    if kind == Kind::Missing {
        // Links without an extension: [[setup]] -> setup.md
        let md = format!("{path}.md");
        if reachable(Path::new(&md), &shares).is_some_and(|p| p.is_file()) {
            return Link {
                kind: Kind::Markdown,
                path: md,
            };
        }
    }
    Link { kind, path }
}

/// Whether `path` may be handed to its default app.
pub fn can_open(path: &str, shares: &[String]) -> bool {
    reachable(Path::new(path), shares).is_some() && kind_of(path) == Kind::Open
}

/// Whether Explorer may show `path` in its folder. It opens only the folder, so
/// `path` itself can be a link that leads elsewhere.
pub fn can_reveal(path: &str, shares: &[String]) -> bool {
    let p = Path::new(path);
    !path.contains('"')
        && allowed(path, shares)
        && reachable(p.parent().unwrap_or(p), shares).is_some()
}

/// The MIME type of an image a document may show, or `None` if it may not.
fn image_type(path: &str, shares: &[String]) -> Option<&'static str> {
    if !allowed(path, shares) || odd_name(path) {
        return None;
    }
    let ext = extension(path);
    IMAGE_TYPES
        .iter()
        .find(|(e, _)| *e == ext)
        .map(|(_, mime)| *mime)
}

/// An image a document may show, with its MIME type.
pub fn read_image(path: &str, shares: &[String]) -> Option<(&'static str, Vec<u8>)> {
    let mime = image_type(path, shares)?;
    let path = Path::new(path);
    if !path.is_absolute() {
        return None;
    }
    Some((mime, fs::read(reachable(path, shares)?).ok()?))
}

/// URLs that may be handed to the system. Everything else needs a file check.
pub fn is_web_url(url: &str) -> bool {
    let l = url.to_ascii_lowercase();
    let web = ["http://", "https://", "mailto:"]
        .iter()
        .any(|s| l.starts_with(s));
    (web || l == "ms-settings:defaultapps") && !url.chars().any(|c| c.is_control() || c == '"')
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    fn resolve(rel: &str) -> Option<String> {
        resolve_text(r"C:\repo\docs", r"C:\repo", rel)
    }

    #[test]
    fn resolves_like_windows() {
        assert_eq!(resolve("a.md").unwrap(), r"C:\repo\docs\a.md");
        assert_eq!(resolve("./x/../a.md").unwrap(), r"C:\repo\docs\a.md");
        assert_eq!(resolve("../img/a.png").unwrap(), r"C:\repo\img\a.png");
        assert_eq!(resolve("../../../../a.md").unwrap(), r"C:\a.md");
        assert_eq!(resolve(r"D:\x\a.md").unwrap(), r"D:\x\a.md");
        assert_eq!(resolve("D:a.md"), None);
    }

    #[test]
    fn a_leading_slash_is_the_repository_root() {
        assert_eq!(resolve("/LICENSE").unwrap(), r"C:\repo\LICENSE");
        assert_eq!(resolve("/../x").unwrap(), r"C:\x");
    }

    #[test]
    fn network_paths_keep_their_share() {
        let r = |rel| resolve_text(r"\\nas\docs\a", r"\\nas\docs", rel).unwrap();
        assert_eq!(r("b.md"), r"\\nas\docs\a\b.md");
        assert_eq!(r("../../../../other/b.md"), r"\\nas\docs\other\b.md");
        assert_eq!(resolve("//evil/share/x.md").unwrap(), r"\\evil\share\x.md");
    }

    #[test]
    fn only_shares_the_user_opened_are_allowed() {
        let shares = [network_share(r"\\NAS\Docs\a.md").unwrap()];
        assert!(allowed(r"C:\a.md", &shares));
        assert!(allowed(r"\\nas\docs\img\x.png", &shares));
        for no in [
            r"\\evil\share\x",
            r"\\nas\other\x",
            "//evil/share/x",
            r"\/evil\share",
            r"\\evil",
            r"\\?\UNC\evil\share\x",
            r"\\.\pipe\x",
        ] {
            assert!(!allowed(no, &shares), "{no}");
        }
    }

    #[test]
    fn network_links_are_not_touched() {
        for href in [
            r"\\evil\share\a.md",
            "//evil/share/a.md",
            "%5C%5Cevil%5Cs%5Ca.md",
        ] {
            let l = resolve_link(r"C:\repo\a.md", href, &[]);
            // On other systems the document's folder isn't recognised as such,
            // but the target is still never looked up.
            assert_ne!(l.kind, Kind::Markdown, "{href}");
            assert_ne!(l.kind, Kind::Open, "{href}");
        }
        assert!(!can_open(r"\\evil\share\a.pdf", &[]));
        assert_eq!(reachable(Path::new(r"\\evil\share\a.pdf"), &[]), None);
        assert_eq!(image_type(r"\\evil\share\a.png", &[]), None);
    }

    #[test]
    fn programs_scripts_and_unknown_files_are_only_revealed() {
        let t = TestDir::new();
        let doc = t.file("a.md", "");
        let from = doc.to_str().unwrap();
        for name in [
            "run.exe", "run.bat", "run.cmd", "run.ps1", "run.vbs", "run.js", "run.lnk", "run.url",
            "run.hta", "run.msi", "run.scr", "run.html", "run.svg", "run.xyz", "run", "doc.docm",
        ] {
            let p = t.file(name, "");
            assert_eq!(resolve_link(from, name, &[]).kind, Kind::Reveal, "{name}");
            assert!(!can_open(p.to_str().unwrap(), &[]), "{name}");
        }
    }

    #[test]
    fn documents_and_media_open() {
        let t = TestDir::new();
        let doc = t.file("docs/a.md", "");
        let from = doc.to_str().unwrap();
        t.file("docs/b c.md", "");
        t.file("docs/setup.md", "");
        t.file("docs/v1.2.md", "");
        t.file("report.PDF", "");
        let kind = |href| resolve_link(from, href, &[]).kind;
        assert_eq!(kind("b%20c.md"), Kind::Markdown);
        assert_eq!(kind("setup"), Kind::Markdown);
        assert_eq!(kind("v1.2"), Kind::Markdown);
        assert_eq!(kind("../report.PDF?raw=true"), Kind::Open);
        assert_eq!(kind(".."), Kind::Open);
        assert_eq!(kind("gone.md"), Kind::Missing);
    }

    #[test]
    fn names_that_pretend_are_not_opened() {
        for name in [
            "a.pdf:x.exe",
            "a.exe.",
            "a.pdf ",
            "x.{20D04FE0-3AEA-1069-A2D8-08002B30309D}",
        ] {
            assert!(odd_name(name), "{name}");
        }
        assert!(!odd_name(r"C:\x\a.pdf"));
    }

    #[test]
    fn only_images_are_served() {
        assert_eq!(image_type(r"C:\x\a.PNG", &[]), Some("image/png"));
        for no in [r"C:\x\secret.txt", r"C:\x\a", r"C:\x\a.png:b"] {
            assert_eq!(image_type(no, &[]), None, "{no}");
        }
    }

    #[test]
    fn targets_of_links_as_windows_stores_them() {
        for (stored, target) in [
            (r"\??\C:\x", Some(r"C:\x")),
            (r"\\?\C:\x", Some(r"C:\x")),
            (r"\??\UNC\evil\share\x", Some(r"\\evil\share\x")),
            (r"\\?\unc\evil\share\x", Some(r"\\evil\share\x")),
            (r"\??\Volume{6a1b}\", None),
            (r"\??\GLOBALROOT\x", Some(r"\\?\GLOBALROOT\x")),
            (r"\\evil\share", Some(r"\\evil\share")),
            (r"..\x", Some(r"..\x")),
        ] {
            assert_eq!(link_target(stored).as_deref(), target, "{stored}");
        }
        assert!(!allowed(r"\\?\GLOBALROOT\x", &[]));
    }

    #[cfg(unix)]
    #[test]
    fn a_symbolic_link_does_not_lead_to_another_computer() {
        use std::os::unix::fs::symlink;
        let t = TestDir::new();
        let doc = t.file("a.md", "");
        t.file("img/x.png", "pixels");
        t.file("img/x.pdf", "");
        let link = |target: &str, name: &str| {
            symlink(target, t.path().join(name)).unwrap();
        };
        link("img", "near");
        link("near/../img/x.png", "x.png");
        link("//evil/share", "far");
        link("far", "farther");
        link("//evil/share/x.png", "far.png");
        link("loop.png", "loop.png");
        let path = |name: &str| t.path().join(name).to_string_lossy().into_owned();
        let kind = |name: &str| resolve_link(doc.to_str().unwrap(), name, &[]).kind;

        for name in ["img/x.png", "near/x.png", "x.png"] {
            let image = read_image(&path(name), &[]);
            assert_eq!(image, Some(("image/png", b"pixels".to_vec())), "{name}");
        }
        assert_eq!(kind("near/x.pdf"), Kind::Open);
        for name in ["far.png", "far/x.png", "farther/x.png", "loop.png"] {
            assert_eq!(reachable(Path::new(&path(name)), &[]), None, "{name}");
            assert_eq!(read_image(&path(name), &[]), None, "{name}");
            assert_eq!(kind(name), Kind::Network, "{name}");
            assert!(!can_open(&path(name), &[]), "{name}");
        }
        let near = Finder::new(t.path());
        for name in ["img/x.png", "near/x.png", "x.png", "near"] {
            assert!(near.exists(&t.path().join(name)), "{name}");
        }
        assert!(!near.is_file(&t.path().join("near")));
        assert!(!near.exists(&t.path().join("gone.png")));
        assert!(near.real(&t.path().join("gone.png")).is_some());
        for name in ["far.png", "far/x.png", "far"] {
            assert_eq!(near.real(&t.path().join(name)), None, "{name}");
        }
        let far = Finder::new(&t.path().join("farther"));
        assert!(far.real(&t.path().join("far/x.png")).is_some());
        // It may when a document on that share was opened, also through a link.
        let opened = shares_of(&t.path().join("farther/a.md"));
        assert_eq!(opened, [r"\\evil\share"]);
        assert!(reachable(Path::new(&path("far/x.png")), &opened).is_some());
        assert_eq!(shares_of(&doc), [""; 0]);

        // Only the folder is opened, not the link in it.
        assert!(can_reveal(&path("far.png"), &[]));
        assert!(!can_reveal(&path("far/x.png"), &[]));
        assert!(can_reveal(&path("far/x.png"), &opened));
        assert!(!can_reveal(&path("a\".md"), &opened));
        assert!(!can_reveal(r"\\evil\share\x.png", &[]));
    }

    #[test]
    fn urls() {
        for ok in [
            "https://a.b/?q=1",
            "HTTP://a.b",
            "mailto:a@b.c",
            "ms-settings:defaultapps",
        ] {
            assert!(is_web_url(ok), "{ok}");
        }
        for no in [
            "ms-settings:privacy",
            "file:///C:/x.exe",
            "search-ms:query=x",
            "https://a.b/\" & calc",
            "https://a.b/\n",
            "C:\\x.exe",
        ] {
            assert!(!is_web_url(no), "{no}");
        }
    }
}
