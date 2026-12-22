import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetAllShortcuts, setBinding } from "../../lib/shortcutStore";
import type { LayoutPickerProps } from "../LayoutPicker";
import { TopBar, type TopBarProps } from "./TopBar";

const makeLayout = (over: Partial<LayoutPickerProps> = {}): LayoutPickerProps => ({
  activeLayout: "split70_30",
  activePresetId: null,
  paneCount: 3,
  onApplyLayoutPreset: vi.fn(),
  onEqualizeLayout: vi.fn(),
  onToggleFocus: vi.fn(),
  ...over,
});

function renderBar(over: Partial<TopBarProps> = {}) {
  const props: TopBarProps = {
    maximized: false,
    focused: true,
    onClose: vi.fn(),
    onMinimize: vi.fn(),
    onToggleMaximize: vi.fn(),
    onStartDragging: vi.fn(),
    listOpen: true,
    onToggleList: vi.fn(),
    onOpenSearch: vi.fn(),
    layout: makeLayout(),
    projectName: "corner-shop",
    apps: [],
    onLaunchApp: vi.fn(),
    onOpenUsage: vi.fn(),
    onOpenSettings: vi.fn(),
    ...over,
  };
  return { ...render(<TopBar {...props} />), props };
}

const bar = () => screen.getByRole("banner", { name: "Window bar" });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (el: Element, init: object) =>
  fireEvent.mouseDown(el, { button: 0, detail: 1, clientX: 100, clientY: 10, ...init });
const move = (x: number) => fireEvent.mouseMove(window, { buttons: 1, clientX: x, clientY: 10 });

afterEach(() => resetAllShortcuts());

describe("window buttons", () => {
  it("are close, maximize, minimize, on the left", () => {
    renderBar();
    const names = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"));
    expect(names.slice(0, 3)).toEqual(["Close window", "Maximize window", "Minimize window"]);
    expect(bar().querySelectorAll(".window-dot-glyph")).toHaveLength(3);
  });

  it("maximize becomes restore, and an unfocused window is marked", () => {
    renderBar({ maximized: true, focused: false });
    expect(button("Restore window")).toBeInTheDocument();
    expect(bar()).toHaveAttribute("data-focused", "false");
  });

  it("do their job without dragging or maximizing", async () => {
    const user = userEvent.setup();
    const { props } = renderBar();
    await user.click(button("Close window"));
    await user.click(button("Minimize window"));
    await user.click(button("Maximize window"));
    fireEvent.doubleClick(button("Minimize window"));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onMinimize).toHaveBeenCalledTimes(1);
    expect(props.onToggleMaximize).toHaveBeenCalledTimes(1);
    expect(props.onStartDragging).not.toHaveBeenCalled();
  });
});

describe("moving the window", () => {
  it("starts after a small move, not on the press", () => {
    const { props } = renderBar();
    expect(bar()).not.toHaveAttribute("data-tauri-drag-region");
    press(bar(), {});
    move(102);
    expect(props.onStartDragging).not.toHaveBeenCalled();
    move(106);
    move(120);
    expect(props.onStartDragging).toHaveBeenCalledTimes(1);
  });

  it("double-click maximizes once; other mouse buttons do nothing", async () => {
    const user = userEvent.setup();
    const { props } = renderBar();
    press(bar(), { button: 2 });
    press(bar(), { button: 1 });
    press(bar(), { button: 2, detail: 2 });
    expect(props.onToggleMaximize).not.toHaveBeenCalled();
    await user.dblClick(bar());
    expect(props.onToggleMaximize).toHaveBeenCalledTimes(1);
    expect(props.onStartDragging).not.toHaveBeenCalled();
  });

  it.each(["Search", "Hide the list", /^Layout/, "Settings"])("does not start on %s", (name) => {
    const { props } = renderBar();
    press(button(name), {});
    move(160);
    press(button(name), { detail: 2 });
    expect(props.onStartDragging).not.toHaveBeenCalled();
    expect(props.onToggleMaximize).not.toHaveBeenCalled();
  });
});

