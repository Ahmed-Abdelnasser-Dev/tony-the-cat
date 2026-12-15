import { solveLayout, type PaneRect } from "../layout/solver";
import { getVisualLeafOrder } from "../layout/tree";
import type { LayoutNode, ViewportSize } from "../layout/types";
import type { DesktopPane } from "../types";
import type { PaneDirection } from "./shortcuts";

export interface NavigablePane {
  id: string;
}

/** Cycles to the next or previous pane in visual leaf order with wrap-around. */
export function cyclePane(
  tree: LayoutNode | null,
  panes: ReadonlyArray<NavigablePane>,
  currentPaneId: string | null,
  delta: 1 | -1
): string | null {
  if (panes.length <= 1) return null;
  const order = getVisualLeafOrder(tree, panes as DesktopPane[]);
  if (order.length <= 1) return null;
  const currentIdx = currentPaneId ? order.indexOf(currentPaneId) : -1;
  if (currentIdx < 0) return order[0];
  const nextIdx = (currentIdx + delta + order.length) % order.length;
  return order[nextIdx];
}

function centerOf(rect: PaneRect): { x: number; y: number } {
  return {
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
  };
}

function spanOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

/**
 * Finds the visually adjacent pane in `direction` using the solved 2D layout rects.
 * Prefers panes overlapping along the perpendicular axis with the smallest edge gap.
 */
export function findAdjacentPane(
  tree: LayoutNode | null,
  panes: ReadonlyArray<NavigablePane>,
  currentPaneId: string | null,
  direction: PaneDirection,
  viewport: ViewportSize
): string | null {
  if (panes.length <= 1) return null;
  const order = getVisualLeafOrder(tree, panes as DesktopPane[]);
  if (order.length <= 1) return null;
  const solved = solveLayout(tree, order, viewport);
  const effectiveId =
    currentPaneId && solved.paneRects[currentPaneId] ? currentPaneId : order[0];
  const current = solved.paneRects[effectiveId];
  if (!current) return null;

  const curCenter = centerOf(current);
  const EPS = 1;

  interface Candidate {
    id: string;
    overlaps: boolean;
    primaryGap: number;
    perpDistance: number;
    euclidSq: number;
  }

  const candidates: Candidate[] = [];

  for (const id of order) {
    if (id === effectiveId) continue;
    const rect = solved.paneRects[id];
    if (!rect) continue;
    const candCenter = centerOf(rect);

    let inDirection = false;
    let primaryGap = 0;
    let overlaps = false;
    let perpDistance = 0;

    if (direction === "left") {
      inDirection = candCenter.x < curCenter.x - EPS && rect.x + rect.width <= current.x + EPS + 16;
      primaryGap = Math.max(0, current.x - (rect.x + rect.width));
      overlaps = spanOverlap(current.y, current.y + current.height, rect.y, rect.y + rect.height) > 0;
      perpDistance = Math.abs(candCenter.y - curCenter.y);
    } else if (direction === "right") {
      inDirection = candCenter.x > curCenter.x + EPS && rect.x >= current.x + current.width - EPS - 16;
      primaryGap = Math.max(0, rect.x - (current.x + current.width));
      overlaps = spanOverlap(current.y, current.y + current.height, rect.y, rect.y + rect.height) > 0;
      perpDistance = Math.abs(candCenter.y - curCenter.y);
    } else if (direction === "up") {
      inDirection = candCenter.y < curCenter.y - EPS && rect.y + rect.height <= current.y + EPS + 16;
      primaryGap = Math.max(0, current.y - (rect.y + rect.height));
      overlaps = spanOverlap(current.x, current.x + current.width, rect.x, rect.x + rect.width) > 0;
      perpDistance = Math.abs(candCenter.x - curCenter.x);
    } else {
      inDirection = candCenter.y > curCenter.y + EPS && rect.y >= current.y + current.height - EPS - 16;
      primaryGap = Math.max(0, rect.y - (current.y + current.height));
      overlaps = spanOverlap(current.x, current.x + current.width, rect.x, rect.x + rect.width) > 0;
      perpDistance = Math.abs(candCenter.x - curCenter.x);
    }

    if (!inDirection) continue;
    const dx = candCenter.x - curCenter.x;
    const dy = candCenter.y - curCenter.y;
    candidates.push({
      id,
      overlaps,
      primaryGap,
      perpDistance,
      euclidSq: dx * dx + dy * dy,
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (a.overlaps !== b.overlaps) return a.overlaps ? -1 : 1;
    if (Math.abs(a.primaryGap - b.primaryGap) > 2) return a.primaryGap - b.primaryGap;
    if (Math.abs(a.perpDistance - b.perpDistance) > 2) return a.perpDistance - b.perpDistance;
    return a.euclidSq - b.euclidSq;
  });

  return candidates[0].id;
}

/**
 * Reconciles the workspace MRU list against the current snapshot:
 * - Pins `activeWorkspaceId` at index 0.
 * - Drops IDs that no longer exist in `workspaces` (bounded memory, ADR 0006).
 * - Appends any newly discovered workspaces in snapshot order.
 */
export function reconcileWorkspaceMru(
  prevMru: ReadonlyArray<string>,
  workspaces: ReadonlyArray<{ id: string }>,
  activeWorkspaceId: string | null
): string[] {
  const validIds = new Set(workspaces.map((w) => w.id));
  const out: string[] = [];
  const seen = new Set<string>();

  if (activeWorkspaceId && validIds.has(activeWorkspaceId)) {
    out.push(activeWorkspaceId);
    seen.add(activeWorkspaceId);
  }
  for (const id of prevMru) {
    if (validIds.has(id) && !seen.has(id)) {
      out.push(id);
      seen.add(id);
    }
  }
  for (const ws of workspaces) {
    if (!seen.has(ws.id)) {
      out.push(ws.id);
      seen.add(ws.id);
    }
  }
  return out;
}
