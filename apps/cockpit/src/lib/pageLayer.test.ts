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
