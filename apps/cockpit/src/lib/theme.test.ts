import { describe, expect, it } from "vitest";
import css from "../index.css?raw";
import { terminalContrast, terminalTheme } from "./terminalTheme";

/** The color variables written in one block of index.css. */
function colors(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries(
    [...block.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]])
  );
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

const SURFACES = ["window", "list", "pane", "pane-active", "selected", "pop", "input"];

describe.each([
  ["dark", ":root"],
  ["light", "html.light"],
] as const)("%s colors", (theme, selector) => {
  const c = colors(selector);

  it.each(SURFACES)("text is readable on %s", (surface) => {
    for (const text of ["ink", "soft", "faint"]) {
      expect(contrast(c[text], c[surface]), text).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("text is readable on a highlighted menu row", () => {
    for (const text of ["ink", "soft", "bad"]) {
      expect(contrast(c[text], c["pop-hover"]), text).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("buttons and marks stand out", () => {
    expect(contrast(c["on-accent"], c.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", c["bad-fill"])).toBeGreaterThanOrEqual(4.5);
    for (const surface of SURFACES) {
      expect(contrast(c.accent, c[surface]), surface).toBeGreaterThanOrEqual(3);
    }
  });

  it("terminal colors are readable on both pane surfaces", () => {
    const exempt = theme === "dark" ? ["black"] : ["white", "brightWhite"];
    const { background, cursorAccent, selectionBackground, selectionInactiveBackground, ...text } =
      terminalTheme(theme, true);
    expect([background, terminalTheme(theme, false).background]).toEqual([c["pane-active"], c.pane]);
    expect([cursorAccent, selectionBackground, selectionInactiveBackground]).not.toContain(undefined);
    for (const [name, value] of Object.entries(text)) {
      if (exempt.includes(name)) continue;
      for (const surface of ["pane", "pane-active"]) {
        expect(contrast(value as string, c[surface]), `${name} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

it("light terminals correct colors that agents pick themselves", () => {
  expect([terminalContrast("dark"), terminalContrast("light")]).toEqual([1, 4.5]);
});
