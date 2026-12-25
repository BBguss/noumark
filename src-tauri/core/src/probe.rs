//! Tells which files are still there without waiting for a drive that doesn't
//! answer, such as a network drive while the computer is somewhere else.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};
use std::{fs, io};

use crate::links;

#[derive(Default)]
pub struct Probe {
    /// Drives with a check that has not come back. They are not asked again
    /// until it does, so waiting threads never pile up.
    busy: Arc<Mutex<HashSet<String>>>,
}

/// `None` when a link on the way leads to another computer.
fn exists(path: &Path, shares: &[String]) -> Option<bool> {
    Some(match fs::metadata(links::reachable(path, shares)?) {
        Ok(_) => true,
        Err(e) => e.kind() == io::ErrorKind::PermissionDenied,
    })
}

/// What can hang on its own: a network share or a drive letter.
fn drive(path: &str) -> String {
    links::network_share(path)
        .unwrap_or_else(|| path.chars().take_while(|c| *c != ':').take(2).collect())
        .to_lowercase()
}

impl Probe {
    /// For each path whether it exists. `None` means unknown: no answer within
    /// `patience`, or a place on another computer that must not be contacted.
    pub fn check(
        &self,
        paths: &[String],
        shares: &[String],
        patience: Duration,
    ) -> Vec<Option<bool>> {
        self.check_with(paths, shares, patience, exists)
    }

    fn check_with(
        &self,
        paths: &[String],
        shares: &[String],
        patience: Duration,
        exists: fn(&Path, &[String]) -> Option<bool>,
    ) -> Vec<Option<bool>> {
        let end = Instant::now() + patience;
        let mut drives: HashMap<String, Vec<(usize, PathBuf)>> = HashMap::new();
        for (i, p) in paths.iter().enumerate() {
            let path = PathBuf::from(p);
            if path.is_absolute() && links::allowed(p, shares) {
                drives.entry(drive(p)).or_default().push((i, path));
            }
        }
        let (tx, rx) = mpsc::channel();
        for (drive, files) in drives {
            let mut busy = self.busy.lock().unwrap_or_else(PoisonError::into_inner);
            if !busy.insert(drive.clone()) {
                continue;
            }
            let (tx, busy) = (tx.clone(), Arc::clone(&self.busy));
            let shares = shares.to_vec();
            thread::spawn(move || {
                for (i, path) in files {
                    let _ = tx.send((i, exists(&path, &shares)));
                }
                busy.lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .remove(&drive);
            });
        }
        drop(tx);
        let mut out = vec![None; paths.len()];
        while let Ok((i, found)) = rx.recv_timeout(end.saturating_duration_since(Instant::now())) {
            out[i] = found;
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    const LONG: Duration = Duration::from_secs(20);

    fn text(p: &Path) -> String {
        p.to_string_lossy().into_owned()
    }

    /// A path on a made-up drive. These tests never touch the disk.
    fn on_drive(letter: char) -> String {
        let root = if cfg!(windows) { "" } else { "/" };
        format!("{root}{letter}:/a.md")
    }

    #[test]
    fn answers_in_the_order_of_the_question() {
        let d = TestDir::new();
        let a = d.file("a.md", "");
        let paths = [
            text(&d.path().join("gone.md")),
            text(&a),
            "relative.md".into(),
        ];
        let probe = Probe::default();
        assert_eq!(
            probe.check(&paths, &[], LONG),
            [Some(false), Some(true), None]
        );
        assert_eq!(probe.check(&[], &[], LONG), []);
    }

    #[test]
    fn other_computers_are_only_asked_when_the_user_opened_something_there() {
        let asked: fn(&Path, &[String]) -> Option<bool> = |_, _| Some(true);
        let paths = ["//nas/notes/a.md".to_string(), on_drive('n')];
        let probe = Probe::default();
        let share = r"\\nas\notes".to_string();
        assert_eq!(
            probe.check_with(&paths, &[], LONG, asked),
            [None, Some(true)]
        );
        assert_eq!(
            probe.check_with(&paths, &[share], LONG, asked),
            [Some(true), Some(true)]
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_link_to_another_computer_is_not_followed() {
        let (d, other) = (TestDir::new(), TestDir::new());
        other.file("a.md", "");
        let opened = d.link_far("far", other.path());
        let paths = ["far", "far/a.md", "gone.md"].map(|p| text(&d.path().join(p)));
        let probe = Probe::default();
        assert_eq!(probe.check(&paths, &[], LONG), [None, None, Some(false)]);
        assert_eq!(
            probe.check(&paths, &opened, LONG),
            [Some(true), Some(true), Some(false)]
        );
    }

    #[test]
    fn a_drive_that_does_not_answer_holds_up_nothing_and_is_asked_once() {
        use std::sync::atomic::{AtomicU32, Ordering};
        static ASKED: AtomicU32 = AtomicU32::new(0);
        let exists: fn(&Path, &[String]) -> Option<bool> = |p, _| {
            if p.to_string_lossy().contains("z:") {
                ASKED.fetch_add(1, Ordering::SeqCst);
                thread::sleep(Duration::from_millis(400));
            }
            Some(true)
        };
        let paths = [on_drive('z'), on_drive('n')];
        let probe = Probe::default();
        let quick = Duration::from_millis(100);
        assert_eq!(
            probe.check_with(&paths, &[], quick, exists),
            [None, Some(true)]
        );
        assert_eq!(
            probe.check_with(&paths, &[], quick, exists),
            [None, Some(true)]
        );
        assert_eq!(ASKED.load(Ordering::SeqCst), 1);
        thread::sleep(Duration::from_millis(500));
        assert_eq!(
            probe.check_with(&paths, &[], LONG, exists),
            [Some(true), Some(true)]
        );
    }
}
