import { api, type PassThrough } from "../types";
import { OVERLAY_SELECTOR, PAGE_CARD_SELECTOR } from "./keyboardOwner";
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
  /** Round corners of something lying over a page. */
  radius?: number;
}

export const pagesCanGoUnder = () => detectTerminalPlatform() === "linux";

/** A load can go on for good (one slow picture), and a reload of the interface hears none. */
const DRAWN_AFTER_MS = 2000;

const pages = new Map<string, { box: Box; tab?: string; closed?: boolean }>();
/**
 * Tabs whose page counts as drawn. Before that its widget is empty, and a hole under it shows
 * the window behind, so the hole waits unless something has to lie over the page. A page that
 * loaded, was once covered, or has had its time, keeps its hole, so it never blinks.
 */
const drawn = new Set<string>();
/** Placed tabs not yet drawn. */
const waiting = new Map<string, ReturnType<typeof setTimeout>>();
const tabKey = (paneId: string, tabId: string) => `${paneId} ${tabId}`;

function stopWaiting(key: string) {
  clearTimeout(waiting.get(key));
  waiting.delete(key);
}

function hasDrawn(key: string) {
  stopWaiting(key);
  drawn.add(key);
}

function forget(key: string) {
  stopWaiting(key);
  drawn.delete(key);
}

let covered = false;
/** What the native side was last told. */
let told = JSON.stringify([false, null]);
let shownPath = "";
/** Layer changes, one after the other. */
let changes: Promise<unknown> = Promise.resolve();

const right = (b: Box) => b.x + b.width;
const bottom = (b: Box) => b.y + b.height;

/** The part of `over` that lies over `page`. A corner cut off by the page's edge is square. */
function common(page: Box, over: Box): Box | null {
  const x = Math.max(page.x, over.x);
  const y = Math.max(page.y, over.y);
  const width = Math.min(right(page), right(over)) - x;
  const height = Math.min(bottom(page), bottom(over)) - y;
  return width > 0 && height > 0 ? { x, y, width, height, radius: over.radius } : null;
}

/** The outline of `b` from `origin`, round only where `b` still has a corner of `whole`. */
function outline(b: Box, whole: Box, origin: Box): string {
  const radius = Math.min(b.radius ?? 0, b.width / 2, b.height / 2);
  const left = b.x === whole.x;
  const top = b.y === whole.y;
  const rightKept = right(b) === right(whole);
  const bottomKept = bottom(b) === bottom(whole);
  const tl = left && top ? radius : 0;
  const tr = rightKept && top ? radius : 0;
  const br = rightKept && bottomKept ? radius : 0;
  const bl = left && bottomKept ? radius : 0;
  const x = b.x - origin.x;
  const y = b.y - origin.y;
  if (!(tl || tr || br || bl)) return `M${x} ${y}h${b.width}v${b.height}h${-b.width}z`;
  const arc = (r: number, dx: number, dy: number) => (r ? `a${r} ${r} 0 0 1 ${dx * r} ${dy * r}` : "");
  return (
    `M${x + tl} ${y}h${b.width - tl - tr}${arc(tr, 1, 1)}v${b.height - tr - br}${arc(br, -1, 1)}` +
    `h${br + bl - b.width}${arc(bl, -1, -1)}v${bl + tl - b.height}${arc(tl, 1, -1)}z`
  );
}

/** A box, or a part of the box `whole`, whose corners alone are round. */
type Part = Box & { whole?: Box };

/** What of `a` lies outside `b`. */
function without(a: Part, b: Box): Part[] {
  const cut = common(a, b);
  if (!cut) return [a];
  const whole = a.whole ?? a;
  return [
    { x: a.x, y: a.y, width: a.width, height: cut.y - a.y },
    { x: a.x, y: bottom(cut), width: a.width, height: bottom(a) - bottom(cut) },
    { x: a.x, y: cut.y, width: cut.x - a.x, height: cut.height },
    { x: right(cut), y: cut.y, width: right(a) - right(cut), height: cut.height },
  ]
    // A sliver from boxes that do not meet exactly would only show as a hairline.
    .filter((part) => part.width > 0.5 && part.height > 0.5)
    .map((part) => ({ ...part, radius: whole.radius, whole }));
}

/** Everything of `frame` but the pages; what lies over a page inside the frame stays. */
export function holePath(frame: Box, holes: Box[], over: Part[]): string {
  const lines = [frame, ...holes].map((b) => outline(b, b, frame));
  for (const hole of holes) {
    for (const o of over) {
      const part = common(hole, o);
      if (part) lines.push(outline(part, o.whole ?? o, frame));
    }
  }
  return `path(evenodd, "${lines.join("")}")`;
}

