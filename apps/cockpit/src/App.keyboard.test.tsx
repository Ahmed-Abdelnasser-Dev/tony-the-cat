import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { resetAllShortcuts, setBinding } from "./lib/shortcutStore";
import { keepTextSizes, textSize } from "./lib/textSize";
import { api, type BootstrapSnapshot, type DesktopPane } from "./types";

const events = vi.hoisted(() => new Map<string, Set<(ev: { payload: unknown }) => void>>());

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, fn: (ev: { payload: unknown }) => void) => {
    if (!events.has(name)) events.set(name, new Set());
    events.get(name)!.add(fn);
    return () => events.get(name)?.delete(fn);
  }),
}));

// xterm needs a real layout engine; only its focusable textarea matters here.
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    options = {};
    modes = {};
    buffer = { active: { viewportY: 0, baseY: 0 } };
    scrollToBottom() {}
    parser = { registerOscHandler: () => ({ dispose() {} }) };
    textarea = document.createElement("textarea");
    open(el: HTMLElement) {
      el.append(this.textarea);
    }
    loadAddon() {}
    focus() {
      this.textarea.focus();
    }
    blur() {
      this.textarea.blur();
    }
    write() {}
    attachCustomKeyEventHandler() {}
    onData() {
      return { dispose() {} };
    }
    getSelection() {
      return "";
    }
    dispose() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));

vi.mock("./types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./types")>();
  const calls = Object.fromEntries(
    Object.keys(mod.api)
      .filter((name) => !name.startsWith("on"))
      .map((name) => [name, vi.fn().mockResolvedValue(undefined)])
  );
  return { ...mod, api: { ...mod.api, ...calls } };
});

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

const terminal = (id: string): DesktopPane => ({
  id,
  title: `Shell ${id}`,
  kind: { type: "terminal", shell_id: null },
  cwd: "/tmp/ws",
  running: true,
});
const webpage: DesktopPane = {
  ...terminal("web"),
  title: "Webpage",
  kind: { type: "webpage", url: "http://localhost:5173" },
};

function snapshot(panes: DesktopPane[], focused = panes[0].id): BootstrapSnapshot {
  const ws = {
    id: "ws-1",
    name: "alpha",
    root_dir: "/tmp/ws",
    git_branch: "main",
    layout: "split50_50" as const,
    focused_pane_id: focused,
    panes,
  };
  return {
    workspaces: [
      ws,
      { ...ws, id: "ws-2", name: "beta", panes: [terminal("b1")], focused_pane_id: "b1" },
    ],
    active_workspace_id: "ws-1",
    available_shells: [],
    suggested_folders: [],
    integrations: [],
  };
}

const pane = (id: string) => document.querySelector<HTMLElement>(`[data-pane-id="${id}"]`)!;
const input = (id: string) => pane(id).querySelector("textarea")!;
const highlighted = (id: string) => pane(id).dataset.active === "true";
const palette = () => screen.queryByRole("dialog", { name: "Search" });
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 5))));
const emit = (name: string, payload: unknown) =>
  act(async () => events.get(name)?.forEach((fn) => fn({ payload })));

async function start(panes: DesktopPane[], focused?: string) {
  const snap = snapshot(panes, focused);
  vi.mocked(api.getBootstrapState).mockResolvedValue(snap);
  vi.mocked(api.focusPane).mockImplementation(async (_ws, id) => snapshot(panes, id));
  vi.mocked(api.switchWorkspace).mockImplementation(async (id) => ({
    ...snap,
    active_workspace_id: id,
  }));
  render(<App />);
  await screen.findByLabelText(panes[0].title);
  await settle();
  return userEvent.setup();
}

