//! Helper programs (docker, nvidia-smi) must never be able to hang the app.
#![cfg(unix)]

use std::io::ErrorKind;
use std::time::{Duration, Instant};

use tony_core::run_with_timeout;

fn sh(script: &str, timeout: Duration) -> std::io::Result<tony_core::CommandOutput> {
    run_with_timeout("sh", &["-c".to_string(), script.to_string()], timeout)
}

#[test]
fn stuck_program_times_out() {
    let start = Instant::now();
    let err = sh("exec sleep 5", Duration::from_millis(200)).unwrap_err();
    assert_eq!(err.kind(), ErrorKind::TimedOut);
    assert!(start.elapsed() < Duration::from_secs(2));
}

#[test]
fn grandchild_holding_the_output_open_does_not_extend_the_timeout() {
    let start = Instant::now();
    let err = sh("sleep 5 & wait", Duration::from_millis(200)).unwrap_err();
    assert_eq!(err.kind(), ErrorKind::TimedOut);
    assert!(start.elapsed() < Duration::from_secs(2));
}

#[test]
fn large_output_stderr_and_exit_code_are_collected() {
    let out = sh("head -c 300000 /dev/zero; echo err >&2; exit 3", Duration::from_secs(10)).unwrap();
    assert_eq!(out.stdout.len(), 300_000);
    assert_eq!(out.stderr, "err\n");
    assert_eq!(out.status_code, Some(3));
}
