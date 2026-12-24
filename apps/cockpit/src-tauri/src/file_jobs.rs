//! Copy, move and trash on their own threads, with progress and cancel.

use std::collections::HashMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::file_ops::{self, JobKind, Stop, Watch};

/// The least time between two events of a running job.
const EVENT_GAP: Duration = Duration::from_millis(100);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum JobState {
    Running,
    Done,
    Failed,
    Cancelled,
}

/// The `file-job` event.
#[derive(Debug, Clone, Serialize)]
pub struct JobEvent {
    pub id: String,
    pub kind: JobKind,
    pub state: JobState,
    pub current: Option<String>,
    pub items_done: usize,
    pub items_total: usize,
    pub bytes_done: u64,
    pub bytes_total: u64,
    /// The created or moved paths, on the final event.
    pub results: Vec<String>,
    pub error: Option<String>,
}

struct Progress<'a> {
    now: JobEvent,
    landed: Vec<String>,
    cancel: &'a AtomicBool,
    emit: &'a mut dyn FnMut(JobEvent),
    sent: Instant,
}

impl Progress<'_> {
    fn tick(&mut self) {
        if self.sent.elapsed() >= EVENT_GAP {
            self.send();
        }
    }

    fn send(&mut self) {
        self.sent = Instant::now();
        (self.emit)(self.now.clone());
    }
}

impl Watch for Progress<'_> {
    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }
    fn found(&mut self, bytes: u64) {
        self.now.bytes_total += bytes;
        self.tick();
    }
    fn copying(&mut self, path: &Path) {
        self.now.current = path.file_name().map(|n| n.to_string_lossy().into_owned());
        self.tick();
    }
    fn copied(&mut self, bytes: u64) {
        self.now.bytes_done += bytes;
        self.tick();
    }
    fn landed(&mut self, path: &Path) {
        self.landed.push(path.to_string_lossy().into_owned());
    }
    fn item_done(&mut self) {
        self.now.items_done += 1;
        self.tick();
    }
}

/// Does the whole job on this thread. `emit` hears the start, at most ten events a second while
/// it runs, and always one final event.
pub fn run_job(
    id: &str,
    kind: JobKind,
    sources: &[PathBuf],
    dest_dir: Option<&Path>,
    cancel: &AtomicBool,
    emit: &mut dyn FnMut(JobEvent),
) {
    let now = JobEvent {
        id: id.to_string(),
        kind,
        state: JobState::Running,
        current: None,
        items_done: 0,
        items_total: sources.len(),
        bytes_done: 0,
        bytes_total: 0,
        results: Vec::new(),
        error: None,
    };
    let mut progress = Progress { now, landed: Vec::new(), cancel, emit, sent: Instant::now() };
    // A panic must not leave a card on screen or a job in the registry.
    let ended = catch_unwind(AssertUnwindSafe(|| {
        progress.send();
        file_ops::run(kind, sources, dest_dir, id, &mut progress)
    }))
    .unwrap_or_else(|panic| {
        let what = panic
            .downcast_ref::<&str>()
            .map(ToString::to_string)
            .or_else(|| panic.downcast_ref::<String>().cloned())
            .unwrap_or_default();
        Err(Stop::Failed(format!("Stopped by an internal error: {what}")))
    });
    progress.now.state = match ended {
        Ok(()) => JobState::Done,
        Err(Stop::Cancelled) => JobState::Cancelled,
        Err(Stop::Failed(error)) => {
            progress.now.error = Some(error);
            JobState::Failed
        }
    };
    progress.now.current = None;
    progress.now.results = std::mem::take(&mut progress.landed);
    progress.send();
}

/// The cancel switches of the running jobs.
#[derive(Default)]
pub struct Jobs(Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>);

impl Jobs {
    fn running(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<AtomicBool>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Runs the job on its own thread and returns its id.
    pub fn start(
        &self,
        kind: JobKind,
        sources: Vec<PathBuf>,
        dest_dir: Option<PathBuf>,
        mut emit: impl FnMut(JobEvent) + Send + 'static,
    ) -> Result<String, String> {
        let id = uuid::Uuid::new_v4().simple().to_string();
        let cancel = Arc::new(AtomicBool::new(false));
        self.running().insert(id.clone(), cancel.clone());
        let (job, jobs) = (id.clone(), Jobs(self.0.clone()));
        std::thread::Builder::new()
            .name("file-job".into())
            .spawn(move || {
                run_job(&job, kind, &sources, dest_dir.as_deref(), &cancel, &mut emit);
                jobs.running().remove(&job);
            })
            .map_err(|e| {
                self.running().remove(&id);
                format!("Could not start: {e}")
            })?;
        Ok(id)
    }

    /// Whether this file name is the unfinished copy of a job that is running. What a crash
    /// left behind is listed, so that it can be found and removed.
    pub fn is_temporary_copy(&self, name: &str) -> bool {
        name.strip_prefix('.')
            .and_then(|n| n.strip_suffix(".tmp"))
            .and_then(|n| n.rsplit_once(".tony-"))
            .is_some_and(|(_, id)| self.running().contains_key(id))
    }

    /// Asks a job to stop. False when there is none with this id.
    pub fn cancel(&self, id: &str) -> bool {
        let running = self.running();
        let job = running.get(id);
        if let Some(cancel) = job {
            cancel.store(true, Ordering::Relaxed);
        }
        job.is_some()
    }
}
