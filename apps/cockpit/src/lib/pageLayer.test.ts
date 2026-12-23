import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../types";
import { coverPages, forgetPage, holePath, keepPages, layPages, placePage } from "./pageLayer";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
let frame: HTMLElement;
/** Listened to once, for as long as the app runs. */
let slept: Parameters<typeof api.onBrowserTabSlept>[0] | undefined;
let navigated: Parameters<typeof api.onBrowserNavigated>[0] | undefined;
const loaded = (pane_id: string, tab_id: string, loading = false) =>
  navigated!({ pane_id, tab_id, url: "http://localhost/", loading, can_go_back: false, can_go_forward: false, progress: 1 });

beforeEach(() => {
  vi.spyOn(api, "browserCover").mockResolvedValue(undefined);
  vi.spyOn(api, "onBrowserNavigated").mockImplementation(async (fn) => {
    navigated = fn;
    return () => {};
  });
  vi.spyOn(api, "onBrowserTabSlept").mockImplementation(async (fn) => {
    slept = fn;
    return () => {};
  });
  document.body.innerHTML = '<div class="frame"></div>';
  frame = document.querySelector<HTMLElement>(".frame")!;
  frame.getBoundingClientRect = () => new DOMRect(0, 46, 1000, 600);
});
afterEach(() => {
  coverPages(false);
  placePage("a", null);
  placePage("b", null);
  keepPages([]);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("cuts out the page, measured from the frame, and keeps what lies over it", () => {
  const path = holePath(box(0, 46, 1000, 600), [box(100, 146, 400, 300)], [box(300, 100, 900, 100), box(0, 0, 9, 9)]);
  expect(path).toBe('path(evenodd, "M0 0h1000v600h-1000zM100 100h400v300h-400zM300 100h200v54h-200z")');
});

it("has a hole as long as a page shows, covered or not", () => {
  placePage("a", box(100, 146, 400, 300));
  expect(frame.style.clipPath).not.toBe("");
  expect(document.documentElement.dataset.pagesUnder).toBe("true");
  placePage("a", null);
  expect(frame.style.clipPath).toBe("");
  expect(document.documentElement.dataset.pagesUnder).toBeUndefined();
});

it("swaps the layers once when something opens over the pages, and back when it closes", async () => {
  placePage("a", box(100, 146, 400, 300));
  coverPages(true);
  coverPages(true);
  placePage("b", box(600, 146, 300, 300));
  await vi.waitFor(() => expect(api.browserCover).toHaveBeenCalledTimes(1));
  expect(api.browserCover).toHaveBeenLastCalledWith(true);
  coverPages(false);
  await vi.waitFor(() => expect(api.browserCover).toHaveBeenLastCalledWith(false));
  expect(api.browserCover).toHaveBeenCalledTimes(2);
});

it("does not swap without a page, and swaps back when the last one goes", async () => {
  coverPages(true);
  expect(api.browserCover).not.toHaveBeenCalled();
  placePage("a", box(100, 146, 400, 300));
  placePage("a", null);
  await vi.waitFor(() => expect(vi.mocked(api.browserCover).mock.calls).toEqual([[true], [false]]));
});

it("what lies over a page keeps its round corners", () => {
  const path = holePath(box(0, 0, 1000, 600), [box(100, 100, 400, 300)], [{ ...box(150, 150, 200, 100), radius: 12 }]);
  expect(path.match(/a12 12 /g)).toHaveLength(4);
  expect(path).toContain("M162 150h176a12 12 0 0 1 12 12v76a12 12 0 0 1 -12 12h-176a12 12 0 0 1 -12 -12v-76a12 12 0 0 1 12 -12z");
});

it("keeps corners cut off by the page's edge square", () => {
  // Sticks out to the right of the page, so only the left corners are its own.
  const path = holePath(box(0, 0, 1000, 600), [box(100, 100, 400, 300)], [{ ...box(300, 150, 400, 100), radius: 12 }]);
  expect(path).toContain("M312 150h188v100h-188a12 12 0 0 1 -12 -12v-76a12 12 0 0 1 12 -12z");
});

it("leaves no sliver of a card beside what lies over it", () => {
  frame.innerHTML = '<div data-page-card></div><div role="menu"></div>';
  const [card, menu] = frame.children as unknown as HTMLElement[];
  card.getBoundingClientRect = () => new DOMRect(100, 146, 400, 300);
  placePage("a", box(100, 146, 400, 300));
  menu.getBoundingClientRect = () => new DOMRect(100, 146, 400, 300);
  layPages();
  const whole = frame.style.clipPath;
  menu.getBoundingClientRect = () => new DOMRect(100.4, 146.5, 399.2, 299);
  layPages();
  // The menu's own outline moved; no part of the card is added for what it leaves of it.
  expect(frame.style.clipPath.match(/z/gi)).toHaveLength(whole.match(/z/gi)!.length);
});

it("never makes a radius larger than half the box", () => {
  const path = holePath(box(0, 0, 1000, 600), [box(100, 100, 400, 300)], [{ ...box(150, 150, 200, 20), radius: 999 }]);
  expect(path.match(/a10 10 /g)).toHaveLength(4);
});

it("reads the corners of what lies over a page", () => {
  frame.innerHTML = '<div role="menu" style="border-top-left-radius: 12px"></div>';
  frame.firstElementChild!.getBoundingClientRect = () => new DOMRect(150, 200, 200, 100);
  placePage("a", box(100, 146, 400, 300));
  expect(frame.style.clipPath).toMatch(/a ?12 12 /); // jsdom respaces paths
});

// An empty page widget under a hole shows the window behind it, dark in the light theme.
it("has no hole for a page that has not loaded yet, until something covers it", () => {
  placePage("a", box(100, 146, 400, 300), "t1");
  expect(frame.style.clipPath).toBe("");
  coverPages(true);
  expect(frame.style.clipPath).not.toBe("");
  // Then it stays, or the page would blink each time a menu opens and closes.
  coverPages(false);
  expect(frame.style.clipPath).not.toBe("");
});

it("cuts the hole when the page has loaded", () => {
  vi.useFakeTimers();
  placePage("a", box(100, 146, 400, 300), "t3");
  loaded("a", "t3", true);
  expect(frame.style.clipPath).toBe("");
  loaded("a", "t3");
  expect(frame.style.clipPath).not.toBe("");
  expect(vi.getTimerCount()).toBe(0);
});

// One slow picture keeps a page loading, and a reload of the interface hears no load at all.
it("counts a page as drawn 2 s after it was first placed", () => {
  vi.useFakeTimers();
  placePage("a", box(100, 146, 400, 300), "t4");
  vi.advanceTimersByTime(1500);
  placePage("a", box(100, 146, 410, 300), "t4");
  vi.advanceTimersByTime(499);
  expect(frame.style.clipPath).toBe("");
  vi.advanceTimersByTime(1);
  expect(frame.style.clipPath).not.toBe("");
});

it("leaves no timer for a tab that stops waiting", () => {
  vi.useFakeTimers();
  const place = (tab: string) => placePage("a", box(100, 146, 400, 300), tab);
  const ends: [string, () => void][] = [
    ["closed", () => forgetPage("a", "closed")],
    ["asleep", () => slept!({ pane_id: "a", tab_id: "asleep" })],
    ["pane gone", () => keepPages([])],
    ["off screen", () => placePage("a", null)],
    ["behind another tab", () => placePage("a", box(100, 146, 400, 300))],
  ];
  for (const [tab, end] of ends) {
    place(tab);
    expect(vi.getTimerCount(), tab).toBe(1);
    end();
    expect(vi.getTimerCount(), tab).toBe(0);
  }
});

it("does not count a tab closed under a menu as drawn", () => {
  placePage("a", box(100, 146, 400, 300), "t5");
  coverPages(true);
  forgetPage("a", "t5");
  coverPages(false);
  placePage("a", null);
  placePage("a", box(100, 146, 400, 300), "t5");
  expect(frame.style.clipPath).toBe("");
});

it("listens again at the next placement when registering failed", async () => {
  vi.resetModules();
  const fresh = await import("../types");
  const layer = await import("./pageLayer");
  const loads = vi.spyOn(fresh.api, "onBrowserNavigated").mockRejectedValueOnce(new Error("no")).mockResolvedValue(() => {});
  const sleeps = vi.spyOn(fresh.api, "onBrowserTabSlept").mockResolvedValue(() => {});
  layer.placePage("a", box(100, 146, 400, 300), "t1");
  await new Promise((r) => setTimeout(r));
  layer.placePage("a", box(100, 146, 400, 300), "t1");
  layer.placePage("a", box(100, 146, 400, 300), "t1");
  expect(loads).toHaveBeenCalledTimes(2);
  expect(sleeps).toHaveBeenCalledTimes(1);
  layer.placePage("a", null);
});

// Its Pane may be in a project that is not on screen, so the app itself has to hear both.
it("hears a page load and be put to sleep while its Pane is away", () => {
  placePage("b", box(100, 146, 400, 300), "t2");
  placePage("b", null);
  loaded("b", "t2");
  placePage("b", box(100, 146, 400, 300), "t2");
  expect(frame.style.clipPath).not.toBe("");
  placePage("b", null);
  slept!({ pane_id: "b", tab_id: "t2" });
  placePage("b", box(100, 146, 400, 300), "t2");
  expect(frame.style.clipPath).toBe("");
});

// An id used again must not count as drawn before its new page has loaded.
it("forgets a closed tab, and the tabs of a pane that is gone, but not those off screen", () => {
  const shows = (pane: string, tab: string) => {
    placePage(pane, box(100, 146, 400, 300), tab);
    const hole = frame.style.clipPath !== "";
    placePage(pane, null);
    return hole;
  };
  shows("kept", "t1");
  loaded("kept", "t1");
  loaded("kept", "t2");
  loaded("gone", "t1");
  expect(shows("kept", "t1")).toBe(true);
  forgetPage("kept", "t1");
  expect(shows("kept", "t1")).toBe(false);
  keepPages(["kept"]);
  expect(shows("kept", "t2")).toBe(true);
  expect(shows("gone", "t1")).toBe(false);
});

/** A card that floats over the Panes and leaves the keyboard alone. */
function card(at: DOMRect, extra = "data-page-card") {
  const el = document.createElement("div");
  el.setAttribute(extra, "true");
  el.getBoundingClientRect = () => at;
  frame.append(el);
  return el;
}

it("lifts the interface for a card over a page, and lets the pointer through beside it", async () => {
  placePage("a", box(100, 146, 400, 300));
  const shown = card(new DOMRect(300, 400, 300, 100));
  layPages();
  await vi.waitFor(() =>
    expect(api.browserCover).toHaveBeenLastCalledWith(true, {
      pages: [box(100, 146, 400, 300)],
      cards: [box(300, 400, 300, 100)],
    }),
  );
  expect(frame.style.clipPath).toContain("M 300 354 h 200 v 46 h -200 Z");
  shown.remove();
  layPages();
  await vi.waitFor(() => expect(api.browserCover).toHaveBeenLastCalledWith(false));
});

it("stays under the pages for a card that lies over none", () => {
  placePage("a", box(100, 146, 400, 300));
  card(new DOMRect(700, 500, 200, 100));
  layPages();
  expect(api.browserCover).not.toHaveBeenCalled();
});

it("takes all input back while a dialog is open, and keeps the card's place covered once", async () => {
  placePage("a", box(100, 146, 400, 300));
  card(new DOMRect(300, 400, 300, 100));
  const dialog = card(new DOMRect(0, 46, 1000, 600), "aria-modal");
  coverPages(true);
  await vi.waitFor(() => expect(api.browserCover).toHaveBeenLastCalledWith(true));
  // Cut out twice, the card's place would be a hole in the dialog again.
  expect(frame.style.clipPath.match(/M/g)).toHaveLength(3);
  dialog.remove();
  coverPages(false);
  await vi.waitFor(() => expect(vi.mocked(api.browserCover).mock.calls.at(-1)).toHaveLength(2));
});

it("keeps the part of a card that a small overlay leaves free", async () => {
  placePage("a", box(100, 146, 400, 300));
  card(new DOMRect(300, 300, 200, 100));
  // A menu over the card's right half.
  card(new DOMRect(400, 250, 300, 200), "data-cockpit-overlay");
  coverPages(true);
  await vi.waitFor(() => expect(api.browserCover).toHaveBeenLastCalledWith(true));
  expect(frame.style.clipPath).toContain("M 300 254 h 100 v 100 h -100 Z");
});

it("leaves a tab that has not drawn its cover while only a card raises the interface", async () => {
  placePage("a", box(100, 146, 400, 300), "new-tab");
  card(new DOMRect(300, 400, 100, 40));
  layPages();
  await vi.waitFor(() =>
    expect(api.browserCover).toHaveBeenLastCalledWith(true, { pages: [], cards: [box(300, 400, 100, 40)] }),
  );
  expect(frame.style.clipPath).toBe("");
  loaded("a", "new-tab");
  await vi.waitFor(() =>
    expect(vi.mocked(api.browserCover).mock.calls.at(-1)![1]).toMatchObject({ pages: [box(100, 146, 400, 300)] }),
  );
  expect(frame.style.clipPath).not.toBe("");
});
