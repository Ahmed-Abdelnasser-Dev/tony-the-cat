//! Child processes other than the PTY ones: how they are made, and running one with a time limit.

use std::ffi::OsStr;
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// `CREATE_NO_WINDOW`: keeps console helpers (`nvidia-smi`, `docker`, `curl`) from flashing a window.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Builds a `Command` that never opens a console window on Windows.
///
/// On other platforms this is plain `Command::new`. PTY spawns do not use this.
#[must_use]
pub fn background_command(program: impl AsRef<OsStr>) -> Command {
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut command = Command::new(program);
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

/// Raw stdout/stderr/exit code returned by a `ProcessRunner`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandOutput {
    pub status_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

/// Process execution boundary for invoking helper programs.
pub trait ProcessRunner: Send + Sync {
    fn run(&self, program: &str, args: &[String]) -> Result<CommandOutput, std::io::Error>;
}

/// Production `ProcessRunner` backed by `std::process::Command`.
#[derive(Debug, Default, Clone, Copy)]
pub struct SystemProcessRunner;

impl ProcessRunner for SystemProcessRunner {
    fn run(&self, program: &str, args: &[String]) -> Result<CommandOutput, std::io::Error> {
        run_with_timeout(program, args, PROCESS_TIMEOUT)
    }
}

/// Longest a helper program may run. `docker stop` alone waits 10 s before it kills a container.
pub const PROCESS_TIMEOUT: Duration = Duration::from_secs(30);

/// Runs `program` to completion, or kills it and returns `ErrorKind::TimedOut` after `timeout`.
///
/// Also returns on time when a grandchild keeps the output pipes open.
pub fn run_with_timeout(program: &str, args: &[String], timeout: Duration) -> std::io::Result<CommandOutput> {
    let deadline = Instant::now() + timeout;
    let mut child = background_command(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let stdout = collect_output(child.stdout.take());
    let stderr = collect_output(child.stderr.take());

    let mut finish = || {
        let status = loop {
            if let Some(status) = child.try_wait()? {
                break status;
            }
            if Instant::now() >= deadline {
                return Err(timed_out(program));
            }
            std::thread::sleep(Duration::from_millis(5));
        };
        let text = |pipe: &mpsc::Receiver<Vec<u8>>| {
            pipe.recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
                .map_err(|_| timed_out(program))
        };
        Ok(CommandOutput {
            status_code: status.code(),
            stdout: text(&stdout)?,
            stderr: text(&stderr)?,
        })
    };
    let result = finish();
    if result.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    result
}

fn timed_out(program: &str) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::TimedOut, format!("`{program}` did not finish in time"))
}

/// Reads a child's pipe to its end on a thread, so a full pipe never blocks the child.
fn collect_output(pipe: Option<impl Read + Send + 'static>) -> mpsc::Receiver<Vec<u8>> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut bytes);
        }
        let _ = tx.send(bytes);
    });
    rx
}
