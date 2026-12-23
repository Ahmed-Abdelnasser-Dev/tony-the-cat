import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Module = typeof import("./lookSettings");
const load = async (): Promise<Module> => {
  vi.resetModules();
  return import("./lookSettings");
};

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

it("starts with Tony and an open list", async () => {
  const s = await load();
  expect(renderHook(() => s.useCat()).result.current).toBe("brown");
  expect(renderHook(() => s.useListOpen()).result.current).toBe(true);
});

it("remembers both choices", async () => {
  let s = await load();
  const cat = renderHook(() => s.useCat());
  act(() => s.setCat("gray"));
  expect(cat.result.current).toBe("gray");
  s.setListOpen(false);
  s = await load();
  expect(renderHook(() => s.useCat()).result.current).toBe("gray");
  expect(renderHook(() => s.useListOpen()).result.current).toBe(false);
});

it("moves and meows until told not to, and remembers", async () => {
  let s = await load();
  const animations = renderHook(() => s.useAnimations());
  const sounds = renderHook(() => s.useCatSounds());
  expect([animations.result.current, sounds.result.current]).toEqual([true, true]);
  act(() => s.setAnimations(false));
  act(() => s.setCatSounds(false));
  expect([animations.result.current, sounds.result.current]).toEqual([false, false]);
  expect([localStorage.getItem("tony-animations"), localStorage.getItem("tony-cat-sounds")]).toEqual(["off", "off"]);
  s = await load();
  expect([s.animationsOn(), s.catSoundsOn()]).toEqual([false, false]);
});

it("ignores a cat it does not know", async () => {
  localStorage.setItem("tony-cat", "toString");
  const s = await load();
  expect(renderHook(() => s.useCat()).result.current).toBe("brown");
});

it("works for this run when nothing can be stored", async () => {
  const no = () => {
    throw new Error("blocked");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(no);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(no);
  const s = await load();
  const cat = renderHook(() => s.useCat());
  act(() => s.setCat("bw"));
  expect(cat.result.current).toBe("bw");
});

it("the list fits when each column keeps 420 px", async () => {
  const { listFits } = await load();
  expect([listFits(960, 2), listFits(1380, 2), listFits(960, 1)]).toEqual([false, true, true]);
});
