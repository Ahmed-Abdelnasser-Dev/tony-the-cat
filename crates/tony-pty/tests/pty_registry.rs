use std::time::Duration;

use tony_core::FakeToolResolver;
use tony_pty::{PtyEvent, PtyRegistry, PtySpawnConfig, detect_available_shells};
use tokio::sync::mpsc;

/// Windows ConPTY asks the terminal for its cursor position (`ESC [ 6 n`) and holds back all
/// output until it gets an answer. xterm.js answers in the real app, so tests answer here.
fn answer_cursor_position_request(registry: &PtyRegistry, pane_id: &str, data: &[u8]) {
    if data.windows(4).any(|w| w == b"\x1b[6n") {
        let _ = registry.write(pane_id, b"\x1b[1;1R");
    }
}

#[test]
fn detects_shells_from_resolver_with_default() {
    let resolver = FakeToolResolver::new()
        .with_env("SHELL", "/usr/bin/zsh")
        .with_binary("/usr/bin/zsh", "/usr/bin/zsh")
        .with_binary("zsh", "/usr/bin/zsh")
        .with_binary("bash", "/usr/bin/bash");

    let shells = detect_available_shells(&resolver);
    assert!(shells.iter().any(|s| s.id == "zsh" && s.is_default));
    assert!(shells.iter().any(|s| s.id == "bash" && !s.is_default));
}

#[tokio::test]
async fn spawns_pty_reads_output_resizes_and_closes() {
    let (tx, mut rx) = mpsc::unbounded_channel();
    let registry = PtyRegistry::new(tx);

    #[cfg(unix)]
    let (program, args) = ("/bin/sh".to_string(), vec!["-c".into(), "echo pty-ok; sleep 0.2".into()]);
    #[cfg(windows)]
    let (program, args) = ("cmd.exe".to_string(), vec!["/C".into(), "echo pty-ok".into()]);

    registry
        .spawn(PtySpawnConfig {
            pane_id: "pane-1".into(),
            cwd: None,
            program,
            args,
            env: vec![],
            env_remove: vec![],
            cols: 80,
            rows: 24,
        })
        .expect("spawn pty");

    assert!(registry.is_running("pane-1"));
    registry.resize("pane-1", 100, 32).expect("resize pty");

    let mut collected = String::new();
    let mut saw_exit = false;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(3);
    while tokio::time::Instant::now() < deadline {
        match tokio::time::timeout(Duration::from_millis(250), rx.recv()).await {
            Ok(Some(PtyEvent::Output { pane_id, data, .. })) => {
                assert_eq!(pane_id, "pane-1");
                answer_cursor_position_request(&registry, "pane-1", &data);
                collected.push_str(&String::from_utf8_lossy(&data));
                if collected.contains("pty-ok") && saw_exit {
                    break;
                }
            }
            Ok(Some(PtyEvent::Exited { pane_id, .. })) => {
                assert_eq!(pane_id, "pane-1");
                saw_exit = true;
                if collected.contains("pty-ok") {
                    break;
                }
            }
            Ok(None) => break,
            Err(_) => {
                if collected.contains("pty-ok") && saw_exit {
                    break;
                }
            }
        }
    }

    assert!(collected.contains("pty-ok"), "expected pty-ok in {collected:?}");
    assert!(saw_exit, "expected Exited event");
    assert!(!registry.is_running("pane-1"));
}

