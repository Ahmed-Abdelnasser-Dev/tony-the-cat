pub mod cockpit;
pub mod external_url;
pub mod file_jobs;
pub mod file_ops;
pub mod file_watch;
pub mod media_stream;
pub mod navigation;
pub mod spreadsheet;
pub mod agent_status;
pub mod browser;
pub mod browser_keys;
pub mod browser_store;
pub mod clipboard;
pub mod drafts;
pub mod graphics;
pub mod heap;
pub mod memory;
mod pty_batch;
mod startup;
mod text_files;
mod thumbnails;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use browser_store::{BrowserStore, default_browser_state_path, default_drafts_dir, default_terminal_history_dir};
use external_url::validate_external_url;
use cockpit::{
    BootstrapSnapshot, CockpitManager, DirEntryItem, PaneKind, list_directory, system_tool_resolver,
};
use tony_core::process::background_command;
use tony_core::{HostAdapters, LayoutNode, LayoutPreset, TelemetrySnapshot, ToolResolver};
#[cfg(target_os = "linux")]
use tony_daemon::adapters::LinuxHostAdapters;
#[cfg(windows)]
use tony_daemon::adapters::WindowsHostAdapters;
use tony_daemon::persistence::default_workspaces_config_path;
use tony_pty::{PtyEvent, PtyRegistry};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_dialog::DialogExt;
use tokio::sync::{mpsc, oneshot};

#[cfg(not(any(target_os = "linux", windows)))]
struct FallbackHostAdapters;

#[cfg(not(any(target_os = "linux", windows)))]
impl HostAdapters for FallbackHostAdapters {
    fn sample_telemetry(&self) -> TelemetrySnapshot {
        TelemetrySnapshot::default()
    }
    fn start_container(&self, _id_or_name: &str) -> Result<(), tony_core::AdapterError> {
        Err(tony_core::AdapterError::Unavailable(
            "container adapter not yet implemented on this OS".into(),
        ))
    }
    fn stop_container(&self, _id_or_name: &str) -> Result<(), tony_core::AdapterError> {
        Err(tony_core::AdapterError::Unavailable(
            "container adapter not yet implemented on this OS".into(),
        ))
    }
}

pub struct AppState {
    manager: Mutex<CockpitManager>,
    pty_spawn_lock: Mutex<()>,
    pty: PtyRegistry,
    adapters: Arc<dyn HostAdapters>,
    agent_status: Mutex<agent_status::StatusBook>,
}

#[derive(Debug, Clone, Serialize)]
struct AgentStatusPayload {
    pane_id: String,
    status: Option<agent_status::AgentStatus>,
}

#[derive(Debug, Clone, Serialize)]
struct PtyOutputPayload {
    pane_id: String,
    data_b64: String,
    session: u64,
    end: u64,
}

