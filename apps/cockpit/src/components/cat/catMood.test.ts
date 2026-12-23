import { expect, it } from "vitest";
import { blend, gazeAt } from "./catDrawing";
import { catMood } from "./catMood";
import { HEAD, INNER_EAR } from "./catPaths";

const quiet = { asks: false, news: null, failedHere: false, asleep: false, working: false } as const;

it.each([
  ["an agent asks", { asks: true }, "needs-you"],
  ["good news", { news: "good" as const }, "done"],
  ["bad news", { news: "bad" as const }, "wrong"],
  ["a note", { news: "note" as const }, "looking"],
  ["a session here failed", { failedHere: true }, "wrong"],
  ["nobody there for long", { asleep: true }, "asleep"],
  ["an agent works", { working: true }, "working"],
  ["otherwise", {}, "calm"],
])("%s", (_, now, mood) => {
  expect(catMood({ ...quiet, ...now })).toBe(mood);
});

it.each([
  ["a question beats news", { asks: true, news: "bad" as const }, "needs-you"],
  ["news beats a failure", { news: "good" as const, failedHere: true }, "done"],
  ["a failure beats sleep", { failedHere: true, asleep: true }, "wrong"],
  ["sleep beats work", { asleep: true, working: true }, "asleep"],
  ["work beats calm", { working: true }, "working"],
])("%s", (_, now, mood) => {
  expect(catMood({ ...quiet, ...now })).toBe(mood);
});

const numbers = (d: string) => d.match(/-?[\d.]+/g)!.map(Number);

it("turns one ear pose into another, number by number", () => {
  for (const paths of [HEAD, INNER_EAR]) {
    const all = [paths.up, paths.mid, paths.flat];
    expect(new Set(all.map((d) => numbers(d).length)).size).toBe(1);
    for (const from of all) {
      for (const to of all) {
        expect(numbers(blend(from, to, 0))).toEqual(numbers(from));
        expect(numbers(blend(from, to, 1))).toEqual(numbers(to));
        expect(blend(from, to, 0.35)).not.toMatch(/NaN|undefined/);
      }
    }
  }
  expect(blend("M0 10C2 -4", "M10 20C4 4", 0.5)).toBe("M5 15C3 0");
});

it("looks toward the mouse, a little", () => {
  expect(gazeAt(90, 60)).toEqual({ x: 2, y: 1 });
  expect(gazeAt(300, 120)).toEqual({ x: 4, y: 2 });
  expect(gazeAt(-300, -100)).toEqual({ x: -4, y: -1.5 });
  expect(gazeAt(0, 200)).toEqual({ x: 0, y: 2.2 });
  expect(gazeAt(330, 0)).toBeNull();
  expect(gazeAt(240, 240)).toBeNull();
});
// Each new look is a repaint of the window, so a small move of the mouse is none.
it("moves the eyes in whole steps", () => {
  expect(gazeAt(100, 40)).toEqual({ x: 2, y: 1 });
  expect(gazeAt(110, 80)).toEqual({ x: 2, y: 1 });
});

