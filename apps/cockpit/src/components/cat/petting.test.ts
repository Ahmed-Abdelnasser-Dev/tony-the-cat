import { expect, it } from "vitest";
import { pet } from "./petting";

/** Clicks at these times, and what he says to each. */
function answers(...times: number[]) {
  let clicks: number[] = [];
  return times.map((now) => {
    const next = pet(clicks, now);
    clicks = next.clicks;
    return next.answer;
  });
}

it("meows at the first click, and purrs at the next within 2.5 s", () => {
  expect(answers(0, 2400, 4000)).toEqual(["Meow", "Purr…", "Purr…"]);
});

it("has had enough at the sixth within 2.5 s, and then counts again", () => {
  expect(answers(0, 400, 800, 1200, 1600, 2000, 2100)).toEqual([
    "Meow", "Purr…", "Purr…", "Purr…", "Purr…", "Enough.", "Meow",
  ]);
});

it("meows again after 2.5 s of rest", () => {
  expect(answers(0, 2500)).toEqual(["Meow", "Meow"]);
});