describe("App keyboard owner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    events.clear();
    resetAllShortcuts();
    vi.mocked(api.browserGetState).mockResolvedValue({ panes: {}, history_by_workspace: {} });
    vi.mocked(api.ensurePtyStarted).mockResolvedValue(undefined as never);
  });

  const outside: Array<[string, () => Element]> = [
    ["top bar", () => document.querySelector("header")!],
    ["projects", () => document.querySelector("nav")!],
    ["sessions list", () => document.querySelector(".session-list")!],
    ["gap around the Panes", () => document.querySelector("[data-cockpit-viewport]")!],
  ];

  it.each(outside.flatMap(([name, find]) => [
    [name, 2, find] as const,
    [name, 1, find] as const,
  ]))("clicking the %s with %i Pane(s) gives the Cockpit the keyboard", async (_name, count, find) => {
    const user = await start([terminal("t1"), terminal("t2")].slice(0, count));
    expect(input("t1")).toHaveFocus();
    expect(highlighted("t1")).toBe(true);

    await user.pointer({ keys: "[MouseLeft]", target: find() });
    await settle();
    expect(input("t1")).not.toHaveFocus();
    expect(highlighted("t1")).toBe(false);
    expect(api.focusCockpit).toHaveBeenCalled();

    fireEvent.keyDown(document.activeElement!, { key: "k", code: "KeyK", ctrlKey: true });
    expect(palette()).toBeInTheDocument();
  });

  async function cockpitOwner(panes = [terminal("t1"), terminal("t2")]) {
    const user = await start(panes);
    await user.pointer({ keys: "[MouseLeft]", target: document.querySelector("nav")! });
    await settle();
    expect(input("t1")).not.toHaveFocus();
    return user;
  }

  it("keeps the owner while a divider or a menu is used", async () => {
    const user = await start([terminal("t1"), terminal("t2")]);
    fireEvent.mouseDown(screen.getByRole("separator", { name: "Resize panes" }));
    await settle();
    expect(highlighted("t1")).toBe(true);
    expect(input("t1")).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "New session" }));
    vi.mocked(api.focusCockpit).mockClear();
    fireEvent.mouseDown(screen.getAllByRole("menuitem")[0]);
    expect(api.focusCockpit).not.toHaveBeenCalled();
  });

  it("keeps the caret in a text field outside the Panes", async () => {
    const user = await start([terminal("t1")]);
    const field = document.createElement("input");
    document.querySelector("nav")!.append(field);
    await user.click(field);
    await settle();
    expect(field).toHaveFocus();
    expect(highlighted("t1")).toBe(false);
  });

  it("clicking a Pane body or header gives its terminal the keyboard", async () => {
    const user = await cockpitOwner();
    await user.click(screen.getAllByText("Shell t1").find((el) => pane("t1").contains(el))!);
    await settle();
    expect(input("t1")).toHaveFocus();
    // Again with the terminal already the owner: the click itself takes DOM focus away.
    await user.click(screen.getAllByText("Shell t1").find((el) => pane("t1").contains(el))!);
    await settle();
    expect(input("t1")).toHaveFocus();

    await user.pointer({ keys: "[MouseLeft]", target: pane("t2").querySelector("[data-terminal-pane]")! });
    await settle();
    expect(input("t2")).toHaveFocus();
  });

  it("Esc returns to the Pane, but only closes an open menu or dialog", async () => {
    const user = await cockpitOwner();
    await user.keyboard("{Escape}");
    expect(input("t1")).toHaveFocus();

    await user.pointer({ keys: "[MouseLeft]", target: document.querySelector("nav")! });
    await settle();
    await user.click(screen.getByRole("button", { name: "New session" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(input("t1")).not.toHaveFocus();
    expect(highlighted("t1")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(highlighted("t1")).toBe(false);
  });

  it("background updates leave the Cockpit as owner", async () => {
    const user = await start([terminal("t1"), terminal("t2")]);
    let reply!: (snap: BootstrapSnapshot) => void;
    vi.mocked(api.focusPane).mockReturnValueOnce(new Promise((r) => (reply = r)));
    fireEvent.keyDown(window, { key: "]", code: "BracketRight", ctrlKey: true, altKey: true });
    await settle();
    expect(input("t2")).toHaveFocus();

    await user.pointer({ keys: "[MouseLeft]", target: document.querySelector("nav")! });
    await settle();
    await emit("pty-output", { pane_id: "t2", data_b64: btoa("hello") });
    await act(async () => reply(snapshot([terminal("t1"), terminal("t2")], "t2")));
    expect(input("t2")).not.toHaveFocus();
    expect(highlighted("t2")).toBe(false);
  });

  it("choosing, opening or switching gives that Pane the keyboard", async () => {
    const user = await cockpitOwner();
    const toCockpit = async () => {
      await user.pointer({ keys: "[MouseLeft]", target: document.querySelector("nav")! });
      await settle();
    };

    fireEvent.keyDown(window, { key: "]", code: "BracketRight", ctrlKey: true, altKey: true });
    await settle();
    expect(input("t2")).toHaveFocus();

    await toCockpit();
    const row = screen.getAllByText("Shell t1").find((el) => el.closest(".session-list"))!;
    await user.click(row);
    await settle();
    expect(input("t1")).toHaveFocus();

    // Opened from t1, whose focus the closing palette would otherwise restore.
    await user.click(screen.getByRole("button", { name: "Search" }));
    await user.click(screen.getByRole("option", { name: /Next session/ }));
    await settle();
    expect(input("t2")).toHaveFocus();

    await toCockpit();
    const three = [terminal("t1"), terminal("t2"), terminal("t3")];
    vi.mocked(api.openPane).mockResolvedValueOnce({
      created: true,
      pane_id: "t3",
      snapshot: snapshot(three, "t3"),
    });
    fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true });
    await user.click(screen.getByRole("option", { name: /New terminal/ }));
    await settle();
    expect(input("t3")).toHaveFocus();

    await toCockpit();
    fireEvent.keyDown(window, { key: "2", code: "Digit2", ctrlKey: true, altKey: true });
    await settle();
    expect(input("b1")).toHaveFocus();
  });

  it("closing Settings opened from the sidebar leaves the Cockpit as owner", async () => {
    const user = await start([terminal("t1")]);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await settle();
    await user.click(screen.getByRole("button", { name: "Close" }));
    await settle();
    expect(input("t1")).not.toHaveFocus();
    expect(highlighted("t1")).toBe(false);
  });

  it("does not press a clicked top bar button again on Space", async () => {
    const user = await start([terminal("t1")]);
    const toggle = screen.getByRole("button", { name: "Hide the list" });
    await user.click(toggle);
    await settle();
    expect(toggle).not.toHaveFocus();

    toggle.focus();
    await user.keyboard("{Enter}");
    await settle();
    expect(toggle).toHaveFocus();
  });

  it("follows a web page that takes the keyboard, and returns to it after the palette", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400,
      toJSON: () => ({}),
    });
    try {
      await start([terminal("t1"), webpage]);
      expect(input("t1")).toHaveFocus();
      await emit("browser-focused", { pane_id: "web", tab_id: "any" });
      expect(api.focusPane).toHaveBeenCalledWith("ws-1", "web");
      expect(highlighted("web")).toBe(true);
      expect(input("t1")).not.toHaveFocus();
      expect(document.body).toHaveFocus();
      expect(api.browserFocus).not.toHaveBeenCalled();

      const key = {
        event_type: "keydown",
        key: "k",
        code: "KeyK",
        ctrl_key: true,
        shift_key: false,
        alt_key: false,
        meta_key: false,
      };
      await emit("browser-shortcut", key);
      expect(palette()).toBeInTheDocument();
      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() =>
        expect(api.browserFocus).toHaveBeenCalledWith("web", expect.any(String))
      );
    } finally {
      vi.restoreAllMocks();
    }
  });

  describe("after a shortcut pressed in a web page", () => {
    const forward = (event_type: string, over: Record<string, unknown>) =>
      emit("browser-shortcut", {
        event_type,
        key: "b",
        code: "KeyB",
        ctrl_key: true,
        shift_key: false,
        alt_key: false,
        meta_key: false,
        ...over,
      });
    const release = { key: "Control", code: "ControlLeft" };
    const startOnPage = async () => {
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
        x: 0, y: 0, left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400,
        toJSON: () => ({}),
      });
      await start([webpage]);
      await emit("browser-focused", { pane_id: "web", tab_id: "any" });
      vi.mocked(api.browserFocus).mockClear();
    };
    afterEach(() => {
      vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockRestore();
    });

    it.each([
      ["the window", () => act(async () => void fireEvent.keyUp(window, release))],
      [
        "the window on GTK, which still reports the released key as held",
        () => act(async () => void fireEvent.keyUp(window, { ...release, ctrlKey: true })),
      ],
      ["the page", () => forward("keyup", { ...release, ctrl_key: false })],
    ])("gives the page the keyboard back on a release seen by %s", async (_name, let_go) => {
      await startOnPage();
      await forward("keydown", {});
      expect(api.browserFocus).not.toHaveBeenCalled();
      await let_go();
      await settle();
      expect(api.browserFocus).toHaveBeenCalledTimes(1);
    });

    it("waits until every modifier is up", async () => {
      await startOnPage();
      await forward("keydown", { key: "f", code: "KeyF", alt_key: true });
      const alt = { key: "Alt", code: "AltLeft", altKey: true, ctrlKey: true };
      await act(async () => void fireEvent.keyUp(window, alt));
      expect(api.browserFocus).not.toHaveBeenCalled();
      await act(async () => void fireEvent.keyUp(window, { ...release, ctrlKey: true }));
      await waitFor(() => expect(api.browserFocus).toHaveBeenCalledTimes(1));
    });

    it("gives it back after a key without modifiers", async () => {
      setBinding("sidebar", "everywhere", {
        ctrl: false, alt: false, shift: false, meta: false, code: "F8", key: "F8",
      });
      await startOnPage();
      await forward("keydown", { key: "F8", code: "F8", ctrl_key: false });
      await waitFor(() => expect(api.browserFocus).toHaveBeenCalledTimes(1));
    });

    it("a shortcut from a web page is instant too", async () => {
      await startOnPage();
      document.documentElement.removeAttribute("data-by-key");
      // A chord that opens and toggles nothing, so nothing is left behind.
      await forward("keydown", { key: "q", code: "KeyQ" });
      expect(document.documentElement).toHaveAttribute("data-by-key");
      document.documentElement.removeAttribute("data-by-key");
    });

    it("leaves it with a dialog that the shortcut opened", async () => {
      await startOnPage();
      await forward("keydown", { key: "k", code: "KeyK" });
      await act(async () => void fireEvent.keyUp(window, release));
      await settle();
      expect(palette()).toBeInTheDocument();
      expect(api.browserFocus).not.toHaveBeenCalled();
    });
  });
});

