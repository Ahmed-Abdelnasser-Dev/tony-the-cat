import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AArrowDown, AArrowUp, GripVertical, Maximize2, Minimize2, X } from "lucide-react";
import type { AgentKind, FolderSuggestion, DesktopPane, DesktopWorkspace, LayoutNode, PaneKind } from "../types";
import {
  ROOT_SPLIT_PATH,
  clampRatioBp,
  getVisualLeafOrder,
  hitTestDropZone,
  normalizeTree,
  solveLayout,
  updateSplitRatio,
  type DividerHandle,
  type DropPreview,
  type DropTarget,
  type PaneRect,
  type SplitAxis,
  type ViewportSize,
} from "../layout";
import { shortcutLabel } from "../lib/shortcuts";
import { useShortcutConfig } from "../lib/shortcutStore";
import { useMark } from "../lib/agentStatus";
import { leaveCopy, movesNow, moveTiming } from "../lib/motion";
import { paneMove } from "../lib/paneMotion";
import { TEXT_MAX, TEXT_MIN, TEXT_NORMAL, changeTextSize, useTextSize } from "../lib/textSize";
import { IconButton, StatusMark } from "./ui";
import { Asleep, EmptyProject, FirstStart, Waking } from "./EmptyScreens";
import { PaneKindIcon } from "./PaneKindIcon";
import { ContextMenu } from "./ContextMenu";
import { HeaderPlace } from "./InHeader";
import { TerminalPane } from "./TerminalPane";
import {
  FileExplorerView,
  SystemView,
  WebpageView,
} from "./PaneViews";
import { FileViewerPane } from "./FileViewerPane";

export interface CockpitCanvasProps {
  workspace: DesktopWorkspace | null;
  workspaces?: DesktopWorkspace[];
  onSelectWorkspace?: (workspaceId: string) => Promise<void> | void;
  visiblePanes: DesktopPane[];
  layoutTree?: LayoutNode | null;
  splitRatio?: number;
  onSplitRatioChange?: (pct: number) => void;
  onUpdateSplitRatio?: (splitPath: string, ratioBp: number) => void;
  onResetSplitRatio?: (splitPath: string) => void;
  onDropPane?: (sourcePaneId: string, target: DropTarget) => void;
  onLayoutInteractingChange?: (interacting: boolean) => void;
  theme: "dark" | "light";
  onOpenUsage: () => void;
  /** The projects are not known yet. */
  loading?: boolean;
  /** The project that is being woken. */
  waking?: string | null;
  agents?: AgentKind[];
  suggestions?: FolderSuggestion[];
  onOpenFolder: (folder: FolderSuggestion) => void;
  onOpenSession: (kind: PaneKind) => void;
  onNewWorkspace: () => void;
  onFocusPane: (paneId: string) => void;
  focusRequestSeq?: number;
  /** False while the Cockpit owns the keyboard: then no Pane is focused. */
  keyboardInPanes?: boolean;
  onToggleFocus: () => void;
  onClosePane: (pane: DesktopPane) => void;
  onOpenFile: (path: string) => void;
  onUpdatePaneUrl?: (paneId: string, url: string) => void;
  onSwapPanes?: (sourcePaneId: string, targetPaneId: string) => void;
  onDirtyChange: (paneId: string, dirty: boolean) => void;
}

const DEFAULT_VIEWPORT: ViewportSize = { width: 1200, height: 800 };
const DIVIDER_HIT_THICKNESS_PX = 12;
const DIVIDER_GAP_PX = 8;
const DIVIDER_HIT_OFFSET_PX = (DIVIDER_HIT_THICKNESS_PX - DIVIDER_GAP_PX) / 2;

// Sizes are floored, never rounded up: the stage is exactly viewport-sized, so a
// viewport of 597.75px rounded to 598px overflows by 0.25px, shows a scrollbar,
// shrinks the viewport, drops the scrollbar, and loops forever (panes "shake").
function measureElementSize(el: HTMLElement): ViewportSize | null {
  const rect = el.getBoundingClientRect();
  const width = Math.floor(
    Math.min(el.clientWidth || rect.width, rect.width > 0 ? rect.width : Infinity)
  );
  const height = Math.floor(
    Math.min(el.clientHeight || rect.height, rect.height > 0 ? rect.height : Infinity)
  );
  if (width > 0 && height > 0) {
    return { width, height };
  }
  return null;
}

function readDomPaneRects(root: HTMLElement): {
  paneRects: Record<string, PaneRect>;
  bounds: ViewportSize;
} | null {
  const nodes = root.querySelectorAll<HTMLElement>("[data-pane-id]");
  const paneRects: Record<string, PaneRect> = {};
  let maxRight = 0;
  let maxBottom = 0;
  let foundPositive = false;

  for (const node of nodes) {
    const id = node.dataset.paneId;
    if (!id) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      foundPositive = true;
      paneRects[id] = {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      };
      maxRight = Math.max(maxRight, rect.right);
      maxBottom = Math.max(maxBottom, rect.bottom);
    }
  }

  if (!foundPositive) return null;
  return {
    paneRects,
    bounds: { width: Math.max(1, maxRight), height: Math.max(1, maxBottom) },
  };
}

