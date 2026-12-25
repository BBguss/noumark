//! Cancellation for long-running work. The frontend picks an id, passes it to
//! the command that starts the work, and can cancel it with the same id.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

#[derive(Default)]
pub struct Jobs(Mutex<HashMap<String, Arc<AtomicBool>>>);

/// Unregisters the job when the work ends, however it ends.
pub struct JobGuard<'a> {
    jobs: &'a Jobs,
    id: String,
    flag: Arc<AtomicBool>,
}

impl Jobs {
    fn map(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<AtomicBool>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Starts a job. A running job with the same id is cancelled first, so
    /// "search as you type" can reuse one id.
    pub fn start(&self, id: &str) -> JobGuard<'_> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Some(old) = self.map().insert(id.to_string(), flag.clone()) {
            old.store(true, Ordering::Relaxed);
        }
        JobGuard {
            jobs: self,
            id: id.to_string(),
            flag,
        }
    }

    /// Returns whether a job with this id was running.
    pub fn cancel(&self, id: &str) -> bool {
        match self.map().get(id) {
            Some(flag) => {
                flag.store(true, Ordering::Relaxed);
                true
            }
            None => false,
        }
    }
}

impl JobGuard<'_> {
    pub fn flag(&self) -> &AtomicBool {
        &self.flag
    }
}

impl Drop for JobGuard<'_> {
    fn drop(&mut self) {
        let mut map = self.jobs.map();
        if map
            .get(&self.id)
            .is_some_and(|f| Arc::ptr_eq(f, &self.flag))
        {
            map.remove(&self.id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancel_reaches_the_running_job_only() {
        let jobs = Jobs::default();
        assert!(!jobs.cancel("s"));
        let job = jobs.start("s");
        assert!(!job.flag().load(Ordering::Relaxed));
        assert!(jobs.cancel("s"));
        assert!(job.flag().load(Ordering::Relaxed));
        drop(job);
        assert!(!jobs.cancel("s"));
    }

    #[test]
    fn restarting_an_id_cancels_the_old_job_and_keeps_the_new_one() {
        let jobs = Jobs::default();
        let old = jobs.start("s");
        let new = jobs.start("s");
        assert!(old.flag().load(Ordering::Relaxed));
        drop(old);
        assert!(!new.flag().load(Ordering::Relaxed));
        assert!(jobs.cancel("s"));
        assert!(new.flag().load(Ordering::Relaxed));
    }
}
