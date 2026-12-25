//! Everything Noumark does with files that does not need a window.
//!
//! This crate knows nothing about Tauri, so its tests run on any platform.
//! `src-tauri/src/commands.rs` exposes it to the frontend.

pub mod assets;
pub mod check;
pub mod drafts;
pub mod error;
pub mod files;
pub mod fsutil;
pub mod history;
pub mod index;
pub mod jobs;
pub mod markdown;
pub mod search;
pub mod walk;

#[cfg(test)]
pub(crate) mod testdir;
