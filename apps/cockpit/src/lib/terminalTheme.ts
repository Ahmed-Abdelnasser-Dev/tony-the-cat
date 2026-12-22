import type { ITheme } from "@xterm/xterm";

type Theme = "dark" | "light";

const DARK: ITheme = {
  foreground: "#eeeeee",
  cursor: "#eeeeee",
  selectionBackground: "rgba(61, 209, 144, 0.25)",
  selectionInactiveBackground: "rgba(61, 209, 144, 0.13)",
  black: "#484848",
  red: "#f7857d",
  green: "#84d2a5",
  yellow: "#dcc07a",
  blue: "#8ab4f8",
  magenta: "#c4a7f0",
  cyan: "#7fcfd0",
  white: "#d6d6d6",
  brightBlack: "#989898",
  brightRed: "#ffa39c",
  brightGreen: "#a3e3bf",
  brightYellow: "#ecd79b",
  brightBlue: "#aecbfa",
  brightMagenta: "#dac6fa",
  brightCyan: "#a4e3e4",
  brightWhite: "#ffffff",
};

const LIGHT: ITheme = {
  foreground: "#1b1b1b",
  cursor: "#1b1b1b",
  selectionBackground: "rgba(14, 108, 67, 0.2)",
  selectionInactiveBackground: "rgba(14, 108, 67, 0.1)",
  black: "#1b1b1b",
  red: "#b02b27",
  green: "#0a693c",
  yellow: "#7a5a00",
  blue: "#1f5fbf",
  magenta: "#7a3fb0",
  cyan: "#0b6872",
  white: "#d7d7d7",
  brightBlack: "#5f5f5f",
  brightRed: "#c23a34",
  brightGreen: "#0e7a47",
  brightYellow: "#856100",
  brightBlue: "#2a68c8",
  brightMagenta: "#8b4fc2",
  brightCyan: "#0e7480",
  brightWhite: "#ffffff",
};

/** Same as `--color-pane-active` and `--color-pane` in index.css. */
const BACKGROUND = {
  dark: { active: "#1c1c1c", quiet: "#0d0d0d" },
  light: { active: "#ffffff", quiet: "#f6f6f6" },
};

/** An installed copy first: the packaged one has no line-drawing characters. */
export const TERMINAL_FONT =
  '"JetBrains Mono", "JetBrains Mono Variable", ui-monospace, SFMono-Regular, Menlo, monospace';

export function terminalTheme(theme: Theme, active = true): ITheme {
  const background = BACKGROUND[theme][active ? "active" : "quiet"];
  return { ...(theme === "light" ? LIGHT : DARK), background, cursorAccent: background };
}

/** Agents pick many colors for a dark screen, so on light ones xterm darkens those hard to read. */
export function terminalContrast(theme: Theme): number {
  return theme === "light" ? 4.5 : 1;
}
