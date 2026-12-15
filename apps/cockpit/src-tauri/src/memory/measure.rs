//! Private-memory measurement of Tony's own process tree (PTY Panes and App core).

use std::collections::{HashMap, HashSet};
use std::time::Instant;

use serde::Serialize;

/// One process as read from the OS process table.
#[derive(Clone, Debug)]
pub struct ProcRow {
    pub pid: u32,
    pub parent: Option<u32>,
    pub name: String,
    pub private_bytes: u64,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct ProcUsage {
    pub pid: u32,
    pub name: String,
    pub bytes: u64,
}

#[derive(Clone, Debug, Default)]
pub struct UsageSample {
    pub taken_at: Option<Instant>,
    pub pane_processes: HashMap<String, Vec<ProcUsage>>,
    pub app_core: Vec<ProcUsage>,
}

/// Reads every process with its private memory. Rows that cannot be read are skipped.
#[must_use]
pub fn read_process_table() -> Vec<ProcRow> {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};

    let Ok(mut system) = System::new() else {
        return Vec::new();
    };
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_memory(),
    );
    let rows: Vec<ProcRow> = system
        .processes()
        .iter()
        // On Linux, `sysinfo` includes OS threads (`/proc/<pid>/task/<tid>`) as separate
        // entries with `thread_kind().is_some()` and the full process memory. Excluding
        // threads prevents multiplying a process's RAM by its thread count (e.g. 30x).
        .filter(|(_, p)| p.thread_kind().is_none())
        .map(|(pid, p)| ProcRow {
            pid: pid.as_u32(),
            parent: p.parent().map(sysinfo::Pid::as_u32),
            name: p.name().to_string_lossy().into_owned(),
            // Windows: virtual_memory() is PrivateUsage. Elsewhere RSS (Linux refined below).
            private_bytes: if cfg!(windows) { p.virtual_memory() } else { p.memory() },
        })
        .collect();
    #[cfg(target_os = "linux")]
    let rows = refine_linux_pss(rows);
    rows
}

/// Replaces RSS by PSS (`smaps_rollup`) for Tony's own tree only, to stay cheap.
/// A pid that vanished or is unreadable keeps its RSS value.
#[cfg(target_os = "linux")]
fn refine_linux_pss(mut rows: Vec<ProcRow>) -> Vec<ProcRow> {
    let own = descendants(&rows, std::process::id());
    let own: HashSet<u32> = own.into_iter().collect();
    for row in rows.iter_mut().filter(|r| own.contains(&r.pid)) {
        if let Some(bytes) = read_pss(row.pid) {
            row.private_bytes = bytes;
        }
    }
    rows
}

#[cfg(target_os = "linux")]
fn read_pss(pid: u32) -> Option<u64> {
    if let Ok(text) = std::fs::read_to_string(format!("/proc/{pid}/smaps_rollup"))
        && let Some(line) = text.lines().find(|l| l.starts_with("Pss:"))
        && let Some(kb) = line.split_whitespace().nth(1).and_then(|s| s.parse::<u64>().ok())
    {
        return Some(kb * 1024);
    }
    // Sandboxed WebKitWebProcess children (bwrap / PR_SET_DUMPABLE=0) return EACCES on
    // smaps_rollup. Fall back to `resident - shared` from world-readable `/proc/<pid>/statm`
    // so shared libwebkit2gtk/libgtk mappings are not double-counted across processes.
    read_statm_private(pid)
}

#[cfg(target_os = "linux")]
fn read_statm_private(pid: u32) -> Option<u64> {
    let text = std::fs::read_to_string(format!("/proc/{pid}/statm")).ok()?;
    let mut parts = text.split_whitespace();
    let _size: u64 = parts.next()?.parse().ok()?;
    let resident: u64 = parts.next()?.parse().ok()?;
    let shared: u64 = parts.next()?.parse().ok()?;
    let page_size = linux_page_size();
    Some(resident.saturating_sub(shared).saturating_mul(page_size))
}

#[cfg(target_os = "linux")]
fn linux_page_size() -> u64 {
    unsafe extern "C" {
        fn sysconf(name: i32) -> isize;
    }
    // _SC_PAGESIZE is 30 on Linux (x86_64, aarch64, riscv64).
    const SC_PAGESIZE: i32 = 30;
    let sz = unsafe { sysconf(SC_PAGESIZE) };
    if sz > 0 { sz as u64 } else { 4096 }
}

/// `root` plus every transitive child present in `table`. Cycle-safe, order-independent.
#[must_use]
pub fn descendants(table: &[ProcRow], root: u32) -> Vec<u32> {
    if !table.iter().any(|r| r.pid == root) {
        return Vec::new();
    }
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for r in table {
        if let Some(p) = r.parent {
            children.entry(p).or_default().push(r.pid);
        }
    }
    let mut seen = HashSet::from([root]);
    let mut order = vec![root];
    let mut i = 0;
    while i < order.len() {
        let cur = order[i];
        i += 1;
        for &c in children.get(&cur).into_iter().flatten() {
            if seen.insert(c) {
                order.push(c);
            }
        }
    }
    order
}

