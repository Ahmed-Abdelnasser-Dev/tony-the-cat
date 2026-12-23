import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { Chord } from "./lib/shortcuts";

export type AgentKind = "claude" | "gemini" | "codex" | "ollama" | "opencode";
export type LayoutPreset = "split70_30" | "split50_50" | "focus";
export type SplitAxis = "row" | "col";
export type LayoutNode =
  | { type: "leaf"; pane_id: string }
  | {
      type: "split";
      axis: SplitAxis;
      ratio_bp: number;
      first: LayoutNode;
      second: LayoutNode;
    };

export type PaneKind =
  | { type: "terminal"; shell_id: string | null }
  | { type: "agent"; agent: AgentKind }
  | { type: "files" }
  | { type: "editor"; file_path: string | null }
  | { type: "system" }
  | { type: "webpage"; url: string };

/** What an agent says about itself. */
export type AgentStatus =
  | { state: "working" | "done" | "idle" }
  | { state: "blocked"; message?: string | null };

export interface AgentStatusPayload {
  pane_id: string;
  status: AgentStatus | null;
}

export interface DesktopPane {
  id: string;
  title: string;
  kind: PaneKind;
  cwd: string | null;
  running: boolean;
  agent_session_id?: string | null;
}

export interface DesktopWorkspace {
  id: string;
  name: string;
  root_dir: string;
  git_branch: string | null;
  layout: LayoutPreset;
  layout_tree?: LayoutNode | null;
  keep_awake?: boolean;
  icon?: string | null;
  color?: string | null;
  focused_pane_id: string | null;
  panes: DesktopPane[];
}

export interface ShellOption {
  id: string;
  name: string;
  program: string;
  args: string[];
  is_default: boolean;
}

export interface FolderSuggestion {
  name: string;
  path: string;
  source_root: string;
}

export interface IntegrationItem {
  id: string;
  name: string;
  command: string;
  available: boolean;
}

export interface BootstrapSnapshot {
  workspaces: DesktopWorkspace[];
  active_workspace_id: string | null;
  available_shells: ShellOption[];
  /** Agents found on this computer. */
  available_agents?: AgentKind[];
  suggested_folders: FolderSuggestion[];
  integrations: IntegrationItem[];
}

export interface DirEntryItem {
  name: string;
  path: string;
  is_dir: boolean;
  size_bytes: number;
  modified_ms: number | null;
  is_hidden: boolean;
}

/** The names of all sheets, and the rows of one of them. */
export interface SpreadsheetData {
  sheets: string[];
  sheet: string;
  rows: string[][];
  total_rows: number;
  total_columns: number;
  /** Why this sheet has no rows. */
  error: string | null;
  /** Some cells were cut to keep the sheet small. */
  text_cut: boolean;
}

export interface ContainerSummary {
  id: string;
  name: string;
  image: string;
  status: string;
  state: string;
}

export type DockerTelemetry =
  | { status: "off" }
  | {
      status: "running";
      running_count: number;
      total_count: number;
      containers: ContainerSummary[];
    };

export type GpuTelemetry =
  | { status: "unavailable" }
  | {
      status: "available";
      name: string;
      // Mirrors tony_core::GpuTelemetry; Rust `Option`s arrive as `null`.
      util_percent: number | null;
      vram_used_mb: number | null;
      vram_total_mb: number | null;
      temp_c?: number | null;
      power_watts?: number | null;
    };

export interface ProcessMetrics {
  pid: number;
  name: string;
  cpu_percent: number;
  rss_bytes: number;
}

export interface TelemetrySnapshot {
  /** `null` until the host Adapter has two samples to diff (Rust `Option<f32>`). */
  cpu_percent: number | null;
  ram_used_bytes: number;
  ram_total_bytes: number;
  gpu: GpuTelemetry;
  net_rx_bytes_per_sec: number;
  net_tx_bytes_per_sec: number;
  docker: DockerTelemetry;
  top_processes: ProcessMetrics[];
}

export interface OpenPaneResult {
  snapshot: BootstrapSnapshot;
  pane_id: string;
  created: boolean;
}