#[tokio::test]
async fn writes_stdin_to_interactive_pty_and_closes() {
    let (tx, mut rx) = mpsc::unbounded_channel();
    let registry = PtyRegistry::new(tx);

    #[cfg(unix)]
    let (program, args) = ("/bin/cat".to_string(), vec![]);
    #[cfg(windows)]
    let (program, args) = ("cmd.exe".to_string(), vec![]);

    registry
        .spawn(PtySpawnConfig {
            pane_id: "pane-io".into(),
            cwd: None,
            program,
            args,
            env: vec![],
            env_remove: vec![],
            cols: 80,
            rows: 24,
        })
        .expect("spawn interactive pty");

    registry
        .write("pane-io", b"hello-cockpit\n")
        .expect("write input");

    let mut collected = String::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    while tokio::time::Instant::now() < deadline {
        if let Ok(Some(PtyEvent::Output { data, .. })) =
            tokio::time::timeout(Duration::from_millis(200), rx.recv()).await
        {
            answer_cursor_position_request(&registry, "pane-io", &data);
            collected.push_str(&String::from_utf8_lossy(&data));
            if collected.contains("hello-cockpit") {
                break;
            }
        }
    }

    assert!(collected.contains("hello-cockpit"), "got: {collected:?}");
    let backlog = String::from_utf8_lossy(&registry.backlog("pane-io").data).into_owned();
    assert!(backlog.contains("hello-cockpit"), "expected backlog to retain output, got: {backlog:?}");

    assert!(registry.close("pane-io"));
    assert!(!registry.is_running("pane-io"));
    assert!(registry.backlog("pane-io").data.is_empty());
}

/// Drains output (answering ConPTY cursor requests) until `done` is true or the deadline passes.
#[cfg(windows)]
async fn pump_until(
    registry: &PtyRegistry,
    pane_id: &str,
    rx: &mut mpsc::UnboundedReceiver<PtyEvent>,
    secs: u64,
    mut done: impl FnMut(&PtyRegistry) -> bool,
) -> bool {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(secs);
    while tokio::time::Instant::now() < deadline {
        if let Ok(Some(PtyEvent::Output { data, .. })) =
            tokio::time::timeout(Duration::from_millis(200), rx.recv()).await
        {
            answer_cursor_position_request(registry, pane_id, &data);
        }
        if done(registry) {
            return true;
        }
    }
    false
}

#[cfg(windows)]
fn spawn_cmd(registry: &PtyRegistry, pane_id: &str) {
    registry
        .spawn(PtySpawnConfig {
            pane_id: pane_id.into(),
            cwd: None,
            program: "cmd.exe".into(),
            args: vec![],
            env: vec![],
            env_remove: vec![],
            cols: 80,
            rows: 24,
        })
        .expect("spawn cmd.exe");
}

#[cfg(windows)]
#[tokio::test]
async fn idle_cmd_pane_has_no_active_child_on_windows() {
    let (tx, mut rx) = mpsc::unbounded_channel();
    let registry = PtyRegistry::new(tx);
    spawn_cmd(&registry, "pane-idle");
    // Let the prompt appear and ConPTY helpers settle.
    pump_until(&registry, "pane-idle", &mut rx, 3, |_| false).await;
    assert!(registry.is_running("pane-idle"));
    assert!(!registry.has_active_child("pane-idle"), "idle shell must not count as busy");
    registry.close("pane-idle");
}

#[cfg(windows)]
#[tokio::test]
async fn cmd_pane_running_ping_has_active_child_on_windows() {
    let (tx, mut rx) = mpsc::unbounded_channel();
    let registry = PtyRegistry::new(tx);
    spawn_cmd(&registry, "pane-busy");
    pump_until(&registry, "pane-busy", &mut rx, 2, |_| false).await;
    registry
        .write("pane-busy", b"ping -n 30 127.0.0.1\r\n")
        .expect("write ping");
    let busy = pump_until(&registry, "pane-busy", &mut rx, 10, |r| r.has_active_child("pane-busy")).await;
    assert!(busy, "running ping must count as an active child");
    registry.close("pane-busy");
}

/// Writes to programs that are not reading their input. Every write runs on its own thread and is
/// checked against a deadline, so a regression fails the test instead of hanging the suite.
#[cfg(unix)]
mod busy_program {
    use super::*;
    use std::sync::Arc;
    use std::thread::JoinHandle;
    use std::time::Instant;

