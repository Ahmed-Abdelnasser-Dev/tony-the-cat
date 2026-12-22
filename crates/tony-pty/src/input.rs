//! Input side of a PTY session.
//!
//! On Unix a blocking write to a PTY master whose program stopped reading never returns, not even
//! after that program exits. The master is therefore non-blocking and waits happen in `poll`,
//! where a hang-up or [`PtyInput::cancel`] ends them.

use std::io::{self, Write};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

pub(crate) struct PtyInput {
    writer: Mutex<Box<dyn Write + Send>>,
    closed: AtomicBool,
    #[cfg(unix)]
    ready: unix::Readiness,
}

impl PtyInput {
    #[cfg(unix)]
    pub(crate) fn new(writer: Box<dyn Write + Send>, ready: unix::Readiness) -> Self {
        Self { writer: Mutex::new(writer), closed: AtomicBool::new(false), ready }
    }

    #[cfg(not(unix))]
    pub(crate) fn new(writer: Box<dyn Write + Send>) -> Self {
        Self { writer: Mutex::new(writer), closed: AtomicBool::new(false) }
    }

    /// Ends a write that is waiting for the program, and refuses later ones. Never waits.
    pub(crate) fn cancel(&self) {
        self.closed.store(true, Ordering::SeqCst);
    }

    /// Writes all of `data`, waiting while the program is busy.
    pub(crate) fn write_all(&self, data: &[u8]) -> io::Result<()> {
        let mut writer = self.writer.lock().expect("pty writer lock");
        let mut rest = data;
        while !rest.is_empty() {
            if self.closed.load(Ordering::SeqCst) {
                return Err(io::ErrorKind::BrokenPipe.into());
            }
            match writer.write(rest) {
                Ok(0) => return Err(io::ErrorKind::WriteZero.into()),
                Ok(n) => rest = &rest[n..],
                Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
                #[cfg(unix)]
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => self.ready.wait_writable()?,
                Err(e) => return Err(e),
            }
        }
        writer.flush()
    }
}

#[cfg(unix)]
pub(crate) mod unix {
    use std::io::{self, Read};
    use std::os::fd::{AsRawFd, BorrowedFd, OwnedFd, RawFd};

    /// How long a blocked write waits before it checks again whether its Pane was closed.
    const WRITE_POLL_MS: i32 = 100;

    /// Switches the PTY master to non-blocking mode (shared by every handle cloned from it).
    pub(crate) fn set_nonblocking(master: RawFd) -> io::Result<()> {
        // SAFETY: plain flag calls on a descriptor the caller keeps open.
        let flags = unsafe { libc::fcntl(master, libc::F_GETFL) };
        if flags < 0 || unsafe { libc::fcntl(master, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    /// Waits for a PTY master. Owns a duplicate descriptor, so it outlives the master safely.
    pub(crate) struct Readiness(OwnedFd);

    impl Readiness {
        pub(crate) fn of(master: RawFd) -> io::Result<Self> {
            // SAFETY: the caller keeps `master` open for the duration of this call.
            unsafe { BorrowedFd::borrow_raw(master) }.try_clone_to_owned().map(Self)
        }

        fn poll(&self, events: i16, timeout_ms: i32) -> io::Result<i16> {
            let mut pfd = libc::pollfd { fd: self.0.as_raw_fd(), events, revents: 0 };
            // SAFETY: `pfd` is one valid entry that lives across the call.
            if unsafe { libc::poll(&raw mut pfd, 1, timeout_ms) } < 0 {
                let err = io::Error::last_os_error();
                if err.kind() != io::ErrorKind::Interrupted {
                    return Err(err);
                }
                return Ok(0);
            }
            Ok(pfd.revents)
        }

        /// Returns after a short wait or once writable; fails when the program side is gone.
        pub(super) fn wait_writable(&self) -> io::Result<()> {
            let revents = self.poll(libc::POLLOUT, WRITE_POLL_MS)?;
            if revents & (libc::POLLHUP | libc::POLLERR | libc::POLLNVAL) != 0 {
                return Err(io::ErrorKind::BrokenPipe.into());
            }
            Ok(())
        }
    }

    /// Gives a non-blocking PTY reader ordinary blocking reads.
    pub(crate) struct BlockingReader {
        pub(crate) inner: Box<dyn Read + Send>,
        pub(crate) ready: Readiness,
    }

    impl Read for BlockingReader {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            loop {
                match self.inner.read(buf) {
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                        self.ready.poll(libc::POLLIN, -1)?;
                    }
                    Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
                    result => return result,
                }
            }
        }
    }
}
