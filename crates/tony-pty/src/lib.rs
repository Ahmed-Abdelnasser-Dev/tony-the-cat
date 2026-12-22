mod input;

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use anyhow::Context;
use input::PtyInput;
use tony_core::ToolResolver;
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;

/// Available terminal shell runtime discovered on the host.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShellOption {
    pub id: String,
    pub name: String,
    pub program: String,
    pub args: Vec<String>,
    pub is_default: bool,
}

/// Parameters for launching an embedded PTY process inside a **Pane**.
#[derive(Debug, Clone)]
pub struct PtySpawnConfig {
    pub pane_id: String,
    pub cwd: Option<PathBuf>,
    pub program: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    /// Inherited variables the program must not see. `env` wins over this.
    pub env_remove: Vec<String>,
    pub cols: u16,
    pub rows: u16,
}

/// Asynchronous output or lifecycle event emitted by a live PTY session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PtyEvent {
    /// `end` counts the bytes `session` has written so far, this chunk included.
    Output { pane_id: String, data: Vec<u8>, session: u64, end: u64 },
    Exited { pane_id: String, code: Option<u32> },
}

/// Recent output of a Pane's current session.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Backlog {
    pub data: Vec<u8>,
    pub session: u64,
    /// Bytes the session has written so far; `data` ends exactly there.
    pub end: u64,
}

/// Discovers installed shells on Linux/macOS/Windows via `ToolResolver`.
#[must_use]
pub fn detect_available_shells(resolver: &dyn ToolResolver) -> Vec<ShellOption> {
    let default_cmd = resolver.resolve_env_command("SHELL", &[]);
    let default_path = default_cmd.as_ref().and_then(|v| v.first()).cloned();
    let default_basename = default_path
        .as_deref()
        .and_then(|p| Path::new(p).file_name())
        .and_then(|s| s.to_str())
        .map(str::to_lowercase);

    #[cfg(windows)]
    let candidates: &[(&str, &str, &[&str])] = &[
        ("pwsh", "PowerShell 7", &["-NoLogo"]),
        ("powershell", "Windows PowerShell", &["-NoLogo"]),
        ("cmd", "Command Prompt", &[]),
        ("bash", "Git Bash", &["--login"]),
    ];

    #[cfg(not(windows))]
    let candidates: &[(&str, &str, &[&str])] = &[
        ("zsh", "Zsh", &["-l"]),
        ("bash", "Bash", &["-l"]),
        ("fish", "Fish", &["-l"]),
        ("pwsh", "PowerShell", &["-NoLogo"]),
        ("sh", "POSIX sh", &[]),
    ];

    let mut out = Vec::new();
    for (id, name, args) in candidates {
        let Some(bin) = resolver.resolve_binary(&[id]) else {
            continue;
        };
        let is_default = match default_basename.as_deref() {
            Some(def) => def == *id || def.trim_end_matches(".exe") == *id,
            None => is_fallback_default(id, &out),
        };
        out.push(ShellOption {
            id: (*id).to_string(),
            name: (*name).to_string(),
            program: bin.display().to_string(),
            args: args.iter().map(|s| (*s).to_string()).collect(),
            is_default,
        });
    }

    if let Some(def_path) = default_path
        && !out.iter().any(|s| s.is_default)
    {
        let id = Path::new(&def_path)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("shell")
            .to_string();
        out.insert(
            0,
            ShellOption {
                name: id.clone(),
                id,
                program: def_path,
                args: Vec::new(),
                is_default: true,
            },
        );
    }

    out
}

/// Picks the default shell when `SHELL` is unset: the first candidate found.
/// On Windows Git Bash is listed but never chosen implicitly, so a bare
/// `bash.exe` does not outrank Command Prompt (order: pwsh, powershell, cmd).
#[cfg(windows)]
fn is_fallback_default(id: &str, found: &[ShellOption]) -> bool {
    id != "bash" && !found.iter().any(|s| s.is_default)
}

#[cfg(not(windows))]
fn is_fallback_default(_id: &str, found: &[ShellOption]) -> bool {
    found.is_empty()
}

const MAX_BACKLOG_BYTES: usize = 2 * 1024 * 1024;
const HISTORY_COMPACT_AT: u64 = 8 * 1024 * 1024;
const HISTORY_KEEP: u64 = 4 * 1024 * 1024;

/// File name (without directory) of the on-disk history for `pane_id`: characters outside
/// `[A-Za-z0-9_-]` become `_`, plus a `.log` suffix.
#[must_use]
pub fn history_file_name(pane_id: &str) -> String {
    let mut name: String = pane_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    name.push_str(".log");
    name
}

