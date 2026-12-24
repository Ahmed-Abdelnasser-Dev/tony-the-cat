import { useSyncExternalStore } from "react";

export type ColorProfile =
  | "tony"
  | "cinnamon"
  | "cheeseburger"
  | "yeti"
  | "mochi"
  | "biscuit"
  | "asteroid"
  | "tuxedo";

export interface ProfileSwatches {
  win: string;
  list: string;
  pane: string;
  active: string;
  sel: string;
  line: string;
  ink: string;
  soft: string;
  faint: string;
  accent: string;
}

export interface ProfileMeta {
  id: ColorProfile;
  name: string;
  dark: ProfileSwatches;
  light: ProfileSwatches;
}

export const COLOR_PROFILES: readonly ProfileMeta[] = [
  {
    id: "tony",
    name: "Tony",
    dark: {
      win: "#0c0c0c",
      list: "#131313",
      pane: "#0d0d0d",
      active: "#1c1c1c",
      sel: "#262626",
      line: "#252525",
      ink: "#eeeeee",
      soft: "#c1c1c1",
      faint: "#989898",
      accent: "#3dd190",
    },
    light: {
      win: "#e3e3e3",
      list: "#f0f0f0",
      pane: "#f6f6f6",
      active: "#ffffff",
      sel: "#dcdcdc",
      line: "#d7d7d7",
      ink: "#1b1b1b",
      soft: "#484848",
      faint: "#5f5f5f",
      accent: "#0e6c43",
    },
  },
  {
    id: "cinnamon",
    name: "Cinnamon",
    dark: {
      win: "#120e0b",
      list: "#1a1410",
      pane: "#130f0c",
      active: "#211a15",
      sel: "#2d231c",
      line: "#2d241d",
      ink: "#f3ece6",
      soft: "#cbbdb2",
      faint: "#a49488",
      accent: "#ef875b",
    },
    light: {
      win: "#e8dfd5",
      list: "#f2ebe3",
      pane: "#f8f3ed",
      active: "#fffcf8",
      sel: "#dfd3c6",
      line: "#d9ccbe",
      ink: "#221914",
      soft: "#504035",
      faint: "#685649",
      accent: "#b5461b",
    },
  },
  {
    id: "cheeseburger",
    name: "Cheese Burger",
    dark: {
      win: "#140f0a",
      list: "#1c150e",
      pane: "#15100b",
      active: "#241b12",
      sel: "#312519",
      line: "#302418",
      ink: "#f6eee4",
      soft: "#d1c1ad",
      faint: "#ab9983",
      accent: "#f58231",
    },
    light: {
      win: "#ece2d2",
      list: "#f6efe3",
      pane: "#fbf6ee",
      active: "#fffdf8",
      sel: "#e4d6c0",
      line: "#dcccb4",
      ink: "#24190e",
      soft: "#53402d",
      faint: "#6b5540",
      accent: "#c24900",
    },
  },
  {
    id: "yeti",
    name: "Yeti",
    dark: {
      win: "#0b0f14",
      list: "#111720",
      pane: "#0d1218",
      active: "#17202b",
      sel: "#202c3b",
      line: "#202c3a",
      ink: "#e8f0f8",
      soft: "#b7c7d9",
      faint: "#8da1b8",
      accent: "#5db4ff",
    },
    light: {
      win: "#dce4ed",
      list: "#eaf0f6",
      pane: "#f2f6fa",
      active: "#fbfdff",
      sel: "#cfdbe8",
      line: "#c9d6e4",
      ink: "#121c26",
      soft: "#3d4e60",
      faint: "#4a5d70",
      accent: "#125fb2",
    },
  },
  {
    id: "mochi",
    name: "Mochi",
    dark: {
      win: "#10100e",
      list: "#171714",
      pane: "#11110f",
      active: "#1f1f1b",
      sel: "#2a2a24",
      line: "#292923",
      ink: "#f2f1ea",
      soft: "#c8c6ba",
      faint: "#9f9d90",
      accent: "#49cfd0",
    },
    light: {
      win: "#e9e7dd",
      list: "#f4f2ea",
      pane: "#f9f8f2",
      active: "#fffef9",
      sel: "#dfddd0",
      line: "#dad7c8",
      ink: "#1d1d18",
      soft: "#4a493e",
      faint: "#616053",
      accent: "#0c6e70",
    },
  },
  {
    id: "biscuit",
    name: "Biscuit",
    dark: {
      win: "#130f11",
      list: "#1b1518",
      pane: "#141012",
      active: "#231c20",
      sel: "#2f262b",
      line: "#2e252a",
      ink: "#f4edf0",
      soft: "#ccbdc4",
      faint: "#a4939b",
      accent: "#e888aa",
    },
    light: {
      win: "#e9e0e1",
      list: "#f4ecec",
      pane: "#faf4f4",
      active: "#fffcfc",
      sel: "#e0d3d5",
      line: "#dbccd0",
      ink: "#22181c",
      soft: "#503f46",
      faint: "#68555d",
      accent: "#a62d5c",
    },
  },
  {
    id: "asteroid",
    name: "Asteroid Destroyer",
    dark: {
      win: "#101216",
      list: "#171a20",
      pane: "#121419",
      active: "#1e222a",
      sel: "#282d38",
      line: "#272c36",
      ink: "#eceff4",
      soft: "#bfc6d4",
      faint: "#969fb0",
      accent: "#8aa4ff",
    },
    light: {
      win: "#e1e4ea",
      list: "#edf0f5",
      pane: "#f4f6fa",
      active: "#ffffff",
      sel: "#d5dae4",
      line: "#d0d5e0",
      ink: "#171a21",
      soft: "#434957",
      faint: "#535b6a",
      accent: "#334ec2",
    },
  },
  {
    id: "tuxedo",
    name: "Tuxedo",
    dark: {
      win: "#000000",
      list: "#080808",
      pane: "#000000",
      active: "#0f0f0f",
      sel: "#1c1c1c",
      line: "#4a4a4a",
      ink: "#ffffff",
      soft: "#dcdcdc",
      faint: "#a6a6a6",
      accent: "#38e8ff",
    },
    light: {
      win: "#ebebeb",
      list: "#f5f5f5",
      pane: "#ffffff",
      active: "#ffffff",
      sel: "#dcdcdc",
      line: "#767676",
      ink: "#000000",
      soft: "#2e2e2e",
      faint: "#525252",
      accent: "#0052cc",
    },
  },
];

const STORAGE_KEY = "tony-profile";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readStored(): ColorProfile {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return COLOR_PROFILES.find((p) => p.id === raw)?.id ?? "tony";
  } catch {
    return "tony";
  }
}

let currentProfile: ColorProfile = readStored();

export function setColorProfile(next: ColorProfile): void {
  currentProfile = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Storage blocked: the change still applies until the app closes.
  }
  for (const listener of [...listeners]) listener();
}

export function useColorProfile(): ColorProfile {
  return useSyncExternalStore(subscribe, () => currentProfile);
}

export function applyColorProfile(profile: ColorProfile): void {
  if (typeof document === "undefined") return;
  if (profile === "tony") {
    delete document.documentElement.dataset.profile;
  } else {
    document.documentElement.dataset.profile = profile;
  }
}