const boxOf = (e: Element): Box => {
  const { x, y, width, height } = e.getBoundingClientRect();
  return { x, y, width, height, radius: parseFloat(getComputedStyle(e).borderTopLeftRadius) || 0 };
};

function apply() {
  const frame = document.querySelector<HTMLElement>(".frame");
  if (!frame) return;
  const overlays = [...frame.querySelectorAll(OVERLAY_SELECTOR)].map(boxOf);
  // Where an overlay lies on a card it is cut out already, and a second cut would open it again.
  const cards = [...frame.querySelectorAll(PAGE_CARD_SELECTOR)].flatMap((card) =>
    overlays.reduce<Part[]>((parts, o) => parts.flatMap((part) => without(part, o)), [boxOf(card)]),
  );
  const lifted = cards.some((card) => [...pages.values()].some((p) => common(p.box, card)));
  const raised = covered || lifted;
  // Only a card does not show an undrawn tab: its hole would open on the window behind.
  if (covered) {
    for (const p of pages.values()) if (p.tab && !p.closed) hasDrawn(p.tab);
  }
  // The hole is there whenever a drawn page is, so swapping the layers never shows what is
  // behind both.
  const holes = [...pages.values()].filter((p) => covered || !p.tab || drawn.has(p.tab)).map((p) => p.box);
  if (holes.length > 0) {
    const path = holePath(frame.getBoundingClientRect(), holes, [...overlays, ...cards]);
    if (path !== shownPath) frame.style.clipPath = shownPath = path;
    document.documentElement.dataset.pagesUnder = "true";
  } else if (shownPath) {
    frame.style.clipPath = shownPath = "";
    delete document.documentElement.dataset.pagesUnder;
  }
  const wanted = raised && pages.size > 0;
  // Raised only for cards, the pages keep the pointer beside them, and the keyboard.
  const through: PassThrough | null =
    wanted && !covered
      ? { pages: holes, cards: cards.map(({ x, y, width, height }) => ({ x, y, width, height })) }
      : null;
  const next = JSON.stringify([wanted, through]);
  if (next === told) return;
  told = next;
  changes = changes
    .then(() => (through ? api.browserCover(wanted, through) : api.browserCover(wanted)))
    .catch(() => {});
}

/** Looks again at what lies over the pages. */
export function layPages() {
  apply();
}

let hearsLoads = false;
let hearsSleep = false;

/**
 * Hears which pages have loaded, and which were put to sleep. Both happen to tabs whose Pane is
 * not on screen, so each is listened to once, for as long as the app runs.
 */
function watch() {
  if (!hearsLoads) {
    hearsLoads = true;
    void api
      .onBrowserNavigated?.((p) => {
        if (p.loading) return;
        hasDrawn(tabKey(p.pane_id, p.tab_id));
        apply();
      })
      .catch(() => (hearsLoads = false));
  }
  if (!hearsSleep) {
    hearsSleep = true;
    void api.onBrowserTabSlept?.((p) => forget(tabKey(p.pane_id, p.tab_id))).catch(() => (hearsSleep = false));
  }
}

/** Where the page of this Pane shows, or null when it shows none. */
export function placePage(paneId: string, box: Box | null, tabId?: string) {
  if (tabId !== undefined) watch();
  const tab = tabId === undefined ? undefined : tabKey(paneId, tabId);
  const before = pages.get(paneId)?.tab;
  if (before && (!box || before !== tab)) stopWaiting(before);
  if (box) {
    pages.set(paneId, { box, tab });
    if (tab && !drawn.has(tab) && !waiting.has(tab)) {
      const timer = setTimeout(() => {
        hasDrawn(tab);
        apply();
      }, DRAWN_AFTER_MS);
      waiting.set(tab, timer);
    }
  } else if (!pages.delete(paneId)) return;
  apply();
}

/** A closed tab has drawn nothing, should its id be used again. */
export function forgetPage(paneId: string, tabId: string) {
  const key = tabKey(paneId, tabId);
  const page = pages.get(paneId);
  if (page?.tab === key) page.closed = true;
  forget(key);
}

/** Forgets the tabs of every pane that is not in the list. */
export function keepPages(openPaneIds: readonly string[]) {
  const open = new Set(openPaneIds);
  for (const key of [...drawn, ...waiting.keys()]) {
    if (!open.has(key.slice(0, key.lastIndexOf(" ")))) forget(key);
  }
}

/** Whether something lies over the pages, or is being dragged across them. */
export function coverPages(next: boolean) {
  covered = next;
  apply();
}
