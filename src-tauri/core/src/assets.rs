//! Saves pasted and dropped images in a folder next to their document.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::error::{self, from_io};
use crate::fsutil::{check_file_name, create_new, relative, sanitize_stem};
use crate::links;
use crate::markdown::encode_dest;

pub const MAX_BYTES: usize = 64 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub path: String,
    /// Ready to use as a Markdown destination.
    pub link: String,
    /// False when the image was already next to the document.
    pub created: bool,
}

/// The file extension for image data, from its first bytes. The name a program
/// gives a file says nothing reliable about its content.
pub fn image_type(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("png");
    }
    if b.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("jpg");
    }
    if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        return Some("gif");
    }
    if b.starts_with(b"BM") && b.len() > 26 {
        return Some("bmp");
    }
    if b.len() > 12 && b.starts_with(b"RIFF") && &b[8..12] == b"WEBP" {
        return Some("webp");
    }
    if b.len() > 12 && &b[4..8] == b"ftyp" && (&b[8..12] == b"avif" || &b[8..12] == b"avis") {
        return Some("avif");
    }
    let head = String::from_utf8_lossy(&b[..b.len().min(1024)]).to_ascii_lowercase();
    let head = head.trim_start_matches('\u{feff}').trim_start();
    ((head.starts_with("<svg") || head.starts_with("<?xml") || head.starts_with("<!--"))
        && head.contains("<svg"))
    .then_some("svg")
}

/// Writes the image to `folder` beside `doc` under a name that is not taken.
/// The same image under the same name is reused. An empty `folder` means the
/// folder of the document itself. `shares` is explained at [`links::allowed`].
pub fn save_image(
    doc: &Path,
    folder: &str,
    name: &str,
    bytes: &[u8],
    shares: &[String],
) -> Result<Saved, String> {
    if !folder.is_empty() {
        check_file_name(folder)?;
    }
    if bytes.len() > MAX_BYTES {
        return Err(error::IMAGE_TOO_LARGE.into());
    }
    let ext = image_type(bytes).ok_or(error::NOT_IMAGE)?;
    let parent = doc.parent().ok_or(error::SAVE_FIRST)?;
    let dir = parent.join(folder);
    links::ensure_reachable(&dir, shares)?;
    if !parent.is_dir() {
        return Err(error::SAVE_FIRST.into());
    }
    fs::create_dir_all(&dir).map_err(|e| from_io(&e))?;
    let stem = Path::new(name).file_stem().map(|s| s.to_string_lossy());
    let stem = sanitize_stem(stem.as_deref().unwrap_or(""), "image");
    for n in 0..10_000 {
        let file = if n == 0 {
            format!("{stem}.{ext}")
        } else {
            format!("{stem}-{n}.{ext}")
        };
        let path = dir.join(file);
        match create_new(&path, bytes) {
            Ok(()) => return Ok(saved(parent, path, true)),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                let real = links::reachable(&path, shares);
                if real.is_some_and(|p| same_content(&p, bytes)) {
                    return Ok(saved(parent, path, false));
                }
            }
            Err(e) => return Err(from_io(&e)),
        }
    }
    Err(error::EXISTS.into())
}

/// Links an image file that was dropped or picked. A file that is already
/// below the document's folder is linked where it is, any other is copied.
/// The user chose `source`, so that can be anywhere.
pub fn add_image(
    doc: &Path,
    folder: &str,
    source: &Path,
    shares: &[String],
) -> Result<Saved, String> {
    let parent = doc.parent().ok_or(error::SAVE_FIRST)?;
    let inside = relative(parent, source).is_some_and(|r| !r.starts_with("../"));
    if inside && source.is_file() {
        return Ok(saved(parent, source.to_path_buf(), false));
    }
    let len = fs::metadata(source).map_err(|e| from_io(&e))?.len();
    if len > MAX_BYTES as u64 {
        return Err(error::IMAGE_TOO_LARGE.into());
    }
    let bytes = fs::read(source).map_err(|e| from_io(&e))?;
    let name = source.file_name().unwrap_or_default().to_string_lossy();
    save_image(doc, folder, &name, &bytes, shares)
}

fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (u32::from(c[0]) << 16)
            | (u32::from(*c.get(1).unwrap_or(&0)) << 8)
            | u32::from(*c.get(2).unwrap_or(&0));
        for i in 0..4 {
            if i > c.len() {
                out.push('=');
            } else {
                out.push(ABC[(n >> (18 - 6 * i)) as usize & 63] as char);
            }
        }
    }
    out
}

/// An image file as a `data:` address, to put it inside an exported page.
/// Files that are not images are refused, and so are network shares other than
/// `shares`, like when the document is shown.
pub fn data_uri(path: &Path, shares: &[String]) -> Result<String, String> {
    let real = links::reachable(path, shares).filter(|_| path.is_absolute());
    let path = &real.ok_or(error::INVALID)?;
    let len = fs::metadata(path).map_err(|e| from_io(&e))?.len();
    if len > MAX_BYTES as u64 {
        return Err(error::IMAGE_TOO_LARGE.into());
    }
    let bytes = fs::read(path).map_err(|e| from_io(&e))?;
    let mime = match image_type(&bytes).ok_or(error::NOT_IMAGE)? {
        "jpg" => "jpeg",
        "svg" => "svg+xml",
        other => other,
    };
    Ok(format!("data:image/{mime};base64,{}", base64(&bytes)))
}

fn same_content(path: &Path, bytes: &[u8]) -> bool {
    fs::metadata(path).is_ok_and(|m| m.len() == bytes.len() as u64)
        && fs::read(path).is_ok_and(|b| b == bytes)
}