    const PASTE_BYTES: usize = 200_000;

    fn registry() -> (Arc<PtyRegistry>, mpsc::UnboundedReceiver<PtyEvent>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (Arc::new(PtyRegistry::new(tx)), rx)
    }

    fn spawn_sh(registry: &PtyRegistry, pane_id: &str, script: &str) {
        registry
            .spawn(PtySpawnConfig {
                pane_id: pane_id.into(),
                cwd: None,
                program: "/bin/sh".into(),
                args: vec!["-c".into(), script.into()],
                env: vec![],
                env_remove: vec![],
                cols: 80,
                rows: 24,
            })
            .expect("spawn pty");
    }

    /// Collects output of `pane_id` until it contains `needle`; panics after 5 s.
    fn wait_for_output(rx: &mut mpsc::UnboundedReceiver<PtyEvent>, pane_id: &str, needle: &str) {
        let mut seen = String::new();
        let deadline = Instant::now() + Duration::from_secs(5);
        while !seen.contains(needle) {
            assert!(Instant::now() < deadline, "no {needle:?} in output {seen:?}");
            match rx.try_recv() {
                Ok(PtyEvent::Output { pane_id: id, data, .. }) if id == pane_id => {
                    seen.push_str(&String::from_utf8_lossy(&data));
                }
                Ok(_) => {}
                Err(_) => std::thread::sleep(Duration::from_millis(10)),
            }
        }
    }

    fn write_on_thread(registry: &Arc<PtyRegistry>, pane_id: &'static str, len: usize) -> JoinHandle<bool> {
        let registry = Arc::clone(registry);
        std::thread::spawn(move || registry.write(pane_id, &vec![b'x'; len]).is_ok())
    }