describe("tools", () => {
  it("open what they say", async () => {
    const user = userEvent.setup();
    const { props } = renderBar();
    await user.click(button("Search"));
    await user.click(button("Hide the list"));
    await user.click(button("Open in another app"));
    await user.click(button("Usage"));
    await user.click(button("Settings"));
    for (const call of [props.onOpenSearch, props.onToggleList, props.onOpenUsage, props.onOpenSettings]) {
      expect(call).toHaveBeenCalledTimes(1);
    }
  });

  it("say whether the list is open", () => {
    renderBar({ listOpen: false });
    expect(button("Show the list")).toHaveAttribute("aria-expanded", "false");
  });

  it("show the user's own shortcuts", () => {
    setBinding("palette", "outsideTerminal", { ctrl: true, alt: false, shift: true, meta: false, code: "KeyO", key: "O" });
    renderBar();
    expect(button("Search")).toHaveTextContent("Ctrl+Shift+O");
    expect(button("Search")).toHaveAttribute("aria-keyshortcuts", "Control+Shift+O");
    expect(button("Hide the list")).toHaveAttribute("data-tip-key");
  });

  it("cannot change the layout without a project", () => {
    renderBar({ layout: null });
    expect(button("Layout")).toBeDisabled();
  });
});

describe("layout menu", () => {
  it("names the layout in use and opens, closes and returns focus", async () => {
    const user = userEvent.setup();
    renderBar();
    const opener = button("Layout: 70 / 30");
    expect(opener).toHaveAttribute("aria-haspopup", "menu");
    await user.click(opener);
    expect(opener).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    await user.click(opener);
    await user.click(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await user.click(opener);
    await user.click(opener);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("offers every layout and both actions", async () => {
    const user = userEvent.setup();
    const layout = makeLayout();
    renderBar({ layout });
    const pick = async (name: string) => {
      await user.click(button(/^Layout/));
      await user.click(screen.getByRole("menuitem", { name }));
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    };
    await user.click(button(/^Layout/));
    expect(screen.getAllByRole("menuitem").map((i) => i.getAttribute("aria-label") ?? i.textContent)).toEqual([
      "Auto", "1 + 2", "2 + 1", "Grid", "Columns", "Rows", "70 / 30", "50 / 50",
      "Make all the same size", expect.stringMatching(/^Show only this session/),
    ]);
    expect(screen.getByRole("menuitem", { name: "70 / 30" })).toHaveAttribute("aria-current", "true");
    await user.keyboard("{Escape}");
    await pick("2 + 1");
    expect(layout.onApplyLayoutPreset).toHaveBeenCalledWith("two_plus_one");
    await pick("Make all the same size");
    expect(layout.onEqualizeLayout).toHaveBeenCalledTimes(1);
    await user.click(button(/^Layout/));
    await user.click(screen.getByRole("menuitem", { name: /Show only this session/ }));
    expect(layout.onToggleFocus).toHaveBeenCalledTimes(1);
  });

  it("the arrow keys move through the tiles like a grid", async () => {
    const user = userEvent.setup();
    renderBar();
    await user.click(button(/^Layout/));
    const item = (name: string | RegExp) => screen.getByRole("menuitem", { name });
    expect(item("Auto")).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(item("1 + 2")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(item("Rows")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(item("Make all the same size")).toHaveFocus();
    await user.keyboard("{End}{ArrowDown}");
    expect(item("Auto")).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(item(/Show only/)).toHaveFocus();
  });

  it("turns off layouts that need more sessions, and offers the way back from one", async () => {
    const user = userEvent.setup();
    renderBar({ layout: makeLayout({ paneCount: 2, activeLayout: "focus" }) });
    await user.click(button("Layout: one session"));
    expect(screen.getByRole("menuitem", { name: "Grid" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Columns" })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: /Show all sessions/ })).toBeInTheDocument();
  });
});