export function CockpitCanvas({
  workspace,
  workspaces = [],
  onSelectWorkspace,
  visiblePanes,
  layoutTree,
  splitRatio,
  onSplitRatioChange,
  onUpdateSplitRatio,
  onResetSplitRatio,
  onDropPane,
  onLayoutInteractingChange,
  theme,
  onOpenUsage,
  loading = false,
  waking = null,
  agents,
  suggestions = [],
  onOpenFolder,
  onOpenSession,
  onNewWorkspace,
  onFocusPane,
  focusRequestSeq = 0,
  keyboardInPanes = true,
  onToggleFocus,
  onClosePane,
  onOpenFile,
  onUpdatePaneUrl,
  onSwapPanes,
  onDirtyChange,
}: CockpitCanvasProps) {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState<ViewportSize>(DEFAULT_VIEWPORT);

  const activeDividerRef = useRef<{
    path: string;
    axis: SplitAxis;
    startClientPos: number;
    startRatioBp: number;
    minRatioBp: number;
    maxRatioBp: number;
    totalPx: number;
  } | null>(null);
  const [activeDividerPath, setActiveDividerPath] = useState<string | null>(null);

  const dragRef = useRef<{
    paneId: string;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const [draggingPaneId, setDraggingPaneId] = useState<string | null>(null);
  const [dragPointer, setDragPointer] = useState<{ x: number; y: number } | null>(null);
  const [dropPreview, setDropPreview] = useState<DropPreview | null>(null);
  const hasPanes = Boolean(workspace && visiblePanes.length > 0);

  // Panes never move while the viewport or a divider is being resized continuously:
  // only discrete layout changes (open/close/drop/preset) are shown moving.
  const [layoutSettling, setLayoutSettling] = useState(false);
  const lastViewportRef = useRef<ViewportSize | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdLayoutStatic = useCallback((ms: number) => {
    setLayoutSettling(true);
    if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(() => {
      settleTimerRef.current = null;
      setLayoutSettling(false);
    }, ms);
  }, []);
  useEffect(
    () => () => {
      if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
    },
    []
  );

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const initial = measureElementSize(el);
    if (initial) {
      // The first measurement replaces a guess: nothing grew.
      const guess = viewportSizeRef.current;
      if (initial.width !== guess.width || initial.height !== guess.height) holdLayoutStatic(0);
      lastViewportRef.current = initial;
      setViewportSize(initial);
    }

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const nextWidth = Math.floor(entry?.contentRect.width ?? 0);
      const nextHeight = Math.floor(entry?.contentRect.height ?? 0);
      const next =
        nextWidth > 0 && nextHeight > 0
          ? { width: nextWidth, height: nextHeight }
          : measureElementSize(el);
      if (!next) return;
      const last = lastViewportRef.current;
      if (last && last.width === next.width && last.height === next.height) return;
      lastViewportRef.current = next;
      holdLayoutStatic(220);
      setViewportSize(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasPanes, holdLayoutStatic]);

  const visiblePaneIds = useMemo(() => visiblePanes.map((pane) => pane.id), [visiblePanes]);
  const rawTree = layoutTree !== undefined ? layoutTree : workspace?.layout_tree;

  const effectiveTree = useMemo(() => {
    if (!workspace || visiblePaneIds.length === 0) return null;
    let normalized = normalizeTree(rawTree, visiblePaneIds, workspace.layout, viewportSize);
    if (
      normalized &&
      !rawTree &&
      splitRatio !== undefined &&
      normalized.type === "split"
    ) {
      normalized = updateSplitRatio(normalized, ROOT_SPLIT_PATH, splitRatio * 10);
    }
    return normalized;
  }, [workspace, rawTree, visiblePaneIds, viewportSize, splitRatio]);

  const visualOrderIds = useMemo(
    () => getVisualLeafOrder(effectiveTree, visiblePanes),
    [effectiveTree, visiblePanes]
  );

  const visualIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    visualOrderIds.forEach((id, index) => map.set(id, index));
    return map;
  }, [visualOrderIds]);

  const solved = useMemo(
    () => solveLayout(effectiveTree, visualOrderIds, viewportSize),
    [effectiveTree, visualOrderIds, viewportSize]
  );

  // Keep DOM order independent of visual order so rearranging never remounts Panes.
  const stablePanes = useMemo(
    () => [...visiblePanes].sort((a, b) => a.id.localeCompare(b.id)),
    [visiblePanes]
  );

  const defaultRatio = workspace?.layout === "split50_50" ? 50 : 70;
  const onSplitRatioChangeRef = useRef(onSplitRatioChange);
  onSplitRatioChangeRef.current = onSplitRatioChange;
  const onUpdateSplitRatioRef = useRef(onUpdateSplitRatio);
  onUpdateSplitRatioRef.current = onUpdateSplitRatio;
  const onResetSplitRatioRef = useRef(onResetSplitRatio);
  onResetSplitRatioRef.current = onResetSplitRatio;
  const onDropPaneRef = useRef(onDropPane);
  onDropPaneRef.current = onDropPane;
  const onSwapPanesRef = useRef(onSwapPanes);
  onSwapPanesRef.current = onSwapPanes;
  const solvedRef = useRef(solved);
  solvedRef.current = solved;
  const viewportSizeRef = useRef(viewportSize);
  viewportSizeRef.current = viewportSize;
  const visiblePaneCountRef = useRef(visiblePanes.length);
  visiblePaneCountRef.current = visiblePanes.length;

  const commitDividerRatio = useCallback(
    (path: string, ratioBp: number, minRatioBp: number, maxRatioBp: number) => {
      const clamped = clampRatioBp(Math.min(maxRatioBp, Math.max(minRatioBp, Math.round(ratioBp))));
      if (onUpdateSplitRatioRef.current) {
        onUpdateSplitRatioRef.current(path, clamped);
      } else if (path === ROOT_SPLIT_PATH) {
        onSplitRatioChangeRef.current?.(Math.round(clamped / 10));
      }
    },
    []
  );

  const resetDividerRatio = useCallback(
    (path: string) => {
      if (onResetSplitRatioRef.current) {
        onResetSplitRatioRef.current(path);
      } else if (path === ROOT_SPLIT_PATH) {
        onSplitRatioChangeRef.current?.(defaultRatio);
      }
    },
    [defaultRatio]
  );

  useEffect(() => {
    let frame: number | null = null;
    let latest: { path: string; ratioBp: number; min: number; max: number } | null = null;

    const flush = () => {
      frame = null;
      const pending = latest;
      latest = null;
      if (pending) commitDividerRatio(pending.path, pending.ratioBp, pending.min, pending.max);
    };

    const onPointerMove = (e: PointerEvent) => {
      const active = activeDividerRef.current;
      if (!active) return;
      const currentPos = active.axis === "col" ? e.clientX : e.clientY;
      const deltaPx = currentPos - active.startClientPos;
      const deltaBp = (deltaPx / Math.max(1, active.totalPx)) * 1000;
      // Coalesce to one layout commit per frame so React/xterm never fall behind the pointer.
      latest = {
        path: active.path,
        ratioBp: active.startRatioBp + deltaBp,
        min: active.minRatioBp,
        max: active.maxRatioBp,
      };
      if (frame === null) frame = requestAnimationFrame(flush);
    };

    const endDividerDrag = () => {
      if (!activeDividerRef.current) return;
      if (frame !== null) {
        cancelAnimationFrame(frame);
        flush();
      }
      activeDividerRef.current = null;
      setActiveDividerPath(null);
      // The persisted echo from the backend lands right after release; keep it static.
      holdLayoutStatic(300);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", endDividerDrag);
    window.addEventListener("pointercancel", endDividerDrag);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endDividerDrag);
      window.removeEventListener("pointercancel", endDividerDrag);
    };
  }, [commitDividerRatio, holdLayoutStatic]);

  const computeDropPreview = useCallback(
    (clientX: number, clientY: number, sourcePaneId: string): DropPreview | null => {
      const viewportEl = viewportRef.current;
      const viewportRect = viewportEl?.getBoundingClientRect();
      const paneCount = visiblePaneCountRef.current;

      let pointerX = clientX;
      let pointerY = clientY;
      let scrollLeft = 0;
      let scrollTop = 0;
      let viewportWidth = viewportSizeRef.current.width;
      let viewportHeight = viewportSizeRef.current.height;
      let paneRects = solvedRef.current.paneRects;

      if (viewportEl && viewportRect && viewportRect.width > 0 && viewportRect.height > 0) {
        pointerX = clientX - viewportRect.left;
        pointerY = clientY - viewportRect.top;
        scrollLeft = viewportEl.scrollLeft;
        scrollTop = viewportEl.scrollTop;
        viewportWidth = viewportEl.clientWidth || viewportRect.width;
        viewportHeight = viewportEl.clientHeight || viewportRect.height;
      } else if (canvasRef.current) {
        const domRects = readDomPaneRects(canvasRef.current);
        if (domRects) {
          paneRects = domRects.paneRects;
          viewportWidth = domRects.bounds.width;
          viewportHeight = domRects.bounds.height;
        }
      }

      const preview = hitTestDropZone({
        pointerX,
        pointerY,
        scrollLeft,
        scrollTop,
        viewportWidth,
        viewportHeight,
        sourcePaneId,
        paneRects,
        paneCount,
      });
      if (!preview) return null;

      if (!onDropPaneRef.current) {
        if (preview.target.kind === "canvas-edge") return null;
        if (preview.target.kind === "pane-edge") {
          const targetId = preview.target.targetPaneId;
          return {
            target: { kind: "swap", targetPaneId: targetId },
            rect: paneRects[targetId] ?? preview.rect,
            label: "Swap",
          };
        }
      }

      return preview;
    },
    []
  );

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const current = dragRef.current;
      if (!current) return;
      if (!current.active) {
        if (Math.hypot(e.clientX - current.startX, e.clientY - current.startY) < 6) {
          return;
        }
        current.active = true;
        setDraggingPaneId(current.paneId);
      }
      setDragPointer({ x: e.clientX, y: e.clientY });
      setDropPreview(computeDropPreview(e.clientX, e.clientY, current.paneId));
    };

    const finishDrag = (e: PointerEvent, commit: boolean) => {
      const current = dragRef.current;
      if (!current) return;
      dragRef.current = null;
      if (commit && current.active) {
        const preview = computeDropPreview(e.clientX, e.clientY, current.paneId);
        if (preview) {
          if (onDropPaneRef.current) {
            onDropPaneRef.current(current.paneId, preview.target);
          } else if (preview.target.kind === "swap") {
            onSwapPanesRef.current?.(current.paneId, preview.target.targetPaneId);
          }
        }
      }
      setDraggingPaneId(null);
      setDragPointer(null);
      setDropPreview(null);
    };

    const onPointerUp = (e: PointerEvent) => finishDrag(e, true);
    const onPointerCancel = (e: PointerEvent) => finishDrag(e, false);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
    };
  }, [computeDropPreview]);

  const isReordering = draggingPaneId !== null;
  const isInteracting = isReordering || activeDividerPath !== null;

  const prevInteractingRef = useRef(false);
  useEffect(() => {
    if (prevInteractingRef.current !== isInteracting) {
      prevInteractingRef.current = isInteracting;
      onLayoutInteractingChange?.(isInteracting);
    }
  }, [isInteracting, onLayoutInteractingChange]);

  const draggingPane = useMemo(
    () => (draggingPaneId ? visiblePanes.find((p) => p.id === draggingPaneId) ?? null : null),
    [draggingPaneId, visiblePanes]
  );

  const handleKeyboardReorder = (paneId: string, key: string): boolean => {
    if (visualOrderIds.length <= 1 || (!onDropPane && !onSwapPanes)) return false;
    const paneIndex = visualOrderIds.indexOf(paneId);
    if (paneIndex < 0) return false;

    let targetIdx: number | null = null;
    if (key === "ArrowLeft" || key === "ArrowUp") {
      targetIdx = paneIndex > 0 ? paneIndex - 1 : null;
    } else if (key === "ArrowRight" || key === "ArrowDown") {
      targetIdx = paneIndex < visualOrderIds.length - 1 ? paneIndex + 1 : null;
    } else if (key === "Home") {
      targetIdx = paneIndex > 0 ? 0 : null;
    }
    if (targetIdx === null) return false;

    const targetId = visualOrderIds[targetIdx];
    if (targetId && targetId !== paneId) {
      if (onDropPane) {
        onDropPane(paneId, { kind: "swap", targetPaneId: targetId });
      } else {
        onSwapPanes?.(paneId, targetId);
      }
    }
    return true;
  };

  const handleDividerKeyDown = (divider: DividerHandle, e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 100 : 50;
    const decKey = divider.axis === "col" ? "ArrowLeft" : "ArrowUp";
    const incKey = divider.axis === "col" ? "ArrowRight" : "ArrowDown";

    if (e.key === decKey) {
      e.preventDefault();
      commitDividerRatio(divider.path, divider.ratioBp - step, divider.minRatioBp, divider.maxRatioBp);
    } else if (e.key === incKey) {
      e.preventDefault();
      commitDividerRatio(divider.path, divider.ratioBp + step, divider.minRatioBp, divider.maxRatioBp);
    } else if (e.key === "Home") {
      e.preventDefault();
      commitDividerRatio(divider.path, divider.minRatioBp, divider.minRatioBp, divider.maxRatioBp);
    } else if (e.key === "End") {
      e.preventDefault();
      commitDividerRatio(divider.path, divider.maxRatioBp, divider.minRatioBp, divider.maxRatioBp);
    } else if (e.key === "Enter") {
      e.preventDefault();
      resetDividerRatio(divider.path);
    }
  };

  const isFocusMode = visiblePanes.length === 1 && workspace?.layout === "focus";
  const prevCanvasContextRef = useRef<{
    workspaceId: string | undefined;
    isFocusMode: boolean;
  }>({
    workspaceId: workspace?.id,
    isFocusMode,
  });

  useEffect(() => {
    const prev = prevCanvasContextRef.current;
    prevCanvasContextRef.current = { workspaceId: workspace?.id, isFocusMode };
    const switchedWorkspace =
      prev.workspaceId !== undefined && prev.workspaceId !== workspace?.id;
    const toggledFocus =
      prev.workspaceId === workspace?.id && prev.isFocusMode !== isFocusMode;
    if (!switchedWorkspace && !toggledFocus) {
      return;
    }
    activeDividerRef.current = null;
    dragRef.current = null;
    setActiveDividerPath(null);
    setDraggingPaneId(null);
    setDragPointer(null);
    setDropPreview(null);
  }, [workspace?.id, isFocusMode]);

  // For a pane that unmounts: whether its project is still the one shown.
  const projectRef = useRef(workspace?.id);
  projectRef.current = workspace?.id;

  // How panes that mount now come in: the last project shown says whether it is another one.
  const railIndex = workspaces.findIndex((w) => w.id === workspace?.id);
  const shownRef = useRef<{ id: string; railIndex: number } | null>(null);
  const shown = shownRef.current;
  const enter: PaneEnter | undefined = !shown
    ? undefined
    : shown.id === workspace?.id
      ? { name: "new" }
      : { name: "arrive", way: railIndex < shown.railIndex ? "-10px" : "10px" };
  useLayoutEffect(() => {
    if (workspace) shownRef.current = { id: workspace.id, railIndex };
  });

  const stageOrigin = () => {
    const el = viewportRef.current;
    const box = el?.getBoundingClientRect();
    return { x: (box?.left ?? 0) - (el?.scrollLeft ?? 0), y: (box?.top ?? 0) - (el?.scrollTop ?? 0) };
  };
  const singleDivider = solved.dividers.length === 1;

  return (
    <main
      ref={canvasRef}
      aria-label="Open sessions"
      data-layout-interacting={isInteracting ? "true" : undefined}
      className={`relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-2 ${
        isInteracting ? "select-none" : ""
      }`}
    >
      {loading ? null : waking && !workspace ? (
        <Waking name={waking} />
      ) : !workspace ? (
        workspaces.length > 0 ? (
          <Asleep workspaces={workspaces} onSelect={(id) => void onSelectWorkspace?.(id)} />
        ) : (
          <FirstStart suggestions={suggestions} onNew={onNewWorkspace} onOpenFolder={onOpenFolder} />
        )
      ) : visiblePanes.length === 0 ? (
        <EmptyProject name={workspace.name} agents={agents} onOpen={onOpenSession} />
      ) : (
        <div
          ref={viewportRef}
          data-cockpit-viewport="true"
          className={`relative min-h-0 min-w-0 flex-1 ${
            solved.compact ? "overflow-y-auto overflow-x-hidden" : "overflow-auto"
          }`}
        >
          <div
            data-testid="cockpit-stage"
            // Its own stack: the picture of a closed pane lies under the panes. Clipped: a pane on
            // its way in must not bring scrollbars, which would resize every terminal twice.
            className={`relative isolate overflow-clip ${solved.compact ? "flex min-h-full w-full flex-col gap-2" : ""}`}
            style={
              solved.compact
                ? undefined
                : { width: solved.virtualWidth, height: solved.virtualHeight }
            }
          >
            {stablePanes.map((pane) => {
              const rect = solved.paneRects[pane.id];
              const focused =
                keyboardInPanes &&
                (visiblePanes.length === 1 || workspace.focused_pane_id === pane.id);
              const isDropTarget =
                isReordering &&
                dropPreview?.target.kind === "swap" &&
                dropPreview.target.targetPaneId === pane.id;

              const paneStyle: React.CSSProperties = solved.compact
                ? {
                    order: visualIndexMap.get(pane.id) ?? 0,
                    minHeight: 220,
                    height: rect?.height,
                  }
                : {
                    position: "absolute",
                    left: rect?.x ?? 0,
                    top: rect?.y ?? 0,
                    width: rect?.width ?? viewportSize.width,
                    height: rect?.height ?? viewportSize.height,
                  };

              const paneClassName = solved.compact
                ? "min-h-[220px] w-full flex-1 transition-colors"
                : "transition-colors";

              return (
                <PaneContainer
                  key={pane.id}
                  pane={pane}
                  workspaceId={workspace.id}
                  sessions={workspace.panes}
                  focused={focused}
                  focusRequestSeq={focusRequestSeq}
                  theme={theme}
                  rootDir={workspace.root_dir ?? "."}
                  isFocusMode={isFocusMode}
                  canReorder={visiblePanes.length > 1}
                  isDragging={draggingPaneId === pane.id}
                  isDropTarget={isDropTarget}
                  disableBodyPointerEvents={isInteracting}
                  onStartDrag={(clientX, clientY) => {
                    if (visiblePanes.length <= 1) return;
                    dragRef.current = {
                      paneId: pane.id,
                      startX: clientX,
                      startY: clientY,
                      active: false,
                    };
                  }}
                  onReorderKeyDown={(key) => handleKeyboardReorder(pane.id, key)}
                  onFocus={() => onFocusPane(pane.id)}
                  onToggleFocus={onToggleFocus}
                  onClose={() => onClosePane(pane)}
                  onOpenFile={onOpenFile}
                  onUpdateUrl={
                    onUpdatePaneUrl ? (url) => onUpdatePaneUrl(pane.id, url) : undefined
                  }
                  onDirtyChange={(dirty) => onDirtyChange(pane.id, dirty)}
                  onOpenUsage={onOpenUsage}
                  className={paneClassName}
                  style={paneStyle}
                  box={solved.compact ? undefined : rect}
                  still={isInteracting || layoutSettling}
                  enter={enter}
                  projectRef={projectRef}
                />
              );
            })}

            {!solved.compact &&
              solved.dividers.map((divider) => {
                const isCol = divider.axis === "col";
                const isActive = activeDividerPath === divider.path;
                const ariaLabel = singleDivider
                  ? "Resize panes"
                  : `Resize ${isCol ? "columns" : "rows"} (${divider.path})`;
                return (
                  <div
                    key={divider.path}
                    role="separator"
                    tabIndex={0}
                    data-divider-path={divider.path}
                    aria-label={ariaLabel}
                    aria-orientation={isCol ? "vertical" : "horizontal"}
                    aria-valuenow={Math.round(divider.ratioBp / 10)}
                    aria-valuemin={Math.round(divider.minRatioBp / 10)}
                    aria-valuemax={Math.round(divider.maxRatioBp / 10)}
                    title={
                      isCol
                        ? "Drag or use Left/Right arrows to resize (Enter to reset)"
                        : "Drag or use Up/Down arrows to resize (Enter to reset)"
                    }
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.preventDefault();
                      e.stopPropagation();
                      activeDividerRef.current = {
                        path: divider.path,
                        axis: divider.axis,
                        startClientPos: isCol ? e.clientX : e.clientY,
                        startRatioBp: divider.ratioBp,
                        minRatioBp: divider.minRatioBp,
                        maxRatioBp: divider.maxRatioBp,
                        totalPx: divider.totalPx,
                      };
                      setActiveDividerPath(divider.path);
                    }}
                    onDoubleClick={() => resetDividerRatio(divider.path)}
                    onKeyDown={(e) => handleDividerKeyDown(divider, e)}
                    style={{
                      left: isCol ? divider.x - DIVIDER_HIT_OFFSET_PX : divider.x,
                      top: isCol ? divider.y : divider.y - DIVIDER_HIT_OFFSET_PX,
                      width: isCol ? DIVIDER_HIT_THICKNESS_PX : divider.length,
                      height: isCol ? divider.length : DIVIDER_HIT_THICKNESS_PX,
                    }}
                    className={`group absolute z-10 flex items-center justify-center rounded-[4px] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] focus-visible:outline-offset-[-2px] ${
                      isCol ? "cursor-col-resize" : "cursor-row-resize"
                    }`}
                  >
                    <div
                      className={`${
                        isCol ? "h-full w-[4px]" : "h-[4px] w-full"
                      } rounded-full transition-colors group-hover:bg-[var(--color-accent)] group-focus-visible:bg-[var(--color-accent)]`}
                      style={isActive ? { background: "var(--color-accent)" } : undefined}
                    />
                  </div>
                );
              })}

            {isReordering && dropPreview && createPortal(
              <div
                data-testid="drop-zone-ghost"
                className="drop-zone-ghost drop-place"
                style={{
                  left: stageOrigin().x + dropPreview.rect.x,
                  top: stageOrigin().y + dropPreview.rect.y,
                  width: dropPreview.rect.width,
                  height: dropPreview.rect.height,
                }}
              >
                {dropPreview.label}
              </div>,
              document.body
            )}
          </div>
        </div>
      )}

      {draggingPane && dragPointer && createPortal(
        <div
          role="status"
          aria-live="polite"
          data-testid="pane-drag-ghost"
          className="drag-ghost-enter drag-ghost"
          style={{
            left: Math.max(8, Math.min(dragPointer.x + 14, Math.max(8, window.innerWidth - 260))),
            top: Math.max(8, Math.min(dragPointer.y + 14, Math.max(8, window.innerHeight - 90))),
          }}
        >
          <span className="flex min-w-0 items-center gap-2 font-medium">
            <PaneKindIcon kind={draggingPane.kind} />
            <span className="truncate">{draggingPane.title}</span>
          </span>
          <small>Drop on an edge to split, in the middle to swap</small>
        </div>,
        document.body
      )}
    </main>
  );
}