/// Creates `dir` (and parents); owner-only on Unix because history can contain secrets.
fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)
    }
    #[cfg(not(unix))]
    {
        std::fs::create_dir_all(dir)
    }
}

/// Opens `path` for writing (create + truncate when `truncate`), mode 0o600 on Unix.
fn open_private(path: &Path, truncate: bool) -> std::io::Result<File> {
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(truncate);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.open(path)
}

fn open_private_append(path: &Path) -> std::io::Result<File> {
    let mut opts = std::fs::OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.open(path)
}

/// Rewrites `path` to its last `keep` bytes (starting at a line boundary) once it exceeds
/// `compact_at`. Returns the resulting file size.
fn compact_history(path: &Path, compact_at: u64, keep: u64) -> std::io::Result<u64> {
    let len = std::fs::metadata(path)?.len();
    if len <= compact_at {
        return Ok(len);
    }
    let mut file = File::open(path)?;
    let start = len.saturating_sub(keep);
    file.seek(SeekFrom::Start(start))?;
    let mut tail = Vec::with_capacity(usize::try_from(len - start).unwrap_or(0));
    file.read_to_end(&mut tail)?;
    drop(file);
    let tail = match tail.iter().position(|b| *b == b'\n') {
        Some(i) if start > 0 => &tail[i + 1..],
        _ => &tail[..],
    };
    let mut tmp_name = path.as_os_str().to_os_string();
    tmp_name.push(".tmp");
    let tmp = PathBuf::from(tmp_name);
    let result = open_private(&tmp, true)
        .and_then(|mut f| f.write_all(tail))
        .and_then(|()| std::fs::rename(&tmp, path));
    if let Err(e) = result {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(tail.len() as u64)
}

/// Buffered append-only history file owned by one reader thread.
struct HistoryWriter {
    path: PathBuf,
    writer: Option<BufWriter<File>>,
    size: u64,
}

impl HistoryWriter {
    fn open(path: PathBuf) -> std::io::Result<Self> {
        if let Some(parent) = path.parent() {
            create_private_dir(parent)?;
        }
        let size = compact_history(&path, HISTORY_COMPACT_AT, HISTORY_KEEP).unwrap_or(0);
        let file = open_private_append(&path)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
        }
        Ok(Self {
            path,
            writer: Some(BufWriter::new(file)),
            size,
        })
    }

    fn append(&mut self, chunk: &[u8]) -> std::io::Result<()> {
        let Some(w) = self.writer.as_mut() else {
            return Ok(());
        };
        w.write_all(chunk)?;
        self.size += chunk.len() as u64;
        // Chunks are small (<= 4 KiB), so flushing each one keeps idle sessions durable
        // even if the process exits without running the reader's EOF flush.
        self.flush()?;
        if self.size > HISTORY_COMPACT_AT {
            // Release the handle so the rewrite can replace the file on Windows.
            self.writer = None;
            self.size = compact_history(&self.path, HISTORY_COMPACT_AT, HISTORY_KEEP)?;
            let file = open_private_append(&self.path)?;
            self.writer = Some(BufWriter::new(file));
        }
        Ok(())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        if let Some(w) = self.writer.as_mut() {
            w.flush()?;
        }
        Ok(())
    }
}

struct ActivePty {
    master: Box<dyn MasterPty + Send>,
    input: Arc<PtyInput>,
    child: Box<dyn Child + Send + Sync>,
    pid: Option<u32>,
    generation: u64,
}

/// Thread-safe registry owning live `portable-pty` sessions keyed by `pane_id`.
#[derive(Clone)]
pub struct PtyRegistry {
    tx: mpsc::UnboundedSender<PtyEvent>,
    sessions: Arc<Mutex<HashMap<String, ActivePty>>>,
    backlogs: Arc<Mutex<HashMap<String, Backlog>>>,
    history_dir: Option<PathBuf>,
    next_generation: Arc<AtomicU64>,
}

impl PtyRegistry {
    /// Creates an empty registry forwarding PTY output and exit events to `event_tx`.
    #[must_use]
    pub fn new(event_tx: mpsc::UnboundedSender<PtyEvent>) -> Self {
        Self {
            tx: event_tx,
            sessions: Arc::new(Mutex::new(HashMap::new())),
            backlogs: Arc::new(Mutex::new(HashMap::new())),
            history_dir: None,
            next_generation: Arc::new(AtomicU64::new(1)),
        }
    }

    /// Like [`PtyRegistry::new`], but persists each pane's output under `dir` so it can be
    /// restored after the process is gone.
    #[must_use]
    pub fn with_history_dir(event_tx: mpsc::UnboundedSender<PtyEvent>, dir: PathBuf) -> Self {
        let mut registry = Self::new(event_tx);
        registry.history_dir = Some(dir);
        registry
    }

