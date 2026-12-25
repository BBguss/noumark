//! The parts of Noumark that need no window: files, encodings, links and folders.
//!
//! Nothing here depends on Tauri, so `cargo test -p noumark-core` runs on any
//! platform.

pub mod links;
pub mod paths;
pub mod scan;
pub mod window;

#[cfg(test)]
mod testdir;