/** How a pane that mounts comes in; `way` is where the rail says another project comes from. */
type PaneEnter = { name: "new" } | { name: "arrive"; way: "10px" | "-10px" };

/**
 * A pane is put in its final box at once, so a terminal is resized once; what grew is then
 * uncovered. One that unmounts while its project stays leaves a picture of its header.
 */
function usePaneMotion(
  box: PaneRect | undefined,
  quiet: boolean,
  workspaceId: string,
  projectRef: React.RefObject<string | undefined>
) {
  const ref = useRef<HTMLElement>(null);
  const lastBox = useRef<PaneRect | undefined>(undefined);
  const playing = useRef<Animation | undefined>(undefined);

  useLayoutEffect(() => {
    const from = lastBox.current;
    lastBox.current = box;
    if (from?.x === box?.x && from?.y === box?.y && from?.width === box?.width && from?.height === box?.height) {
      return;
    }
    playing.current?.cancel();
    playing.current = undefined;
    if (!from || !box || quiet || !movesNow()) return;
    const frames = paneMove(from, box);
    if (frames) {
      playing.current = ref.current?.animate?.(frames, moveTiming());
    }
  }, [box?.x, box?.y, box?.width, box?.height]);

  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el?.parentElement && projectRef.current === workspaceId) {
        leaveCopy(el, "fade", el.parentElement, "header");
      }
    };
  }, []);

  return ref;
}

