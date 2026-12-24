import type { ITheme } from "@xterm/xterm";
import type { ColorProfile } from "./colorProfiles";

type Theme = "dark" | "light";

interface ProfileTerminalSpec {
  activeBg: string;
  quietBg: string;
  theme: ITheme;
}

const DARK_BASE: ITheme = {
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

const LIGHT_BASE: ITheme = {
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

/** Backgrounds match `--color-pane-active` and `--color-pane` in index.css. */
const PROFILES: Record<ColorProfile, Record<Theme, ProfileTerminalSpec>> = {
  tony: {
    dark: {
      activeBg: "#1c1c1c",
      quietBg: "#0d0d0d",
      theme: DARK_BASE,
    },
    light: {
      activeBg: "#ffffff",
      quietBg: "#f6f6f6",
      theme: LIGHT_BASE,
    },
  },
  cinnamon: {
    dark: {
      activeBg: "#211a15",
      quietBg: "#130f0c",
      theme: {
        ...DARK_BASE,
        foreground: "#f3ece6",
        cursor: "#ef875b",
        selectionBackground: "rgba(239, 135, 91, 0.26)",
        selectionInactiveBackground: "rgba(239, 135, 91, 0.14)",
        black: "#524236",
        green: "#92d29b",
        yellow: "#e6be78",
        blue: "#94b8f7",
        magenta: "#d5a6f0",
        cyan: "#7ec9c4",
        brightBlack: "#a49488",
      },
    },
    light: {
      activeBg: "#fffcf8",
      quietBg: "#f8f3ed",
      theme: {
        ...LIGHT_BASE,
        foreground: "#221914",
        cursor: "#b5461b",
        selectionBackground: "rgba(181, 70, 27, 0.2)",
        selectionInactiveBackground: "rgba(181, 70, 27, 0.1)",
        black: "#221914",
        red: "#ad2925",
        green: "#1f6b3a",
        yellow: "#845300",
        blue: "#215ab5",
        magenta: "#7c3ca8",
        cyan: "#0e686b",
        white: "#d9ccbe",
        brightBlack: "#685649",
      },
    },
  },
  cheeseburger: {
    dark: {
      activeBg: "#241b12",
      quietBg: "#15100b",
      theme: {
        ...DARK_BASE,
        foreground: "#f6eee4",
        cursor: "#f58231",
        selectionBackground: "rgba(245, 130, 49, 0.26)",
        selectionInactiveBackground: "rgba(245, 130, 49, 0.14)",
        black: "#58442f",
        red: "#f8897e",
        green: "#8fd496",
        yellow: "#ebc16e",
        blue: "#92b8fa",
        magenta: "#d8a8f2",
        cyan: "#7accc7",
        brightBlack: "#ab9983",
      },
    },
    light: {
      activeBg: "#fffdf8",
      quietBg: "#fbf6ee",
      theme: {
        ...LIGHT_BASE,
        foreground: "#24190e",
        cursor: "#c24900",
        selectionBackground: "rgba(194, 73, 0, 0.2)",
        selectionInactiveBackground: "rgba(194, 73, 0, 0.1)",
        black: "#24190e",
        red: "#ad2925",
        green: "#1e6b36",
        yellow: "#855100",
        blue: "#1f59b8",
        magenta: "#7c3ba8",
        cyan: "#0d686b",
        white: "#dcccb4",
        brightBlack: "#6b5540",
      },
    },
  },
  yeti: {
    dark: {
      activeBg: "#17202b",
      quietBg: "#0d1218",
      theme: {
        ...DARK_BASE,
        foreground: "#e8f0f8",
        cursor: "#5db4ff",
        selectionBackground: "rgba(93, 180, 255, 0.25)",
        selectionInactiveBackground: "rgba(93, 180, 255, 0.13)",
        black: "#3f536b",
        red: "#f78882",
        green: "#7fd6ab",
        yellow: "#e0c379",
        blue: "#89baff",
        magenta: "#c6a8f5",
        cyan: "#76d2de",
        brightBlack: "#8da1b8",
      },
    },
    light: {
      activeBg: "#fbfdff",
      quietBg: "#f2f6fa",
      theme: {
        ...LIGHT_BASE,
        foreground: "#121c26",
        cursor: "#125fb2",
        selectionBackground: "rgba(18, 95, 178, 0.2)",
        selectionInactiveBackground: "rgba(18, 95, 178, 0.1)",
        black: "#121c26",
        green: "#0c6a42",
        yellow: "#7c5800",
        blue: "#1a59b8",
        magenta: "#743db0",
        cyan: "#096778",
        white: "#c9d6e4",
        brightBlack: "#4a5d70",
      },
    },
  },
  mochi: {
    dark: {
      activeBg: "#1f1f1b",
      quietBg: "#11110f",
      theme: {
        ...DARK_BASE,
        foreground: "#f2f1ea",
        cursor: "#49cfd0",
        selectionBackground: "rgba(73, 207, 208, 0.25)",
        selectionInactiveBackground: "rgba(73, 207, 208, 0.13)",
        black: "#4d4d43",
        red: "#f7867e",
        green: "#87d4a2",
        yellow: "#dfc378",
        blue: "#8db6f8",
        magenta: "#c9a8f0",
        cyan: "#7ad2d4",
        brightBlack: "#9f9d90",
      },
    },
    light: {
      activeBg: "#fffef9",
      quietBg: "#f9f8f2",
      theme: {
        ...LIGHT_BASE,
        foreground: "#1d1d18",
        cursor: "#0c6e70",
        selectionBackground: "rgba(12, 110, 112, 0.2)",
        selectionInactiveBackground: "rgba(12, 110, 112, 0.1)",
        black: "#1d1d18",
        green: "#0e6a3c",
        yellow: "#7b5900",
        blue: "#1f5dbf",
        magenta: "#783eb0",
        cyan: "#0a6870",
        white: "#dad7c8",
        brightBlack: "#616053",
      },
    },
  },
  biscuit: {
    dark: {
      activeBg: "#231c20",
      quietBg: "#141012",
      theme: {
        ...DARK_BASE,
        foreground: "#f4edf0",
        cursor: "#e888aa",
        selectionBackground: "rgba(232, 136, 170, 0.25)",
        selectionInactiveBackground: "rgba(232, 136, 170, 0.13)",
        black: "#52434b",
        red: "#f78680",
        green: "#88d4a5",
        yellow: "#e2c07a",
        blue: "#93b6fa",
        magenta: "#cfa6f2",
        cyan: "#7cd0d1",
        brightBlack: "#a4939b",
      },
    },
    light: {
      activeBg: "#fffcfc",
      quietBg: "#faf4f4",
      theme: {
        ...LIGHT_BASE,
        foreground: "#22181c",
        cursor: "#a62d5c",
        selectionBackground: "rgba(166, 45, 92, 0.2)",
        selectionInactiveBackground: "rgba(166, 45, 92, 0.1)",
        black: "#22181c",
        red: "#ad2925",
        green: "#156b3d",
        yellow: "#805600",
        blue: "#215ab8",
        magenta: "#7a3ca8",
        cyan: "#0b6870",
        white: "#dbccd0",
        brightBlack: "#68555d",
      },
    },
  },
  asteroid: {
    dark: {
      activeBg: "#1e222a",
      quietBg: "#121419",
      theme: {
        ...DARK_BASE,
        foreground: "#eceff4",
        cursor: "#8aa4ff",
        selectionBackground: "rgba(138, 164, 255, 0.25)",
        selectionInactiveBackground: "rgba(138, 164, 255, 0.13)",
        black: "#495163",
        red: "#f78781",
        green: "#84d4a6",
        yellow: "#e0c27a",
        blue: "#92b8ff",
        magenta: "#c8a8f5",
        cyan: "#7cd0d6",
        brightBlack: "#969fb0",
      },
    },
    light: {
      activeBg: "#ffffff",
      quietBg: "#f4f6fa",
      theme: {
        ...LIGHT_BASE,
        foreground: "#171a21",
        cursor: "#334ec2",
        selectionBackground: "rgba(51, 78, 194, 0.2)",
        selectionInactiveBackground: "rgba(51, 78, 194, 0.1)",
        black: "#171a21",
        green: "#0c6a3e",
        yellow: "#7b5900",
        blue: "#1f5cc2",
        magenta: "#753eb0",
        cyan: "#0a6874",
        white: "#d0d5e0",
        brightBlack: "#535b6a",
      },
    },
  },
  tuxedo: {
    dark: {
      activeBg: "#0f0f0f",
      quietBg: "#000000",
      theme: {
        ...DARK_BASE,
        foreground: "#ffffff",
        cursor: "#38e8ff",
        selectionBackground: "rgba(56, 232, 255, 0.28)",
        selectionInactiveBackground: "rgba(56, 232, 255, 0.15)",
        black: "#595959",
        red: "#ff8f87",
        green: "#8ef0b5",
        yellow: "#f5d87e",
        blue: "#9ec8ff",
        magenta: "#d8b8ff",
        cyan: "#7ef0f0",
        white: "#e8e8e8",
        brightBlack: "#a6a6a6",
      },
    },
    light: {
      activeBg: "#ffffff",
      quietBg: "#ffffff",
      theme: {
        ...LIGHT_BASE,
        foreground: "#000000",
        cursor: "#0052cc",
        selectionBackground: "rgba(0, 82, 204, 0.22)",
        selectionInactiveBackground: "rgba(0, 82, 204, 0.11)",
        black: "#000000",
        red: "#a31b17",
        green: "#065c32",
        yellow: "#6e4e00",
        blue: "#0f4db3",
        magenta: "#62269e",
        cyan: "#065b66",
        white: "#dcdcdc",
        brightBlack: "#525252",
      },
    },
  },
};

/** An installed copy first: the packaged one has no line-drawing characters. */
export const TERMINAL_FONT =
  '"JetBrains Mono", "JetBrains Mono Variable", ui-monospace, SFMono-Regular, Menlo, monospace';

export function terminalTheme(
  theme: Theme,
  active = true,
  profile: ColorProfile = "tony"
): ITheme {
  const spec = PROFILES[profile][theme];
  const background = active ? spec.activeBg : spec.quietBg;
  return { ...spec.theme, background, cursorAccent: background };
}

/** Agents pick many colors for a dark screen, so on light ones xterm darkens those hard to read. */
export function terminalContrast(theme: Theme): number {
  return theme === "light" ? 4.5 : 1;
}
