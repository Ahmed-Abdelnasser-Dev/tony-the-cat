import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../types";
import { coverPages, holePath, placePage } from "./pageLayer";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
let frame: HTMLElement;

beforeEach(() => {
  vi.spyOn(api, "browserCover").mockResolvedValue(undefined);
  document.body.innerHTML = '<div class="frame"></div>';
  frame = document.querySelector<HTMLElement>(".frame")!;
  frame.getBoundingClientRect = () => new DOMRect(0, 46, 1000, 600);
});
afterEach(() => {
  coverPages(false);
  placePage("a", null);
  placePage("b", null);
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
