import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  changeTextSize,
  keepTextSizes,
  textSize,
  useTextSize,
  TEXT_MAX,
  TEXT_MIN,
  TEXT_NORMAL,
  type TextStep,
} from "./textSize";

const stored = () => JSON.parse(localStorage.getItem("tony-text-size") ?? "{}") as unknown;
const times = (n: number, step: TextStep) => {
  for (let i = 0; i < n; i += 1) changeTextSize("a", step);
};

/** The store as a newly started window reads it. */
async function reopened(value: string) {
  localStorage.setItem("tony-text-size", value);
  vi.resetModules();
  return import("./textSize");
}

describe("text size", () => {
  beforeEach(() => {
    keepTextSizes([]);
    localStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts normal and steps by one", () => {
    expect([TEXT_MIN, TEXT_NORMAL, TEXT_MAX]).toEqual([8, 13, 28]);
    expect(textSize("a")).toBe(13);
    changeTextSize("a", 1);
    expect(textSize("a")).toBe(14);
    times(2, -1);
    expect(textSize("a")).toBe(12);
    expect(stored()).toEqual({ a: 12 });
  });

  it("stops at 8 and 28", () => {
    times(40, -1);
    expect(textSize("a")).toBe(8);
    times(40, 1);
    expect(textSize("a")).toBe(28);
  });

  it("goes back to normal with 0 and forgets the entry", () => {
    times(3, 1);
    changeTextSize("a", 0);
    expect(textSize("a")).toBe(13);
    expect(stored()).toEqual({});
    changeTextSize("a", 1);
    changeTextSize("a", -1);
    expect(stored()).toEqual({});
  });

  it("keeps each pane apart", () => {
    changeTextSize("a", 1);
    changeTextSize("b", -1);
    expect([textSize("a"), textSize("b")]).toEqual([14, 12]);
  });

  it("tells whoever shows the size", () => {
    const { result } = renderHook(() => useTextSize("a"));
    expect(result.current).toBe(13);
    act(() => changeTextSize("a", 1));
    expect(result.current).toBe(14);
  });

  it("is still there when the app is opened again", async () => {
    changeTextSize("a", 1);
    const again = await reopened(localStorage.getItem("tony-text-size")!);
    expect(again.textSize("a")).toBe(14);
  });

  it.each([
    "{broken",
    "null",
    "12",
    '{"a":"20"}',
    '{"a":7}',
    '{"a":29}',
    '{"a":12.5}',
  ])("counts stored %s as normal", async (value) => {
    const again = await reopened(value);
    expect(again.textSize("a")).toBe(13);
  });

  it("still changes when storage is blocked", async () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    vi.resetModules();
    const again = await import("./textSize");
    again.changeTextSize("a", 1);
    expect(again.textSize("a")).toBe(14);
  });

  it("starts a pane id used again at normal", () => {
    changeTextSize("a", 1);
    changeTextSize("b", 1);
    keepTextSizes(["b"]);
    expect(textSize("a")).toBe(13);
    expect(stored()).toEqual({ b: 14 });
    keepTextSizes([]);
    expect(textSize("b")).toBe(13);
    expect(stored()).toEqual({});
  });
});