fn saved(parent: &Path, path: PathBuf, created: bool) -> Saved {
    let rel = relative(parent, &path).unwrap_or_else(|| path.to_string_lossy().replace('\\', "/"));
    Saved {
        link: encode_dest(&rel),
        path: path.to_string_lossy().into_owned(),
        created,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";

    #[test]
    fn detects_images_by_content() {
        assert_eq!(image_type(PNG), Some("png"));
        assert_eq!(image_type(b"\xff\xd8\xff\xe0"), Some("jpg"));
        assert_eq!(image_type(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
        assert_eq!(image_type(b"\0\0\0\x20ftypavif\0"), Some("avif"));
        assert_eq!(image_type(b"<?xml version='1.0'?>\n<svg/>"), Some("svg"));
        assert_eq!(image_type(b"<html><svg>"), None);
        assert_eq!(image_type(b"MZ\x90"), None);
        assert_eq!(image_type(b""), None);
    }

    #[test]
    fn names_are_unique_and_identical_images_are_reused() {
        let d = TestDir::new();
        let doc = d.file("a.md", "");
        let one = save_image(&doc, "assets", "My shot (1).jpeg", PNG, &[]).unwrap();
        assert_eq!(one.link, "assets/My-shot-%281%29.png");
        assert!(one.created);
        let again = save_image(&doc, "assets", "My shot (1).png", PNG, &[]).unwrap();
        assert_eq!((again.path, again.created), (one.path, false));
        let other = save_image(
            &doc,
            "assets",
            "My shot (1).png",
            b"\x89PNG\r\n\x1a\nother",
            &[],
        )
        .unwrap();
        assert_eq!(other.link, "assets/My-shot-%281%29-1.png");
        assert_eq!(
            save_image(&doc, "assets", "", b"GIF89a....", &[])
                .unwrap()
                .link,
            "assets/image.gif"
        );
    }

    #[test]
    fn the_folder_can_be_chosen_but_not_leave_the_document() {
        let d = TestDir::new();
        let doc = d.file("docs/a.md", "");
        let far = d.file("z.png", PNG);
        let link = |r: Result<Saved, String>| r.unwrap().link;
        assert_eq!(
            link(save_image(&doc, "images", "x", PNG, &[])),
            "images/x.png"
        );
        assert_eq!(link(save_image(&doc, "", "x", PNG, &[])), "x.png");
        assert_eq!(link(add_image(&doc, "", &far, &[])), "z.png");
        for folder in ["..", ".", "../up", "a/b", "C:", "/tmp"] {
            assert!(save_image(&doc, folder, "x", PNG, &[]).is_err(), "{folder}");
        }
    }

    #[test]
    fn rejects_what_is_not_an_image_and_unsaved_documents() {
        let d = TestDir::new();
        let doc = d.file("a.md", "");
        assert!(save_image(&doc, "assets", "x.png", b"MZ", &[]).is_err());
        assert!(!d.path().join("assets").exists());
        assert!(save_image(&d.path().join("none/a.md"), "assets", "x.png", PNG, &[]).is_err());
    }

    #[test]
    fn dropped_files_are_linked_in_place_or_copied() {
        let d = TestDir::new();
        let doc = d.file("docs/a.md", "");
        let near = d.file("docs/img/x y.png", PNG);
        let far = d.file("elsewhere/z.png", PNG);
        let r = add_image(&doc, "assets", &near, &[]).unwrap();
        assert_eq!((r.link.as_str(), r.created), ("img/x%20y.png", false));
        let r = add_image(&doc, "assets", &far, &[]).unwrap();
        assert_eq!((r.link.as_str(), r.created), ("assets/z.png", true));
        assert!(far.exists());
    }

    #[cfg(unix)]
    #[test]
    fn no_image_goes_through_a_link_to_another_computer() {
        let (d, other) = (TestDir::new(), TestDir::new());
        let doc = d.file("docs/a.md", "");
        let picture = d.file("z.png", PNG);
        let opened = d.link_far("docs/far", other.path());
        let refused = Err(error::INVALID.to_string());
        assert_eq!(save_image(&doc, "far", "x", PNG, &[]), refused);
        assert_eq!(add_image(&doc, "far", &picture, &[]), refused);
        assert_eq!(fs::read_dir(other.path()).unwrap().count(), 0);
        let saved = save_image(&doc, "far", "x", PNG, &opened).unwrap();
        assert_eq!((saved.link.as_str(), saved.created), ("far/x.png", true));

        // Not even to compare the content.
        d.link_far("docs/x.png", &other.path().join("x.png"));
        let saved = save_image(&doc, "", "x", PNG, &[]).unwrap();
        assert_eq!(saved.link, "x-1.png");
    }

    #[test]
    fn images_become_data_addresses_and_other_files_do_not() {
        for (plain, coded) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(base64(plain.as_bytes()), coded);
        }
        assert_eq!(base64(&[0xfb, 0xff, 0xfe]), "+//+");
        let d = TestDir::new();
        let png = d.file("a.txt", PNG);
        assert!(data_uri(&png, &[])
            .unwrap()
            .starts_with("data:image/png;base64,iVBORw0KGgpy"));
        let svg = d.file("b.svg", "<svg xmlns='x'></svg>");
        assert!(data_uri(&svg, &[])
            .unwrap()
            .starts_with("data:image/svg+xml;"));
        let text = d.file("secret.png", "not an image");
        assert_eq!(data_uri(&text, &[]), Err(error::NOT_IMAGE.into()));
        assert_eq!(
            data_uri(Path::new(r"\\host\share\a.png"), &[]),
            Err(error::INVALID.into())
        );
        assert_eq!(
            data_uri(Path::new("a.png"), &[]),
            Err(error::INVALID.into())
        );
    }
}
