//! Keeps memory that Tony has freed from piling up.

/// glibc makes up to eight heaps per processor core for threads that allocate at the same time,
/// and each keeps what was freed in it. Tony's threads mostly wait, so two are enough: in a long
/// session with many Workspace switches that was 40 to 120 MB less.
///
/// Call this first thing in `main`. It is a call, not the `MALLOC_ARENA_MAX` variable, because
/// programs in terminals would inherit that.
pub fn keep_small() {
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    // SAFETY: no pointers; glibc allows this at any time.
    unsafe {
        libc::mallopt(libc::M_ARENA_MAX, 2);
    }
}
