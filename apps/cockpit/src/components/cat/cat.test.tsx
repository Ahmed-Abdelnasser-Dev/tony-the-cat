import catCss from "./cat.css?raw";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CATS, setCat } from "../../lib/lookSettings";
import { CatMark } from "./CatMark";
import { CatScene } from "./CatScene";
import { Tony, type Mood } from "./Tony";

const SAYS: Record<Mood, string> = {
  calm: "",
  working: ", awake",
  "needs-you": ", something needs you",
  looking: ", looking",
  asleep: ", asleep",
  done: ", pleased",
  wrong: ", something went wrong",
};
const moods = Object.keys(SAYS) as Mood[];

beforeEach(() => setCat("brown"));
afterEach(() => setCat("brown"));

it.each(CATS.flatMap((cat) => moods.map((mood) => [cat, mood] as const)))("%s, %s", (cat, mood) => {
  const { container } = render(<Tony cat={cat} mood={mood} width={76} paws />);
  const name = cat === "gray" ? "Asteroid Destroyer" : "Tony";
  expect(screen.getByRole("img", { name: name + SAYS[mood] })).toHaveAttribute("data-mood", mood);
  expect(container.innerHTML).not.toMatch(/undefined|NaN/);
  // Green eyes always mean the same thing.
  expect(container.querySelectorAll('[data-eyes="green"]')).toHaveLength(mood === "needs-you" ? 1 : 0);
});

it("is the cat chosen in Settings", () => {
  render(<Tony mood="calm" width={76} />);
  expect(screen.getByRole("img")).toHaveAttribute("data-cat", "brown");
  act(() => setCat("gray"));
  expect(screen.getByRole("img")).toHaveAttribute("data-cat", "gray");
});

it("two drawings on one page do not share clips or masks", () => {
  const { container } = render(
    <>
      <Tony mood="calm" width={76} />
      <Tony mood="calm" width={76} />
      <CatMark size={20} />
      <CatMark size={20} />
    </>
  );
  const ids = [...container.querySelectorAll("[id]")].map((el) => el.id);
  expect(ids).toHaveLength(4);
  expect(new Set(ids).size).toBe(4);
  for (const id of ids) expect(container.innerHTML).toContain(`url(#${id})`);
});

it("only the newest scene holds the cat", () => {
  const { container, rerender } = render(<CatScene mood="calm" title="What should run?" text="Pick one." />);
  expect(container.querySelector("[data-cat-scene] [data-cat]")).not.toBeNull();
  rerender(
    <>
      <CatScene mood="calm" title="What should run?" text="Pick one." />
      <CatScene mood="looking" title="Nothing found" />
    </>
  );
  expect(screen.getAllByRole("heading")).toHaveLength(2);
  const drawings = () => screen.getByRole("button", { name: "Pet Tony" }).querySelectorAll("svg.cat");
  expect(screen.getAllByRole("button")).toHaveLength(1);
  // One cat on the whole page, and he is the one in the button.
  expect(document.querySelectorAll("svg.cat")).toHaveLength(1);
  expect(drawings()).toHaveLength(1);
  expect(drawings()[0]).toHaveAttribute("aria-label", "Tony, looking");
  rerender(<CatScene mood="calm" title="What should run?" text="Pick one." />);
  expect(drawings()[0]).toHaveAttribute("aria-label", "Tony");
});

// A frame of kneading repaints the window. In the rail a paw moves about 3 px, so a few steps show the same.
it("kneads in steps in the rail", () => {
  expect(catCss).toMatch(/\.cat-live:not\(\[data-paws\]\)\[data-act="knead"\] \.cat-paw \{ animation-timing-function: steps\(3\); \}/);
});