    fn history_path(&self, pane_id: &str) -> Option<PathBuf> {
        self.history_dir.as_ref().map(|d| d.join(history_file_name(pane_id)))
    }

    /// Returns up to `MAX_BACKLOG_BYTES` from the end of the saved history for `pane_id`.
    /// When the file is longer than that window the result starts after the first newline.
    #[must_use]
    pub fn saved_history(&self, pane_id: &str) -> Vec<u8> {
        let Some(path) = self.history_path(pane_id) else {
            return Vec::new();
        };
        let read = || -> std::io::Result<Vec<u8>> {
            let mut file = File::open(&path)?;
            let len = file.metadata()?.len();
            let window = len.min(MAX_BACKLOG_BYTES as u64);
            file.seek(SeekFrom::Start(len - window))?;
            let mut buf = Vec::with_capacity(window as usize);
            file.read_to_end(&mut buf)?;
            if window < len {
                match buf.iter().position(|b| *b == b'\n') {
                    Some(i) => {
                        buf.drain(..=i);
                    }
                    None => buf.clear(),
                }
            }
            Ok(buf)
        };
        read().unwrap_or_default()
    }

    /// Deletes the saved history file for `pane_id`.
    pub fn forget_history(&self, pane_id: &str) {
        if let Some(path) = self.history_path(pane_id) {
            let mut tmp = path.as_os_str().to_os_string();
            tmp.push(".tmp");
            let _ = std::fs::remove_file(PathBuf::from(tmp));
            let _ = std::fs::remove_file(path);
        }
    }

