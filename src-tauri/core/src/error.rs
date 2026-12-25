//! Errors shown to the user are short codes. The frontend turns a code into
//! text in the chosen language (`error.<code>` in the strings); anything else
//! is a message from Windows and is shown as it is.

use std::path::{Path, PathBuf};
use std::{fmt, io};

pub const BAD_REGEX: &str = "badRegex";
pub const DENIED: &str = "denied";
pub const DISK_FULL: &str = "diskFull";
pub const DRAFT_DAMAGED: &str = "draftDamaged";
pub const EXISTS: &str = "exists";
pub const FOLDER_BUSY: &str = "folderBusy";
pub const FOLDER_CHANGED: &str = "folderChanged";
pub const GONE: &str = "gone";
pub const IMAGE_TOO_LARGE: &str = "imageTooLarge";
pub const INVALID: &str = "invalid";
pub const NAME_CHARS: &str = "nameChars";
pub const NAME_EDGES: &str = "nameEdges";
pub const NAME_EMPTY: &str = "nameEmpty";
pub const NAME_LONG: &str = "nameLong";
pub const NAME_RESERVED: &str = "nameReserved";
pub const NOT_IMAGE: &str = "notImage";
pub const PDF: &str = "pdf";
pub const REFUSED: &str = "refused";
pub const SAVE_FIRST: &str = "saveFirst";
pub const SEARCH_EMPTY: &str = "searchEmpty";
pub const TOO_LARGE: &str = "tooLarge";
pub const TRASH: &str = "trash";
pub const UNSURE: &str = "unsure";

/// A save failed, but the complete new text is in the file `copy`.
#[derive(Debug)]
struct Kept {
    cause: io::Error,
    copy: PathBuf,
}

impl fmt::Display for Kept {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} (kept in {})", self.cause, plain(&self.copy))
    }
}

impl std::error::Error for Kept {}

fn kept(e: &io::Error) -> Option<&Kept> {
    e.get_ref()?.downcast_ref()
}

pub fn with_copy(cause: io::Error, copy: PathBuf) -> io::Error {
    io::Error::new(cause.kind(), Kept { cause, copy })
}

/// Where the complete text is after a failed save.
pub fn copy_of(e: &io::Error) -> Option<&Path> {
    kept(e).map(|k| k.copy.as_path())
}

/// The path without the prefix that Windows puts before resolved paths.
fn plain(p: &Path) -> String {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\UNC\") {
        Some(share) => format!(r"\\{share}"),
        None => s.strip_prefix(r"\\?\").unwrap_or(&s).to_string(),
    }
}

/// The codes for a full disk and a used-up quota.
const FULL: &[i32] = if cfg!(windows) {
    &[112, 39, 1295]
} else {
    &[28, 122]
};

pub fn disk_full() -> io::Error {
    io::Error::from_raw_os_error(FULL[0])
}

/// The code of an error, or the message from Windows. When a copy of the text
/// was kept, a line "kept:<path>" comes before it.
pub fn from_io(e: &io::Error) -> String {
    if let Some(k) = kept(e) {
        return format!("kept:{}\n{}", plain(&k.copy), from_io(&k.cause));
    }
    if e.raw_os_error().is_some_and(|code| FULL.contains(&code)) {
        return DISK_FULL.into();
    }
    match e.kind() {
        io::ErrorKind::AlreadyExists => EXISTS.into(),
        io::ErrorKind::NotFound => GONE.into(),
        io::ErrorKind::PermissionDenied => DENIED.into(),
        _ => e.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_kept_copy_is_named_with_the_reason() {
        let e = with_copy(
            io::ErrorKind::PermissionDenied.into(),
            r"\\?\C:\a b\x.md".into(),
        );
        assert_eq!(from_io(&e), "kept:C:\\a b\\x.md\ndenied");
        assert_eq!(e.kind(), io::ErrorKind::PermissionDenied);
        assert_eq!(copy_of(&e), Some(Path::new(r"\\?\C:\a b\x.md")));
        assert!(e.to_string().ends_with(r"(kept in C:\a b\x.md)"));
        let e = with_copy(disk_full(), r"\\?\UNC\nas\docs\x.md".into());
        assert_eq!(from_io(&e), "kept:\\\\nas\\docs\\x.md\ndiskFull");
        assert_eq!(copy_of(&disk_full()), None);
    }
}
