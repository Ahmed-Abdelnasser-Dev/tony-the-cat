import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { LayoutNode } from "../../types";
import { setListOpen } from "../../lib/lookSettings";
import { columnsOf, useSessionsList } from "./useSessionsList";

const leaf = (pane_id: string): LayoutNode => ({ type: "leaf", pane_id });
const split = (axis: "row" | "col", first: LayoutNode, second: LayoutNode): LayoutNode => ({
  type: "split", axis, ratio_bp: 500, first, second,
});
const two = split("col", leaf("a"), leaf("b"));
const width = window.innerWidth;
const resize = (to: number) => {
  window.innerWidth = to;
  act(() => void window.dispatchEvent(new Event("resize")));
};

beforeEach(() => act(() => setListOpen(true)));
afterEach(() => {
  window.innerWidth = width;
});

it("counts the panes side by side", () => {
  expect(columnsOf(null)).toBe(1);
  expect(columnsOf(split("row", leaf("a"), leaf("b")))).toBe(1);
  expect(columnsOf(split("row", two, leaf("c")))).toBe(2);
  expect(columnsOf(split("col", two, leaf("c")))).toBe(3);
});

const show = (columns = 2) =>
  renderHook(({ id, columns }) => useSessionsList(id, columns), { initialProps: { id: "ws-1", columns } });

it("hides by itself in a narrow window and comes back in a wide one", () => {
  window.innerWidth = 1380;
  const { result } = show();
  expect(result.current[0]).toBe(true);
  resize(960);
  expect(result.current[0]).toBe(false);
  resize(1380);
  expect(result.current[0]).toBe(true);
});

it("opening it by hand wins until the window is resized", () => {
  window.innerWidth = 960;
  const { result } = show();
  expect(result.current[0]).toBe(false);
  act(() => result.current[1]());
  expect(result.current[0]).toBe(true);
  resize(950);
  expect(result.current[0]).toBe(false);
});

it("stays hidden when the user hid it, in any window", () => {
  window.innerWidth = 1380;
  const { result } = show();
  act(() => result.current[1]());
  expect(result.current[0]).toBe(false);
  resize(1900);
  expect(result.current[0]).toBe(false);
});

it("does not hide when panes are added, only for another project", () => {
  window.innerWidth = 960;
  const { result, rerender } = show(1);
  expect(result.current[0]).toBe(true);
  rerender({ id: "ws-1", columns: 2 });
  expect(result.current[0]).toBe(true);
  rerender({ id: "ws-2", columns: 2 });
  expect(result.current[0]).toBe(false);
});
