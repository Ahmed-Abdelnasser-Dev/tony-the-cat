import { api } from "../types";
import { OVERLAY_SELECTOR } from "./keyboardOwner";
import { detectTerminalPlatform } from "./terminalShortcuts";

/**
 * Web pages are drawn by the system above all HTML. On Linux the layers can be swapped: while
 * something must lie over a page, the interface is on top and has a hole where the page shows.
 * Elsewhere a covered page is hidden.
 */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const pagesCanGoUnder = () => detectTerminalPlatform() === "linux";

const pages = new Map<string, Box>();
let covered = false;
let under = false;
let shownPath = "";
/** Layer changes, one after the other. */
let changes: Promise<unknown> = Promise.resolve();

const right = (b: Box) => b.x + b.width;
const bottom = (b: Box) => b.y + b.height;

function common(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(right(a), right(b)) - x;
  const height = Math.min(bottom(a), bottom(b)) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** Everything of `frame` but the pages; what lies over a page inside the frame stays. */
export function holePath(frame: Box, holes: Box[], over: Box[]): string {
  const boxes = [frame, ...holes, ...holes.flatMap((h) => over.map((o) => common(h, o)).filter((b) => b !== null))];
  const lines = boxes.map(
    (b) => `M${b.x - frame.x} ${b.y - frame.y}h${b.width}v${b.height}h${-b.width}z`
  );
  return `path(evenodd, "${lines.join("")}")`;
}

function apply() {
  const frame = document.querySelector<HTMLElement>(".frame");
  if (!frame) return;
  // The hole is there whenever a page is, so swapping the layers never shows what is behind both.
  if (pages.size > 0) {
    const over = [...frame.querySelectorAll(OVERLAY_SELECTOR)].map((e) => e.getBoundingClientRect());
    const path = holePath(frame.getBoundingClientRect(), [...pages.values()], over);
    if (path !== shownPath) frame.style.clipPath = shownPath = path;
    document.documentElement.dataset.pagesUnder = "true";
  } else if (shownPath) {
    frame.style.clipPath = shownPath = "";
    delete document.documentElement.dataset.pagesUnder;
  }
  const wanted = covered && pages.size > 0;
  if (wanted === under) return;
  under = wanted;
  changes = changes.then(() => api.browserCover(wanted)).catch(() => {});
}

/** Where the page of this Pane shows, or null when it shows none. */
export function placePage(paneId: string, box: Box | null) {
  if (box) pages.set(paneId, box);
  else if (!pages.delete(paneId)) return;
  apply();
}

/** Whether something lies over the pages, or is being dragged across them. */
export function coverPages(next: boolean) {
  covered = next;
  apply();
}