    /// Spawns a new PTY process for `config.pane_id`, replacing any previous session with that ID.
    pub fn spawn(&self, config: PtySpawnConfig) -> anyhow::Result<()> {
        let _ = self.close(&config.pane_id);
        {
            let mut backlogs = self.backlogs.lock().expect("pty backlogs lock");
            backlogs.insert(config.pane_id.clone(), Backlog::default());
        }

        let pty_system = native_pty_system();
        let cols = config.cols.max(20);
        let rows = config.rows.max(5);
        let pair = pty_system
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .context("opening pseudo-terminal")?;

        let mut cmd = CommandBuilder::new(&config.program);
        for arg in &config.args {
            cmd.arg(arg);
        }
        if let Some(cwd) = &config.cwd
            && cwd.is_dir()
        {
            cmd.cwd(cwd);
        }
        for name in &config.env_remove {
            cmd.env_remove(name);
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        for (k, v) in &config.env {
            cmd.env(k, v);
        }

        let mut child = pair
            .slave
            .spawn_command(cmd)
            .with_context(|| format!("spawning `{}` inside PTY", config.program))?;
        drop(pair.slave);

        let pid = child.process_id();
        let (mut reader, input) = match open_master_io(&*pair.master) {
            Ok(io) => io,
            Err(err) => {
                kill_child_and_group(&mut *child, pid);
                return Err(err);
            }
        };
        let generation = self.next_generation.fetch_add(1, Ordering::Relaxed);

        {
            let mut map = self.sessions.lock().expect("pty registry lock");
            map.insert(
                config.pane_id.clone(),
                ActivePty {
                    master: pair.master,
                    input,
                    child,
                    pid,
                    generation,
                },
            );
        }

        let pane_id = config.pane_id;
        let pane_id_for_err = pane_id.clone();
        let tx = self.tx.clone();
        let sessions = Arc::clone(&self.sessions);
        let backlogs = Arc::clone(&self.backlogs);
        let exit_slot: Arc<Mutex<Option<u32>>> = Arc::new(Mutex::new(None));
        let mut history = self.history_path(&pane_id).and_then(|path| {
            HistoryWriter::open(path)
                .map_err(|e| eprintln!("tony-pty: history disabled for pane '{pane_id}': {e}"))
                .ok()
        });

        #[cfg(windows)]
        spawn_conpty_exit_watcher(
            pane_id.clone(),
            pid,
            Arc::clone(&sessions),
            Arc::clone(&exit_slot),
        )?;

        let spawn_res = std::thread::Builder::new()
            .name(format!("pty-reader-{pane_id}"))
            .spawn(move || {
                let mut buf = [0u8; 4096];
                let mut end = 0u64;
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            let is_current = {
                                let map = sessions.lock().expect("pty registry lock");
                                map.get(&pane_id)
                                    .is_some_and(|a| a.generation == generation)
                            };
                            if !is_current {
                                break;
                            }
                            let chunk = &buf[..n];
                            end += n as u64;
                            {
                                let mut map = backlogs.lock().expect("pty backlogs lock");
                                if let Some(entry) = map.get_mut(&pane_id) {
                                    append_capped_backlog(&mut entry.data, chunk, MAX_BACKLOG_BYTES);
                                    entry.session = generation;
                                    entry.end = end;
                                }
                            }
                            if let Some(h) = history.as_mut()
                                && let Err(e) = h.append(chunk)
                            {
                                eprintln!("tony-pty: history disabled for pane '{pane_id}': {e}");
                                history = None;
                            }
                            let _ = tx.send(PtyEvent::Output {
                                pane_id: pane_id.clone(),
                                data: chunk.to_vec(),
                                session: generation,
                                end,
                            });
                        }
                    }
                }

                if let Some(h) = history.as_mut() {
                    let _ = h.flush();
                }
                let recorded_exit = exit_slot.lock().expect("pty exit slot lock").take();
                let mut was_current = recorded_exit.is_some();
                let exit_code = recorded_exit.or_else(|| {
                    // Only our own session: a respawned pane has a different generation and must stay.
                    // The guard is released before waiting on the (already closed) child.
                    let mut active = remove_session_if_generation(&sessions, &pane_id, generation)?;
                    was_current = true;
                    active
                        .child
                        .try_wait()
                        .ok()
                        .flatten()
                        .map(|status| status.exit_code())
                        .or_else(|| active.child.wait().ok().map(|status| status.exit_code()))
                });
                if was_current {
                    let _ = tx.send(PtyEvent::Exited {
                        pane_id,
                        code: exit_code,
                    });
                }
            })
            .context("spawning PTY reader thread");

        if let Err(err) = spawn_res {
            if let Some(mut active) = remove_session_if_generation(&self.sessions, &pane_id_for_err, generation) {
                kill_child_and_group(&mut *active.child, active.pid);
            }
            return Err(err);
        }

        Ok(())
    }

    /// Writes raw input bytes to the PTY associated with `pane_id`.
    ///
    /// Waits while the program is not reading, so call it off the UI thread. Fails once the
    /// **Pane** is closed or the program has exited.
    pub fn write(&self, pane_id: &str, data: &[u8]) -> anyhow::Result<()> {
        let input = {
            let map = self.sessions.lock().expect("pty registry lock");
            let Some(active) = map.get(pane_id) else {
                anyhow::bail!("no active PTY for pane '{pane_id}'");
            };
            Arc::clone(&active.input)
        };
        input
            .write_all(data)
            .with_context(|| format!("writing to pane '{pane_id}'"))
    }

    /// Process id of the child running in `pane_id`, if it is active and the id is known.
    #[must_use]
    pub fn pid(&self, pane_id: &str) -> Option<u32> {
        let map = self.sessions.lock().expect("pty registry lock");
        map.get(pane_id).and_then(|a| a.pid)
    }

    /// `(pane_id, pid)` of every active PTY whose process id is known.
    #[must_use]
    pub fn pids(&self) -> Vec<(String, u32)> {
        let map = self.sessions.lock().expect("pty registry lock");
        map.iter()
            .filter_map(|(id, a)| a.pid.map(|p| (id.clone(), p)))
            .collect()
    }

    /// Resizes the PTY grid for `pane_id`.
    pub fn resize(&self, pane_id: &str, cols: u16, rows: u16) -> anyhow::Result<()> {
        let map = self.sessions.lock().expect("pty registry lock");
        let Some(active) = map.get(pane_id) else {
            anyhow::bail!("no active PTY for pane '{pane_id}'");
        };
        active.master.resize(PtySize {
            rows: rows.max(5),
            cols: cols.max(20),
            pixel_width: 0,
            pixel_height: 0,
        })?;
        Ok(())
    }

    /// Returns buffered output emitted so far for `pane_id` (bounded to `MAX_BACKLOG_BYTES`).
    #[must_use]
    pub fn backlog(&self, pane_id: &str) -> Backlog {
        let map = self.backlogs.lock().expect("pty backlogs lock");
        map.get(pane_id)
            .map(|b| Backlog {
                data: b.data[b.data.len().saturating_sub(MAX_BACKLOG_BYTES)..].to_vec(),
                ..*b
            })
            .unwrap_or_default()
    }

    /// Terminates and removes the PTY session for `pane_id`.
    pub fn close(&self, pane_id: &str) -> bool {
        let removed = {
            let mut map = self.sessions.lock().expect("pty registry lock");
            map.remove(pane_id)
        };
        {
            let mut backlogs = self.backlogs.lock().expect("pty backlogs lock");
            backlogs.remove(pane_id);
        }
        if let Some(mut active) = removed {
            active.input.cancel();
            kill_child_and_group(&mut *active.child, active.pid);
            true
        } else {
            false
        }
    }

    /// Returns `true` when `pane_id` still has an active running PTY process.
    #[must_use]
    pub fn is_running(&self, pane_id: &str) -> bool {
        let mut map = self.sessions.lock().expect("pty registry lock");
        let Some(active) = map.get_mut(pane_id) else {
            return false;
        };
        matches!(active.child.try_wait(), Ok(None))
    }

    /// Returns `true` when the PTY has an active foreground child process (e.g., build or AI CLI).
    #[must_use]
    pub fn has_active_child(&self, pane_id: &str) -> bool {
        // Copy what the scan needs and release the registry lock first: the process scan is slow.
        let pid = {
            let mut map = self.sessions.lock().expect("pty registry lock");
            let Some(active) = map.get_mut(pane_id) else {
                return false;
            };
            if !matches!(active.child.try_wait(), Ok(None)) {
                return false;
            }
            active.pid
        };
        #[cfg(target_os = "linux")]
        if let Some(pid) = pid {
            return linux_pid_has_children(pid);
        }
        #[cfg(windows)]
        if let Some(pid) = pid {
            return windows_pid_has_children(pid);
        }
        let _ = pid;
        true
    }

    /// Deletes saved history files whose pane id is not in `known_pane_ids` (startup sweep).
    pub fn retain_history(&self, known_pane_ids: &[String]) {
        let Some(dir) = self.history_dir.as_ref() else {
            return;
        };
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        let keep: std::collections::HashSet<String> =
            known_pane_ids.iter().map(|id| history_file_name(id)).collect();
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let is_log = std::path::Path::new(&name)
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("log"));
            if is_log && !keep.contains(&name) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// `true` when some process other than ConPTY's own helper (`conhost.exe` / `OpenConsole.exe`)
