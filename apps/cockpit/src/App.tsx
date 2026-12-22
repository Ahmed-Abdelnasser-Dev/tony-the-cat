import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  api,
  type AgentKind,
  type BootstrapSnapshot,
  type DesktopPane,
  type DesktopWorkspace,
  type IdleBlocker,
  type LayoutNode,
  type LayoutPreset,
  type PaneKind,
} from "./types";
import {
  buildPresetTree,
  defaultSplitRatioAtPath,
  equalizeTree,
  getVisualLeafOrder,
  insertPaneAuto,
  movePaneToTarget,
  normalizeTree,
  reorderPanesByOrder,
  updateSplitRatio,
  type DropTarget,
  type LayoutPresetId,
  type ViewportSize,
} from "./layout";
import {
  isOverlayOpen,
  isTextField,
  ownerForPointer,
  type KeyboardOwner,
} from "./lib/keyboardOwner";
import { AGENT_BRAND } from "./components/BrandIcons";
import {
  AppsModal,
  CloseGuardModal,
  DeactivateWorkspaceModal,
  NewWorkspaceModal,
  RemoveWorkspaceModal,
  SettingsModal,
} from "./components/Overlays";
import { EditMenu } from "./components/EditMenu";
import { CatCorner } from "./components/cat/CatCorner";
import { tell } from "./lib/news";
import { startAgentStatus } from "./lib/agentStatus";
import { TooltipHost } from "./components/ui";
import { ProjectRail } from "./components/frame/ProjectRail";
import { SessionList } from "./components/frame/SessionList";
import { TopBar } from "./components/frame/TopBar";
import { columnsOf, useSessionsList } from "./components/frame/useSessionsList";
import { Search } from "./components/Search";
import type { PaletteAction } from "./lib/search";
import { LAYOUTS } from "./components/LayoutPicker";
import { CockpitCanvas } from "./components/CockpitCanvas";
import { markDraftDiscarded } from "./components/PaneViews";
import { TonyUsageModal } from "./components/TonyUsage";
import { WindowResizeHandles } from "./components/WindowResizeHandles";
import { WorkspaceSwitcher } from "./components/WorkspaceSwitcher";
import { WorkspaceAppearanceModal } from "./components/WorkspaceAppearanceModal";
import { resolveWorkspaceActivityState } from "./lib/workspaceAppearance";
import {
  activeChords,
  classifyShortcut,
  formatHeld,
  heldModifiers,
  isHoldReleased,
  isTerminalFocused,
  shortcutLabel,
  type BrowserShortcutPayload,
  type HeldModifier,
} from "./lib/shortcuts";
import { getShortcutConfig, subscribeShortcuts, useShortcutConfig } from "./lib/shortcutStore";
import {
  cyclePane,
  findAdjacentPane,
  reconcileWorkspaceMru,
} from "./lib/paneNavigation";
import { appWindow } from "./lib/window";

/** Moving the keyboard from a web page to the main UI blurs the window for a moment. */
const FOCUS_HANDOVER_MS = 300;
/** How long the window must stay up before a start with the graphics card counts as working. */
const GRAPHICS_SETTLE_MS = 10_000;

interface SwitcherState {
  open: boolean;
  order: string[];
  index: number;
  /** Releasing one of these opens the selected Workspace. */
  held: HeldModifier[];
}

const CLOSED_SWITCHER: SwitcherState = { open: false, order: [], index: 0, held: [] };

const NO_PROJECTS: DesktopWorkspace[] = [];
const DEFAULT_VIEWPORT: ViewportSize = { width: 1200, height: 800 };

function resolveNonFocusLayout(
  workspace: DesktopWorkspace,
  lastSplitByWorkspace: Record<string, Exclude<LayoutPreset, "focus">>
): Exclude<LayoutPreset, "focus"> {
  return workspace.layout === "focus"
    ? (lastSplitByWorkspace[workspace.id] ?? "split70_30")
    : workspace.layout;
}

function measureCanvasViewport(): ViewportSize {
  if (typeof document === "undefined") return DEFAULT_VIEWPORT;
  const el = document.querySelector<HTMLElement>('[aria-label="Open sessions"]');
  if (!el) return DEFAULT_VIEWPORT;
  const rect = el.getBoundingClientRect();
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  return width > 0 && height > 0 ? { width, height } : DEFAULT_VIEWPORT;
}

function mergeSnapshotPreservingTrees(
  prevSnap: BootstrapSnapshot | null,
  nextSnap: BootstrapSnapshot
): BootstrapSnapshot {
  if (!prevSnap) return nextSnap;
  const prevById = new Map(prevSnap.workspaces.map((ws) => [ws.id, ws]));
  return {
    ...nextSnap,
    workspaces: nextSnap.workspaces.map((ws) => {
      if (ws.layout_tree !== undefined) return ws;
      const prevTree = prevById.get(ws.id)?.layout_tree;
      if (!prevTree) return ws;
      const fallbackLayout = ws.layout === "focus" ? "split70_30" : ws.layout;
      return {
        ...ws,
        layout_tree: normalizeTree(
          prevTree,
          ws.panes.map((p) => p.id),
          fallbackLayout,
          DEFAULT_VIEWPORT
        ),
      };
    }),
  };
}