export interface EnsurePtyResult {
  started: boolean;
  backlog_b64: string;
  /** Session and byte position where the backlog ends. */
  backlog_session?: number;
  backlog_end?: number;
  restored_b64: string;
}

/** What the clipboard holds, as something that can be pasted. */
export type PasteContent =
  | { kind: "files"; paths: string[] }
  | { kind: "text"; text: string }
  | { kind: "image"; path: string }
  | { kind: "empty" };

/** Logical (CSS px) rectangle of a native browser webview inside the main window. */
export type BrowserBounds = { x: number; y: number; width: number; height: number };

export type BrowserErrorCategory =
  | "connection_refused"
  | "offline"
  | "dns"
  | "timeout"
  | "tls"
  | "unknown";

export interface BrowserTabState {
  id: string;
  url: string | null;
  title: string;
  favicon_url: string | null;
}

export interface BrowserPaneState {
  tabs_visible: boolean;
  active_tab_id: string;
  tabs: BrowserTabState[];
}

export type BrowserHistoryKind = "search" | "url";

export interface BrowserHistoryEntry {
  id: string;
  kind: BrowserHistoryKind;
  query_or_url: string;
  resolved_url: string;
  title: string;
  favicon_url: string | null;
  last_visited_ms: number;
  visit_count: number;
}

export interface BrowserStateSnapshot {
  panes: Record<string, BrowserPaneState>;
  history_by_workspace: Record<string, BrowserHistoryEntry[]>;
}

export type BrowserNavPayload = {
  pane_id: string;
  tab_id: string;
  url: string;
  loading: boolean;
  can_go_back: boolean;
  can_go_forward: boolean;
  progress: number;
};

export type BrowserTabMetaPayload = {
  pane_id: string;
  tab_id: string;
  title?: string | null;
  favicon_url?: string | null;
};

export type BrowserLoadErrorPayload = {
  pane_id: string;
  tab_id: string;
  url: string;
  category: BrowserErrorCategory;
  code: string;
  message: string;
};

export type BrowserNewTabPayload = {
  pane_id: string;
  source_tab_id: string;
  url: string;
};

export type BrowserFindResultPayload = {
  pane_id: string;
  tab_id: string;
  active_match: number;
  total_matches: number;
};

export type PaneSleptPayload = {
  pane_id: string;
};

export type MemoryStatePayload = {
  asleep_workspace_ids: string[];
};

export interface ProcUsage {
  pid: number;
  name: string;
  bytes: number;
}

export type PaneUsageKind = "agent" | "terminal" | "webpage" | "editor" | "files" | "system";
export type PaneUsageState = "working" | "waiting" | "asleep" | "live";

export interface PaneUsage {
  id: string;
  title: string;
  kind: PaneUsageKind;
  state: PaneUsageState;
  bytes: number;
  processes: ProcUsage[];
  tabs_live: number;
  tabs_asleep: number;
}

export interface WorkspaceUsage {
  id: string;
  name: string;
  active: boolean;
  asleep: boolean;
  keep_awake: boolean;
  bytes: number;
  panes: PaneUsage[];
}

export interface TonyUsage {
  total_bytes: number;
  saved_bytes: number;
  app_core_bytes: number;
  app_core: ProcUsage[];
  workspaces: WorkspaceUsage[];
  sampled_ms_ago: number | null;
}

export type IdleBlockerReason =
  | "agent_working"
  | "process_running"
  | "agent_not_resumable"
  | "audio_playing"
  | "keep_awake";

export interface IdleBlocker {
  pane_id: string;
  title: string;
  reason: IdleBlockerReason;
}

export interface MakeIdleResult {
  slept: boolean;
  blockers: IdleBlocker[];
}

export interface DeactivateWorkspaceResult {
  snapshot: BootstrapSnapshot;
  slept: boolean;
  blockers: IdleBlocker[];
}

export type BrowserTabRef = {
  pane_id: string;
  tab_id: string;
};

export type LineEnding = "lf" | "crlf";

/** A file as the Text Editor sees it: `content` always uses `\n`. */
export interface TextFile {
  content: string;
  version: string;
  line_ending: LineEnding;
  mixed_endings: boolean;
}