/// has `pid` as its parent.
#[cfg(windows)]
fn windows_pid_has_children(pid: u32) -> bool {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

    let Ok(mut system) = System::new() else {
        // Cannot inspect processes: stay on the safe side and ask for confirmation.
        return true;
    };
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    let parent = Pid::from_u32(pid);
    system.processes().values().any(|p| {
        p.parent() == Some(parent) && !is_conpty_helper(&p.name().to_string_lossy())
    })
}

#[cfg(windows)]
fn is_conpty_helper(name: &str) -> bool {
    name.eq_ignore_ascii_case("conhost.exe") || name.eq_ignore_ascii_case("openconsole.exe")
}

#[cfg(target_os = "linux")]
fn linux_pid_has_children(pid: u32) -> bool {
    let Ok(tasks) = std::fs::read_dir(format!("/proc/{pid}/task")) else {
        return false;
    };
    for entry in tasks.flatten() {
        let children_path = entry.path().join("children");
        if let Ok(raw) = std::fs::read_to_string(children_path) {
            for child_pid in raw.split_whitespace() {
                if !linux_pid_is_zombie(child_pid) {
                    return true;
                }
            }
        }
    }
    false
}

#[cfg(target_os = "linux")]
fn linux_pid_is_zombie(pid_str: &str) -> bool {
    let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid_str}/stat")) else {
        return true;
    };
    // Field 3 (after the last ')') is process state; 'Z' is zombie, 'X' is dead.
    let Some((_, after_comm)) = stat.rsplit_once(')') else {
        return false;
    };
    matches!(after_comm.split_whitespace().next(), Some("Z" | "X" | "x"))
}

/// Opens both directions of a PTY master.
fn open_master_io(master: &(dyn MasterPty + Send)) -> anyhow::Result<(Box<dyn Read + Send>, Arc<PtyInput>)> {
    #[cfg(unix)]
    {
        use input::unix::{BlockingReader, Readiness, set_nonblocking};

        let fd = master.as_raw_fd().context("PTY master has no file descriptor")?;
        set_nonblocking(fd).context("making PTY non-blocking")?;
        let reader = BlockingReader {
            inner: master.try_clone_reader().context("cloning PTY reader")?,
            ready: Readiness::of(fd).context("watching PTY output")?,
        };
        let writer = master.take_writer().context("taking PTY writer")?;
        let ready = Readiness::of(fd).context("watching PTY input")?;
        Ok((Box::new(reader), Arc::new(PtyInput::new(writer, ready))))
    }
    #[cfg(not(unix))]
    {
        let reader = master.try_clone_reader().context("cloning PTY reader")?;
        let writer = master.take_writer().context("taking PTY writer")?;
        Ok((reader, Arc::new(PtyInput::new(writer))))
    }
}