function PaneContainer({
  pane,
  workspaceId,
  sessions,
  focused,
  focusRequestSeq,
  theme,
  rootDir,
  isFocusMode,
  canReorder,
  isDragging,
  isDropTarget,
  disableBodyPointerEvents,
  onStartDrag,
  onReorderKeyDown,
  onFocus,
  onToggleFocus,
  onClose,
  onOpenFile,
  onUpdateUrl,
  onDirtyChange,
  onOpenUsage,
  className = "",
  style,
  box,
  still,
  enter,
  projectRef,
}: {
  pane: DesktopPane;
  workspaceId: string;
  sessions: DesktopPane[];
  focused: boolean;
  focusRequestSeq: number;
  theme: "dark" | "light";
  rootDir: string;
  isFocusMode: boolean;
  canReorder: boolean;
  isDragging: boolean;
  isDropTarget: boolean;
  disableBodyPointerEvents: boolean;
  onStartDrag: (clientX: number, clientY: number) => void;
  onReorderKeyDown: (key: string) => boolean;
  onFocus: () => void;
  onToggleFocus: () => void;
  onClose: () => void;
  onOpenFile: (path: string) => void;
  onUpdateUrl?: (url: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  onOpenUsage: () => void;
  className?: string;
  style?: React.CSSProperties;
  /** Where it is on the stage; none in the compact stack. */
  box?: PaneRect;
  /** The layout is being changed by hand or with the window: nothing moves. */
  still: boolean;
  /** How it comes in if it mounts now. */
  enter?: PaneEnter;
  projectRef: React.RefObject<string | undefined>;
}) {
  const shortcuts = useShortcutConfig();
  const mark = useMark(pane);
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number } | null>(null);
  const focusLabel = isFocusMode ? "Show all sessions" : "Show only this session";
  const isWebpage = pane.kind.type === "webpage";
  const isEditor = pane.kind.type === "editor";
  const hasText = pane.kind.type === "terminal" || pane.kind.type === "agent";
  const size = useTextSize(pane.id);
  // A web page is a view of its own over the pane: it is never clipped, shifted or scaled.
  const sectionRef = usePaneMotion(isWebpage ? undefined : box, still, workspaceId, projectRef);
  const [entered] = useState(() => (movesNow() ? enter : undefined));
  const way = entered?.name === "arrive" && !isWebpage ? entered.way : undefined;
  const [place, setPlace] = useState<HTMLElement | null>(null);
  // The tabs of a browser have icons of their own.
  const icon = isWebpage ? <GripVertical size={14} aria-hidden="true" /> : <PaneKindIcon kind={pane.kind} />;

  return (
    <section
      ref={sectionRef}
      data-enter={entered && (isWebpage ? "fade" : entered.name)}
      // Once in, a pane that is moved must not come in again.
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.removeAttribute("data-enter");
      }}
      aria-label={pane.title}
      data-pane-id={pane.id}
      data-active={focused}
      data-dragging={isDragging || undefined}
      data-drop={isDropTarget || undefined}
      onMouseDown={onFocus}
      style={way ? ({ ...style, "--way": way } as React.CSSProperties) : style}
      className={`pane ${className}`}
    >
      <div
        data-pane-header="true"
        data-movable={canReorder || undefined}
        className="pane-header"
        onContextMenu={(e) => {
          e.preventDefault();
          setHeaderMenu({ x: e.clientX, y: e.clientY });
        }}
        onPointerDown={(e) => {
          if (!canReorder || e.button !== 0) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest("button, input, a")) return;
          onStartDrag(e.clientX, e.clientY);
        }}
      >
        {canReorder ? (
          <button
            type="button"
            aria-label={`Reorder ${pane.title}`}
            data-tip="Drag to move, or press the arrow keys"
            className="pane-grip"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              onStartDrag(e.clientX, e.clientY);
            }}
            onKeyDown={(e) => {
              if (onReorderKeyDown(e.key)) e.preventDefault();
            }}
          >
            {icon}
          </button>
        ) : (
          !isWebpage && <span className="pane-grip">{icon}</span>
        )}
        {!isWebpage && (
          <span className="min-w-0 truncate" title={(pane.kind.type === "editor" && pane.kind.file_path) || pane.title}>
            {pane.title}
          </span>
        )}
        {mark !== "running" && <StatusMark status={mark} />}
        <span ref={setPlace} className="pane-place" data-end={isEditor || undefined} />
        <span className="pane-actions">
          {hasText && (
            // A press here must not move the keyboard or the focus to this pane.
            <span
              className="pane-text"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
            >
              <IconButton
                small
                label="Smaller text"
                shortcut={shortcutLabel(shortcuts, "text-smaller")}
                disabled={size <= TEXT_MIN}
                onClick={() => changeTextSize(pane.id, -1)}
              >
                <AArrowDown size={15} aria-hidden="true" />
              </IconButton>
              <IconButton
                small
                label="Larger text"
                shortcut={shortcutLabel(shortcuts, "text-larger")}
                disabled={size >= TEXT_MAX}
                onClick={() => changeTextSize(pane.id, 1)}
              >
                <AArrowUp size={15} aria-hidden="true" />
              </IconButton>
            </span>
          )}
          <IconButton
            small
            label={focusLabel}
            shortcut={shortcutLabel(shortcuts, "focus-layout")}
            onClick={(e) => {
              e.stopPropagation();
              onToggleFocus();
            }}
          >
            {isFocusMode ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
          </IconButton>
          <IconButton
            small
            label={`Close ${pane.title}`}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
          >
            <X size={15} aria-hidden="true" />
          </IconButton>
        </span>
      </div>

      {headerMenu && (
        <ContextMenu
          label={`Actions for ${pane.title}`}
          at={headerMenu}
          onClose={() => setHeaderMenu(null)}
          items={[
            { label: focusLabel, onSelect: onToggleFocus },
            ...(hasText
              ? [
                  {
                    label: "Larger text",
                    separated: true,
                    shortcut: shortcutLabel(shortcuts, "text-larger") ?? undefined,
                    disabled: size >= TEXT_MAX,
                    onSelect: () => changeTextSize(pane.id, 1),
                  },
                  {
                    label: "Smaller text",
                    shortcut: shortcutLabel(shortcuts, "text-smaller") ?? undefined,
                    disabled: size <= TEXT_MIN,
                    onSelect: () => changeTextSize(pane.id, -1),
                  },
                  {
                    label: "Normal text size",
                    shortcut: shortcutLabel(shortcuts, "text-normal") ?? undefined,
                    disabled: size === TEXT_NORMAL,
                    onSelect: () => changeTextSize(pane.id, 0),
                  },
                ]
              : []),
            { label: "Close", separated: true, onSelect: onClose },
          ]}
        />
      )}

      <div
        className={`min-h-0 flex-1 overflow-hidden ${
          disableBodyPointerEvents ? "pointer-events-none" : ""
        }`}
      >
        <HeaderPlace.Provider value={place}>
        {(pane.kind.type === "terminal" || pane.kind.type === "agent") && (
          <TerminalPane
            paneId={pane.id}
            isAgent={pane.kind.type === "agent"}
            focused={focused}
            focusRequestSeq={focusRequestSeq}
            theme={theme}
          />
        )}
        {pane.kind.type === "files" && (
          <FileExplorerView
            paneId={pane.id}
            rootDir={pane.cwd ?? rootDir}
            focused={focused}
            focusRequestSeq={focusRequestSeq}
            onOpenFile={onOpenFile}
          />
        )}
        {pane.kind.type === "editor" && (
          <FileViewerPane
            paneId={pane.id}
            workspaceId={workspaceId}
            filePath={pane.kind.file_path}
            onOpenFile={onOpenFile}
            focused={focused}
            focusRequestSeq={focusRequestSeq}
            onDirtyChange={onDirtyChange}
          />
        )}
        {pane.kind.type === "system" && (
          <SystemView
            workspaceId={workspaceId}
            panes={sessions}
            focused={focused}
            focusRequestSeq={focusRequestSeq}
            onOpenUsage={onOpenUsage}
          />
        )}
        {pane.kind.type === "webpage" && (
          <WebpageView
            workspaceId={workspaceId}
            paneId={pane.id}
            initialUrl={pane.kind.url}
            focused={focused}
            focusRequestSeq={focusRequestSeq}
            onNavigate={onUpdateUrl}
          />
        )}
        </HeaderPlace.Provider>
      </div>
    </section>
  );
}
