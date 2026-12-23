import { afterEach, expect, it } from "vitest";
import css from "../index.css?raw";

/** The selectors of the rules that stop movement: less motion asked, and Animations off. */
const stopping = [...css.matchAll(/([^{}]+)\{[^{}]*animation-iteration-count: 1 !important;[^{}]*\}/g)].map(
  ([, selectors]) =>
    selectors
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .trim()
      .split(/,\s*\n/)
      .filter((s) => !s.includes("::"))
);

afterEach(() => {
  document.documentElement.removeAttribute("data-still");
  document.body.replaceChildren();
});

const stopped = (html: string) => {
  document.documentElement.setAttribute("data-still", "");
  document.body.innerHTML = html;
  const el = document.body.firstElementChild!;
  return stopping.map((selectors) => selectors.some((s) => el.matches(s)));
};

it("has two such rules", () => {
  expect(stopping).toHaveLength(2);
});

it.each([
  ["the working ring", '<svg class="ui-status" data-status="working"></svg>'],
  ["a spinner", '<svg class="animate-spin"></svg>'],
  ["the loading line", '<div class="browser-progress-indeterminate"></div>'],
])("keeps %s turning", (_what, html) => {
  expect(stopped(html)).toEqual([false, false]);
});

it.each([
  ["another mark", '<svg class="ui-status" data-status="done"></svg>'],
  ["a pane", '<section class="pane"></section>'],
])("stops %s", (_what, html) => {
  expect(stopped(html)).toEqual([true, true]);
});
