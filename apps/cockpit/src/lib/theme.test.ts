import { describe, expect, it } from "vitest";
import css from "../index.css?raw";
import { COLOR_PROFILES, type ColorProfile } from "./colorProfiles";
import { terminalContrast, terminalTheme } from "./terminalTheme";

/** The color variables written in one block of index.css. */
function blockColors(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, `missing CSS block for ${selector}`).toBeGreaterThanOrEqual(0);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries(
    [...block.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]])
  );
}

/** Resolved CSS variables for a (profile, theme) pair following cascade order. */
function resolvedColors(profile: ColorProfile, theme: "dark" | "light"): Record<string, string> {
  const base = blockColors(":root");
  if (theme === "dark") {
    return profile === "tony" ? base : { ...base, ...blockColors(`html[data-profile="${profile}"]`) };
  }
  const lightBase = { ...base, ...blockColors("html.light") };
  return profile === "tony"
    ? lightBase
    : { ...lightBase, ...blockColors(`html.light[data-profile="${profile}"]`) };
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

const SURFACES = ["window", "list", "pane", "pane-active", "selected", "pop", "input"] as const;
const SYNTAX = ["syn-keyword", "syn-string", "syn-number", "syn-type", "syn-comment", "syn-func"] as const;

const COMBINATIONS: readonly [ColorProfile, "dark" | "light"][] = COLOR_PROFILES.flatMap((p) => [
  [p.id, "dark"] as const,
  [p.id, "light"] as const,
]);

describe.each(COMBINATIONS)("%s (%s) colors", (profile, theme) => {
  const getColors = () => resolvedColors(profile, theme);

  it.each(SURFACES)("text is readable on %s", (surface) => {
    const c = getColors();
    for (const text of ["ink", "soft", "faint"]) {
      expect(contrast(c[text], c[surface]), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
    if (profile === "tuxedo") {
      for (const text of ["ink", "soft"]) {
        expect(contrast(c[text], c[surface]), `tuxedo ${text} on ${surface}`).toBeGreaterThanOrEqual(7.0);
      }
    }
  });

  it("syntax tokens are readable on pane surfaces", () => {
    const c = getColors();
    for (const token of SYNTAX) {
      expect(c[token], `missing --color-${token}`).toBeDefined();
      for (const surface of ["pane", "pane-active"] as const) {
        expect(contrast(c[token], c[surface]), `${token} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("text is readable on a highlighted menu row", () => {
    const c = getColors();
    for (const text of ["ink", "soft", "bad"]) {
      expect(contrast(c[text], c["pop-hover"]), text).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("buttons and marks stand out", () => {
    const c = getColors();
    expect(contrast(c["on-accent"], c.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", c["bad-fill"])).toBeGreaterThanOrEqual(4.5);
    for (const surface of SURFACES) {
      expect(contrast(c.accent, c[surface]), surface).toBeGreaterThanOrEqual(3);
    }
  });

  it("preview swatches match index.css", () => {
    const c = getColors();
    const meta = COLOR_PROFILES.find((p) => p.id === profile)!;
    expect(meta[theme]).toEqual({
      win: c.window,
      list: c.list,
      pane: c.pane,
      active: c["pane-active"],
      sel: c.selected,
      line: c.line,
      ink: c.ink,
      soft: c.soft,
      faint: c.faint,
      accent: c.accent,
    });
  });

  it("terminal colors are readable on both pane surfaces", () => {
    const c = getColors();
    const exempt = theme === "dark" ? ["black"] : ["white", "brightWhite"];
    const { background, cursorAccent, selectionBackground, selectionInactiveBackground, ...text } =
      terminalTheme(theme, true, profile);
    expect([background, terminalTheme(theme, false, profile).background]).toEqual([c["pane-active"], c.pane]);
    expect([cursorAccent, selectionBackground, selectionInactiveBackground]).not.toContain(undefined);
    for (const [name, value] of Object.entries(text)) {
      if (exempt.includes(name)) continue;
      for (const surface of ["pane", "pane-active"] as const) {
        expect(contrast(value as string, c[surface]), `${name} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

it("light terminals correct colors that agents pick themselves", () => {
  expect([terminalContrast("dark"), terminalContrast("light")]).toEqual([1, 4.5]);
});

describe("colors in the code", () => {
  const all = import.meta.glob<string>("../**/*.{ts,tsx,css}", { query: "?raw", import: "default", eager: true });
  const files = Object.entries(all).filter(([path]) => !/\.test\.|\/index\.css$/.test(path));

  it("components take every color from index.css", () => {
    // Logos have colors of their own, cats do too, and lib/colorProfiles.ts holds theme picker swatches.
    const own = files.filter(
      ([path]) => path.startsWith("../components/") && !/BrandIcons|\/cat\//.test(path)
    );
    expect(own.length).toBeGreaterThan(20);
    for (const [path, text] of own) expect(text.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi) ?? [], path).toEqual([]);
  });

  it("every color exists, and is used", () => {
    const known = new Set([...css.matchAll(/(--color-[a-z-]+):/g)].map((m) => m[1]));
    const used = new Set([css, ...files.map(([, text]) => text)].flatMap((t) => [...t.matchAll(/var\((--color-[a-z-]+)/g)].map((m) => m[1])));
    expect([...used].filter((name) => !known.has(name)), "used but missing").toEqual([]);
    expect([...known].filter((name) => !used.has(name)), "never used").toEqual([]);
  });

  it("no old names are left", () => {
    expect(css).not.toMatch(/--color-(bg|text|border|status|ws)-/);
  });
});