#[must_use]
pub fn tree_bytes(table: &[ProcRow], root: u32) -> u64 {
    tree_processes(table, root).iter().map(|p| p.bytes).sum()
}

/// Processes of the tree under `root`, largest first.
#[must_use]
pub fn tree_processes(table: &[ProcRow], root: u32) -> Vec<ProcUsage> {
    let pids: HashSet<u32> = descendants(table, root).into_iter().collect();
    usages(table, |pid| pids.contains(&pid))
}

fn usages(table: &[ProcRow], keep: impl Fn(u32) -> bool) -> Vec<ProcUsage> {
    let mut out: Vec<ProcUsage> = table
        .iter()
        .filter(|r| keep(r.pid))
        .map(|r| ProcUsage {
            pid: r.pid,
            name: r.name.clone(),
            bytes: r.private_bytes,
        })
        .collect();
    out.sort_by(|a, b| b.bytes.cmp(&a.bytes).then(a.pid.cmp(&b.pid)));
    out
}

/// Splits Tony's tree into PTY Pane trees and App core (everything else under `self_pid`).
#[must_use]
pub fn build_sample(table: &[ProcRow], self_pid: u32, pane_roots: &[(String, u32)]) -> UsageSample {
    let mut pane_pids: HashSet<u32> = HashSet::new();
    let mut pane_processes = HashMap::new();
    for (pane_id, root) in pane_roots {
        pane_pids.extend(descendants(table, *root));
        pane_processes.insert(pane_id.clone(), tree_processes(table, *root));
    }
    let own: HashSet<u32> = descendants(table, self_pid).into_iter().collect();
    let app_core = usages(table, |pid| own.contains(&pid) && !pane_pids.contains(&pid));
    UsageSample {
        taken_at: Some(Instant::now()),
        pane_processes,
        app_core,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(pid: u32, parent: Option<u32>, bytes: u64) -> ProcRow {
        ProcRow {
            pid,
            parent,
            name: format!("p{pid}"),
            private_bytes: bytes,
        }
    }

    fn table() -> Vec<ProcRow> {
        vec![
            row(4, Some(3), 40),
            row(1, None, 10),
            row(3, Some(1), 30),
            row(2, Some(1), 20),
        ]
    }

    #[test]
    fn tree_bytes_sums_root_and_descendants() {
        assert_eq!(tree_bytes(&table(), 1), 100);
        assert_eq!(tree_bytes(&table(), 3), 70);
    }

    #[test]
    fn descendants_terminates_on_cycle() {
        let t = vec![row(1, Some(2), 1), row(2, Some(1), 1), row(5, Some(5), 1)];
        let mut d = descendants(&t, 1);
        d.sort_unstable();
        assert_eq!(d, vec![1, 2]);
        assert_eq!(descendants(&t, 5), vec![5]);
    }

    #[test]
    fn missing_root_yields_zero() {
        assert!(descendants(&table(), 77).is_empty());
        assert_eq!(tree_bytes(&table(), 77), 0);
    }

    #[test]
    fn orphan_parent_is_ignored() {
        let t = vec![row(1, None, 10), row(8, Some(99), 5)];
        assert_eq!(tree_bytes(&t, 8), 5);
        assert_eq!(tree_bytes(&t, 1), 10);
    }

    #[test]
    fn app_core_excludes_pane_trees() {
        let t = vec![
            row(1, None, 10),
            row(2, Some(1), 20),
            row(3, Some(1), 30),
            row(4, Some(3), 40),
        ];
        let s = build_sample(&t, 1, &[("p".to_string(), 3)]);
        let mut core: Vec<u32> = s.app_core.iter().map(|p| p.pid).collect();
        core.sort_unstable();
        assert_eq!(core, vec![1, 2]);
        let mut pane: Vec<u32> = s.pane_processes["p"].iter().map(|p| p.pid).collect();
        pane.sort_unstable();
        assert_eq!(pane, vec![3, 4]);
        assert!(s.taken_at.is_some());
    }

    #[test]
    fn tree_processes_sorted_desc() {
        let p = tree_processes(&table(), 1);
        let bytes: Vec<u64> = p.iter().map(|x| x.bytes).collect();
        assert_eq!(bytes, vec![40, 30, 20, 10]);
    }

    #[test]
    fn real_table_contains_self() {
        let t = read_process_table();
        assert!(t.iter().any(|r| r.pid == std::process::id()));
    }

    #[test]
    fn real_table_excludes_os_threads() {
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        let handle = std::thread::spawn(move || {
            let _ = rx.recv();
        });
        let t = read_process_table();
        let _ = tx.send(());
        let _ = handle.join();
        // Spawned OS threads must not appear as descendant processes of self.
        let desc = descendants(&t, std::process::id());
        assert_eq!(desc, vec![std::process::id()], "unexpected thread entries: {desc:?}");
    }
}
