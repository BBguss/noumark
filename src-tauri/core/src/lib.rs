//! The parts of Noumark that need no window: files, encodings, links and folders.
//!
//! Nothing here depends on Tauri, so `cargo test -p noumark-core` runs on any
//! platform.

pub mod assets;
pub mod check;
pub mod document;
pub mod drafts;
pub mod error;
pub mod files;
pub mod fsutil;
pub mod history;
pub mod index;
pub mod jobs;
pub mod links;
pub mod markdown;
pub mod paths;
pub mod probe;
pub mod scan;
pub mod search;
pub mod text;
pub mod walk;
pub mod window;

#[cfg(test)]
mod testdir;
