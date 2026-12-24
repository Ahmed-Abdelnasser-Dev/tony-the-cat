import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatChord } from "../lib/shortcuts";
import {
  getShortcutConfig,
  isShortcutRecording,
  resetAllShortcuts,
} from "../lib/shortcutStore";
import { Settings } from "./dialogs/Settings";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn().mockResolvedValue("1.0.0") }));

const bindings = (id: "palette" | "sidebar" | "usage" | "workspace-jump") => {
  const { everywhere, outsideTerminal } = getShortcutConfig().bindings[id];
  return [everywhere && formatChord(everywhere), outsideTerminal && formatChord(outsideTerminal)];
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (init: KeyboardEventInit) => fireEvent.keyDown(document.activeElement!, init);
const CTRL_ALT_P = { key: "p", code: "KeyP", ctrlKey: true, altKey: true };
const CTRL_B = { key: "b", code: "KeyB", ctrlKey: true };

describe("ShortcutSettings", () => {
  const onClose = vi.fn();
  let unmount: () => void;

  beforeEach(() => {
    resetAllShortcuts();
    onClose.mockClear();
    ({ unmount } = render(
      <Settings open theme="dark" onTheme={vi.fn()} onClose={onClose} />
    ));
    fireEvent.click(screen.getByRole("tab", { name: "Shortcuts" }));
  });
  afterEach(() => act(() => resetAllShortcuts()));

  it("records a new key and fires nothing meanwhile", () => {
    fireEvent.click(button("Search: Ctrl+Shift+P"));
    expect(isShortcutRecording()).toBe(true);
    expect(getShortcutConfig().enabled).toBe(false);
    press({ key: "Control", code: "ControlLeft", ctrlKey: true });
    expect(isShortcutRecording()).toBe(true);
    expect(press(CTRL_ALT_P)).toBe(false);
    expect(isShortcutRecording()).toBe(false);
    expect(bindings("palette")).toEqual(["Ctrl+Alt+P", "Ctrl+K"]);
    expect(button("Search: Ctrl+Alt+P")).toBeInTheDocument();
  });

  it("cancels with Esc and keeps Settings open", () => {
    fireEvent.click(button("Search: Ctrl+Shift+P"));
    press({ key: "Tab", code: "Tab" });
    press({ key: "Escape", code: "Escape" });
    expect(isShortcutRecording()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(bindings("palette")).toEqual(["Ctrl+Shift+P", "Ctrl+K"]);
    press({ key: "Escape", code: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stops recording when the focus moves elsewhere or Settings closes", () => {
    fireEvent.click(button("Search: Ctrl+Shift+P"));
    act(() => button("Close").focus());
    expect(isShortcutRecording()).toBe(false);
    fireEvent.click(button("Search: Ctrl+Shift+P"));
    unmount();
    expect(isShortcutRecording()).toBe(false);
  });

  it("turns one shortcut off, resets it, and resets all", () => {
    fireEvent.click(button("Turn off Show or hide the list"));
    expect(bindings("sidebar")).toEqual([null, null]);
    expect(button("Show or hide the list: Off")).toHaveTextContent("Off");
    fireEvent.click(button("Reset Show or hide the list"));
    expect(bindings("sidebar")).toEqual(["Ctrl+Shift+B", "Ctrl+B"]);
    expect(screen.queryByRole("button", { name: "Reset Show or hide the list" })).toBeNull();

    fireEvent.click(button("Turn off Usage"));
    fireEvent.click(button("Turn off Search"));
    fireEvent.click(button("Reset all"));
    expect(bindings("usage")).toEqual(["Ctrl+Alt+R", null]);
    expect(bindings("palette")).toEqual(["Ctrl+Shift+P", "Ctrl+K"]);
  });

  it("offers to move a key that another action uses", () => {
    fireEvent.click(button("Usage: Ctrl+Alt+R"));
    press(CTRL_B);
    expect(screen.getByText("Already used by Show or hide the list.")).toBeInTheDocument();
    expect(bindings("usage")).toEqual(["Ctrl+Alt+R", null]);
    fireEvent.click(button("Cancel"));
    expect(bindings("sidebar")).toEqual(["Ctrl+Shift+B", "Ctrl+B"]);

    fireEvent.click(button("Usage: Ctrl+Alt+R"));
    press(CTRL_B);
    fireEvent.click(button("Move it here"));
    expect(bindings("usage")).toEqual(["Ctrl+B", null]);
    expect(bindings("sidebar")).toEqual(["Ctrl+Shift+B", null]);
    expect(screen.queryByText(/Already used by/)).toBeNull();
  });

  it("asks before a reset takes a key back", () => {
    fireEvent.click(button("Usage: Ctrl+Alt+R"));
    press(CTRL_B);
    fireEvent.click(button("Move it here"));
    fireEvent.click(button("Reset Show or hide the list"));
    expect(screen.getByText("Already used by Usage.")).toBeInTheDocument();
    expect(bindings("sidebar")).toEqual(["Ctrl+Shift+B", null]);
    fireEvent.click(button("Move it here"));
    expect(bindings("sidebar")).toEqual(["Ctrl+Shift+B", "Ctrl+B"]);
    expect(bindings("usage")).toEqual([null, null]);
  });

  it("explains a refused key and keeps recording", () => {
    fireEvent.click(button("Usage: Ctrl+Alt+R"));
    press({ key: "k", code: "KeyK" });
    expect(screen.getByText("Add Ctrl, Alt or Meta.")).toBeInTheDocument();
    press({ key: "c", code: "KeyC", ctrlKey: true });
    expect(screen.getByText("The terminal uses this key.")).toBeInTheDocument();
    expect(isShortcutRecording()).toBe(true);
    press({ key: "F8", code: "F8" });
    expect(bindings("usage")).toEqual(["F8", null]);
    expect(screen.queryByText("The terminal uses this key.")).toBeNull();
  });

  it("warns when an everywhere key is taken from the agents", () => {
    const note = "Agents will no longer receive this key.";
    expect(screen.queryByText(note)).toBeNull();
    fireEvent.click(button("Usage: Ctrl+Alt+R"));
    press({ key: "g", code: "KeyG", ctrlKey: true });
    expect(bindings("usage")).toEqual(["Ctrl+G", null]);
    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it("changes only the modifiers of a group", () => {
    fireEvent.click(button("Go to a project by number: Ctrl+Alt+1-9"));
    press({ key: "A", code: "KeyA", ctrlKey: true, altKey: true });
    expect(screen.getByText("Hold the modifiers and press a number.")).toBeInTheDocument();
    press({ key: "$", code: "Digit4", ctrlKey: true, shiftKey: true });
    expect(bindings("workspace-jump")).toEqual(["Ctrl+Shift+1-9", null]);
  });

  it("switches everything off and on without losing changes", () => {
    fireEvent.click(button("Search: Ctrl+Shift+P"));
    press(CTRL_ALT_P);
    const main = screen.getByRole("switch", { name: "Keyboard shortcuts" });
    expect(main).toHaveAttribute("aria-checked", "true");
    fireEvent.click(main);
    expect(main).toHaveAttribute("aria-checked", "false");
    expect(getShortcutConfig().enabled).toBe(false);
    expect(button("Search: Ctrl+Alt+P")).toBeDisabled();
    fireEvent.click(main);
    expect(getShortcutConfig().enabled).toBe(true);
    expect(bindings("palette")).toEqual(["Ctrl+Alt+P", "Ctrl+K"]);
  });

  it("lists every shortcut and marks the keys agents receive", () => {
    const list = screen.getByRole("list", { name: "Keyboard shortcuts" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(13);
    expect(button("Search outside terminals: Ctrl+K")).toHaveTextContent("Ctrl+K*");
    expect(
      screen.getByText("* Goes to the agent when a terminal or agent is focused")
    ).toBeInTheDocument();
  });
});

describe("ShortcutSettings text size keys", () => {
  it("names the three and lets them be changed", () => {
    resetAllShortcuts();
    render(<Settings open theme="dark" onTheme={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Shortcuts" }));
    expect(button("Larger text: Ctrl++")).toBeEnabled();
    expect(button("Smaller text: Ctrl+-")).toBeEnabled();
    expect(button("Normal text size: Ctrl+0")).toBeEnabled();
  });
});
