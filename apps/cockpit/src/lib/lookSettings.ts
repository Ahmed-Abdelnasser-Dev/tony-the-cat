import { useSyncExternalStore } from "react";

/** Tony is brown, Asteroid Destroyer is gray. */
export type Cat = "brown" | "gray" | "bw";
export const CATS: readonly Cat[] = ["brown", "gray", "bw"];

/** Rail, sessions list and the gaps around the panes. */
const FRAME_WIDTH = 92 + 262 + 24;
const MIN_COLUMN_WIDTH = 420;

const listeners = new Set<() => void>();

/** Hears of every change of a setting here. */
export function onLookChange(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the change still applies until the app closes.
  }
  for (const listener of [...listeners]) listener();
}

let cat: Cat = CATS.find((c) => c === read("tony-cat")) ?? "brown";
let listOpen = read("tony-list-open") !== "off";
let animations = read("tony-animations") !== "off";
let catSounds = read("tony-cat-sounds") !== "off";

export function setCat(next: Cat) {
  cat = next;
  write("tony-cat", next);
}

export function useCat(): Cat {
  return useSyncExternalStore(onLookChange, () => cat);
}

export function setListOpen(open: boolean) {
  listOpen = open;
  write("tony-list-open", open ? "on" : "off");
}

/** Whether the user wants to see the sessions list. */
export function useListOpen(): boolean {
  return useSyncExternalStore(onLookChange, () => listOpen);
}

export function setAnimations(on: boolean) {
  animations = on;
  write("tony-animations", on ? "on" : "off");
}

export const animationsOn = () => animations;

export function useAnimations(): boolean {
  return useSyncExternalStore(onLookChange, animationsOn);
}

export function setCatSounds(on: boolean) {
  catSounds = on;
  write("tony-cat-sounds", on ? "on" : "off");
}

export const catSoundsOn = () => catSounds;

export function useCatSounds(): boolean {
  return useSyncExternalStore(onLookChange, catSoundsOn);
}

/** Whether panes stay wide enough beside the sessions list. */
export function listFits(windowWidth: number, columns: number): boolean {
  return (windowWidth - FRAME_WIDTH) / columns >= MIN_COLUMN_WIDTH;
}