#[derive(Debug, Clone, Serialize)]
struct PtyExitPayload {
    pane_id: String,
    code: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OpenPaneResult {
    pub snapshot: BootstrapSnapshot,
    pub pane_id: String,
    pub created: bool,
}

#[tauri::command]
fn get_bootstrap_state(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BootstrapSnapshot, String> {
    let snapshot = {
        let mgr = state.manager.lock().map_err(|e| e.to_string())?;
        let resolver = system_tool_resolver();
        mgr.snapshot(&resolver)
    };
    emit_memory_state(&app);
    Ok(snapshot)
}

#[derive(Debug, Clone, Serialize)]
pub struct EnsurePtyResult {
    pub started: bool,
    pub backlog_b64: String,
    /// Session and byte position where `backlog_b64` ends: output up to there is already in it.
    pub backlog_session: u64,
    pub backlog_end: u64,
    pub restored_b64: String,
}

#[tauri::command]
fn ensure_pty_started(
    app: AppHandle,
    pane_id: String,
    cols: u16,
    rows: u16,
    state: State<'_, AppState>,
    mem: State<'_, memory::MemoryManager>,
) -> Result<EnsurePtyResult, String> {
    let _spawn_guard = state
        .pty_spawn_lock
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if state.pty.is_running(&pane_id) {
        let _ = state.pty.resize(&pane_id, cols, rows);
        let backlog = state.pty.backlog(&pane_id);
        return Ok(EnsurePtyResult {
            started: false,
            backlog_b64: BASE64.encode(&backlog.data),
            backlog_session: backlog.session,
            backlog_end: backlog.end,
            restored_b64: String::new(),
        });
    }

    let (spawn_cfg, resuming, lifecycle) = {
        let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
        // Claude Panes always launch pinned to their own conversation (assigned on first spawn).
        let _ = mgr.ensure_agent_session_id(&pane_id);
        let resolver = system_tool_resolver();
        (
            mgr.build_spawn_config(&pane_id, cols, rows, &resolver),
            mgr.is_resuming_agent(&pane_id),
            mgr.workspace_of_pane(&pane_id)
                .zip(mgr.pty_lifecycle_info(&pane_id)),
        )
    };

    let Some(cfg) = spawn_cfg else {
        return Ok(EnsurePtyResult {
            started: false,
            backlog_b64: String::new(),
            backlog_session: 0,
            backlog_end: 0,
            restored_b64: String::new(),
        });
    };

    // Read the saved history before spawn: the new session starts appending to the same file.
    // A resumed Claude session redraws its own conversation, so replaying history would duplicate it.
    let restored = if resuming {
        Vec::new()
    } else {
        state.pty.saved_history(&pane_id)
    };
    state.pty.spawn(cfg).map_err(|e| e.to_string())?;
    if let Ok(mut mgr) = state.manager.lock() {
        mgr.set_pane_running(&pane_id, true);
    }
    if let Some((workspace_id, (is_agent, pinned))) = lifecycle {
        mem.note_pty_started(
            memory::ResourceId {
                workspace_id,
                pane_id: pane_id.clone(),
                sub_id: None,
            },
            if is_agent {
                memory::ResourceKind::Agent
            } else {
                memory::ResourceKind::Shell
            },
            pinned,
            std::time::Instant::now(),
        );
    }
    let _ = app.emit_to("main", "pane-started", serde_json::json!({ "pane_id": pane_id }));
    Ok(EnsurePtyResult {
        started: true,
        backlog_b64: String::new(),
        backlog_session: 0,
        backlog_end: 0,
        restored_b64: BASE64.encode(&restored),
    })
}

#[tauri::command]
async fn pty_write(
    app: AppHandle,
    pane_id: String,
    data_b64: String,
    state: State<'_, AppState>,
    mem: State<'_, memory::MemoryManager>,
) -> Result<(), String> {
    mem.note_interaction(&pane_id, std::time::Instant::now());
    let bytes = BASE64.decode(data_b64).map_err(|e| e.to_string())?;
    // Any program can print a status. Enter in a plain shell shows that it was seen; agents take
    // back their own.
    let typed_in_shell = bytes.contains(&b'\r')
        && state
            .manager
            .lock()
            .is_ok_and(|m| matches!(m.pty_lifecycle_info(&pane_id), Some((false, _))));
    // Waits while the program is not reading its input, so it must not run on the main thread.
    let pty = state.pty.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Before the write, which may start a program.
        if typed_in_shell {
            clear_typed_status(&app, &pane_id);
        }
        pty.write(&pane_id, &bytes)
    })
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn pty_resize(pane_id: String, cols: u16, rows: u16, state: State<'_, AppState>) -> Result<(), String> {
    state.pty.resize(&pane_id, cols, rows).map_err(|e| e.to_string())
}

#[tauri::command]
fn pty_has_active_child(pane_id: String, state: State<'_, AppState>) -> Result<bool, String> {
    Ok(state.pty.has_active_child(&pane_id))
}

#[tauri::command]
async fn pick_workspace_folder(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = oneshot::channel();
    let mut dialog = app.dialog().file().set_title("Choose a project folder");
    if let Some(home) = dirs::home_dir() {
        let prog = home.join("Programming");
        dialog = dialog.set_directory(if prog.is_dir() { prog } else { home });
    }
    dialog.pick_folder(move |folder| {
        let resolved = folder.map(|fp| {
            fp.into_path()
                .map_or_else(|raw| raw.to_string(), |p| p.display().to_string())
        });
        let _ = tx.send(resolved);
    });
    rx.await.map_err(|e| e.to_string())
}

#[tauri::command]
fn create_workspace(
    root_dir: String,
    name: Option<String>,
    state: State<'_, AppState>,
    mem: State<'_, memory::MemoryManager>,
) -> Result<BootstrapSnapshot, String> {
    let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
    mgr.create_workspace(&PathBuf::from(root_dir), name.as_deref())
        .map_err(|e| e.to_string())?;
    if let Some(active) = mgr.active_workspace_id() {
        mem.note_workspace_switch(active, std::time::Instant::now());
    }
    let resolver = system_tool_resolver();
    Ok(mgr.snapshot(&resolver))
}

#[tauri::command]
fn switch_workspace(
    workspace_id: String,
    state: State<'_, AppState>,
    mem: State<'_, memory::MemoryManager>,
) -> Result<BootstrapSnapshot, String> {
    let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
    mgr.switch_workspace(&workspace_id).map_err(|e| e.to_string())?;
    mem.note_workspace_switch(&workspace_id, std::time::Instant::now());
    let resolver = system_tool_resolver();
    let snapshot = mgr.snapshot(&resolver);
    Ok(snapshot)
}

#[tauri::command]
fn rename_workspace(
    workspace_id: String,
    new_name: String,
    state: State<'_, AppState>,
) -> Result<BootstrapSnapshot, String> {
    let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
    mgr.rename_workspace(&workspace_id, &new_name)
        .map_err(|e| e.to_string())?;
    let resolver = system_tool_resolver();
    Ok(mgr.snapshot(&resolver))
}

#[tauri::command]
fn reorder_workspaces(
    workspace_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<BootstrapSnapshot, String> {
    let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
    mgr.reorder_workspaces(&workspace_ids)
        .map_err(|e| e.to_string())?;
    let resolver = system_tool_resolver();
    Ok(mgr.snapshot(&resolver))
}

#[tauri::command]
fn update_workspace_appearance(
    workspace_id: String,
    icon: Option<String>,
    color: Option<String>,
    state: State<'_, AppState>,
) -> Result<BootstrapSnapshot, String> {
    let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
    mgr.update_workspace_appearance(&workspace_id, icon, color)
        .map_err(|e| e.to_string())?;
    let resolver = system_tool_resolver();
    Ok(mgr.snapshot(&resolver))
}

#[tauri::command]
fn remove_workspace(
    app: AppHandle,
    workspace_id: String,
    state: State<'_, AppState>,
    browser_store: State<'_, Mutex<BrowserStore>>,
    drafts: State<'_, drafts::DraftStore>,
    mem: State<'_, memory::MemoryManager>,
) -> Result<BootstrapSnapshot, String> {
    let pane_ids = {
        let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
        let ids = mgr.remove_workspace(&workspace_id).map_err(|e| e.to_string())?;
        mem.forget_workspace(&workspace_id);
        if let Some(active) = mgr.active_workspace_id() {
            mem.note_workspace_switch(active, std::time::Instant::now());
        }
        ids
    };
    let _ = drafts.clear_workspace(&workspace_id);
    for pid in &pane_ids {
        state.pty.close(pid);
        forget_agent_status(&app, pid);
        state.pty.forget_history(pid);
    }
    browser::close_for_panes(&app, pane_ids.clone());
    mem.forget_panes(&pane_ids);
    if let Ok(mut store) = browser_store.lock() {
        let _ = store.prune_workspace(&workspace_id, &pane_ids);
    }
    let mgr = state.manager.lock().map_err(|e| e.to_string())?;
    let resolver = system_tool_resolver();
    Ok(mgr.snapshot(&resolver))
}

#[tauri::command]
fn set_workspace_layout(
    workspace_id: String,
    layout: LayoutPreset,
    state: State<'_, AppState>,
) -> Result<BootstrapSnapshot, String> {
    let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
    mgr.set_layout(&workspace_id, layout).map_err(|e| e.to_string())?;
    let resolver = system_tool_resolver();
    Ok(mgr.snapshot(&resolver))
}

#[tauri::command]
fn set_workspace_layout_tree(
    workspace_id: String,
    layout: LayoutPreset,
    layout_tree: Option<LayoutNode>,
    pane_order: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> Result<BootstrapSnapshot, String> {
    let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
    mgr.set_layout_tree(&workspace_id, layout, layout_tree, pane_order)
        .map_err(|e| e.to_string())?;
    let resolver = system_tool_resolver();
    Ok(mgr.snapshot(&resolver))
}

#[tauri::command]
fn open_pane(
    workspace_id: String,
    kind: PaneKind,
    force_new: bool,
    title: Option<String>,
    state: State<'_, AppState>,
) -> Result<OpenPaneResult, String> {
    let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
    let (pane, created) = mgr
        .open_or_focus_pane(&workspace_id, kind, force_new, title)
        .map_err(|e| e.to_string())?;
    let resolver = system_tool_resolver();
    Ok(OpenPaneResult {
        snapshot: mgr.snapshot(&resolver),
        pane_id: pane.id,
        created,
    })
}

#[tauri::command]
fn focus_pane(
    app: AppHandle,
    workspace_id: String,
    pane_id: String,
    state: State<'_, AppState>,
) -> Result<BootstrapSnapshot, String> {
    let (snapshot, is_webpage) = {
        let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
        mgr.focus_pane(&workspace_id, &pane_id)
            .map_err(|e| e.to_string())?;
        let is_webpage = mgr
            .workspaces()
            .iter()
            .find(|w| w.id == workspace_id)
            .and_then(|w| w.panes.iter().find(|p| p.id == pane_id))
            .is_some_and(|p| matches!(p.kind, PaneKind::Webpage { .. }));
        let resolver = system_tool_resolver();
        (mgr.snapshot(&resolver), is_webpage)
    };
    if !is_webpage {
        browser::focus_main_webview(&app);
    }
    Ok(snapshot)
}

#[tauri::command]
fn close_pane(
    app: AppHandle,
    workspace_id: String,
    pane_id: String,
    state: State<'_, AppState>,
    browser_store: State<'_, Mutex<BrowserStore>>,
    mem: State<'_, memory::MemoryManager>,
) -> Result<BootstrapSnapshot, String> {
    let snapshot = {
        let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
        mgr.close_pane(&workspace_id, &pane_id)
            .map_err(|e| e.to_string())?;
        let resolver = system_tool_resolver();
        mgr.snapshot(&resolver)
    };
    state.pty.close(&pane_id);
    forget_agent_status(&app, &pane_id);
    state.pty.forget_history(&pane_id);
    browser::close_for_panes(&app, vec![pane_id.clone()]);
    mem.forget_panes(std::slice::from_ref(&pane_id));
    if let Ok(mut store) = browser_store.lock() {
        let _ = store.prune_pane(&pane_id);
    }
    Ok(snapshot)
}

#[tauri::command]
fn update_pane_url(
    workspace_id: String,
    pane_id: String,
    url: String,
    state: State<'_, AppState>,
) -> Result<BootstrapSnapshot, String> {
    let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
    mgr.update_pane_url(&workspace_id, &pane_id, url)
        .map_err(|e| e.to_string())?;
    let resolver = system_tool_resolver();
    Ok(mgr.snapshot(&resolver))
}

#[tauri::command]
fn swap_panes(
    workspace_id: String,
    source_pane_id: String,
    target_pane_id: String,
    state: State<'_, AppState>,
) -> Result<BootstrapSnapshot, String> {
    let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
    mgr.swap_panes(&workspace_id, &source_pane_id, &target_pane_id)
        .map_err(|e| e.to_string())?;
    let resolver = system_tool_resolver();
    Ok(mgr.snapshot(&resolver))
}

/// Console-subsystem integrations that must not be spawned with `CREATE_NO_WINDOW`.
fn integration_needs_visible_console(tool_id: &str) -> bool {
    matches!(tool_id, "nvim" | "micro" | "kb")
}

/// Terminal emulators and the arguments that make them run a program, most specific choice first.
#[cfg(any(test, not(windows)))]
const TERMINAL_EMULATORS: &[(&str, &[&str])] = &[
    ("xdg-terminal-exec", &[]),
    ("konsole", &["-e"]),
    ("kitty", &[]),
    ("alacritty", &["-e"]),
    ("ghostty", &["-e"]),
    ("wezterm", &["start", "--"]),
    ("foot", &[]),
    ("gnome-terminal", &["--"]),
    ("xfce4-terminal", &["-x"]),
    ("xterm", &["-e"]),
];

/// The command that opens a console program in a terminal emulator, where no console exists.
#[cfg(any(test, not(windows)))]
fn terminal_emulator_command(
    resolver: &dyn ToolResolver,
) -> Option<(PathBuf, &'static [&'static str])> {
    TERMINAL_EMULATORS
        .iter()
        .find_map(|(name, args)| Some((resolver.resolve_binary(&[name])?, *args)))
}

#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    let url = validate_external_url(&url)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Shows a file or folder in the system's file manager.
#[tauri::command]
async fn reveal_path(app: AppHandle, path: PathBuf) -> Result<(), String> {
    if !path.is_absolute() || !path.exists() {
        return Err(format!("{} does not exist", path.display()));
    }
    tauri::async_runtime::spawn_blocking(move || {
        app.opener().reveal_item_in_dir(path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Runs host adapter work (GPU probe, Docker CLI) off the main thread, since it can take seconds.
async fn on_adapters<T: Send + 'static>(
    state: State<'_, AppState>,
    work: impl FnOnce(&dyn HostAdapters) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let adapters = Arc::clone(&state.adapters);
    tauri::async_runtime::spawn_blocking(move || work(&*adapters))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_telemetry(state: State<'_, AppState>) -> Result<TelemetrySnapshot, String> {
    on_adapters(state, |a| Ok(a.sample_telemetry())).await
}

#[tauri::command]
async fn start_container(id_or_name: String, state: State<'_, AppState>) -> Result<TelemetrySnapshot, String> {
    on_adapters(state, move |a| {
        a.start_container(&id_or_name).map_err(|e| e.to_string())?;
        Ok(a.sample_telemetry())
    })
    .await
}

#[tauri::command]
async fn stop_container(id_or_name: String, state: State<'_, AppState>) -> Result<TelemetrySnapshot, String> {
    on_adapters(state, move |a| {
        a.stop_container(&id_or_name).map_err(|e| e.to_string())?;
        Ok(a.sample_telemetry())
    })
    .await
}

#[tauri::command(async)]
fn list_dir_entries(
    path: String,
    include_hidden: Option<bool>,
    jobs: tauri::State<'_, file_jobs::Jobs>,
) -> Result<Vec<DirEntryItem>, String> {
    let mut entries = list_directory(&PathBuf::from(path), include_hidden.unwrap_or(false))
        .map_err(|e| e.to_string())?;
    entries.retain(|entry| !jobs.is_temporary_copy(&entry.name));
    Ok(entries)
}

#[tauri::command(async)]
fn create_file(dir: String, name: String) -> Result<String, String> {
    file_ops::create_file(&PathBuf::from(dir), &name)
}

#[tauri::command(async)]
fn create_dir(dir: String, name: String) -> Result<String, String> {
    file_ops::create_dir(&PathBuf::from(dir), &name)
}

#[tauri::command(async)]
fn rename_path(path: String, new_name: String) -> Result<String, String> {
    file_ops::rename_path(&PathBuf::from(path), &new_name)
}

#[tauri::command(async)]
fn start_file_job(
    app: tauri::AppHandle,
    jobs: tauri::State<'_, file_jobs::Jobs>,
    kind: file_ops::JobKind,
    sources: Vec<String>,
    dest_dir: Option<String>,
) -> Result<String, String> {
    let sources = sources.into_iter().map(PathBuf::from).collect();
    jobs.start(kind, sources, dest_dir.map(PathBuf::from), move |event| {
        let _ = app.emit_to("main", "file-job", event);
    })
}

#[tauri::command]
fn cancel_file_job(jobs: tauri::State<'_, file_jobs::Jobs>, id: String) {
    jobs.cancel(&id);
}

#[tauri::command(async)]
fn read_binary_file(
    path: String,
    max_bytes: Option<u64>,
) -> Result<tauri::ipc::Response, String> {
    file_ops::read_binary_file(&PathBuf::from(path), max_bytes).map(tauri::ipc::Response::new)
}

/// An editor Pane started or stopped playing audio or video.
#[tauri::command]
fn report_media_playing(
    pane_id: String,
    playing: bool,
    state: State<'_, AppState>,
    mem: State<'_, memory::MemoryManager>,
) -> Result<(), String> {
    if !playing {
        mem.note_media_stopped(&pane_id);
        return Ok(());
    }
    let mgr = state.manager.lock().map_err(|e| e.to_string())?;
    if let Some(workspace_id) = mgr.workspace_of_pane(&pane_id) {
        mem.note_media_playing(memory::ResourceId { workspace_id, pane_id, sub_id: None });
    }
    Ok(())
}

#[tauri::command(async)]
fn read_spreadsheet(
    path: String,
    sheet: Option<String>,
    max_rows: Option<usize>,
) -> Result<spreadsheet::SpreadsheetData, String> {
    let max_rows = max_rows.unwrap_or(spreadsheet::DEFAULT_SPREADSHEET_MAX_ROWS);
    spreadsheet::read_spreadsheet(&PathBuf::from(path), sheet.as_deref(), max_rows)
}

#[tauri::command]
async fn open_path_default(app: AppHandle, path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err(format!("{} does not exist", p.display()));
    }
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_path(path, None::<&str>)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn authorize_media_path(
    path: String,
    registry: State<'_, media_stream::MediaRegistry>,
) -> Result<String, String> {
    registry.open(PathBuf::from(path))
}

#[tauri::command]
fn revoke_media_path(url: String, registry: State<'_, media_stream::MediaRegistry>) {
    registry.revoke(&url);
}

#[tauri::command]
fn launch_integration(tool_id: String, cwd: Option<String>) -> Result<(), String> {
    let resolver = system_tool_resolver();
    let cands: &[&str] = match tool_id.as_str() {
        "code" => &["code"],
        "kb" => &["kb"],
        "nvim" => &["nvim"],
        "micro" => &["micro"],
        "emulator" => &["emulator"],
        "godot" => &["godot", "godot-mono"],
        other => return Err(format!("unknown integration: {other}")),
    };
    let bin = resolver
        .resolve_binary(cands)
        .ok_or_else(|| format!("binary not found for {tool_id}"))?;

    // Console tools need a visible console on Windows; hiding them would leave them running with no UI.
    let mut cmd = if integration_needs_visible_console(&tool_id) {
        #[cfg(windows)]
        {
            std::process::Command::new(bin)
        }
        #[cfg(not(windows))]
        {
            let (terminal, args) = terminal_emulator_command(&resolver)
                .ok_or("No terminal emulator found to run it in")?;
            let mut cmd = std::process::Command::new(terminal);
            cmd.args(args).arg(bin);
            cmd
        }
    } else {
        background_command(bin)
    };
    if let Some(dir) = cwd {
        if tool_id == "code" {
            cmd.arg(&dir);
        }
        cmd.current_dir(dir);
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    // Reap exited integration processes on a background thread so they don't stay <defunct>.
    let _ = std::thread::Builder::new()
        .name(format!("reap-{tool_id}"))
        .spawn(move || {
            let _ = child.wait();
        });
    Ok(())
}

/// How often the memory manager re-evaluates hidden resources.
const MEMORY_TICK: Duration = Duration::from_secs(5);

/// Usage is sampled every 3rd tick (15 s).
const SAMPLE_EVERY_TICKS: u64 = 3;

/// Reads the process table on a blocking thread and stores the attributed sample.
async fn refresh_usage_sample(app: &AppHandle) {
    let (Some(state), Some(mem)) = (
        app.try_state::<AppState>(),
        app.try_state::<memory::MemoryManager>(),
    ) else {
        return;
    };
    let roots = state.pty.pids();
    let Ok(sample) = tauri::async_runtime::spawn_blocking(move || {
        let table = memory::measure::read_process_table();
        memory::measure::build_sample(&table, std::process::id(), &roots)
    })
    .await
    else {
        return;
    };
    mem.set_sample(sample);
}

/// Current asleep-Workspace ids from fresh state (cockpit lock held only briefly).
fn current_asleep_workspaces(app: &AppHandle) -> Option<Vec<String>> {
    let state = app.try_state::<AppState>()?;
    let mem = app.try_state::<memory::MemoryManager>()?;
    let m = state.manager.lock().ok()?;
    let snapshots = mem.snapshot(m.active_workspace_id(), std::time::Instant::now());
    Some(memory::usage::asleep_workspace_ids(&m, &snapshots))
}

#[derive(Debug, Clone, Serialize)]
struct MemoryStatePayload {
    asleep_workspace_ids: Vec<String>,
}

/// Announces the current asleep-Workspace set right away (commands that change it).
fn emit_memory_state(app: &AppHandle) {
    if let Some(asleep) = current_asleep_workspaces(app) {
        let _ = app.emit(
            "memory-state",
            MemoryStatePayload {
                asleep_workspace_ids: asleep,
            },
        );
    }
}

#[tauri::command]
async fn get_tony_usage(
    app: AppHandle,
    refresh: bool,
    state: State<'_, AppState>,
    mem: State<'_, memory::MemoryManager>,
) -> Result<memory::usage::TonyUsage, String> {
    if refresh {
        refresh_usage_sample(&app).await;
    }
    let now = std::time::Instant::now();
    let m = state.manager.lock().map_err(|e| e.to_string())?;
    let snapshots = mem.snapshot(m.active_workspace_id(), now);
    Ok(memory::usage::build_usage(
        &m,
        &snapshots,
        &mem.sample(),
        mem.saved_bytes(),
        now,
    ))
}

#[derive(Debug, Clone, Serialize)]
pub struct DeactivateWorkspaceResult {
    pub snapshot: BootstrapSnapshot,
    pub slept: bool,
    pub blockers: Vec<memory::usage::IdleBlocker>,
}

/// Moves an active Workspace into the background (Idle / awake) and switches to the
/// next awake Workspace, or to the resting "No active workspace" state if none are awake.
#[tauri::command]
async fn park_workspace_idle(
    app: AppHandle,
    workspace_id: String,
    state: State<'_, AppState>,
    mem: State<'_, memory::MemoryManager>,
) -> Result<BootstrapSnapshot, String> {
    let _guard = browser::lock_native().await;
    let now = std::time::Instant::now();
    let (snapshot, panes_to_hide) = {
        let mut m = state.manager.lock().map_err(|e| e.to_string())?;
        let Some(ws) = m.workspaces().iter().find(|w| w.id == workspace_id) else {
            return Err(format!("project not found: {workspace_id}"));
        };
        let panes_to_hide: Vec<String> = ws.panes.iter().map(|p| p.id.clone()).collect();
        if m.active_workspace_id() == Some(workspace_id.as_str()) {
            let snaps = mem.snapshot(m.active_workspace_id(), now);
            let asleep: std::collections::HashSet<String> =
                memory::usage::asleep_workspace_ids(&m, &snaps)
                    .into_iter()
                    .collect();
            let next_id = m.next_awake_workspace_id(&workspace_id, &asleep);
            m.set_active_workspace(next_id.as_deref())
                .map_err(|e| e.to_string())?;
            if let Some(next) = &next_id {
                mem.note_workspace_switch(next, now);
            }
        }
        let resolver = system_tool_resolver();
        (m.snapshot(&resolver), panes_to_hide)
    };
    drop(_guard);
    for pane_id in panes_to_hide {
        let _ = browser::browser_hide_pane(app.clone(), pane_id).await;
    }
    browser::focus_main_webview(&app);
    emit_memory_state(&app);
    Ok(snapshot)
}

/// Sleeps a Workspace (even if currently active). When active and cleared to sleep,
/// switches to the next awake Workspace or to the resting "No active workspace" state
/// if all other Workspaces are inactive. Without `force`, returns blockers so the UI
/// can ask for confirmation first.
#[tauri::command]
async fn deactivate_workspace(
    app: AppHandle,
    workspace_id: String,
    force: bool,
) -> Result<DeactivateWorkspaceResult, String> {
    let (Some(state), Some(mem)) = (
        app.try_state::<AppState>(),
        app.try_state::<memory::MemoryManager>(),
    ) else {
        return Err("app state unavailable".into());
    };

    let (titles, ws_name, panes_to_hide) = {
        let m = state.manager.lock().map_err(|e| e.to_string())?;
        let Some(ws) = m.workspaces().iter().find(|w| w.id == workspace_id) else {
            return Err(format!("project not found: {workspace_id}"));
        };
        (
            ws.panes
                .iter()
                .map(|p| (p.id.clone(), p.title.clone()))
                .collect::<std::collections::HashMap<_, _>>(),
            ws.name.clone(),
            ws.panes.iter().map(|p| p.id.clone()).collect::<Vec<_>>(),
        )
    };

    let _guard = browser::lock_native().await;
    let now = std::time::Instant::now();
    let active = {
        let m = state.manager.lock().map_err(|e| e.to_string())?;
        m.active_workspace_id().map(str::to_owned)
    };

    if !force && mem.keep_awake_workspaces().contains(&workspace_id) {
        let snapshot = {
            let m = state.manager.lock().map_err(|e| e.to_string())?;
            m.snapshot(&system_tool_resolver())
        };
        return Ok(DeactivateWorkspaceResult {
            snapshot,
            slept: false,
            blockers: vec![memory::usage::keep_awake_blocker(&ws_name)],
        });
    }

    let ws_snaps: Vec<memory::ResourceSnapshot> = mem
        .snapshot(active.as_deref(), now)
        .into_iter()
        .filter(|s| s.id.workspace_id == workspace_id)
        .collect();

    if !force {
        let probe_app = app.clone();
        let probe_snaps = ws_snaps.clone();
        let blockers = tauri::async_runtime::spawn_blocking(move || {
            let Some(state) = probe_app.try_state::<AppState>() else {
                return Vec::new();
            };
            memory::usage::idle_blockers(
                &probe_snaps,
                |id| titles.get(id).cloned().unwrap_or_default(),
                |id| state.pty.has_active_child(id),
            )
        })
        .await
        .map_err(|e| e.to_string())?;
        if !blockers.is_empty() {
            let snapshot = {
                let m = state.manager.lock().map_err(|e| e.to_string())?;
                m.snapshot(&system_tool_resolver())
            };
            return Ok(DeactivateWorkspaceResult {
                snapshot,
                slept: false,
                blockers,
            });
        }
    }

    // Switch away first if this workspace is currently active.
    {
        let mut m = state.manager.lock().map_err(|e| e.to_string())?;
        if m.active_workspace_id() == Some(workspace_id.as_str()) {
            let all_snaps = mem.snapshot(m.active_workspace_id(), now);
            let asleep: std::collections::HashSet<String> =
                memory::usage::asleep_workspace_ids(&m, &all_snaps)
                    .into_iter()
                    .collect();
            let next_id = m.next_awake_workspace_id(&workspace_id, &asleep);
            m.set_active_workspace(next_id.as_deref())
                .map_err(|e| e.to_string())?;
            if let Some(next) = &next_id {
                mem.note_workspace_switch(next, now);
            }
        }
    }

    for snap in ws_snaps.iter().filter(|s| s.state != memory::LifecycleState::Asleep) {
        let known_child = if force { None } else { Some(false) };
        memory::manager::execute_with(
            &app,
            snap,
            &memory::Action::Sleep(snap.id.clone()),
            force,
            known_child,
        );
    }

    let snapshot = {
        let m = state.manager.lock().map_err(|e| e.to_string())?;
        m.snapshot(&system_tool_resolver())
    };
    drop(_guard);
    for pane_id in panes_to_hide {
        let _ = browser::browser_hide_pane(app.clone(), pane_id).await;
    }
    browser::focus_main_webview(&app);
    emit_memory_state(&app);
    Ok(DeactivateWorkspaceResult {
        snapshot,
        slept: true,
        blockers: Vec::new(),
    })
}

/// Sleeps every Awake/Frozen resource of an inactive Workspace. Without `force` it refuses
/// and lists what is busy (working agents, shells running a program).
#[tauri::command]
async fn make_workspace_idle(
    app: AppHandle,
    workspace_id: String,
    force: bool,
) -> Result<memory::usage::MakeIdleResult, String> {
    let (Some(state), Some(mem)) = (
        app.try_state::<AppState>(),
        app.try_state::<memory::MemoryManager>(),
    ) else {
        return Err("app state unavailable".into());
    };
    // Cockpit lock only for short reads; never held across an await or execute().
    let (titles, ws_name) = {
        let m = state.manager.lock().map_err(|e| e.to_string())?;
        let Some(ws) = m.workspaces().iter().find(|w| w.id == workspace_id) else {
            return Err(format!("project not found: {workspace_id}"));
        };
        if m.active_workspace_id() == Some(ws.id.as_str()) {
            return Err("this project is open".into());
        }
        (
            ws.panes
                .iter()
                .map(|p| (p.id.clone(), p.title.clone()))
                .collect::<std::collections::HashMap<_, _>>(),
            ws.name.clone(),
        )
    };
    let in_workspace = |snaps: Vec<memory::ResourceSnapshot>| -> Vec<memory::ResourceSnapshot> {
        snaps.into_iter().filter(|s| s.id.workspace_id == workspace_id).collect()
    };
    // Everything below runs under the native lock, so the blockers and the sleeping see the
    // same state; a switch to this Workspace is detected and aborts.
    let _guard = browser::lock_native().await;
    let active = {
        let m = state.manager.lock().map_err(|e| e.to_string())?;
        m.active_workspace_id().map(str::to_owned)
    };
    if active.as_deref() == Some(workspace_id.as_str()) {
        return Err("this project is open".into());
    }
    if !force && mem.keep_awake_workspaces().contains(&workspace_id) {
        return Ok(memory::usage::MakeIdleResult {
            slept: false,
            blockers: vec![memory::usage::keep_awake_blocker(&ws_name)],
        });
    }
    let snaps = in_workspace(mem.snapshot(active.as_deref(), std::time::Instant::now()));
    if !force {
        // The child probe scans processes: off the runtime, only this Workspace's shells.
        let probe_app = app.clone();
        let probe_snaps = snaps.clone();
        let blockers = tauri::async_runtime::spawn_blocking(move || {
            let Some(state) = probe_app.try_state::<AppState>() else {
                return Vec::new();
            };
            memory::usage::idle_blockers(
                &probe_snaps,
                |id| titles.get(id).cloned().unwrap_or_default(),
                |id| state.pty.has_active_child(id),
            )
        })
        .await
        .map_err(|e| e.to_string())?;
        if !blockers.is_empty() {
            return Ok(memory::usage::MakeIdleResult { slept: false, blockers });
        }
    }
    for snap in snaps.iter().filter(|s| s.state != memory::LifecycleState::Asleep) {
        // Without force the blockers probe above found no running child.
        let known_child = if force { None } else { Some(false) };
        memory::manager::execute_with(
            &app,
            snap,
            &memory::Action::Sleep(snap.id.clone()),
            force,
            known_child,
        );
    }
    drop(_guard);
    emit_memory_state(&app);
    Ok(memory::usage::MakeIdleResult { slept: true, blockers: Vec::new() })
}

#[tauri::command]
fn set_workspace_keep_awake(
    app: AppHandle,
    workspace_id: String,
    keep_awake: bool,
    state: State<'_, AppState>,
    mem: State<'_, memory::MemoryManager>,
) -> Result<BootstrapSnapshot, String> {
    let mut mgr = state.manager.lock().map_err(|e| e.to_string())?;
    mgr.set_keep_awake(&workspace_id, keep_awake)
        .map_err(|e| e.to_string())?;
    mem.set_keep_awake(&workspace_id, keep_awake);
    let resolver = system_tool_resolver();
    let snapshot = mgr.snapshot(&resolver);
    drop(mgr);
    emit_memory_state(&app);
    Ok(snapshot)
}

/// Asks the web pages that are about to sleep whether they hold typed text, notes the ones that
/// do (or did not answer), and returns the ones that may sleep.
async fn ask_sleeping_tabs(app: &AppHandle) -> std::collections::HashSet<memory::ResourceId> {
    let (Some(state), Some(mem)) = (
        app.try_state::<AppState>(),
        app.try_state::<memory::MemoryManager>(),
    ) else {
        return std::collections::HashSet::new();
    };
    let active = state
        .manager
        .lock()
        .ok()
        .and_then(|m| m.active_workspace_id().map(str::to_owned));
    let now = std::time::Instant::now();
    let snapshots = mem.snapshot(active.as_deref(), now);
    let tabs: Vec<memory::ResourceId> = memory::decide(&memory::Policy::default(), &snapshots, now)
        .into_iter()
        .filter_map(|action| match action {
            memory::Action::Sleep(id) => Some(id),
            memory::Action::Freeze(_) => None,
        })
        .filter(|id| {
            snapshots.iter().any(|s| s.id == *id && s.kind == memory::ResourceKind::BrowserTab)
        })
        .collect();
    if tabs.is_empty() {
        return std::collections::HashSet::new();
    }
    let without_text = browser::tabs_without_text(app, tabs.clone()).await;
    for id in &tabs {
        mem.note_unsaved(id, !without_text.contains(id));
    }
    without_text
}

/// Probes, off the async runtime and outside the show lock, every background shell the policy
/// is about to sleep that has no fresh "has a child" answer. Positive results are remembered.
async fn probe_sleeping_shells(app: &AppHandle) -> std::collections::HashMap<String, bool> {
    let (Some(state), Some(mem)) = (
        app.try_state::<AppState>(),
        app.try_state::<memory::MemoryManager>(),
    ) else {
        return std::collections::HashMap::new();
    };
    let active = state
        .manager
        .lock()
        .ok()
        .and_then(|m| m.active_workspace_id().map(str::to_owned));
    let now = std::time::Instant::now();
    let snapshots = mem.snapshot(active.as_deref(), now);
    let actions = memory::decide(&memory::Policy::default(), &snapshots, now);
    let mut panes: Vec<String> = Vec::new();
    for action in &actions {
        if let memory::Action::Sleep(id) = action
            && snapshots.iter().any(|s| &s.id == id && s.kind == memory::ResourceKind::Shell)
            && !mem.child_known(&id.pane_id, now)
            && !panes.contains(&id.pane_id)
        {
            panes.push(id.pane_id.clone());
        }
    }
    if panes.is_empty() {
        return std::collections::HashMap::new();
    }
    let probe_app = app.clone();
    let results = tauri::async_runtime::spawn_blocking(move || {
        let Some(state) = probe_app.try_state::<AppState>() else {
            return Vec::new();
        };
        panes
            .into_iter()
            .map(|p| {
                let has_child = state.pty.has_active_child(&p);
                (p, has_child)
            })
            .collect::<Vec<_>>()
    })
    .await
    .unwrap_or_default();
    let done = std::time::Instant::now();
    for (pane, has_child) in &results {
        mem.note_child_result(pane, *has_child, done);
    }
    results.into_iter().collect()
}

/// One memory pass: snapshot, decide, execute. Runs under the browser show lock
/// so a tab the user shows meanwhile is never put to sleep (state is read fresh).
/// `last_asleep` is the asleep-Workspace set last announced via `memory-state`.
async fn memory_tick(app: &AppHandle, tick: u64, last_asleep: &mut Option<Vec<String>>) {
    let (Some(state), Some(mem)) = (
        app.try_state::<AppState>(),
        app.try_state::<memory::MemoryManager>(),
    ) else {
        return;
    };
    // Sampling can take tens of ms: run it off the runtime and with no lock held.
    if tick.is_multiple_of(SAMPLE_EVERY_TICKS) {
        refresh_usage_sample(app).await;
    }
    // Child probes scan processes: run them before the show lock, off the runtime, for the
    // shells that are about to be slept and have no fresh answer.
    let probed = probe_sleeping_shells(app).await;
    let without_text = ask_sleeping_tabs(app).await;
    let _guard = browser::lock_native().await;
    let active = state
        .manager
        .lock()
        .ok()
        .and_then(|m| m.active_workspace_id().map(str::to_owned));
    let now = std::time::Instant::now();
    if let Some(active) = active.as_deref() {
        mem.note_workspace_switch(active, now);
    }
    let snapshots = mem.snapshot(active.as_deref(), now);
    let actions = memory::decide(&memory::Policy::default(), &snapshots, now);
    for action in &actions {
        let id = match action {
            memory::Action::Freeze(id) | memory::Action::Sleep(id) => id,
        };
        if let Some(snap) = snapshots.iter().find(|s| &s.id == id) {
            let mut known_child = None;
            if snap.kind == memory::ResourceKind::Shell && matches!(action, memory::Action::Sleep(_)) {
                // No answer (newly idle since the probe pass): keep it awake until next tick.
                let has_child = probed
                    .get(&snap.id.pane_id)
                    .copied()
                    .unwrap_or(true);
                if has_child || mem.child_known(&snap.id.pane_id, now) {
                    continue;
                }
                known_child = Some(false);
            }
            // Holds typed text, or was chosen after the pages were asked: not in this pass.
            if snap.kind == memory::ResourceKind::BrowserTab
                && matches!(action, memory::Action::Sleep(_))
                && !without_text.contains(id)
            {
                continue;
            }
            memory::manager::execute_with(app, snap, action, false, known_child);
        }
    }
    drop(_guard);
    if let Some(asleep) = current_asleep_workspaces(app)
        && last_asleep.as_ref() != Some(&asleep)
    {
        let _ = app.emit(
            "memory-state",
            MemoryStatePayload {
                asleep_workspace_ids: asleep.clone(),
            },
        );
        *last_asleep = Some(asleep);
    }
}

/// Reads what an agent says about itself, answers its question, and tells the window.
fn read_agent_status(app: &AppHandle, pane_id: &str, session: u64, data: &[u8]) {
    let Some(state) = app.try_state::<AppState>() else { return };
    let seen = state
        .agent_status
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .read(pane_id, session, data);
    if seen.answer {
        // Writing can wait for the program, and this loop serves every Pane.
        let (pty, pane_id) = (state.pty.clone(), pane_id.to_string());
        tauri::async_runtime::spawn_blocking(move || pty.write(&pane_id, agent_status::ANSWER));
    }
    if seen.changed {
        // The last words of a session that was just closed.
        if state.pty.is_running(pane_id) {
            tell_agent_status(app, pane_id);
        } else {
            forget_agent_status(app, pane_id);
        }
    }
}

/// Enter was pressed in the shell of `pane_id`. Looking for its programs is slow, so this is only
/// done for a shell with a status.
fn clear_typed_status(app: &AppHandle, pane_id: &str) {
    let Some(state) = app.try_state::<AppState>() else { return };
    let book = || state.agent_status.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if book().status(pane_id).is_none() {
        return;
    }
    let idle = !state.pty.has_active_child(pane_id);
    if book().clear_typed(pane_id, idle) {
        tell_agent_status(app, pane_id);
    }
}

fn tell_agent_status(app: &AppHandle, pane_id: &str) {
    use agent_status::AgentStatus::{Blocked, Working};
    let Some(state) = app.try_state::<AppState>() else { return };
    let status = state
        .agent_status
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .status(pane_id);
    if let Some(mem) = app.try_state::<memory::MemoryManager>() {
        mem.note_agent_active(pane_id, matches!(status, Some(Working | Blocked { .. })));
    }
    let _ = app.emit_to("main", "agent-status", AgentStatusPayload { pane_id: pane_id.to_string(), status });
}

/// The session in `pane_id` ended, was closed or went to sleep.
pub(crate) fn forget_agent_status<R: tauri::Runtime>(app: &AppHandle<R>, pane_id: &str) {
    if let Some(mem) = app.try_state::<memory::MemoryManager>() {
        mem.note_agent_active(pane_id, false);
    }
    let Some(state) = app.try_state::<AppState>() else { return };
    let had = state
        .agent_status
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .forget(pane_id);
    if had {
        let _ = app.emit_to("main", "agent-status", AgentStatusPayload { pane_id: pane_id.to_string(), status: None });
    }
}

#[tauri::command]
fn get_agent_statuses(state: State<'_, AppState>) -> std::collections::HashMap<String, agent_status::AgentStatus> {
    state
        .agent_status
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .all()
}

/// Sends a batch to the window. Idle Workspaces render nothing: their output is dropped here,
/// because the PTY registry keeps a bounded backlog that the Pane replays when it remounts.
fn emit_output(app: &AppHandle, batch: pty_batch::Batch) {
    let active = app
        .try_state::<AppState>()
        .and_then(|state| state.manager.lock().ok().map(|m| m.is_pane_active(&batch.pane_id)))
        .unwrap_or(true);
    if !active {
        return;
    }
    let payload = PtyOutputPayload {
        data_b64: BASE64.encode(&batch.data),
        pane_id: batch.pane_id,
        session: batch.session,
        end: batch.end,
    };
    let _ = app.emit_to("main", "pty-output", payload);
}

fn spawn_background_loops(app: AppHandle, mut pty_rx: mpsc::UnboundedReceiver<PtyEvent>) {
    let pty_app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut batcher = pty_batch::OutputBatcher::default();
        loop {
            let due = batcher.next_due();
            let wait = tokio::time::sleep_until(due.unwrap_or_else(std::time::Instant::now).into());
            let event = tokio::select! {
                ev = pty_rx.recv() => match ev {
                    Some(ev) => Some(ev),
                    None => break,
                },
                () = wait, if due.is_some() => None,
            };
            let now = std::time::Instant::now();
            match event {
                Some(PtyEvent::Output { pane_id, data, session, end }) => {
                    // Every chunk counts toward the busy window, even for idle Workspaces.
                    if let Some(mem) = pty_app.try_state::<memory::MemoryManager>() {
                        mem.note_output(&pane_id, now);
                    }
                    read_agent_status(&pty_app, &pane_id, session, &data);
                    for batch in batcher.push(&pane_id, &data, session, end, now) {
                        emit_output(&pty_app, batch);
                    }
                }
                Some(PtyEvent::Exited { pane_id, code }) => {
                    if let Some(batch) = batcher.finish(&pane_id) {
                        emit_output(&pty_app, batch);
                    }
                    if let Some(state) = pty_app.try_state::<AppState>() {
                        // A newer session of this pane is running: this exit is stale.
                        if state.pty.is_running(&pane_id) {
                            continue;
                        }
                        if let Ok(mut mgr) = state.manager.lock() {
                            mgr.set_pane_running(&pane_id, false);
                        }
                    }
                    forget_agent_status(&pty_app, &pane_id);
                    let _ = pty_app.emit_to("main", "pty-exit", PtyExitPayload { pane_id, code });
                }
                None => {}
            }
            // Also after an event, so one flooding Pane cannot hold up the others.
            for batch in batcher.take_due(now) {
                emit_output(&pty_app, batch);
            }
        }
    });

    let mem_app = app;
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(MEMORY_TICK);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        let mut tick: u64 = 0;
        let mut last_asleep: Option<Vec<String>> = None;
        loop {
            ticker.tick().await;
            memory_tick(&mem_app, tick, &mut last_asleep).await;
            tick = tick.wrapping_add(1);
        }
    });
}

fn migrate_legacy_config(target: &std::path::Path) {
    if target.exists() {
        return;
    }
    let Some(config_dir) = target.parent().and_then(|p| p.parent()) else {
        return;
    };
    let legacy = config_dir.join("kitty-pro-max").join("workspaces.toml");
    if legacy.is_file()
        && let Some(parent) = target.parent()
    {
        let _ = std::fs::create_dir_all(parent);
        let _ = std::fs::copy(&legacy, target);
    }
}

/// Where to log the steps of each Cockpit shortcut pressed in a web page, when asked to.
fn key_log_path() -> Option<std::path::PathBuf> {
    (std::env::var_os("TONY_KEY_LOG")? == "1")
        .then(|| browser_store::app_data_dir(None).join("key-log.txt"))
}

pub fn run() {
    let config_path = default_workspaces_config_path(None);
    migrate_legacy_config(&config_path);
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
    let (manager, startup_notice) = startup::load_or_recover(
        &config_path,
        &[default_drafts_dir(None), default_terminal_history_dir(None)],
        now_ms,
    )
    .expect("creating fresh workspaces.toml");
    let draft_store = drafts::DraftStore::new(default_drafts_dir(None));
    let known_ids: Vec<String> = manager.workspaces().iter().map(|w| w.id.clone()).collect();
    let _ = draft_store.retain_workspaces(&known_ids);
    let known_panes: Vec<String> = manager
        .workspaces()
        .iter()
        .flat_map(|w| w.panes.iter().map(|p| p.id.clone()))
        .collect();
    let browser_store = BrowserStore::load(default_browser_state_path(None));
    let (pty_tx, pty_rx) = mpsc::unbounded_channel();
    let pty = PtyRegistry::with_history_dir(pty_tx, default_terminal_history_dir(None));
    pty.retain_history(&known_panes);
    #[cfg(target_os = "linux")]
    let adapters: Arc<dyn HostAdapters> = Arc::new(LinuxHostAdapters::new());
    #[cfg(windows)]
    let adapters: Arc<dyn HostAdapters> = Arc::new(WindowsHostAdapters::new());
    #[cfg(not(any(target_os = "linux", windows)))]
    let adapters: Arc<dyn HostAdapters> = Arc::new(FallbackHostAdapters);
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState {
            manager: Mutex::new(manager),
            pty_spawn_lock: Mutex::new(()),
            pty,
            adapters,
            agent_status: Mutex::default(),
        })
        .manage(Mutex::new(browser_store))
        .manage(memory::MemoryManager::new())
        .manage(browser_keys::BrowserKeys::new(key_log_path()))
        .manage(draft_store)
        .manage(startup::StartupNotice(Mutex::new(startup_notice)))
        .manage(media_stream::MediaRegistry::new())
        .manage(file_jobs::Jobs::default())
        .plugin(navigation::guard())
        // A window that loads again has forgotten what it watched and played.
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
                if let Some(watches) = webview.try_state::<file_watch::FileWatches>() {
                    watches.clear();
                }
                if let Some(media) = webview.try_state::<media_stream::MediaRegistry>() {
                    media.clear();
                }
                if let Some(memory) = webview.try_state::<memory::MemoryManager>() {
                    memory.forget_media();
                }
            }
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            app.manage(file_watch::FileWatches::new(move |paths| {
                let _ = handle.emit_to("main", "paths-changed", serde_json::json!({ "paths": paths }));
            }));
            // Seed the active Workspace so the first switch away records inactive_since.
            let active = app
                .state::<AppState>()
                .manager
                .lock()
                .ok()
                .and_then(|m| m.active_workspace_id().map(str::to_owned));
            if let Some(active) = active {
                app.state::<memory::MemoryManager>()
                    .note_workspace_switch(&active, std::time::Instant::now());
            }
            // Restore Keep awake pins from the saved Workspaces.
            if let Ok(m) = app.state::<AppState>().manager.lock() {
                for ws in m.workspaces().iter().filter(|w| w.keep_awake) {
                    app.state::<memory::MemoryManager>().set_keep_awake(&ws.id, true);
                }
            }
            #[cfg(target_os = "linux")]
            if let Some(main) = app.get_webview("main") {
                let _ = main.with_webview(|view| graphics::watch_for_crash(&view.inner(), true));
            }
            tauri::async_runtime::spawn_blocking(clipboard::prune_saved_pictures);
            spawn_background_loops(app.handle().clone(), pty_rx);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap_state,
            startup::take_startup_notice,
            get_agent_statuses,
            ensure_pty_started,
            pty_write,
            pty_resize,
            pty_has_active_child,
            clipboard::clipboard_read_paste,
            clipboard::clipboard_write_text,
            reveal_path,
            pick_workspace_folder,
            create_workspace,
            switch_workspace,
            rename_workspace,
            reorder_workspaces,
            update_workspace_appearance,
            remove_workspace,
            set_workspace_layout,
            set_workspace_layout_tree,
            open_pane,
            focus_pane,
            close_pane,
            update_pane_url,
            swap_panes,
            browser_keys::browser_set_shortcut_keys,
            browser::browser_show,
            browser::browser_set_bounds,
            browser::browser_hide,
            browser::browser_cover,
            browser::browser_hide_pane,
            browser::browser_navigate,
            browser::browser_reload,
            browser::browser_stop,
            browser::browser_go_back,
            browser::browser_go_forward,
            browser::browser_set_zoom,
            browser::browser_toggle_devtools,
            browser::browser_find,
            browser::browser_clear_find,
            browser::browser_probe_local,
            browser::browser_close_tab,
            browser::browser_focus,
            browser::focus_cockpit,
            browser_store::browser_get_state,
            browser_store::browser_save_pane_state,
            browser_store::browser_record_history,
            browser_store::browser_update_history_meta,
            browser_store::browser_delete_history_entry,
            browser_store::browser_clear_workspace_history,
            open_external_url,
            get_telemetry,
            start_container,
            stop_container,
            list_dir_entries,
            create_file,
            create_dir,
            rename_path,
            file_watch::watch_path,
            file_watch::unwatch_path,
            file_watch::check_watches,
            start_file_job,
            cancel_file_job,
            read_binary_file,
            report_media_playing,
            read_spreadsheet,
            thumbnails::thumbnail,
            open_path_default,
            authorize_media_path,
            revoke_media_path,
            text_files::read_text_file,
            text_files::write_text_file,
            drafts::draft_save,
            drafts::draft_load,
            drafts::draft_clear,
            launch_integration,
            get_tony_usage,
            make_workspace_idle,
            park_workspace_idle,
            deactivate_workspace,
            set_workspace_keep_awake,
            graphics::graphics_drew,
            graphics::graphics_ready,
            graphics::get_graphics,
            graphics::set_graphics,
        ])
        .build(tauri::generate_context!())
        .expect("error running Tony The Cat desktop cockpit")
        .run(|_, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                graphics::closed_normally();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{integration_needs_visible_console, terminal_emulator_command};
    use std::path::PathBuf;
    use tony_core::tools::FakeToolResolver;

    #[test]
    fn console_tools_open_in_an_installed_terminal_emulator() {
        assert!(terminal_emulator_command(&FakeToolResolver::default()).is_none());
        let resolver = FakeToolResolver::default()
            .with_binary("xterm", "/bin/xterm")
            .with_binary("konsole", "/bin/konsole");
        let (program, args) = terminal_emulator_command(&resolver).unwrap();
        assert_eq!(program, PathBuf::from("/bin/konsole"));
        assert_eq!(args, ["-e"]);
    }

    #[test]
    fn only_console_integrations_need_a_visible_console() {
        for id in ["nvim", "micro", "kb"] {
            assert!(integration_needs_visible_console(id), "{id}");
        }
        for id in ["code", "emulator", "godot"] {
            assert!(!integration_needs_visible_console(id), "{id}");
        }
    }
}