export type SaveOutcome = { status: "saved"; version: string } | { status: "conflict" };

export interface DraftLoad {
  content: string;
  file_changed: boolean;
}

/** Whether Tony draws with the graphics card the next time he starts. */
export interface GraphicsState {
  available: boolean;
  on: boolean;
  /** Turned off because a start did not finish. */
  failed: boolean;
}

/** Where a raised interface leaves the pointer to the web pages: on `pages`, beside `cards`. */
export interface PassThrough {
  pages: { x: number; y: number; width: number; height: number }[];
  cards: { x: number; y: number; width: number; height: number }[];
}

export type FileJobKind = "copy" | "move" | "trash";

/** The `file-job` event. */
export interface FileJobEvent {
  id: string;
  kind: FileJobKind;
  state: "running" | "done" | "failed" | "cancelled";
  current: string | null;
  items_done: number;
  items_total: number;
  bytes_done: number;
  bytes_total: number;
  /** The created or moved paths, on the final event. */
  results: string[];
  error: string | null;
}

export const api = {
  /** Something the user should know from before the window opened. Returned once. */
  takeStartupNotice: () => invoke<string | null>("take_startup_notice"),
  getBootstrapState: () => invoke<BootstrapSnapshot>("get_bootstrap_state"),
  ensurePtyStarted: (paneId: string, cols: number, rows: number) =>
    invoke<EnsurePtyResult>("ensure_pty_started", { paneId, cols, rows }),
  ptyWrite: (paneId: string, dataB64: string) =>
    invoke<void>("pty_write", { paneId, dataB64 }),
  ptyResize: (paneId: string, cols: number, rows: number) =>
    invoke<void>("pty_resize", { paneId, cols, rows }),
  ptyHasActiveChild: (paneId: string) =>
    invoke<boolean>("pty_has_active_child", { paneId }),
  clipboardReadPaste: (images: boolean) =>
    invoke<PasteContent>("clipboard_read_paste", { images }),
  revealPath: (path: string) => invoke<void>("reveal_path", { path }),
  clipboardWriteText: (text: string) =>
    invoke<void>("clipboard_write_text", { text }),
  pickWorkspaceFolder: () => invoke<string | null>("pick_workspace_folder"),
  createWorkspace: (rootDir: string, name: string | null) =>
    invoke<BootstrapSnapshot>("create_workspace", { rootDir, name }),
  switchWorkspace: (workspaceId: string) =>
    invoke<BootstrapSnapshot>("switch_workspace", { workspaceId }),
  renameWorkspace: (workspaceId: string, newName: string) =>
    invoke<BootstrapSnapshot>("rename_workspace", { workspaceId, newName }),
  reorderWorkspaces: (workspaceIds: string[]) =>
    invoke<BootstrapSnapshot>("reorder_workspaces", { workspaceIds }),
  updateWorkspaceAppearance: (
    workspaceId: string,
    icon: string | null,
    color: string | null
  ) =>
    invoke<BootstrapSnapshot>("update_workspace_appearance", {
      workspaceId,
      icon,
      color,
    }),
  removeWorkspace: (workspaceId: string) =>
    invoke<BootstrapSnapshot>("remove_workspace", { workspaceId }),
  setWorkspaceLayout: (workspaceId: string, layout: LayoutPreset) =>
    invoke<BootstrapSnapshot>("set_workspace_layout", { workspaceId, layout }),
  setWorkspaceLayoutTree: (
    workspaceId: string,
    layout: LayoutPreset,
    layoutTree: LayoutNode | null,
    paneOrder: string[] | null = null
  ) =>
    invoke<BootstrapSnapshot>("set_workspace_layout_tree", {
      workspaceId,
      layout,
      layoutTree,
      paneOrder,
    }),
  openPane: (
    workspaceId: string,
    kind: PaneKind,
    forceNew: boolean,
    title: string | null = null
  ) => invoke<OpenPaneResult>("open_pane", { workspaceId, kind, forceNew, title }),
  focusPane: (workspaceId: string, paneId: string) =>
    invoke<BootstrapSnapshot>("focus_pane", { workspaceId, paneId }),
  closePane: (workspaceId: string, paneId: string) =>
    invoke<BootstrapSnapshot>("close_pane", { workspaceId, paneId }),
  updatePaneUrl: (workspaceId: string, paneId: string, url: string) =>
    invoke<BootstrapSnapshot>("update_pane_url", { workspaceId, paneId, url }),
  swapPanes: (workspaceId: string, sourcePaneId: string, targetPaneId: string) =>
    invoke<BootstrapSnapshot>("swap_panes", { workspaceId, sourcePaneId, targetPaneId }),
  browserGetState: () => invoke<BrowserStateSnapshot>("browser_get_state"),
  browserSavePaneState: (paneId: string, paneState: BrowserPaneState) =>
    invoke<void>("browser_save_pane_state", { paneId, paneState }),
  browserRecordHistory: (
    workspaceId: string,
    kind: BrowserHistoryKind,
    queryOrUrl: string,
    resolvedUrl: string,
    title: string,
    faviconUrl: string | null = null
  ) =>
    invoke<BrowserHistoryEntry[]>("browser_record_history", {
      workspaceId,
      kind,
      queryOrUrl,
      resolvedUrl,
      title,
      faviconUrl,
    }),
  browserUpdateHistoryMeta: (
    workspaceId: string,
    resolvedUrl: string,
    title: string | null = null,
    faviconUrl: string | null = null
  ) =>
    invoke<BrowserHistoryEntry[]>("browser_update_history_meta", {
      workspaceId,
      resolvedUrl,
      title,
      faviconUrl,
    }),
  browserDeleteHistoryEntry: (workspaceId: string, entryId: string) =>
    invoke<BrowserHistoryEntry[]>("browser_delete_history_entry", { workspaceId, entryId }),
  browserClearWorkspaceHistory: (workspaceId: string) =>
    invoke<void>("browser_clear_workspace_history", { workspaceId }),
  browserShow: (paneId: string, tabId: string, url: string, bounds: BrowserBounds) =>
    invoke<void>("browser_show", { paneId, tabId, url, bounds }),
  browserSetBounds: (paneId: string, tabId: string, bounds: BrowserBounds) =>
    invoke<void>("browser_set_bounds", { paneId, tabId, bounds }),
  /** `covered`: only a menu, dialog or layout change is over it, so it is still in use. */
  browserHide: (paneId: string, tabId: string, covered: boolean) =>
    invoke<void>("browser_hide", { paneId, tabId, covered }),
  /** Linux: puts the interface above the web pages, or back below them. */
  browserCover: (covered: boolean, through?: PassThrough) =>
    invoke<void>("browser_cover", { covered, through: through ?? null }),
  browserHidePane: (paneId: string) => invoke<void>("browser_hide_pane", { paneId }),
  browserNavigate: (paneId: string, tabId: string, url: string) =>
    invoke<void>("browser_navigate", { paneId, tabId, url }),
  browserReload: (paneId: string, tabId: string) =>
    invoke<void>("browser_reload", { paneId, tabId }),
  browserStop: (paneId: string, tabId: string) =>
    invoke<void>("browser_stop", { paneId, tabId }),
  browserGoBack: (paneId: string, tabId: string) =>
    invoke<void>("browser_go_back", { paneId, tabId }),
  browserGoForward: (paneId: string, tabId: string) =>
    invoke<void>("browser_go_forward", { paneId, tabId }),
  browserSetZoom: (paneId: string, tabId: string, scaleFactor: number) =>
    invoke<void>("browser_set_zoom", { paneId, tabId, scaleFactor }),
  browserToggleDevtools: (paneId: string, tabId: string) =>
    invoke<boolean>("browser_toggle_devtools", { paneId, tabId }),
  browserFind: (
    paneId: string,
    tabId: string,
    query: string,
    forward: boolean,
    findNext: boolean
  ) => invoke<void>("browser_find", { paneId, tabId, query, forward, findNext }),
  browserClearFind: (paneId: string, tabId: string) =>
    invoke<void>("browser_clear_find", { paneId, tabId }),
  browserProbeLocal: (url: string) => invoke<boolean>("browser_probe_local", { url }),
  browserCloseTab: (paneId: string, tabId: string) =>
    invoke<void>("browser_close_tab", { paneId, tabId }),
  onBrowserNavigated: (handler: (payload: BrowserNavPayload) => void): Promise<UnlistenFn> =>
    listen<BrowserNavPayload>("browser-navigated", (event) => handler(event.payload)),
  onBrowserTabMeta: (handler: (payload: BrowserTabMetaPayload) => void): Promise<UnlistenFn> =>
    listen<BrowserTabMetaPayload>("browser-tab-meta", (event) => handler(event.payload)),
  onBrowserLoadError: (handler: (payload: BrowserLoadErrorPayload) => void): Promise<UnlistenFn> =>
    listen<BrowserLoadErrorPayload>("browser-load-error", (event) => handler(event.payload)),
  onBrowserNewTabRequested: (handler: (payload: BrowserNewTabPayload) => void): Promise<UnlistenFn> =>
    listen<BrowserNewTabPayload>("browser-new-tab-requested", (event) => handler(event.payload)),
  /** The keys that web pages hand to the Cockpit instead of handling them. */
  browserSetShortcutKeys: (keys: Chord[]) =>
    invoke<void>("browser_set_shortcut_keys", { keys }),
  /** Takes the keyboard away from web pages. */
  focusCockpit: () => invoke<void>("focus_cockpit"),
  browserFocus: (paneId: string, tabId: string) =>
    invoke<void>("browser_focus", { paneId, tabId }),
  /** A web page received the keyboard. */
  onBrowserFocused: (handler: (payload: BrowserTabRef) => void): Promise<UnlistenFn> =>
    listen<BrowserTabRef>("browser-focused", (event) => handler(event.payload)),
  onBrowserFindResult: (handler: (payload: BrowserFindResultPayload) => void): Promise<UnlistenFn> =>
    listen<BrowserFindResultPayload>("browser-find-result", (event) => handler(event.payload)),
  onBrowserTabSlept: (handler: (payload: BrowserTabRef) => void): Promise<UnlistenFn> =>
    listen<BrowserTabRef>("browser-tab-slept", (event) => handler(event.payload)),
  getAgentStatuses: () => invoke<Record<string, AgentStatus>>("get_agent_statuses"),
  onAgentStatus: (handler: (payload: AgentStatusPayload) => void): Promise<UnlistenFn> =>
    listen<AgentStatusPayload>("agent-status", (event) => handler(event.payload)),
  onPtyExit: (
    handler: (payload: { pane_id: string; code: number | null }) => void
  ): Promise<UnlistenFn> =>
    listen<{ pane_id: string; code: number | null }>("pty-exit", (event) => handler(event.payload)),
  /** The Pane's program started, for the first time or again. */
  onPaneStarted: (handler: (payload: PaneSleptPayload) => void): Promise<UnlistenFn> =>
    listen<PaneSleptPayload>("pane-started", (event) => handler(event.payload)),
  onPaneSlept: (handler: (payload: PaneSleptPayload) => void): Promise<UnlistenFn> =>
    listen<PaneSleptPayload>("pane-slept", (event) => handler(event.payload)),
  onMemoryState: (handler: (payload: MemoryStatePayload) => void): Promise<UnlistenFn> =>
    listen<MemoryStatePayload>("memory-state", (event) => handler(event.payload)),
  getTonyUsage: (refresh: boolean) => invoke<TonyUsage>("get_tony_usage", { refresh }),
  makeWorkspaceIdle: (workspaceId: string, force: boolean) =>
    invoke<MakeIdleResult>("make_workspace_idle", { workspaceId, force }),
  parkWorkspaceIdle: (workspaceId: string) =>
    invoke<BootstrapSnapshot>("park_workspace_idle", { workspaceId }),
  deactivateWorkspace: (workspaceId: string, force: boolean) =>
    invoke<DeactivateWorkspaceResult>("deactivate_workspace", { workspaceId, force }),
  setWorkspaceKeepAwake: (workspaceId: string, keepAwake: boolean) =>
    invoke<BootstrapSnapshot>("set_workspace_keep_awake", { workspaceId, keepAwake }),
  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),
  graphicsDrew: () => invoke<void>("graphics_drew"),
  graphicsReady: () => invoke<void>("graphics_ready"),
  getGraphics: () => invoke<GraphicsState>("get_graphics"),
  setGraphics: (on: boolean) => invoke<void>("set_graphics", { on }),
  getTelemetry: () => invoke<TelemetrySnapshot>("get_telemetry"),
  startContainer: (idOrName: string) =>
    invoke<TelemetrySnapshot>("start_container", { idOrName }),
  stopContainer: (idOrName: string) =>
    invoke<TelemetrySnapshot>("stop_container", { idOrName }),
  listDirEntries: (path: string, includeHidden = false) =>
    invoke<DirEntryItem[]>("list_dir_entries", { path, includeHidden }),
  createFile: (dir: string, name: string) => invoke<string>("create_file", { dir, name }),
  createDir: (dir: string, name: string) => invoke<string>("create_dir", { dir, name }),
  renamePath: (path: string, newName: string) =>
    invoke<string>("rename_path", { path, newName }),
  startFileJob: (kind: FileJobKind, sources: string[], destDir: string | null) =>
    invoke<string>("start_file_job", { kind, sources, destDir }),
  cancelFileJob: (id: string) => invoke<void>("cancel_file_job", { id }),
  /** `false`: the path is not there yet. An error: it is not watched. Used by `lib/fileWatch`. */
  watchPath: (path: string) => invoke<boolean>("watch_path", { path }),
  unwatchPath: (path: string) => invoke<void>("unwatch_path", { path }),
  /** Looks whether the watched folders are still where they were. */
  checkWatches: () => invoke<void>("check_watches"),
  onPathsChanged: (handler: (payload: { paths: string[] }) => void): Promise<UnlistenFn> =>
    listen<{ paths: string[] }>("paths-changed", (event) => handler(event.payload)),
  onFileJob: (handler: (event: FileJobEvent) => void): Promise<UnlistenFn> =>
    listen<FileJobEvent>("file-job", (event) => handler(event.payload)),
  readBinaryFile: (path: string, maxBytes?: number) =>
    invoke<ArrayBuffer>("read_binary_file", { path, maxBytes: maxBytes ?? null }).then(
      (bytes) => new Uint8Array(bytes)
    ),
  reportMediaPlaying: (paneId: string, playing: boolean) =>
    invoke<void>("report_media_playing", { paneId, playing }),
  /** `sheet: null` reads the first one. */
  readSpreadsheet: (path: string, sheet: string | null, maxRows: number) =>
    invoke<SpreadsheetData>("read_spreadsheet", { path, sheet, maxRows }),
  /** The bytes of a small JPEG or PNG. */
  thumbnail: (path: string, modifiedMs: number | null) =>
    invoke<ArrayBuffer>("thumbnail", { path, modifiedMs }),
  openPathDefault: (path: string) => invoke<void>("open_path_default", { path }),
  authorizeMediaPath: (path: string) => invoke<string>("authorize_media_path", { path }),
  revokeMediaPath: (url: string) => invoke<void>("revoke_media_path", { url }),
  readTextFile: (path: string) => invoke<TextFile>("read_text_file", { path }),
  /** `expectedVersion: null` overwrites whatever is on disk. */
  writeTextFile: (
    path: string,
    content: string,
    lineEnding: LineEnding,
    expectedVersion: string | null
  ) => invoke<SaveOutcome>("write_text_file", { path, content, lineEnding, expectedVersion }),
  /** `baseVersion: null` keeps the version an existing draft started from. */
  draftSave: (
    workspaceId: string,
    filePath: string,
    content: string,
    baseVersion: string | null
  ) => invoke<void>("draft_save", { workspaceId, filePath, content, baseVersion }),
  draftLoad: (workspaceId: string, filePath: string) =>
    invoke<DraftLoad | null>("draft_load", { workspaceId, filePath }),
  draftClear: (workspaceId: string, filePath: string) =>
    invoke<void>("draft_clear", { workspaceId, filePath }),
  launchIntegration: (toolId: string, cwd: string | null) =>
    invoke<void>("launch_integration", { toolId, cwd }),
};