export function App() {
  const [snap, setSnap] = useState<BootstrapSnapshot | null>(null);
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    localStorage.getItem("cockpit-theme") === "light" ? "light" : "dark"
  );
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [newWsOpen, setNewWsOpen] = useState(false);
  const [appsOpen, setAppsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [customizeWorkspaceId, setCustomizeWorkspaceId] = useState<string | null>(null);
  const [asleepWorkspaceIds, setAsleepWorkspaceIds] = useState<ReadonlySet<string>>(new Set());
  const [activePresetByWs, setActivePresetByWs] = useState<Record<string, LayoutPresetId | null>>({});
  const [pendingWorkspaceId, setPendingWorkspaceId] = useState<string | null>(null);
  const [removeCandidate, setRemoveCandidate] = useState<{
    workspace: DesktopWorkspace;
    activeProcessCount: number;
  } | null>(null);
  const [deactivateCandidate, setDeactivateCandidate] = useState<{
    workspace: DesktopWorkspace;
    blockers: IdleBlocker[];
  } | null>(null);
  const [closeCandidate, setCloseCandidate] = useState<{
    pane: DesktopPane;
    reason: "process" | "unsaved";
  } | null>(null);
  const [dirtyPanes, setDirtyPanes] = useState<Record<string, boolean>>({});
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [windowFocused, setWindowFocused] = useState(true);
  const [focusRequestSeq, setFocusRequestSeq] = useState(0);
  const [workspaceMru, setWorkspaceMru] = useState<string[]>([]);
  const [switcherState, setSwitcherState] = useState(CLOSED_SWITCHER);
  // Read by key handlers, which can run several times before React renders again.
  const switcherRef = useRef(switcherState);
  const updateSwitcher = useCallback((next: SwitcherState) => {
    switcherRef.current = next;
    setSwitcherState(next);
  }, []);
  const shortcuts = useShortcutConfig();

  const requestPaneFocus = useCallback(() => {
    setFocusRequestSeq((n) => n + 1);
  }, []);

  const [keyboardOwner, setKeyboardOwnerState] = useState<KeyboardOwner>("pane");
  const keyboardOwnerRef = useRef<KeyboardOwner>("pane");
  const cockpitFocusRef = useRef<HTMLDivElement | null>(null);
  const setKeyboardOwner = useCallback((owner: KeyboardOwner) => {
    keyboardOwnerRef.current = owner;
    setKeyboardOwnerState(owner);
  }, []);
  /** Gives the keyboard to the focused Pane. */
  const givePaneKeyboard = useCallback(() => {
    setKeyboardOwner("pane");
    requestPaneFocus();
  }, [requestPaneFocus, setKeyboardOwner]);
  /** Gives the keyboard to the Cockpit, so no Pane receives the next keys. */
  const giveCockpitKeyboard = useCallback(() => {
    setKeyboardOwner("cockpit");
    cockpitFocusRef.current?.focus({ preventScroll: true });
    void api.focusCockpit().catch(() => {});
  }, [setKeyboardOwner]);
  /** Gives the keyboard back to its owner after a dialog or the switcher. */
  const restoreKeyboard = useCallback(() => {
    if (keyboardOwnerRef.current === "pane") givePaneKeyboard();
    else giveCockpitKeyboard();
  }, [giveCockpitKeyboard, givePaneKeyboard]);

  useEffect(() => {
    let mounted = true;
    void appWindow.isMaximized().then((maximized) => {
      if (mounted) {
        setWindowMaximized(maximized);
      }
    });
    const unsubscribe = appWindow.subscribeWindowState({
      onMaximizedChange: setWindowMaximized,
      onFocusChange: setWindowFocused,
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const snapRef = useRef<BootstrapSnapshot | null>(null);
  const focusSeqRef = useRef(0);
  const lastSplitLayoutRef = useRef<Record<string, Exclude<LayoutPreset, "focus">>>({});
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const persistSeqRef = useRef(0);
  const pendingPersistRef = useRef<{
    seq: number;
    workspaceId: string;
    layout: LayoutPreset;
    layoutTree: LayoutNode | null;
    paneOrder: string[] | null;
  } | null>(null);

  const commitSnap = useCallback((next: BootstrapSnapshot | null) => {
    snapRef.current = next;
    setSnap(next);
  }, []);

  useEffect(() => {
    const html = document.documentElement;
    if (theme === "light") {
      html.classList.add("light");
      html.classList.remove("dark");
    } else {
      html.classList.add("dark");
      html.classList.remove("light");
    }
    localStorage.setItem("cockpit-theme", theme);
  }, [theme]);

  // Tells Tony that the window drew, and later that it stayed up: this start with the graphics
  // card worked.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        void api.graphicsDrew?.().catch(() => {});
        timer = setTimeout(() => void api.graphicsReady().catch(() => {}), GRAPHICS_SETTLE_MS);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => startAgentStatus(), []);

  useEffect(() => {
    api
      .getBootstrapState()
      .then(commitSnap)
      .catch((e) => tell("bad", String(e)));
    api
      .takeStartupNotice()
      .then((notice) => {
        if (notice) tell("bad", notice);
      })
      .catch(() => {});

    let unlistenMem: (() => void) | undefined;
    const unlistenRunning: (() => void)[] = [];
    let memDisposed = false;
    void api
      .onMemoryState((p) => setAsleepWorkspaceIds(new Set(p.asleep_workspace_ids)))
      .then((fn) => {
        if (memDisposed) fn();
        else unlistenMem = fn;
      })
      .catch(() => {});
    const markRunning = (paneId: string, running: boolean) => {
      const prev = snapRef.current;
      if (!prev) return;
      commitSnap({
        ...prev,
        workspaces: prev.workspaces.map((ws) => ({
          ...ws,
          panes: ws.panes.map((pane) => (pane.id === paneId ? { ...pane, running } : pane)),
        })),
      });
    };
    for (const listening of [
      api.onPaneSlept?.((p) => markRunning(p.pane_id, false)),
      api.onPaneStarted?.((p) => markRunning(p.pane_id, true)),
    ]) {
      void listening
        ?.then((fn) => {
          if (memDisposed) fn();
          else unlistenRunning.push(fn);
        })
        .catch(() => {});
    }
    return () => {
      memDisposed = true;
      unlistenMem?.();
      unlistenRunning.forEach((stop) => stop());
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
    };
  }, []);

  const activeWs = useMemo(() => {
    if (!snap || !snap.active_workspace_id) return null;
    return snap.workspaces.find((w) => w.id === snap.active_workspace_id) ?? null;
  }, [snap]);

  useEffect(() => {
    if (activeWs && activeWs.layout !== "focus") {
      lastSplitLayoutRef.current[activeWs.id] = activeWs.layout;
    }
  }, [activeWs]);

  const activeLayoutTree = useMemo(() => {
    if (!activeWs || activeWs.panes.length === 0) return null;
    const fallbackLayout = resolveNonFocusLayout(activeWs, lastSplitLayoutRef.current);
    return normalizeTree(
      activeWs.layout_tree,
      activeWs.panes.map((p) => p.id),
      fallbackLayout,
      measureCanvasViewport()
    );
  }, [activeWs]);
  const [listShown, toggleList] = useSessionsList(
    activeWs?.id ?? null,
    activeWs?.layout === "focus" ? 1 : columnsOf(activeLayoutTree)
  );

  const applyServerSnapshot = useCallback(
    (next: BootstrapSnapshot) => {
      persistSeqRef.current += 1;
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      pendingPersistRef.current = null;
      commitSnap(mergeSnapshotPreservingTrees(snapRef.current, next));
    },
    [commitSnap]
  );

  const sendLayoutTreePersist = useCallback(
    (
      seq: number,
      workspaceId: string,
      layout: LayoutPreset,
      layoutTree: LayoutNode | null,
      paneOrder: string[] | null
    ) => {
      void api
        .setWorkspaceLayoutTree(workspaceId, layout, layoutTree, paneOrder)
        .then((next) => {
          if (seq === persistSeqRef.current && next && Array.isArray(next.workspaces)) {
            commitSnap(mergeSnapshotPreservingTrees(snapRef.current, next));
          }
        })
        .catch((e) => {
          tell("bad", String(e));
        });
    },
    [commitSnap]
  );

  const flushPendingPersist = useCallback(() => {
    if (persistTimerRef.current !== null) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const pending = pendingPersistRef.current;
    if (!pending) return;
    pendingPersistRef.current = null;
    if (pending.seq !== persistSeqRef.current) return;
    sendLayoutTreePersist(
      pending.seq,
      pending.workspaceId,
      pending.layout,
      pending.layoutTree,
      pending.paneOrder
    );
  }, [sendLayoutTreePersist]);

  const commitWorkspaceLayoutState = useCallback(
    (
      workspaceId: string,
      layout: LayoutPreset,
      layoutTree: LayoutNode | null,
      options: { debounce?: boolean; paneOrder?: string[] | null } = {}
    ) => {
      const paneOrder = options.paneOrder ?? null;
      if (layout !== "focus") {
        lastSplitLayoutRef.current[workspaceId] = layout;
      }

      const prev = snapRef.current;
      if (prev) {
        commitSnap({
          ...prev,
          workspaces: prev.workspaces.map((ws) => {
            if (ws.id !== workspaceId) return ws;
            return {
              ...ws,
              layout,
              layout_tree: layoutTree,
              panes: paneOrder ? reorderPanesByOrder(ws.panes, paneOrder) : ws.panes,
            };
          }),
        });
      }

      const seq = ++persistSeqRef.current;
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }

      if (options.debounce) {
        pendingPersistRef.current = {
          seq,
          workspaceId,
          layout,
          layoutTree,
          paneOrder,
        };
        persistTimerRef.current = setTimeout(() => {
          flushPendingPersist();
        }, 150);
      } else {
        pendingPersistRef.current = null;
        sendLayoutTreePersist(seq, workspaceId, layout, layoutTree, paneOrder);
      }
    },
    [commitSnap, flushPendingPersist, sendLayoutTreePersist]
  );

  const handleOpenPane = useCallback(
    async (kind: PaneKind, forceNew = false, title: string | null = null) => {
      if (!activeWs) return;
      const workspaceId = activeWs.id;
      const viewport = measureCanvasViewport();
      const wasFocusAtStart = activeWs.layout === "focus";
      const prevSplitAtStart = wasFocusAtStart
        ? (lastSplitLayoutRef.current[workspaceId] ?? "split70_30")
        : activeWs.layout;

      try {
        const res = await api.openPane(workspaceId, kind, forceNew, title);
        if (!res.created) {
          applyServerSnapshot(res.snapshot);
          givePaneKeyboard();
          return;
        }

        const currentSnap = snapRef.current;
        const wsBefore = currentSnap?.workspaces.find((w) => w.id === workspaceId) ?? null;
        const wsAfter = res.snapshot.workspaces.find((w) => w.id === workspaceId);
        const panesAfter = wsAfter?.panes ?? wsBefore?.panes ?? [];

        const wsWasFocus = wasFocusAtStart || wsBefore?.layout === "focus";
        const splitLayout =
          wsBefore && wsBefore.layout !== "focus"
            ? wsBefore.layout
            : prevSplitAtStart;
        const nextLayout: LayoutPreset = wsWasFocus
          ? splitLayout
          : wsAfter && wsAfter.layout !== "focus"
            ? wsAfter.layout
            : splitLayout;

        if (nextLayout !== "focus") {
          lastSplitLayoutRef.current[workspaceId] = nextLayout;
        }

        // Normalize against all Panes except res.pane_id so concurrent openPane calls never drop a sibling.
        const existingPaneIds = panesAfter
          .map((p) => p.id)
          .filter((id) => id !== res.pane_id);
        const rawBaseTree = wsBefore?.layout_tree ?? wsAfter?.layout_tree ?? null;
        const normalizedBaseTree =
          existingPaneIds.length > 0
            ? normalizeTree(
                rawBaseTree,
                existingPaneIds,
                nextLayout === "focus" ? splitLayout : nextLayout,
                viewport
              )
            : null;
        const nextTree = insertPaneAuto(normalizedBaseTree, res.pane_id, viewport);
        const paneOrder = getVisualLeafOrder(nextTree, panesAfter);

        const merged = mergeSnapshotPreservingTrees(currentSnap, res.snapshot);
        commitSnap({
          ...merged,
          workspaces: merged.workspaces.map((ws) => {
            if (ws.id !== workspaceId) return ws;
            return {
              ...ws,
              layout: nextLayout,
              layout_tree: nextTree,
              panes: reorderPanesByOrder(ws.panes, paneOrder),
            };
          }),
        });

        if (persistTimerRef.current !== null) {
          clearTimeout(persistTimerRef.current);
          persistTimerRef.current = null;
        }
        pendingPersistRef.current = null;
        const seq = ++persistSeqRef.current;
        sendLayoutTreePersist(seq, workspaceId, nextLayout, nextTree, paneOrder);
        givePaneKeyboard();
      } catch (e) {
        tell("bad", String(e));
      }
    },
    [activeWs, applyServerSnapshot, commitSnap, givePaneKeyboard, sendLayoutTreePersist]
  );

  const handleSwitchWorkspace = useCallback(
    async (workspaceId: string) => {
      flushPendingPersist();
      setPendingWorkspaceId(workspaceId);
      try {
        const next = await api.switchWorkspace(workspaceId);
        applyServerSnapshot(next);
        givePaneKeyboard();
      } catch (e) {
        tell("bad", String(e));
      } finally {
        setPendingWorkspaceId(null);
      }
    },
    [applyServerSnapshot, flushPendingPersist, givePaneKeyboard]
  );

  const handleRenameWorkspace = useCallback(
    async (workspaceId: string, newName: string) => {
      const next = await api.renameWorkspace(workspaceId, newName);
      applyServerSnapshot(next);
    },
    [applyServerSnapshot]
  );

  const handleReorderWorkspaces = useCallback(
    async (workspaceIds: string[]) => {
      const prev = snapRef.current;
      if (prev) {
        const byId = new Map(prev.workspaces.map((w) => [w.id, w]));
        const nextList: DesktopWorkspace[] = [];
        for (const id of workspaceIds) {
          const found = byId.get(id);
          if (found) {
            nextList.push(found);
            byId.delete(id);
          }
        }
        for (const rest of byId.values()) {
          nextList.push(rest);
        }
        commitSnap({ ...prev, workspaces: nextList });
      }
      try {
        const next = await api.reorderWorkspaces(workspaceIds);
        if (next && Array.isArray(next.workspaces)) {
          applyServerSnapshot(next);
        }
      } catch (e) {
        tell("bad", String(e));
      }
    },
    [applyServerSnapshot, commitSnap]
  );

  const handleUpdateWorkspaceAppearance = useCallback(
    async (workspaceId: string, icon: string | null, color: string | null) => {
      const prev = snapRef.current;
      if (prev) {
        commitSnap({
          ...prev,
          workspaces: prev.workspaces.map((w) =>
            w.id === workspaceId ? { ...w, icon, color } : w
          ),
        });
      }
      try {
        const next = await api.updateWorkspaceAppearance(workspaceId, icon, color);
        if (next && Array.isArray(next.workspaces)) {
          applyServerSnapshot(next);
        }
      } catch (e) {
        tell("bad", String(e));
      }
    },
    [applyServerSnapshot, commitSnap]
  );

  const handleRequestRemoveWorkspace = useCallback(async (workspace: DesktopWorkspace) => {
    const ptyPanes = workspace.panes.filter(
      (p) => p.kind.type === "terminal" || p.kind.type === "agent"
    );
    const activeFlags = await Promise.all(
      ptyPanes.map((p) => api.ptyHasActiveChild(p.id).catch(() => false))
    );
    const activeProcessCount = activeFlags.filter(Boolean).length;
    setRemoveCandidate({ workspace, activeProcessCount });
  }, []);

  const handleParkWorkspaceIdle = useCallback(
    async (workspace: DesktopWorkspace) => {
      flushPendingPersist();
      try {
        const next = await api.parkWorkspaceIdle(workspace.id);
        applyServerSnapshot(next);
      } catch (e) {
        tell("bad", String(e));
      }
    },
    [applyServerSnapshot, flushPendingPersist]
  );

  const handleDeactivateWorkspace = useCallback(
    async (workspace: DesktopWorkspace, force = false) => {
      flushPendingPersist();
      try {
        const res = await api.deactivateWorkspace(workspace.id, force);
        if (!res.slept && res.blockers.length > 0) {
          setDeactivateCandidate({ workspace, blockers: res.blockers });
          return;
        }
        setDeactivateCandidate(null);
        applyServerSnapshot(res.snapshot);
      } catch (e) {
        tell("bad", String(e));
      }
    },
    [applyServerSnapshot, flushPendingPersist]
  );

  const handleKeepAwake = useCallback(
    async (workspace: DesktopWorkspace) => {
      try {
        applyServerSnapshot(await api.setWorkspaceKeepAwake(workspace.id, !workspace.keep_awake));
      } catch (e) {
        tell("bad", String(e));
      }
    },
    [applyServerSnapshot]
  );

  const handleFocusPane = useCallback(
    async (workspaceId: string, paneId: string, transferDomFocus = false) => {
      const currentSnap = snapRef.current;
      const currentWs = currentSnap?.workspaces.find((w) => w.id === workspaceId);
      if (currentWs && currentWs.focused_pane_id === paneId) {
        if (transferDomFocus) givePaneKeyboard();
        return;
      }

      const seq = ++focusSeqRef.current;
      if (currentSnap) {
        commitSnap({
          ...currentSnap,
          workspaces: currentSnap.workspaces.map((ws) =>
            ws.id === workspaceId ? { ...ws, focused_pane_id: paneId } : ws
          ),
        });
      }
      if (transferDomFocus) givePaneKeyboard();

      try {
        const next = await api.focusPane(workspaceId, paneId);
        if (seq === focusSeqRef.current) {
          applyServerSnapshot(next);
          // The user may have clicked outside the Panes before this reply.
          if (transferDomFocus && keyboardOwnerRef.current === "pane") requestPaneFocus();
        }
      } catch (e) {
        if (seq === focusSeqRef.current) {
          tell("bad", String(e));
        }
      }
    },
    [applyServerSnapshot, commitSnap, givePaneKeyboard, requestPaneFocus]
  );

  const handleGoToSession = useCallback(
    async (workspaceId: string, paneId: string) => {
      if (snapRef.current?.active_workspace_id !== workspaceId) await handleSwitchWorkspace(workspaceId);
      await handleFocusPane(workspaceId, paneId, true);
    },
    [handleSwitchWorkspace, handleFocusPane]
  );

  const handleCreateProject = useCallback(
    async (rootDir: string, name: string) => {
      try {
        applyServerSnapshot(await api.createWorkspace(rootDir, name));
      } catch (e) {
        tell("bad", String(e));
      }
    },
    [applyServerSnapshot]
  );

  const handleDirtyChange = useCallback((paneId: string, dirty: boolean) => {
    setDirtyPanes((prev) => {
      if (Boolean(prev[paneId]) === dirty) return prev;
      return { ...prev, [paneId]: dirty };
    });
  }, []);

  const handleRequestClosePane = useCallback(
    async (pane: DesktopPane) => {
      if (!activeWs) return;
      if (pane.kind.type === "editor" && dirtyPanes[pane.id]) {
        setCloseCandidate({ pane, reason: "unsaved" });
        return;
      }
      if (pane.kind.type === "terminal" || pane.kind.type === "agent") {
        const hasChild = await api.ptyHasActiveChild(pane.id).catch(() => false);
        if (hasChild) {
          setCloseCandidate({ pane, reason: "process" });
          return;
        }
      }
      try {
        const next = await api.closePane(activeWs.id, pane.id);
        applyServerSnapshot(next);
      } catch (e) {
        tell("bad", String(e));
      }
    },
    [activeWs, dirtyPanes, applyServerSnapshot]
  );

  const handleApplyLayoutPreset = useCallback(
    (preset: LayoutPresetId) => {
      if (!activeWs) return;
      const orderedIds = getVisualLeafOrder(activeLayoutTree, activeWs.panes);
      const nextTree = buildPresetTree(preset, orderedIds, measureCanvasViewport());
      const nextLayout: LayoutPreset = preset === "split70_30" ? "split70_30" : "split50_50";
      const paneOrder = getVisualLeafOrder(nextTree, activeWs.panes);
      setActivePresetByWs((prev) => ({ ...prev, [activeWs.id]: preset }));
      commitWorkspaceLayoutState(activeWs.id, nextLayout, nextTree, { paneOrder });
    },
    [activeWs, activeLayoutTree, commitWorkspaceLayoutState]
  );

  const handleEqualizeLayout = useCallback(() => {
    if (!activeWs) return;
    const nextTree = activeLayoutTree ? equalizeTree(activeLayoutTree) : null;
    const nextLayout = resolveNonFocusLayout(activeWs, lastSplitLayoutRef.current);
    const paneOrder = getVisualLeafOrder(nextTree, activeWs.panes);
    commitWorkspaceLayoutState(activeWs.id, nextLayout, nextTree, { paneOrder });
  }, [activeWs, activeLayoutTree, commitWorkspaceLayoutState]);

  const handleToggleFocus = useCallback(() => {
    if (!activeWs) return;
    if (activeWs.layout === "focus") {
      const nextLayout = resolveNonFocusLayout(activeWs, lastSplitLayoutRef.current);
      commitWorkspaceLayoutState(activeWs.id, nextLayout, activeLayoutTree);
    } else {
      lastSplitLayoutRef.current[activeWs.id] = activeWs.layout;
      commitWorkspaceLayoutState(activeWs.id, "focus", activeLayoutTree);
    }
  }, [activeWs, activeLayoutTree, commitWorkspaceLayoutState]);

  const handleUpdateSplitRatio = useCallback(
    (splitPath: string, ratioBp: number) => {
      if (!activeWs || !activeLayoutTree) return;
      const nextTree = updateSplitRatio(activeLayoutTree, splitPath, ratioBp);
      const nextLayout = resolveNonFocusLayout(activeWs, lastSplitLayoutRef.current);
      setActivePresetByWs((prev) => ({ ...prev, [activeWs.id]: null }));
      commitWorkspaceLayoutState(activeWs.id, nextLayout, nextTree, { debounce: true });
    },
    [activeWs, activeLayoutTree, commitWorkspaceLayoutState]
  );

  const handleResetSplitRatio = useCallback(
    (splitPath: string) => {
      if (!activeWs || !activeLayoutTree) return;
      const nextLayout = resolveNonFocusLayout(activeWs, lastSplitLayoutRef.current);
      const defaultRatio = defaultSplitRatioAtPath(activeLayoutTree, splitPath, nextLayout);
      const nextTree = updateSplitRatio(activeLayoutTree, splitPath, defaultRatio);
      commitWorkspaceLayoutState(activeWs.id, nextLayout, nextTree);
    },
    [activeWs, activeLayoutTree, commitWorkspaceLayoutState]
  );

  const handleDropPane = useCallback(
    (sourcePaneId: string, target: DropTarget) => {
      if (!activeWs || !activeLayoutTree) return;
      const nextTree = movePaneToTarget(
        activeLayoutTree,
        sourcePaneId,
        target,
        activeWs.panes.length
      );
      const paneOrder = getVisualLeafOrder(nextTree, activeWs.panes);
      const nextLayout = resolveNonFocusLayout(activeWs, lastSplitLayoutRef.current);
      commitWorkspaceLayoutState(activeWs.id, nextLayout, nextTree, { paneOrder });
    },
    [activeWs, activeLayoutTree, commitWorkspaceLayoutState]
  );

  const handleLayoutInteractingChange = useCallback(
    (interacting: boolean) => {
      if (!interacting) {
        flushPendingPersist();
      }
    },
    [flushPendingPersist]
  );

  // Keep bounded workspace MRU list synchronized with active workspace & snapshot
  useEffect(() => {
    if (!snap) return;
    setWorkspaceMru((prev) =>
      reconcileWorkspaceMru(prev, snap.workspaces, activeWs?.id ?? null)
    );
  }, [snap, activeWs?.id]);

  const commitWorkspaceSwitcher = useCallback(
    (workspaceId: string) => {
      updateSwitcher(CLOSED_SWITCHER);
      if (workspaceId && workspaceId !== activeWs?.id) {
        void handleSwitchWorkspace(workspaceId);
      } else {
        restoreKeyboard();
      }
    },
    [activeWs?.id, handleSwitchWorkspace, restoreKeyboard, updateSwitcher]
  );

  const cancelWorkspaceSwitcher = useCallback(() => {
    updateSwitcher(CLOSED_SWITCHER);
    restoreKeyboard();
  }, [restoreKeyboard, updateSwitcher]);

  // Keep latest shortcut context in a ref so global listeners attach once with zero teardown gaps.
  const nonPaletteModalOpen =
    newWsOpen ||
    usageOpen ||
    appsOpen ||
    settingsOpen ||
    customizeWorkspaceId !== null ||
    deactivateCandidate !== null ||
    closeCandidate !== null ||
    removeCandidate !== null;

  const dialogOpenRef = useRef(false);
  dialogOpenRef.current = nonPaletteModalOpen || paletteOpen || switcherState.open;

  const shortcutCtxRef = useRef({
    activeWs,
    activeLayoutTree,
    snap,
    workspaceMru,
    paletteOpen,
    nonPaletteModalOpen,
    handleSwitchWorkspace,
    handleFocusPane,
    handleToggleFocus,
    toggleList,
    givePaneKeyboard,
    restoreKeyboard,
    commitWorkspaceSwitcher,
    cancelWorkspaceSwitcher,
  });
  shortcutCtxRef.current = {
    activeWs,
    activeLayoutTree,
    snap,
    workspaceMru,
    paletteOpen,
    nonPaletteModalOpen,
    handleSwitchWorkspace,
    handleFocusPane,
    handleToggleFocus,
    toggleList,
    givePaneKeyboard,
    restoreKeyboard,
    commitWorkspaceSwitcher,
    cancelWorkspaceSwitcher,
  };

  // Global keyboard shortcuts (capture phase so Cockpit chords don't double-fire into xterm.js)
  // plus forwarded shortcuts from native child browser webviews (`browser-shortcut`).
  useEffect(() => {
    type ShortcutEvent = {
      type: string;
      key: string;
      code?: string;
      ctrlKey: boolean;
      shiftKey: boolean;
      altKey: boolean;
      metaKey: boolean;
      repeat?: boolean;
      preventDefault?: () => void;
      stopPropagation?: () => void;
    };

    let lastForwardedAt = -Infinity;

    const handleKeyDown = (e: ShortcutEvent, terminalFocused: boolean) => {
      const ctx = shortcutCtxRef.current;
      const action = classifyShortcut(e, getShortcutConfig(), terminalFocused);

      // The open switcher takes every key until its modifier is released, or Enter or Esc.
      if (switcherRef.current.open) {
        const current = switcherRef.current;
        let delta = 0;
        if (action?.type === "workspace-switcher") delta = action.delta;
        else if (e.key === "Tab" || e.code === "Tab") delta = e.shiftKey ? -1 : 1;
        else if (e.key === "ArrowDown") delta = 1;
        else if (e.key === "ArrowUp") delta = -1;
        if (delta !== 0) {
          e.preventDefault?.();
          e.stopPropagation?.();
          const count = current.order.length;
          updateSwitcher({ ...current, index: (current.index + delta + count) % count });
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault?.();
          e.stopPropagation?.();
          ctx.cancelWorkspaceSwitcher();
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault?.();
          e.stopPropagation?.();
          const chosenId = current.order[current.index];
          if (chosenId) ctx.commitWorkspaceSwitcher(chosenId);
          else ctx.cancelWorkspaceSwitcher();
          return;
        }
        // If the release was missed while focus shifted, recover instead of trapping shortcuts.
        const down = heldModifiers(e);
        if (!current.held.every((m) => down.includes(m))) {
          ctx.cancelWorkspaceSwitcher();
        } else {
          return;
        }
      }

      if (!action) return;

      if (action.type === "toggle-palette") {
        if (ctx.nonPaletteModalOpen) return;
        e.preventDefault?.();
        e.stopPropagation?.();
        if (e.repeat) return;
        setPaletteOpen((v) => !v);
        return;
      }

      if (ctx.nonPaletteModalOpen || ctx.paletteOpen) return;

      const liveSnap = snapRef.current ?? ctx.snap;
      const liveWs = liveSnap?.active_workspace_id
        ? (liveSnap.workspaces.find((w) => w.id === liveSnap.active_workspace_id) ?? null)
        : null;

      if (action.type === "toggle-sidebar") {
        e.preventDefault?.();
        e.stopPropagation?.();
        if (e.repeat) return;
        ctx.toggleList();
      } else if (action.type === "workspace-switcher") {
        if (liveSnap && liveSnap.workspaces.length > 1) {
          e.preventDefault?.();
          e.stopPropagation?.();
          const order = reconcileWorkspaceMru(
            ctx.workspaceMru,
            liveSnap.workspaces,
            liveWs?.id ?? null
          );
          const initialIdx = action.delta === 1 ? 1 : order.length - 1;
          const held = heldModifiers(e);
          if (held.length > 0) {
            updateSwitcher({ open: true, order, index: initialIdx, held });
          } else if (!e.repeat) {
            // A key such as F8 has no release to wait for.
            ctx.commitWorkspaceSwitcher(order[initialIdx]);
          }
        }
      } else if (action.type === "workspace-jump") {
        const target = liveSnap?.workspaces[action.index];
        if (target) {
          e.preventDefault?.();
          e.stopPropagation?.();
          if (e.repeat) return;
          if (target.id !== liveWs?.id) {
            void ctx.handleSwitchWorkspace(target.id);
          } else {
            ctx.givePaneKeyboard();
          }
        }
      } else if (action.type === "pane-focus-dir") {
        if (liveWs && liveWs.panes.length > 1) {
          e.preventDefault?.();
          e.stopPropagation?.();
          const targetId =
            liveWs.layout === "focus"
              ? cyclePane(
                  ctx.activeLayoutTree,
                  liveWs.panes,
                  liveWs.focused_pane_id,
                  action.direction === "left" || action.direction === "up" ? -1 : 1
                )
              : findAdjacentPane(
                  ctx.activeLayoutTree,
                  liveWs.panes,
                  liveWs.focused_pane_id,
                  action.direction,
                  measureCanvasViewport()
                );
          if (targetId) {
            void ctx.handleFocusPane(liveWs.id, targetId, true);
          }
        }
      } else if (action.type === "pane-cycle") {
        if (liveWs && liveWs.panes.length > 1) {
          e.preventDefault?.();
          e.stopPropagation?.();
          const targetId = cyclePane(
            ctx.activeLayoutTree,
            liveWs.panes,
            liveWs.focused_pane_id,
            action.delta
          );
          if (targetId) {
            void ctx.handleFocusPane(liveWs.id, targetId, true);
          }
        }
      } else if (action.type === "open-usage") {
        e.preventDefault?.();
        e.stopPropagation?.();
        if (e.repeat) return;
        setUsageOpen(true);
      } else if (action.type === "toggle-focus") {
        e.preventDefault?.();
        e.stopPropagation?.();
        if (e.repeat) return;
        ctx.handleToggleFocus();
      }
    };

    // A shortcut pressed in a web page takes the keyboard from it, whatever the shortcut does.
    let borrowedFromPage = false;
    let returnTimer: ReturnType<typeof setTimeout> | undefined;
    const returnBorrowedKeyboard = () => {
      if (!borrowedFromPage) return;
      borrowedFromPage = false;
      // A dialog, a menu or the switcher gives it back itself when it closes.
      if (dialogOpenRef.current || switcherRef.current.open || isOverlayOpen()) return;
      shortcutCtxRef.current.restoreKeyboard();
    };

    const handleKeyUp = (e: ShortcutEvent) => {
      // Not while keys are still down: the page would take the key repeat as new presses.
      const allUp = heldModifiers(e).every((m) => isHoldReleased(e, [m]));
      if (allUp && !switcherRef.current.open) returnBorrowedKeyboard();
      if (!switcherRef.current.open) return;
      const current = switcherRef.current;
      if (isHoldReleased(e, current.held)) {
        const chosenId = current.order[current.index];
        if (chosenId) shortcutCtxRef.current.commitWorkspaceSwitcher(chosenId);
        else shortcutCtxRef.current.cancelWorkspaceSwitcher();
      }
    };

    const onWindowBlur = () => {
      if (Date.now() - lastForwardedAt < FOCUS_HANDOVER_MS) return;
      if (switcherRef.current.open) {
        shortcutCtxRef.current.cancelWorkspaceSwitcher();
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden && switcherRef.current.open) {
        shortcutCtxRef.current.cancelWorkspaceSwitcher();
      }
    };

    const onWindowKeyDown = (e: KeyboardEvent) => handleKeyDown(e, isTerminalFocused());

    window.addEventListener("keydown", onWindowKeyDown, true);
    window.addEventListener("keyup", handleKeyUp, true);
    window.addEventListener("blur", onWindowBlur);
    document.addEventListener("visibilitychange", onVisibilityChange);

    let unlistenBrowserShortcut: (() => void) | undefined;
    let disposed = false;
    void listen<BrowserShortcutPayload>("browser-shortcut", (ev) => {
      const p = ev.payload;
      if (!p) return;
      const synthetic: ShortcutEvent = {
        type: p.event_type,
        key: p.key,
        code: p.code,
        ctrlKey: p.ctrl_key,
        shiftKey: p.shift_key,
        altKey: p.alt_key,
        metaKey: p.meta_key,
        repeat: p.repeat,
      };
      if (p.event_type === "keyup") {
        handleKeyUp(synthetic);
      } else {
        lastForwardedAt = Date.now();
        // The page has the keyboard, whatever the DOM still says is focused.
        handleKeyDown(synthetic, false);
        borrowedFromPage = !switcherRef.current.open;
        clearTimeout(returnTimer);
        // A key such as F8 has no modifier whose release could be waited for.
        if (heldModifiers(synthetic).length === 0) {
          returnTimer = setTimeout(returnBorrowedKeyboard, FOCUS_HANDOVER_MS);
        }
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlistenBrowserShortcut = fn;
    });

    return () => {
      disposed = true;
      clearTimeout(returnTimer);
      unlistenBrowserShortcut?.();
      window.removeEventListener("keydown", onWindowKeyDown, true);
      window.removeEventListener("keyup", handleKeyUp, true);
      window.removeEventListener("blur", onWindowBlur);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [updateSwitcher]);

  // A mouse press decides who gets the keyboard. Capture phase, so nothing can hide it.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || dialogOpenRef.current) return;
      const owner = ownerForPointer(target);
      if (!owner) return;
      setKeyboardOwner(owner);
      if (owner === "cockpit") void api.focusCockpit().catch(() => {});
      clearTimeout(timer);
      // The browser moves DOM focus after this event, so correct it afterwards.
      timer = setTimeout(() => {
        if (keyboardOwnerRef.current !== owner || dialogOpenRef.current) return;
        const active = document.activeElement;
        const nothingFocused = !active || active === document.body;
        if (owner === "pane") {
          const lostFocus = nothingFocused || active === cockpitFocusRef.current;
          if (lostFocus && target.closest("[data-pane-header], [data-terminal-pane]")) {
            requestPaneFocus();
          }
          return;
        }
        // Space must not press a clicked bar button again. Menu buttons keep their focus.
        const clickedBarButton =
          active?.contains(target) === true &&
          active.closest("header") !== null &&
          !isTextField(active) &&
          !active.hasAttribute("aria-haspopup");
        if (nothingFocused || clickedBarButton || active?.closest("[data-pane-id]")) {
          cockpitFocusRef.current?.focus({ preventScroll: true });
        }
      }, 0);
    };
    window.addEventListener("mousedown", onMouseDown, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("mousedown", onMouseDown, true);
    };
  }, [requestPaneFocus, setKeyboardOwner]);

  // Esc gives the keyboard back to the Pane, unless something else uses it.
  useEffect(() => {
    let free = false;
    const onCapture = (e: KeyboardEvent) => {
      // Read before any handler runs: closing a menu must not also leave the Cockpit.
      free =
        e.key === "Escape" &&
        keyboardOwnerRef.current === "cockpit" &&
        !dialogOpenRef.current &&
        !isOverlayOpen() &&
        !isTextField(document.activeElement);
    };
    const onBubble = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !free || e.defaultPrevented) return;
      e.preventDefault();
      givePaneKeyboard();
    };
    window.addEventListener("keydown", onCapture, true);
    window.addEventListener("keydown", onBubble);
    return () => {
      window.removeEventListener("keydown", onCapture, true);
      window.removeEventListener("keydown", onBubble);
    };
  }, [givePaneKeyboard]);

  // Clicks inside a web page never reach the main UI; the native side reports them.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void api
      .onBrowserFocused(({ pane_id }) => {
        const ws = snapRef.current?.workspaces.find(
          (w) => w.id === snapRef.current?.active_workspace_id
        );
        if (!ws?.panes.some((p) => p.id === pane_id)) return;
        setKeyboardOwner("pane");
        // Otherwise a closing dialog would return to what had focus before the page.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        void shortcutCtxRef.current.handleFocusPane(ws.id, pane_id);
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [setKeyboardOwner]);

  // Web pages have their own native key handling, so they must know which keys are ours.
  useEffect(() => {
    const send = () => {
      void api.browserSetShortcutKeys(activeChords(getShortcutConfig())).catch(() => {});
    };
    send();
    return subscribeShortcuts(send);
  }, []);

  const paletteActions = useMemo<PaletteAction[]>(() => {
    if (!snap) return [];
    const list: PaletteAction[] = [];
    if (activeWs) {
      (["claude", "gemini", "codex"] as AgentKind[]).forEach((agent) => {
        list.push({
          id: `agent-${agent}`,
          label: `New ${agent === "claude" ? "Claude Code" : AGENT_BRAND[agent].label} session`,
          also: [`Open ${AGENT_BRAND[agent].label} in Terminal`],
          icon: agent,
          run: () => void handleOpenPane({ type: "agent", agent }, false),
        });
      });
      list.push(
        {
          id: "pane-next",
          label: "Next session",
          also: ["Focus Next Pane"],
          hint: shortcutLabel(shortcuts, "pane-next") ?? undefined,
          icon: "terminal",
          run: () => {
            const targetId = cyclePane(
              activeLayoutTree,
              activeWs.panes,
              activeWs.focused_pane_id,
              1
            );
            if (targetId) void handleFocusPane(activeWs.id, targetId, true);
          },
        },
        {
          id: "pane-prev",
          label: "Previous session",
          also: ["Focus Previous Pane"],
          hint: shortcutLabel(shortcuts, "pane-prev") ?? undefined,
          icon: "terminal",
          run: () => {
            const targetId = cyclePane(
              activeLayoutTree,
              activeWs.panes,
              activeWs.focused_pane_id,
              -1
            );
            if (targetId) void handleFocusPane(activeWs.id, targetId, true);
          },
        },
        {
          id: "new-term",
          label: "New terminal",
          icon: "terminal",
          run: () => void handleOpenPane({ type: "terminal", shell_id: null }, true),
        },
        {
          id: "open-files",
          label: "Open files",
          also: ["File Explorer"],
          icon: "workspace",
          run: () => void handleOpenPane({ type: "files" }, false),
        },
        {
          id: "open-system",
          label: "Open usage",
          also: ["Tony usage"],
          hint: shortcutLabel(shortcuts, "usage") ?? undefined,
          icon: "terminal",
          run: () => setUsageOpen(true),
        }
      );

      for (const preset of LAYOUTS) {
        list.push({
          id: `layout-${preset.id}`,
          label: `Layout: ${preset.label}`,
          also: [preset.before],
          icon: "settings",
          run: () => handleApplyLayoutPreset(preset.id),
        });
      }
      list.push(
        {
          id: "layout-equalize",
          label: "Make all the same size",
          also: ["Equalize Sizes"],
          icon: "settings",
          run: () => handleEqualizeLayout(),
        },
        {
          id: "layout-focus",
          label: "Show only this session",
          also: ["Toggle Focus"],
          hint: shortcutLabel(shortcuts, "focus-layout") ?? undefined,
          icon: "settings",
          run: () => handleToggleFocus(),
        }
      );
    }
    list.push(
      {
        id: "settings",
        label: "Open settings",
        icon: "settings",
        run: () => setSettingsOpen(true),
      },
      {
        id: "new-workspace",
        label: "Open a folder",
        also: ["New project", "New Workspace"],
        icon: "workspace",
        run: () => setNewWsOpen(true),
      },
      {
        id: "toggle-sidebar",
        label: listShown ? "Hide the list" : "Show the list",
        also: ["Hide Sidebar", "Show Sidebar"],
        hint: shortcutLabel(shortcuts, "sidebar") ?? undefined,
        icon: "settings",
        run: toggleList,
      },
      {
        id: "toggle-theme",
        label: theme === "dark" ? "Use the light theme" : "Use the dark theme",
        also: ["Switch to Light Theme", "Switch to Dark Theme"],
        icon: "settings",
        run: () => setTheme((t) => (t === "dark" ? "light" : "dark")),
      }
    );
    return list;
  }, [
    snap,
    shortcuts,
    activeWs,
    activeLayoutTree,
    listShown,
    toggleList,
    theme,
    handleOpenPane,
    handleFocusPane,
    handleApplyLayoutPreset,
    handleEqualizeLayout,
    handleToggleFocus,
  ]);

  const visiblePanes = useMemo(() => {
    if (!activeWs) return [];
    if (activeWs.layout === "focus") {
      const focused =
        activeWs.panes.find((p) => p.id === activeWs.focused_pane_id) ??
        activeWs.panes[0];
      return focused ? [focused] : [];
    }
    return activeWs.panes;
  }, [activeWs]);
  const visiblePaneIds = useMemo(() => visiblePanes.map((p) => p.id), [visiblePanes]);

  // Only a project that sleeps takes time to open.
  const wakingName =
    pendingWorkspaceId !== null && asleepWorkspaceIds.has(pendingWorkspaceId)
      ? (snap?.workspaces.find((w) => w.id === pendingWorkspaceId)?.name ?? null)
      : null;

  const anyModalOpen =
    paletteOpen ||
    newWsOpen ||
    appsOpen ||
    settingsOpen ||
    usageOpen ||
    customizeWorkspaceId !== null ||
    deactivateCandidate !== null ||
    closeCandidate !== null ||
    removeCandidate !== null;

  const customizeWorkspace = useMemo(
    () => snap?.workspaces.find((w) => w.id === customizeWorkspaceId) ?? null,
    [snap, customizeWorkspaceId]
  );
  const customizeWsIndex = customizeWorkspace
    ? (snap?.workspaces.findIndex((w) => w.id === customizeWorkspace.id) ?? -1)
    : -1;

  return (
    <div
      className={`flex h-screen w-screen flex-col overflow-hidden ${windowMaximized ? "border-0" : "border"}`}
      style={{
        background: "var(--color-bg-canvas)",
        color: "var(--color-text-primary)",
        borderColor: windowMaximized ? undefined : "var(--color-border-strong)",
      }}
    >
      {/* Holds DOM focus while the Cockpit owns the keyboard. */}
      <div ref={cockpitFocusRef} tabIndex={-1} aria-hidden="true" className="sr-only" />
      <WindowResizeHandles
        active={!windowMaximized && !anyModalOpen}
        onStartResize={(dir) => void appWindow.startResizeDragging(dir)}
      />

      <TopBar
        maximized={windowMaximized}
        focused={windowFocused}
        onClose={() => void appWindow.close()}
        onMinimize={() => void appWindow.minimize()}
        onToggleMaximize={() => void appWindow.toggleMaximize()}
        onStartDragging={() => void appWindow.startDragging()}
        listOpen={listShown}
        onToggleList={toggleList}
        onOpenSearch={() => setPaletteOpen(true)}
        layout={
          activeWs && {
            activeLayout: activeWs.layout,
            activePresetId: activePresetByWs[activeWs.id] ?? null,
            paneCount: activeWs.panes.length,
            onApplyLayoutPreset: handleApplyLayoutPreset,
            onEqualizeLayout: handleEqualizeLayout,
            onToggleFocus: handleToggleFocus,
          }
        }
        onOpenApps={() => setAppsOpen(true)}
        onOpenUsage={() => setUsageOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="frame">
        <ProjectRail
          loading={snap === null}
          workspaces={snap?.workspaces ?? []}
          activeWorkspaceId={activeWs?.id ?? null}
          pendingWorkspaceId={pendingWorkspaceId}
          asleepWorkspaceIds={asleepWorkspaceIds}
          listOpen={listShown && activeWs !== null}
          onSwitch={(id) => void handleSwitchWorkspace(id)}
          onNew={() => setNewWsOpen(true)}
          onReorder={(ids) => void handleReorderWorkspaces(ids)}
          menu={{
            onRename: handleRenameWorkspace,
            onCustomize: (ws) => setCustomizeWorkspaceId(ws.id),
            onKeepAwake: (ws) => void handleKeepAwake(ws),
            onPark: (ws) => void handleParkWorkspaceIdle(ws),
            onSleep: (ws) => void handleDeactivateWorkspace(ws, false),
            onRemove: (ws) => void handleRequestRemoveWorkspace(ws),
          }}
          foot={
            <CatCorner
              workspaces={snap?.workspaces ?? []}
              activeWorkspaceId={activeWs?.id ?? null}
              visiblePaneIds={visiblePaneIds}
              windowFocused={windowFocused}
              room={listShown || !activeWs}
              onGo={(wsId, paneId) => void handleGoToSession(wsId, paneId)}
            />
          }
        />
        <div className="frame-body">
        {listShown && activeWs && (
          <SessionList
            workspace={activeWs}
            dirtyPanes={dirtyPanes}
            onFocusPane={(paneId) => void handleFocusPane(activeWs.id, paneId, true)}
            onClosePane={(pane) => void handleRequestClosePane(pane)}
            onRename={(name) => handleRenameWorkspace(activeWs.id, name)}
            newMenu={{
              shells: snap?.available_shells ?? [],
              agents: snap?.available_agents,
              onOpenPane: (kind, forceNew, title) =>
                void handleOpenPane(kind, forceNew, title ?? null),
            }}
          />
        )}

        <CockpitCanvas
          workspace={activeWs}
          workspaces={snap?.workspaces ?? []}
          onSelectWorkspace={handleSwitchWorkspace}
          visiblePanes={visiblePanes}
          layoutTree={activeLayoutTree}
          onUpdateSplitRatio={handleUpdateSplitRatio}
          onResetSplitRatio={handleResetSplitRatio}
          onDropPane={handleDropPane}
          onLayoutInteractingChange={handleLayoutInteractingChange}
          theme={theme}
          onOpenUsage={() => setUsageOpen(true)}
          loading={snap === null}
          waking={wakingName}
          agents={snap?.available_agents}
          suggestions={snap?.suggested_folders}
          onOpenFolder={(folder) => void handleCreateProject(folder.path, folder.name)}
          onOpenSession={(kind) => void handleOpenPane(kind, true)}
          onNewWorkspace={() => setNewWsOpen(true)}
          onFocusPane={(paneId) => activeWs && void handleFocusPane(activeWs.id, paneId)}
          focusRequestSeq={focusRequestSeq}
          keyboardInPanes={keyboardOwner === "pane"}
          onToggleFocus={handleToggleFocus}
          onClosePane={(pane) => void handleRequestClosePane(pane)}
          onOpenFile={(path) =>
            void handleOpenPane({ type: "editor", file_path: path }, true)
          }
          onUpdatePaneUrl={(paneId, url) => {
            if (!activeWs) return;
            void api
              .updatePaneUrl(activeWs.id, paneId, url)
              .then(applyServerSnapshot)
              .catch(() => {});
          }}
          onDirtyChange={handleDirtyChange}
        />
        </div>
      </div>

      <Search
        open={paletteOpen}
        projects={snap?.workspaces ?? NO_PROJECTS}
        commands={paletteActions}
        onProject={(id) => void handleSwitchWorkspace(id)}
        onSession={(projectId, paneId) => void handleGoToSession(projectId, paneId)}
        onClose={() => setPaletteOpen(false)}
        onFallbackFocus={restoreKeyboard}
      />

      <WorkspaceSwitcher
        open={switcherState.open}
        workspaces={switcherState.order
          .map((id) => snap?.workspaces.find((w) => w.id === id))
          .filter((w): w is DesktopWorkspace => Boolean(w))}
        activeWorkspaceId={activeWs?.id ?? null}
        selectedIndex={switcherState.index}
        asleepWorkspaceIds={asleepWorkspaceIds}
        holdLabel={formatHeld(switcherState.held)}
        onSelectIndex={(idx) => updateSwitcher({ ...switcherRef.current, index: idx })}
        onCommit={commitWorkspaceSwitcher}
        onCancel={cancelWorkspaceSwitcher}
      />

      <NewWorkspaceModal
        open={newWsOpen}
        suggestions={snap?.suggested_folders ?? []}
        onClose={() => setNewWsOpen(false)}
        onFallbackFocus={restoreKeyboard}
        onBrowseFolder={() => api.pickWorkspaceFolder()}
        onCreate={async (rootDir, name) => {
          const next = await api.createWorkspace(rootDir, name);
          applyServerSnapshot(next);
        }}
      />

      <AppsModal
        open={appsOpen}
        workspace={activeWs}
        integrations={snap?.integrations ?? []}
        onClose={() => setAppsOpen(false)}
        onFallbackFocus={restoreKeyboard}
        onLaunchTool={(toolId) =>
          void api
            .launchIntegration(toolId, activeWs?.root_dir ?? null)
            .catch((e) => tell("bad", String(e)))
        }
        onOpenSurface={(kind) => void handleOpenPane(kind, true)}
      />

      <CloseGuardModal
        targetTitle={closeCandidate?.pane.title ?? null}
        reason={closeCandidate?.reason}
        onCancel={() => setCloseCandidate(null)}
        onFallbackFocus={restoreKeyboard}
        onConfirm={() => {
          if (activeWs && closeCandidate) {
            const { pane } = closeCandidate;
            const discardPath =
              closeCandidate.reason === "unsaved" && pane.kind.type === "editor"
                ? pane.kind.file_path
                : null;
            // Discarding unsaved text must also drop its draft (and stop the unmount flush).
            if (discardPath) markDraftDiscarded(activeWs.id, discardPath, true);
            const wsId = activeWs.id;
            void api
              .closePane(wsId, pane.id)
              .then((snap) => {
                if (discardPath) void api.draftClear(wsId, discardPath).catch(() => {});
                applyServerSnapshot(snap);
              })
              .catch((e) => {
                if (discardPath) markDraftDiscarded(wsId, discardPath, false);
                tell("bad", String(e));
              });
          }
          setCloseCandidate(null);
        }}
      />

      <RemoveWorkspaceModal
        workspaceName={removeCandidate?.workspace.name ?? null}
        paneCount={removeCandidate?.workspace.panes.length ?? 0}
        activeProcessCount={removeCandidate?.activeProcessCount ?? 0}
        onCancel={() => setRemoveCandidate(null)}
        onFallbackFocus={restoreKeyboard}
        onConfirm={() => {
          if (removeCandidate) {
            void api
              .removeWorkspace(removeCandidate.workspace.id)
              .then(applyServerSnapshot)
              .catch((e) => tell("bad", String(e)));
          }
          setRemoveCandidate(null);
        }}
      />

      <DeactivateWorkspaceModal
        workspaceName={deactivateCandidate?.workspace.name ?? null}
        blockers={deactivateCandidate?.blockers ?? []}
        onCancel={() => setDeactivateCandidate(null)}
        onFallbackFocus={restoreKeyboard}
        onForceSleep={() => {
          if (deactivateCandidate) {
            void handleDeactivateWorkspace(deactivateCandidate.workspace, true);
          }
        }}
      />

      <TonyUsageModal
        open={usageOpen}
        onClose={() => setUsageOpen(false)}
        onFallbackFocus={restoreKeyboard}
        activeWorkspaceId={activeWs?.id ?? null}
        onSwitchWorkspace={handleSwitchWorkspace}
        onSnapshot={applyServerSnapshot}
      />

      <SettingsModal
        open={settingsOpen}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        onClose={() => setSettingsOpen(false)}
        onFallbackFocus={restoreKeyboard}
      />

      <WorkspaceAppearanceModal
        workspace={customizeWorkspace}
        state={
          customizeWorkspace
            ? resolveWorkspaceActivityState(
                customizeWorkspace.id,
                activeWs?.id ?? null,
                asleepWorkspaceIds
              )
            : "idle"
        }
        canMoveUp={customizeWsIndex > 0}
        canMoveDown={
          customizeWsIndex >= 0 && customizeWsIndex < (snap?.workspaces.length ?? 0) - 1
        }
        onMove={(delta) => {
          if (!snap || !customizeWorkspace || customizeWsIndex < 0) return;
          const nextIdx = customizeWsIndex + delta;
          if (nextIdx < 0 || nextIdx >= snap.workspaces.length) return;
          const ids = snap.workspaces.map((w) => w.id);
          const [moved] = ids.splice(customizeWsIndex, 1);
          ids.splice(nextIdx, 0, moved);
          void handleReorderWorkspaces(ids);
        }}
        onSave={handleUpdateWorkspaceAppearance}
        onClose={() => setCustomizeWorkspaceId(null)}
        onFallbackFocus={restoreKeyboard}
      />
      <EditMenu />
      <TooltipHost />
    </div>
  );
}