it("a later change does not wake a sleeping Pane's running mark", async () => {
  vi.mocked(api.browserGetState).mockResolvedValue({ panes: {}, history_by_workspace: {} });
  await start([terminal("t1"), terminal("t2")]);
  const running = () => screen.queryAllByText("Running").length;
  const before = running();
  await emit("pane-slept", { pane_id: "t2" });
  expect(running()).toBe(before - 1);
  fireEvent.contextMenu(document.querySelector('[data-workspace-id="ws-1"] button')!);
  fireEvent.click(screen.getByRole("menuitem", { name: /Move down/ }));
  await settle();
  expect(running()).toBe(before - 1);
  await emit("pane-started", { pane_id: "t2" });
  expect(running()).toBe(before);
});

describe("text size keys", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    events.clear();
    resetAllShortcuts();
    keepTextSizes([]);
    vi.mocked(api.listDirEntries).mockResolvedValue([]);
    vi.mocked(api.browserGetState).mockResolvedValue({ panes: {}, history_by_workspace: {} });
    vi.mocked(api.ensurePtyStarted).mockResolvedValue(undefined as never);
  });

  const larger = { key: "=", code: "Equal", ctrlKey: true };
  const smaller = { key: "-", code: "Minus", ctrlKey: true };
  const normal = { key: "0", code: "Digit0", ctrlKey: true };
  /** False when Tony took the key. */
  const press = (init: KeyboardEventInit) => fireEvent.keyDown(document.activeElement!, init);
  const agent: DesktopPane = { ...terminal("a1"), kind: { type: "agent", agent: "claude" } };

  it.each([
    ["terminal", terminal("t1")],
    ["agent", agent],
  ])("change the focused %s, also with the keyboard on the project rail", async (_name, first) => {
    const user = await start([first, terminal("t2")]);
    expect(input(first.id)).toHaveFocus();
    expect(press(larger)).toBe(false);
    expect(textSize(first.id)).toBe(14);
    press(smaller);
    press(smaller);
    expect(textSize(first.id)).toBe(12);
    press(normal);
    expect(textSize(first.id)).toBe(13);

    await user.pointer({ keys: "[MouseLeft]", target: document.querySelector("nav")! });
    await settle();
    expect(input(first.id)).not.toHaveFocus();
    expect(press(larger)).toBe(false);
    expect(textSize(first.id)).toBe(14);
    expect(textSize("t2")).toBe(13);
  });

  it("repeat while the key is held", async () => {
    await start([terminal("t1")]);
    press(larger);
    press({ ...larger, repeat: true });
    press({ ...larger, repeat: true });
    expect(textSize("t1")).toBe(16);
  });

  const files: DesktopPane = { ...terminal("f1"), title: "Files", kind: { type: "files" } };
  const system: DesktopPane = { ...terminal("s1"), title: "System", kind: { type: "system" } };

  it.each([
    ["web page", webpage],
    ["files pane", files],
    ["system pane", system],
  ])("are left alone with a %s focused", async (_name, other) => {
    await start([other, terminal("t1")]);
    for (const key of [larger, smaller, normal]) expect(press(key)).toBe(true);
    expect(textSize(other.id)).toBe(13);
    expect(textSize("t1")).toBe(13);
  });

  it("are left alone while the cursor is in a text field", async () => {
    const user = await start([terminal("t1")]);
    const field = document.createElement("input");
    document.querySelector("nav")!.append(field);
    await user.click(field);
    await settle();
    expect(field).toHaveFocus();
    expect(press(larger)).toBe(true);
    expect(textSize("t1")).toBe(13);
    field.remove();
  });

  it("do nothing while a window is open", async () => {
    const user = await start([terminal("t1")]);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await settle();
    press(larger);
    expect(textSize("t1")).toBe(13);
  });
});