/// Kills the child process and, on Unix, its entire process group (which `portable-pty` created
/// via `setsid`, so `pgid == pid`) so orphaned descendants don't keep the slave PTY fd open.
fn kill_child_and_group(child: &mut (dyn Child + Send + Sync), pid: Option<u32>) {
    #[cfg(unix)]
    if let Some(p) = pid
        && let Ok(pgid) = i32::try_from(p)
        && pgid > 1
    {
        unsafe extern "C" {
            fn kill(pid: i32, sig: i32) -> i32;
        }
        // SIGHUP (1) then SIGKILL (9) to the entire process group (-pgid).
        unsafe {
            let _ = kill(-pgid, 1);
            let _ = kill(-pgid, 9);
        }
    }
    let _ = pid;
    let _ = child.kill();
    let _ = child.wait();
}

/// ConPTY keeps its output pipe open after the child exits until the pseudo console is closed,
/// so the reader thread never sees EOF on its own. This watcher notices the child exit, gives
/// pending output a moment to drain, then drops the session (closing the pseudo console) so the
/// reader reaches EOF and emits `PtyEvent::Exited`.
#[cfg(windows)]
fn spawn_conpty_exit_watcher(
    pane_id: String,
    pid: Option<u32>,
    sessions: Arc<Mutex<HashMap<String, ActivePty>>>,
    exit_slot: Arc<Mutex<Option<u32>>>,
) -> anyhow::Result<()> {
    use std::time::Duration;

    std::thread::Builder::new()
        .name(format!("pty-exit-watch-{pane_id}"))
        .spawn(move || {
            loop {
                std::thread::sleep(Duration::from_millis(100));
                let mut map = sessions.lock().expect("pty registry lock");
                let Some(active) = map.get_mut(&pane_id) else {
                    return;
                };
                if active.pid != pid {
                    return;
                }
                let Ok(Some(status)) = active.child.try_wait() else {
                    continue;
                };
                *exit_slot.lock().expect("pty exit slot lock") = Some(status.exit_code());
                drop(map);
                std::thread::sleep(Duration::from_millis(300));
                let removed = {
                    let mut map = sessions.lock().expect("pty registry lock");
                    match map.get(&pane_id) {
                        Some(active) if active.pid == pid => map.remove(&pane_id),
                        _ => None,
                    }
                };
                drop(removed);
                return;
            }
        })
        .context("spawning PTY exit watcher thread")?;
    Ok(())
}

/// Removes and returns the session of `pane_id` only when it is still the one with `generation`.
/// The registry lock is released before returning, so callers can wait on the child freely.
fn remove_session_if_generation(
    sessions: &Mutex<HashMap<String, ActivePty>>,
    pane_id: &str,
    generation: u64,
) -> Option<ActivePty> {
    let mut map = sessions.lock().expect("pty registry lock");
    if map.get(pane_id).is_some_and(|a| a.generation == generation) {
        map.remove(pane_id)
    } else {
        None
    }
}

/// Removes and returns the session of `pane_id` only when it is still the one with `pid`.
/// The registry lock is released before returning, so callers can wait on the child freely.
#[cfg(any(windows, test))]
fn remove_session_if_pid(
    sessions: &Mutex<HashMap<String, ActivePty>>,
    pane_id: &str,
    pid: Option<u32>,
) -> Option<ActivePty> {
    let mut map = sessions.lock().expect("pty registry lock");
    if map.get(pane_id).is_some_and(|a| a.pid == pid) {
        map.remove(pane_id)
    } else {
        None
    }
}