    /// `Some(write succeeded)` once the write returned, `None` if it is still stuck at the deadline.
    fn finish_within(handle: JoinHandle<bool>, limit: Duration) -> Option<bool> {
        let deadline = Instant::now() + limit;
        while !handle.is_finished() {
            if Instant::now() > deadline {
                return None;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        Some(handle.join().expect("write thread"))
    }

    #[test]
    fn blocked_write_ends_when_pane_closes() {
        let (registry, mut rx) = registry();
        spawn_sh(&registry, "p", "stty raw -echo; echo ready; sleep 30");
        wait_for_output(&mut rx, "p", "ready");
        let write = write_on_thread(&registry, "p", PASTE_BYTES);
        std::thread::sleep(Duration::from_millis(500));
        assert!(!write.is_finished(), "the program never reads, so the write must wait");

        assert!(registry.close("p"));
        assert_eq!(finish_within(write, Duration::from_secs(2)), Some(false));
    }

    #[test]
    fn blocked_write_ends_when_program_exits() {
        let (registry, mut rx) = registry();
        spawn_sh(&registry, "p", "stty raw -echo; echo ready; sleep 1");
        wait_for_output(&mut rx, "p", "ready");
        let write = write_on_thread(&registry, "p", PASTE_BYTES);
        assert_eq!(finish_within(write, Duration::from_secs(4)), Some(false));
    }

    #[test]
    fn large_write_reaches_slow_reader_intact() {
        let (registry, mut rx) = registry();
        spawn_sh(&registry, "p", "stty raw -echo; echo ready; sleep 1; head -c 200000 | wc -c");
        wait_for_output(&mut rx, "p", "ready");
        let write = write_on_thread(&registry, "p", PASTE_BYTES);
        wait_for_output(&mut rx, "p", "200000");
        assert_eq!(finish_within(write, Duration::from_secs(2)), Some(true));
    }

    #[test]
    fn blocked_write_does_not_block_other_panes() {
        let (registry, mut rx) = registry();
        spawn_sh(&registry, "busy", "stty raw -echo; echo ready; sleep 30");
        wait_for_output(&mut rx, "busy", "ready");
        spawn_sh(&registry, "other", "cat");
        let blocked = write_on_thread(&registry, "busy", PASTE_BYTES);
        std::thread::sleep(Duration::from_millis(300));
        let other = write_on_thread(&registry, "other", 10);
        assert_eq!(finish_within(other, Duration::from_millis(500)), Some(true));
        registry.close("busy");
        registry.close("other");
        assert!(finish_within(blocked, Duration::from_secs(2)).is_some());
    }
}

/// A Pane that reattaches replays the backlog and then has to skip exactly the output events
/// that were already in it.
#[cfg(unix)]
#[tokio::test]
async fn backlog_and_output_events_agree_on_the_byte_position() {
    let (tx, mut rx) = mpsc::unbounded_channel();
    let registry = PtyRegistry::new(tx);
    let spawn = || {
        registry
            .spawn(PtySpawnConfig {
                pane_id: "pos".into(),
                cwd: None,
                program: "/bin/sh".into(),
                args: vec!["-c".into(), "for i in 1 2 3; do echo $i; sleep 0.05; done; sleep 5".into()],
                env: vec![],
                env_remove: vec![],
                cols: 80,
                rows: 24,
            })
            .expect("spawn pty");
    };
    let mut sessions = Vec::new();
    for _ in 0..2 {
        spawn();
        let mut seen: Vec<u8> = Vec::new();
        while !String::from_utf8_lossy(&seen).contains('3') {
            let ev = tokio::time::timeout(Duration::from_secs(3), rx.recv()).await;
            if let Ok(Some(PtyEvent::Output { data, session, end, .. })) = ev {
                if sessions.contains(&session) {
                    continue;
                }
                seen.extend_from_slice(&data);
                assert_eq!(end, seen.len() as u64);
                let backlog = registry.backlog("pos");
                assert_eq!(backlog.session, session);
                assert_eq!(backlog.end, backlog.data.len() as u64);
                assert!(backlog.data.starts_with(&seen));
            } else if ev.is_err() {
                panic!("no output");
            }
        }
        sessions.push(registry.backlog("pos").session);
    }
    assert_ne!(sessions[0], sessions[1]);
    registry.close("pos");
}

/// Runs `echo` in a shell and returns what it printed. cargo sets CARGO_PKG_NAME for every test.
#[cfg(unix)]
async fn printed_package_name(env: Vec<(String, String)>, env_remove: Vec<String>) -> String {
    let (tx, mut rx) = mpsc::unbounded_channel();
    let registry = PtyRegistry::new(tx);
    registry
        .spawn(PtySpawnConfig {
            pane_id: "env".into(),
            cwd: None,
            program: "/bin/sh".into(),
            args: vec!["-c".into(), "echo \"[$CARGO_PKG_NAME]\"; sleep 0.2".into()],
            env,
            env_remove,
            cols: 80,
            rows: 24,
        })
        .expect("spawn pty");
    let mut seen = String::new();
    while !seen.contains(']') {
        match tokio::time::timeout(Duration::from_secs(5), rx.recv()).await {
            Ok(Some(PtyEvent::Output { data, .. })) => seen.push_str(&String::from_utf8_lossy(&data)),
            other => panic!("no output: {other:?}"),
        }
    }
    seen.trim().to_string()
}

#[cfg(unix)]
#[tokio::test]
async fn env_remove_hides_variable() {
    assert_eq!(printed_package_name(vec![], vec![]).await, "[tony-pty]");
    assert_eq!(printed_package_name(vec![], vec!["CARGO_PKG_NAME".into()]).await, "[]");
}

#[cfg(unix)]
#[tokio::test]
async fn env_wins_over_env_remove() {
    let own = vec![("CARGO_PKG_NAME".to_string(), "mine".to_string())];
    assert_eq!(printed_package_name(own, vec!["CARGO_PKG_NAME".into()]).await, "[mine]");
}
