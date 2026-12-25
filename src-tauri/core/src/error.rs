//! Errors shown to the user are short codes. The frontend turns a code into
//! text in the chosen language (`error.<code>` in the strings); anything else
//! is a message from Windows and is shown as it is.

use std::io;

pub const BAD_REGEX: &str = "badRegex";
pub const DENIED: &str = "denied";
pub const DRAFT_DAMAGED: &str = "draftDamaged";
pub const EXISTS: &str = "exists";
pub const FOLDER_BUSY: &str = "folderBusy";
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

pub fn from_io(e: &io::Error) -> String {
    match e.kind() {
        io::ErrorKind::AlreadyExists => EXISTS.into(),
        io::ErrorKind::NotFound => GONE.into(),
        io::ErrorKind::PermissionDenied => DENIED.into(),
        _ => e.to_string(),
    }
}