fn append_capped_backlog(buf: &mut Vec<u8>, chunk: &[u8], limit: usize) {
    if chunk.len() >= limit {
        buf.clear();
        buf.extend_from_slice(&chunk[chunk.len() - limit..]);
        return;
    }
    buf.extend_from_slice(chunk);
    // Amortised trimming: let the buffer reach 2x the cap before draining back to it, so a
    // full buffer does not memmove ~`limit` bytes per chunk. Readers take the last `limit` bytes.
    if buf.len() > limit * 2 {
        buf.drain(..buf.len() - limit);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn echo_config(pane: &str) -> PtySpawnConfig {
        #[cfg(windows)]
        let (program, args) = ("cmd".to_string(), vec!["/C".to_string(), "echo hello".to_string()]);
        #[cfg(not(windows))]
        let (program, args) = ("sh".to_string(), vec!["-c".to_string(), "echo hello".to_string()]);
        PtySpawnConfig {
            pane_id: pane.to_string(),
            cwd: None,
            program,
            args,
            env: Vec::new(),
            env_remove: vec![],
            cols: 80,
            rows: 24,
        }
    }

    /// Drains events until `Exited`, answering ConPTY's cursor-position query (`ESC[6n`) the
    /// way a real terminal would; without a reply ConPTY holds back the child's output.
    async fn wait_exit(reg: &PtyRegistry, rx: &mut mpsc::UnboundedReceiver<PtyEvent>) -> bool {
        let mut saw_output = false;
        loop {
            match tokio::time::timeout(Duration::from_secs(10), rx.recv()).await {
                Ok(Some(PtyEvent::Output { pane_id, data, .. })) => {
                    saw_output = true;
                    if data.windows(4).any(|w| w == b"[6n") {
                        let _ = reg.write(&pane_id, b"[1;1R");
                    }
                }
                Ok(Some(PtyEvent::Exited { .. })) => return saw_output,
                _ => panic!("timed out waiting for PTY exit"),
            }
        }
    }

    fn rt() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap()
    }

    #[test]
    fn history_persists_after_close() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let reg = PtyRegistry::with_history_dir(tx, dir.path().to_path_buf());
        reg.spawn(echo_config("p1")).unwrap();
        assert!(rt().block_on(wait_exit(&reg, &mut rx)));
        reg.close("p1");
        let saved = String::from_utf8_lossy(&reg.saved_history("p1")).to_string();
        assert!(saved.contains("hello"), "saved: {saved:?}");
    }

    #[test]
    fn forget_history_deletes_file() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = mpsc::unbounded_channel();
        let reg = PtyRegistry::with_history_dir(tx, dir.path().to_path_buf());
        let file = dir.path().join(history_file_name("a/b"));
        std::fs::write(&file, b"x\n").unwrap();
        assert_eq!(reg.saved_history("a/b"), b"x\n");
        reg.forget_history("a/b");
        assert!(!file.exists());
        assert!(reg.saved_history("a/b").is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn history_file_and_dir_are_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let hist = dir.path().join("hist");
        let path = hist.join("p.log");
        std::fs::create_dir_all(&hist).unwrap();
        std::fs::write(&path, b"old").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        let _w = HistoryWriter::open(path.clone()).unwrap();
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        let fresh = dir.path().join("a/b");
        create_private_dir(&fresh).unwrap();
        assert_eq!(std::fs::metadata(&fresh).unwrap().permissions().mode() & 0o777, 0o700);
    }

    #[test]
    fn history_file_name_is_sanitised() {
        assert_eq!(history_file_name("pane-1_x"), "pane-1_x.log");
        assert_eq!(history_file_name("../a b"), "___a_b.log");
    }

    #[test]
    fn saved_history_starts_at_line_boundary_when_truncated() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = mpsc::unbounded_channel();
        let reg = PtyRegistry::with_history_dir(tx, dir.path().to_path_buf());
        let mut data = Vec::new();
        let mut i = 0u32;
        while data.len() < 3 * 1024 * 1024 {
            data.extend_from_slice(format!("line-{i:08}\n").as_bytes());
            i += 1;
        }
        std::fs::write(dir.path().join(history_file_name("big")), &data).unwrap();
        let saved = reg.saved_history("big");
        assert!(saved.len() <= MAX_BACKLOG_BYTES && !saved.is_empty());
        assert!(saved.starts_with(b"line-"), "starts mid-line");
        assert!(saved.ends_with(b"\n"));
        assert_eq!(saved.len() % 14, 0);
    }

    #[test]
    fn compaction_keeps_tail() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("h.log");
        let mut data = Vec::new();
        for i in 0..100 {
            data.extend_from_slice(format!("l{i:03}\n").as_bytes());
        }
        std::fs::write(&path, &data).unwrap();
        assert_eq!(compact_history(&path, 1000, 100).unwrap(), 500);
        let size = compact_history(&path, 400, 100).unwrap();
        let kept = std::fs::read(&path).unwrap();
        assert_eq!(kept.len() as u64, size);
        assert!(kept.len() <= 100 && kept.starts_with(b"l"));
        assert!(kept.ends_with(b"l099\n"));
    }

    #[test]
    fn unwritable_history_dir_does_not_break_output() {
        let dir = tempfile::tempdir().unwrap();
        let blocker = dir.path().join("not-a-dir");
        std::fs::write(&blocker, b"file").unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let reg = PtyRegistry::with_history_dir(tx, blocker);
        reg.spawn(echo_config("p2")).unwrap();
        assert!(rt().block_on(wait_exit(&reg, &mut rx)));
        assert!(String::from_utf8_lossy(&reg.backlog("p2").data).contains("hello"));
    }

    #[test]
    fn backlog_cap_is_2_mib() {
        assert_eq!(MAX_BACKLOG_BYTES, 2 * 1024 * 1024);
        let mut buf = Vec::new();
        for _ in 0..(3 * MAX_BACKLOG_BYTES / 4096) {
            append_capped_backlog(&mut buf, &[b'a'; 4096], MAX_BACKLOG_BYTES);
            assert!(buf.len() <= MAX_BACKLOG_BYTES * 2);
        }
        append_capped_backlog(&mut buf, b"tail", MAX_BACKLOG_BYTES);
        assert!(buf.len() >= MAX_BACKLOG_BYTES);
        assert!(buf.ends_with(b"tail"));
    }

    #[test]
    fn backlog_returns_at_most_cap_bytes() {
        let (tx, _rx) = mpsc::unbounded_channel();
        let reg = PtyRegistry::new(tx);
        {
            let mut m = reg.backlogs.lock().unwrap();
            let mut v = vec![b'a'; MAX_BACKLOG_BYTES + 1000];
            v.extend_from_slice(b"tail");
            m.insert("p".into(), Backlog { data: v, ..Backlog::default() });
        }
        let b = reg.backlog("p").data;
        assert_eq!(b.len(), MAX_BACKLOG_BYTES);
        assert!(b.ends_with(b"tail"));
    }

    #[test]
    fn history_is_readable_while_session_is_still_open() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let reg = PtyRegistry::with_history_dir(tx, dir.path().to_path_buf());
        reg.spawn(echo_config("live")).unwrap();
        let mut got = false;
        rt().block_on(async {
            for _ in 0..200 {
                match tokio::time::timeout(Duration::from_secs(10), rx.recv()).await {
                    Ok(Some(PtyEvent::Output { pane_id, data, .. })) => {
                        if data.windows(4).any(|w| w == b"[6n") {
                            let _ = reg.write(&pane_id, b"[1;1R");
                        }
                        if String::from_utf8_lossy(&data).contains("hello") {
                            got = true;
                            break;
                        }
                    }
                    _ => break,
                }
            }
        });
        assert!(got);
        // No close(), no exit wait: the chunk must already be on disk.
        let saved = String::from_utf8_lossy(&reg.saved_history("live")).to_string();
        assert!(saved.contains("hello"), "saved: {saved:?}");
        reg.close("live");
    }

    #[test]
    fn forget_history_removes_leftover_tmp() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = mpsc::unbounded_channel();
        let reg = PtyRegistry::with_history_dir(tx, dir.path().to_path_buf());
        let file = dir.path().join(history_file_name("t"));
        let tmp = dir.path().join(format!("{}.tmp", history_file_name("t")));
        std::fs::write(&file, b"x").unwrap();
        std::fs::write(&tmp, b"y").unwrap();
        reg.forget_history("t");
        assert!(!file.exists() && !tmp.exists());
    }


    #[test]
    fn retain_history_removes_unknown_panes() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, _rx) = mpsc::unbounded_channel();
        let reg = PtyRegistry::with_history_dir(tx, dir.path().to_path_buf());
        std::fs::write(dir.path().join(history_file_name("keep/1")), b"k").unwrap();
        std::fs::write(dir.path().join(history_file_name("gone")), b"g").unwrap();
        reg.retain_history(&["keep/1".to_string()]);
        assert!(dir.path().join(history_file_name("keep/1")).exists());
        assert!(!dir.path().join(history_file_name("gone")).exists());
    }

    #[test]
    fn stale_reader_cannot_remove_a_respawned_session() {
        fn long_config(pane: &str) -> PtySpawnConfig {
            #[cfg(windows)]
            let (program, args) = ("cmd".to_string(), vec!["/K".to_string()]);
            #[cfg(not(windows))]
            let (program, args) = ("sh".to_string(), vec!["-c".to_string(), "sleep 30".to_string()]);
            PtySpawnConfig {
                pane_id: pane.to_string(),
                cwd: None,
                program,
                args,
                env: Vec::new(),
                env_remove: vec![],
                cols: 80,
                rows: 24,
            }
        }
        let (tx, _rx) = mpsc::unbounded_channel();
        let reg = PtyRegistry::new(tx);
        reg.spawn(long_config("p")).unwrap();
        let live = reg.pid("p");
        assert!(live.is_some());
        let stale = live.map(|p| p.wrapping_add(1));
        assert!(remove_session_if_pid(&reg.sessions, "p", stale).is_none());
        assert!(reg.is_running("p"));
        let mut removed = remove_session_if_pid(&reg.sessions, "p", live).expect("matching pid");
        let _ = removed.child.kill();
        assert!(!reg.is_running("p"));
    }
}
