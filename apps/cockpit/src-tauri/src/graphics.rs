//! Decides whether WebKit draws with the graphics card.

use std::sync::atomic::{AtomicBool, Ordering};

/// WebKit draws without the graphics card when this is "1".
const DISABLE_VAR: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";

static SET_BY_TONY: AtomicBool = AtomicBool::new(false);

/// WebKitGTK's DMABUF renderer often crashed or stayed blank on Wayland with NVIDIA, above all
/// with several web views. Call this first thing in `main`, before any other thread exists.
pub fn apply_at_startup() {
    if cfg!(target_os = "linux")
        && std::env::var_os("WAYLAND_DISPLAY").is_some()
        && std::path::Path::new("/proc/driver/nvidia/version").exists()
        && std::env::var_os(DISABLE_VAR).is_none()
    {
        // SAFETY: no other thread is running yet.
        unsafe { std::env::set_var(DISABLE_VAR, "1") };
        SET_BY_TONY.store(true, Ordering::Relaxed);
    }
}

/// Variables that programs in a terminal must not inherit from Tony. A value the user set
/// themselves is theirs, so it is passed on.
#[must_use]
pub fn env_to_hide() -> Vec<String> {
    hidden_env(SET_BY_TONY.load(Ordering::Relaxed))
}

fn hidden_env(set_by_tony: bool) -> Vec<String> {
    if set_by_tony { vec![DISABLE_VAR.to_string()] } else { Vec::new() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminals_do_not_see_what_tony_set() {
        assert_eq!(hidden_env(true), ["WEBKIT_DISABLE_DMABUF_RENDERER"]);
    }

    #[test]
    fn terminals_keep_what_the_user_set() {
        assert!(hidden_env(false).is_empty());
    }
}
