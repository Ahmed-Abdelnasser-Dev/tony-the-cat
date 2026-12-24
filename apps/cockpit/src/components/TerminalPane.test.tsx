import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TerminalPane } from "./TerminalPane";
import { resetAllShortcuts, setShortcutsEnabled } from "../lib/shortcutStore";
import { setCopyOnSelect } from "../lib/clipboardSettings";
import { CockpitCanvas, type CockpitCanvasProps } from "./CockpitCanvas";
import { api, type DesktopPane, type DesktopWorkspace } from "../types";
import { getNews } from "../lib/news";
import { endedCode, noteEnded } from "../lib/agentStatus";
import { changeTextSize, keepTextSizes } from "../lib/textSize";
import { setColorProfile } from "../lib/colorProfiles";

interface MockTerminalRecord {
  options: Record<string, unknown>;
  writes: string[];
  bytes: number[];
  pasted: string[];
  disposed: boolean;
  selection: string;
  keyHandler: ((ev: KeyboardEvent) => boolean) | null;
  oscHandlers: Map<number, (data: string) => boolean>;
  dataListeners: Set<(data: string) => void>;
  modes: { bracketedPasteMode: boolean; mouseTrackingMode: string };
  textarea: HTMLTextAreaElement;
  selectAllCount: number;
  clearCount: number;
  blurCount: number;
  scrollCount: number;
  buffer: { viewportY: number; baseY: number };
  grid: { cols: number };
}

const terminalInstances: MockTerminalRecord[] = [];

vi.mock("@xterm/xterm", () => {
  class MockTerminal {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    private instance: MockTerminalRecord;
    modes: { bracketedPasteMode: boolean; mouseTrackingMode: string };
    textarea: HTMLTextAreaElement;
    parser: {
      registerOscHandler: (
        ident: number,
        cb: (data: string) => boolean
      ) => { dispose: () => void };
    };

    constructor(options: Record<string, unknown>) {
      Object.assign(this.options, options);
      const textarea = document.createElement("textarea");
      const modes = { bracketedPasteMode: true, mouseTrackingMode: "none" };
      const oscHandlers = new Map<number, (data: string) => boolean>();
      this.modes = modes;
      this.textarea = textarea;
      this.instance = {
        options: this.options,
        writes: [],
        bytes: [],
        pasted: [],
        disposed: false,
        selection: "",
        keyHandler: null,
        oscHandlers,
        dataListeners: new Set(),
        modes,
        textarea,
        selectAllCount: 0,
        clearCount: 0,
        blurCount: 0,
        scrollCount: 0,
        buffer: { viewportY: 0, baseY: 0 },
        grid: this,
      };
      this.parser = {
        registerOscHandler: (ident, cb) => {
          oscHandlers.set(ident, cb);
          return {
            dispose: () => {
              oscHandlers.delete(ident);
            },
          };
        },
      };
      terminalInstances.push(this.instance);
    }

    get buffer() {
      return { active: this.instance.buffer };
    }
    scrollToBottom() {
      this.instance.scrollCount += 1;
    }
    loadAddon() {}
    open() {}
    focus() {}
    blur() {
      this.instance.blurCount += 1;
    }
    getSelection() {
      return this.instance.selection;
    }
    selectAll() {
      this.instance.selectAllCount += 1;
    }
    clearSelection() {
      this.instance.selection = "";
    }
    clear() {
      this.instance.clearCount += 1;
    }
    attachCustomKeyEventHandler(cb: (ev: KeyboardEvent) => boolean) {
      this.instance.keyHandler = cb;
    }
    paste(data: string) {
      this.instance.pasted.push(data);
      const normalized = data.replace(/\r?\n/g, "\r");
      const payload = this.modes.bracketedPasteMode
        ? `\x1b[200~${normalized}\x1b[201~`
        : normalized;
      for (const listener of this.instance.dataListeners) {
        listener(payload);
      }
    }
    onData(cb: (data: string) => void) {
      this.instance.dataListeners.add(cb);
      return {
        dispose: vi.fn(() => {
          this.instance.dataListeners.delete(cb);
        }),
      };
    }
    write(data: Uint8Array | string) {
      if (this.instance.disposed) return;
      const text =
        typeof data === "string" ? data : new TextDecoder().decode(data);
      this.instance.writes.push(text);
      if (typeof data !== "string") this.instance.bytes.push(...data);
    }
    writeln(line: string) {
      this.write(`${line}\n`);
    }
    dispose() {
      this.instance.disposed = true;
    }
  }
  return { Terminal: MockTerminal };
});

const fitSpy = vi.fn();

vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {
      fitSpy();
    }
  },
}));

const listeners = new Map<string, Set<(event: { payload: unknown }) => void>>();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (eventName: string, cb: (event: { payload: unknown }) => void) => {
    await Promise.resolve();
    let set = listeners.get(eventName);
    if (!set) {
      set = new Set();
      listeners.set(eventName, set);
    }
    set.add(cb);
    return () => {
      set?.delete(cb);
    };
  }),
}));

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      ensurePtyStarted: vi.fn(),
      ptyWrite: vi.fn().mockResolvedValue(undefined),
      ptyResize: vi.fn().mockResolvedValue(undefined),
      clipboardReadPaste: vi.fn(),
      clipboardWriteText: vi.fn().mockResolvedValue(undefined),
    },
  };
});

function emitEvent(eventName: string, payload: unknown) {
  for (const cb of listeners.get(eventName) ?? []) {
    cb({ payload });
  }
}

describe("TerminalPane startup and remount behavior", () => {
  beforeEach(() => {
    terminalInstances.length = 0;
    listeners.clear();
    vi.clearAllMocks();
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver;
  });

  it("measures again once the terminal font has loaded, and tells the program its new size", async () => {
    let loaded: () => void = () => {};
    const load = vi.fn(() => new Promise<void>((resolve) => (loaded = resolve)));
    Object.defineProperty(document, "fonts", { configurable: true, value: { load } });
    vi.mocked(api.ensurePtyStarted).mockResolvedValue({ started: true } as never);
    try {
      render(<TerminalPane paneId="p" focused theme="dark" />);
      await waitFor(() => expect(api.ensurePtyStarted).toHaveBeenCalled());
      await act(async () => {});
      const before = fitSpy.mock.calls.length;
      vi.mocked(api.ptyResize).mockClear();
      await act(async () => loaded());
      expect(load).toHaveBeenCalledWith('13px "JetBrains Mono Variable"');
      expect(fitSpy.mock.calls.length).toBe(before + 1);
      await waitFor(() => expect(api.ptyResize).toHaveBeenCalledWith("p", 80, 24));
    } finally {
      Reflect.deleteProperty(document, "fonts");
    }
  });

  it("delivers initial PTY output to the active terminal even under StrictMode double-mount", async () => {
    let spawned = false;
    vi.mocked(api.ensurePtyStarted).mockImplementation(async (paneId) => {
      if (!spawned) {
        spawned = true;
        emitEvent("pty-output", {
          pane_id: paneId,
          data_b64: btoa("Claude Code ready\r\n"),
        });
        return { started: true, backlog_b64: "", restored_b64: "" };
      }
      return {
        started: false,
        backlog_b64: btoa("Claude Code ready\r\n"),
        restored_b64: "",
      };
    });

    render(
      <StrictMode>
        <TerminalPane paneId="pane-agent-1" focused={true} theme="dark" />
      </StrictMode>
    );

    await waitFor(() => {
      const active = terminalInstances.find((t) => !t.disposed);
      expect(active).toBeDefined();
      expect(active!.writes.join("")).toContain("Claude Code ready");
    });

    // Disposed StrictMode mount must not leak listeners or call ensurePtyStarted
    expect(listeners.get("pty-output")?.size ?? 0).toBe(1);
    expect(api.ensurePtyStarted).toHaveBeenCalledTimes(1);
  });

  it("writes restored history, reset and divider before live output", async () => {
    vi.mocked(api.ensurePtyStarted).mockImplementation(async (paneId) => {
      emitEvent("pty-output", { pane_id: paneId, data_b64: btoa("new") });
      return {
        started: true,
        backlog_b64: "",
        restored_b64: btoa("old\r\n"),
      };
    });

    render(<TerminalPane paneId="pane-restore" focused={true} theme="dark" />);

    await waitFor(() => {
      const active = terminalInstances.find((t) => !t.disposed);
      expect(active?.writes.join("")).toContain("new");
    });
    const writes = terminalInstances.find((t) => !t.disposed)!.writes;
    const iOld = writes.findIndex((w) => w.includes("old"));
    const iDivider = writes.findIndex((w) => w.includes("restored session"));
    const iNew = writes.findIndex((w) => w === "new");
    expect(iOld).toBeGreaterThanOrEqual(0);
    expect(iDivider).toBeGreaterThan(iOld);
    expect(iNew).toBeGreaterThan(iDivider);
  });

  it("a session that fails at once stays marked as ended", async () => {
    // Its end can arrive before the answer that it started.
    vi.mocked(api.ensurePtyStarted).mockImplementationOnce(async (paneId) => {
      noteEnded(paneId, 127);
      emitEvent("pty-exit", { pane_id: paneId, code: 127 });
      return { started: true, backlog_b64: "", restored_b64: "" };
    });
    render(<TerminalPane paneId="fails" focused theme="dark" />);
    expect(await screen.findByText("This session ended with code 127.")).toBeInTheDocument();
    await act(async () => {});
    expect(endedCode("fails")).toBe(127);
  });

  it("a restarted session is no longer ended, unless it ends at once again", async () => {
    render(<TerminalPane paneId="again" focused theme="dark" />);
    await waitFor(() => expect(listeners.get("pty-exit")?.size ?? 0).toBe(1));
    const end = (code: number) =>
      act(() => {
        noteEnded("again", code);
        emitEvent("pty-exit", { pane_id: "again", code });
      });
    end(1);
    fireEvent.click(await screen.findByRole("button", { name: "Restart" }));
    await act(async () => {});
    expect(endedCode("again")).toBeNull();

    end(1);
    vi.mocked(api.ensurePtyStarted).mockImplementationOnce(async () => {
      noteEnded("again", 127);
      return { started: true, backlog_b64: "", restored_b64: "" };
    });
    fireEvent.click(await screen.findByRole("button", { name: "Restart" }));
    await act(async () => {});
    expect(endedCode("again")).toBe(127);
  });

  it("keeps writing live output after ensurePtyStarted rejects", async () => {
    vi.mocked(api.ensurePtyStarted).mockRejectedValueOnce(new Error("spawn failed"));

    render(<TerminalPane paneId="pane-fail" focused={true} theme="dark" />);

    await waitFor(() => expect(api.ensurePtyStarted).toHaveBeenCalled());
    await waitFor(() => expect(listeners.get("pty-exit")?.size ?? 0).toBe(1));
    await Promise.resolve();
    emitEvent("pty-output", { pane_id: "pane-fail", data_b64: btoa("after-failure") });

    await waitFor(() => {
      const active = terminalInstances.find((t) => !t.disposed);
      expect(active?.writes.join("")).toContain("after-failure");
    });
  });

  it("replays backlog output when remounting an already-running PTY pane", async () => {
    vi.mocked(api.ensurePtyStarted).mockResolvedValueOnce({
      started: false,
      backlog_b64: btoa("Previously printed agent banner\r\n"),
      restored_b64: "",
    });

    render(<TerminalPane paneId="pane-agent-2" focused={true} theme="dark" />);

    await waitFor(() => {
      const active = terminalInstances.find((t) => !t.disposed);
      expect(active).toBeDefined();
      expect(active!.writes.join("")).toContain("Previously printed agent banner");
    });
  });

  it("does not remount the first pane when opening a second pane in CockpitCanvas", async () => {
    vi.mocked(api.ensurePtyStarted).mockResolvedValue({ started: true, backlog_b64: "", restored_b64: "" });

    const p1: DesktopPane = {
      id: "pane-1",
      title: "Main Shell",
      kind: { type: "terminal", shell_id: null },
      cwd: "/tmp/ws",
      running: false,
    };
    const p2: DesktopPane = {
      id: "pane-2",
      title: "Claude",
      kind: { type: "agent", agent: "claude" },
      cwd: "/tmp/ws",
      running: false,
    };

    const makeProps = (panes: DesktopPane[]): CockpitCanvasProps => {
      const ws: DesktopWorkspace = {
        id: "ws-1",
        name: "ws",
        root_dir: "/tmp/ws",
        git_branch: "main",
        layout: "split70_30",
        focused_pane_id: panes[panes.length - 1]?.id ?? null,
        panes,
      };
      return {
        workspace: ws,
        visiblePanes: panes,
        splitRatio: 70,
        onSplitRatioChange: vi.fn(),
        theme: "dark",
        onOpenUsage: vi.fn(),
        onOpenSession: vi.fn(),
        onOpenFolder: vi.fn(),
        onNewWorkspace: vi.fn(),
        onFocusPane: vi.fn(),
        onToggleFocus: vi.fn(),
        onClosePane: vi.fn(),
        onOpenFile: vi.fn(),
        onDirtyChange: vi.fn(),
      };
    };

    const { rerender } = render(<CockpitCanvas {...makeProps([p1])} />);
    await waitFor(() => expect(api.ensurePtyStarted).toHaveBeenCalledWith("pane-1", 80, 24));

    rerender(<CockpitCanvas {...makeProps([p1, p2])} />);
    await waitFor(() => expect(api.ensurePtyStarted).toHaveBeenCalledWith("pane-2", 80, 24));

    const p1Calls = vi.mocked(api.ensurePtyStarted).mock.calls.filter((c) => c[0] === "pane-1");
    expect(p1Calls).toHaveLength(1);
  });

  it("coalesces ResizeObserver fit() on rAF and debounces trailing ptyResize calls (~80ms)", async () => {
    vi.useFakeTimers();
    const rafCallbacks: FrameRequestCallback[] = [];
    let nextRafId = 1;
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return nextRafId++;
    });
    const cancelRafSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const originalRO = globalThis.ResizeObserver;
    let resizeCb: ResizeObserverCallback | null = null;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCb = cb;
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    const triggerResize = () => {
      (resizeCb as ResizeObserverCallback | null)?.([] as ResizeObserverEntry[], {} as ResizeObserver);
    };

    try {
      vi.mocked(api.ensurePtyStarted).mockResolvedValueOnce({
        started: true,
        backlog_b64: "",
        restored_b64: "",
      });

      const { unmount } = render(<TerminalPane paneId="pane-resize" focused={true} theme="dark" />);
      for (let i = 0; i < 10; i += 1) {
        await Promise.resolve();
      }
      expect(api.ensurePtyStarted).toHaveBeenCalledWith("pane-resize", 80, 24);

      fitSpy.mockClear();
      vi.mocked(api.ptyResize).mockClear();

      // Burst of 4 synchronous ResizeObserver callbacks coalesces into 1 rAF fit()
      triggerResize();
      triggerResize();
      triggerResize();
      triggerResize();

      expect(fitSpy).not.toHaveBeenCalled();
      expect(rafSpy).toHaveBeenCalledTimes(1);

      const cb = rafCallbacks.shift();
      cb?.(16);
      expect(fitSpy).toHaveBeenCalledTimes(1);
      // Trailing debounce: ptyResize has not fired yet before 80ms
      expect(api.ptyResize).not.toHaveBeenCalled();

      vi.advanceTimersByTime(79);
      expect(api.ptyResize).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(api.ptyResize).toHaveBeenCalledTimes(1);
      expect(api.ptyResize).toHaveBeenCalledWith("pane-resize", 80, 24);

      // Schedule another resize and unmount before rAF/timer fires -> must cancel cleanly
      vi.mocked(api.ptyResize).mockClear();
      triggerResize();
      unmount();
      expect(cancelRafSpy).toHaveBeenCalled();
      vi.advanceTimersByTime(200);
      expect(api.ptyResize).not.toHaveBeenCalled();
    } finally {
      globalThis.ResizeObserver = originalRO;
      rafSpy.mockRestore();
      cancelRafSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe("TerminalPane clipboard, shortcuts, OSC 52, and context menu", () => {
  beforeEach(() => {
    terminalInstances.length = 0;
    listeners.clear();
    vi.clearAllMocks();
    vi.mocked(api.ensurePtyStarted).mockResolvedValue({
      started: true,
      backlog_b64: "",
      restored_b64: "",
    });
    vi.mocked(api.clipboardWriteText).mockResolvedValue(undefined);
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver;
  });

  it("passes Ctrl+K and Ctrl+B to the program and keeps the Cockpit's own keys", async () => {
    const { container } = render(<TerminalPane paneId="pane-keys" focused={true} theme="dark" />);
    await waitFor(() => expect(terminalInstances).toHaveLength(1));
    expect(container.querySelector('[data-terminal-pane="true"]')).toBe(container.firstChild);
    const press = (init: KeyboardEventInit) =>
      terminalInstances[0].keyHandler?.(new KeyboardEvent("keydown", { ctrlKey: true, ...init }));

    expect(press({ key: "k", code: "KeyK" })).toBe(true);
    expect(press({ key: "b", code: "KeyB" })).toBe(true);
    expect(press({ key: "Tab", code: "Tab" })).toBe(false);
    expect(press({ key: "P", code: "KeyP", shiftKey: true })).toBe(false);
    setShortcutsEnabled(false);
    expect(press({ key: "Tab", code: "Tab" })).toBe(true);
    resetAllShortcuts();
  });

  it("blocks Ctrl+Shift+C with empty selection from falling through as SIGINT", async () => {
    render(<TerminalPane paneId="pane-copy-empty" focused={true} theme="dark" />);
    await waitFor(() => expect(terminalInstances).toHaveLength(1));

    const inst = terminalInstances[0];
    inst.selection = "";
    const ev = new KeyboardEvent("keydown", {
      key: "C",
      ctrlKey: true,
      shiftKey: true,
      cancelable: true,
    });
    const handled = inst.keyHandler?.(ev);
    expect(handled).toBe(false);
    expect(ev.defaultPrevented).toBe(true);
    expect(api.clipboardWriteText).not.toHaveBeenCalled();
    expect(api.ptyWrite).not.toHaveBeenCalled();
  });

  it("copies selection via native clipboard on Ctrl+Shift+C and pastes via term.paste() with bracketed paste", async () => {
    let osClipboard = "";
    vi.mocked(api.clipboardWriteText).mockImplementation(async (text) => {
      osClipboard = text;
    });
    vi.mocked(api.clipboardReadPaste).mockImplementation(async () => ({
      kind: "text",
      text: osClipboard,
    }));

    // Cross-pane scenario: AI agent pane A -> terminal pane B
    render(
      <div>
        <TerminalPane paneId="pane-agent-a" focused={true} theme="dark" />
        <TerminalPane paneId="pane-term-b" focused={false} theme="dark" />
      </div>
    );
    await waitFor(() => expect(terminalInstances).toHaveLength(2));

    const agentInst = terminalInstances[0];
    const termInst = terminalInstances[1];
    agentInst.selection = "line one\nline two";

    const copyEv = new KeyboardEvent("keydown", {
      key: "C",
      ctrlKey: true,
      shiftKey: true,
      cancelable: true,
    });
    expect(agentInst.keyHandler?.(copyEv)).toBe(false);
    await waitFor(() => expect(osClipboard).toBe("line one\nline two"));

    const pasteEv = new KeyboardEvent("keydown", {
      key: "V",
      ctrlKey: true,
      shiftKey: true,
      cancelable: true,
    });
    expect(termInst.keyHandler?.(pasteEv)).toBe(false);

    await waitFor(() => expect(termInst.pasted).toEqual(["line one\nline two"]));
    await waitFor(() => {
      const calls = vi.mocked(api.ptyWrite).mock.calls.filter((c) => c[0] === "pane-term-b");
      expect(calls).toHaveLength(1);
      expect(atob(calls[0][1])).toBe("\x1b[200~line one\rline two\x1b[201~");
    });

    // Immediate native paste event on textarea must be suppressed to avoid double-paste
    const nativePaste = new Event("paste", { cancelable: true });
    termInst.textarea.dispatchEvent(nativePaste);
    expect(nativePaste.defaultPrevented).toBe(true);
  });

  it("handles OSC 52 writes from AI agents and rejects OSC 52 read queries", async () => {
    render(<TerminalPane paneId="pane-osc52" focused={true} theme="dark" />);
    await waitFor(() => expect(terminalInstances).toHaveLength(1));

    const osc52 = terminalInstances[0].oscHandlers.get(52);
    expect(osc52).toBeDefined();

    // Read query must NOT touch clipboard
    expect(osc52?.("c;?")).toBe(true);
    expect(api.clipboardWriteText).not.toHaveBeenCalled();

    // Write payload copies to native clipboard
    expect(osc52?.(`c;${btoa("copied-by-agent")}`)).toBe(true);
    await waitFor(() => expect(api.clipboardWriteText).toHaveBeenCalledWith("copied-by-agent"));
  });

  it("shows a custom terminal context menu with Shift+drag hint in mouse mode", async () => {
    vi.mocked(api.clipboardReadPaste).mockResolvedValue({ kind: "text", text: "from-menu" });
    const { container } = render(
      <TerminalPane paneId="pane-ctx" focused={true} theme="dark" />
    );
    await waitFor(() => expect(terminalInstances).toHaveLength(1));

    const inst = terminalInstances[0];
    inst.selection = "";
    inst.modes.mouseTrackingMode = "sgr";

    const xtermHost = container.querySelector(".min-h-0.flex-1.w-full.overflow-hidden");
    expect(xtermHost).not.toBeNull();
    fireEvent.contextMenu(xtermHost!, { clientX: 40, clientY: 40 });

    const menu = screen.getByRole("menu", { name: "Terminal actions" });
    expect(menu).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Copy/i })).toBeDisabled();
    expect(screen.getByText(/Hold Shift \+ drag to select text/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: /Paste/i }));
    await waitFor(() => expect(inst.pasted).toEqual(["from-menu"]));
    expect(screen.queryByRole("menu", { name: "Terminal actions" })).not.toBeInTheDocument();
  });

  const runOn = (platform: string) =>
    Object.defineProperty(navigator, "platform", { configurable: true, value: platform });

  const press = (inst: MockTerminalRecord, key: string, mods: KeyboardEventInit = {}) =>
    inst.keyHandler?.(
      new KeyboardEvent("keydown", { key, ctrlKey: true, cancelable: true, ...mods })
    );

  it.each([
    ["Linux x86_64", "'/home/a b/tony-paste-1.png' "],
    ["Win32", '"/home/a b/tony-paste-1.png" '],
  ])("pastes a screenshot into an agent as a quoted path on %s", async (platform, pasted) => {
    runOn(platform);
    vi.mocked(api.clipboardReadPaste).mockResolvedValue({
      kind: "image",
      path: "/home/a b/tony-paste-1.png",
    });
    render(<TerminalPane paneId="shot" isAgent focused={true} theme="dark" />);
    const inst = terminalInstances[0];
    expect(press(inst, "v")).toBe(false);
    await waitFor(() => expect(inst.pasted).toEqual([pasted]));
    expect(api.clipboardReadPaste).toHaveBeenCalledWith(true);
  });

  it("copies once with Ctrl+C on Windows, then interrupts", async () => {
    runOn("Win32");
    render(<TerminalPane paneId="win" focused={true} theme="dark" />);
    const inst = terminalInstances[0];
    inst.selection = "picked";
    expect(press(inst, "c")).toBe(false);
    await waitFor(() => expect(api.clipboardWriteText).toHaveBeenCalledWith("picked"));
    expect(press(inst, "c")).toBe(true);
  });

  it("leaves Ctrl+V to the program in a Linux terminal", () => {
    runOn("Linux x86_64");
    render(<TerminalPane paneId="vim" focused={true} theme="dark" />);
    expect(press(terminalInstances[0], "v")).toBe(true);
    expect(api.clipboardReadPaste).not.toHaveBeenCalled();
  });

  it("takes the quiet background when it is not active, without starting again", () => {
    const { rerender } = render(<TerminalPane paneId="quiet" focused theme="dark" />);
    const inst = terminalInstances[0];
    const background = () => (inst.options.theme as { background: string }).background;
    expect(background()).toBe("#1c1c1c");
    rerender(<TerminalPane paneId="quiet" focused={false} theme="dark" />);
    expect(background()).toBe("#0d0d0d");
    expect(terminalInstances).toHaveLength(1);
    expect(inst.disposed).toBe(false);
  });

  it("updates terminal theme live when the color profile changes without remounting", () => {
    try {
      render(<TerminalPane paneId="profile-live" focused theme="dark" />);
      const inst = terminalInstances[0];
      const themeOpts = () => inst.options.theme as { background: string; cursor: string };
      expect(themeOpts().background).toBe("#1c1c1c");

      act(() => setColorProfile("cheeseburger"));
      expect(themeOpts().background).toBe("#241b12");
      expect(themeOpts().cursor).toBe("#f58231");
      expect(terminalInstances).toHaveLength(1);
      expect(inst.disposed).toBe(false);
    } finally {
      act(() => setColorProfile("tony"));
    }
  });

  it("says so when there is nothing to paste, and never pastes escape characters", async () => {
    vi.mocked(api.clipboardReadPaste).mockResolvedValueOnce({ kind: "empty" });
    render(<TerminalPane paneId="esc" focused={true} theme="dark" />);
    const inst = terminalInstances[0];
    press(inst, "V", { shiftKey: true });
    await waitFor(() => expect(getNews()).toEqual({ kind: "note", text: "Nothing to paste" }));
    vi.mocked(api.clipboardReadPaste).mockResolvedValueOnce({ kind: "text", text: "a\x1b[201~b" });
    press(inst, "V", { shiftKey: true });
    await waitFor(() => expect(inst.pasted).toEqual(["a[201~b"]));
  });

  const drag = (host: Element) => {
    fireEvent.mouseDown(host, { button: 0, buttons: 1, clientX: 5, clientY: 5, detail: 1 });
    fireEvent.mouseMove(document, { buttons: 1, clientX: 60, clientY: 5 });
    fireEvent.mouseUp(document, { button: 0, clientX: 60, clientY: 5 });
  };

  it("copies what was selected when the mouse is released, unless that is turned off", async () => {
    const { container } = render(<TerminalPane paneId="drag" focused={true} theme="dark" />);
    const host = container.querySelector(".min-h-0.flex-1.w-full")!;
    terminalInstances[0].selection = "picked";
    drag(host);
    await waitFor(() => expect(api.clipboardWriteText).toHaveBeenCalledWith("picked"));
    vi.mocked(api.clipboardWriteText).mockClear();
    setCopyOnSelect(false);
    drag(host);
    await new Promise((r) => setTimeout(r, 20));
    setCopyOnSelect(true);
    expect(api.clipboardWriteText).not.toHaveBeenCalled();
  });

  it("skips output events that the replayed backlog already contained", async () => {
    let answer!: (r: Awaited<ReturnType<typeof api.ensurePtyStarted>>) => void;
    vi.mocked(api.ensurePtyStarted).mockReturnValue(new Promise((r) => (answer = r)));
    render(<TerminalPane paneId="re" focused={true} theme="dark" />);
    await waitFor(() => expect(api.ensurePtyStarted).toHaveBeenCalled());
    const out = (text: string, end: number, session = 7) =>
      emitEvent("pty-output", { pane_id: "re", data_b64: btoa(text), session, end });
    out("A", 1);
    out("C", 3);
    answer({
      started: false,
      restored_b64: "",
      backlog_b64: btoa("AB"),
      backlog_session: 7,
      backlog_end: 2,
    });
    const text = () => terminalInstances[0].writes.join("");
    await waitFor(() => expect(text()).toBe("ABC"));
    out("B", 2);
    out("D", 4);
    out("new", 3, 8);
    expect(text()).toBe("ABCDnew");
  });

  it("shows only the new part of a batch the replay cut in half", async () => {
    vi.mocked(api.ensurePtyStarted).mockResolvedValue({
      started: false,
      restored_b64: "",
      backlog_b64: btoa("abcde"),
      backlog_session: 7,
      backlog_end: 5,
    });
    render(<TerminalPane paneId="half" focused={true} theme="dark" />);
    const text = () => terminalInstances[0].writes.join("");
    await waitFor(() => expect(text()).toBe("abcde"));
    // One batch covering positions 4 to 8.
    emitEvent("pty-output", { pane_id: "half", data_b64: btoa("defgh"), session: 7, end: 8 });
    expect(text()).toBe("abcdefgh");
  });

  it("passes on the bytes of a character split across two batches", async () => {
    vi.mocked(api.ensurePtyStarted).mockResolvedValue({
      started: true,
      restored_b64: "",
      backlog_b64: "",
    });
    render(<TerminalPane paneId="emoji" focused={true} theme="dark" />);
    await waitFor(() => expect(listeners.get("pty-output")?.size ?? 0).toBe(1));
    const cat = [...new TextEncoder().encode("🐈")];
    const send = (part: number[], end: number) =>
      emitEvent("pty-output", {
        pane_id: "emoji",
        data_b64: btoa(String.fromCharCode(...part)),
        session: 1,
        end,
      });
    send(cat.slice(0, 2), 2);
    send(cat.slice(2), 4);
    await waitFor(() => expect(terminalInstances[0].bytes).toEqual(cat));
  });

  it("gives up the keyboard when the Pane loses it", async () => {
    const { rerender } = render(<TerminalPane paneId="pane-blur" focused={true} theme="dark" />);
    const term = terminalInstances[terminalInstances.length - 1];
    expect(term.blurCount).toBe(0);
    rerender(<TerminalPane paneId="pane-blur" focused={false} theme="dark" />);
    expect(term.blurCount).toBe(1);
  });
});

describe("TerminalPane text size", () => {
  beforeEach(() => {
    terminalInstances.length = 0;
    listeners.clear();
    vi.clearAllMocks();
    keepTextSizes([]);
    vi.mocked(api.ensurePtyStarted).mockResolvedValue({ started: true } as never);
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver;
  });

  const started = async (paneId: string) => {
    render(<TerminalPane paneId={paneId} focused theme="dark" />);
    await waitFor(() => expect(api.ensurePtyStarted).toHaveBeenCalled());
    await act(async () => {});
    fitSpy.mockClear();
    vi.mocked(api.ptyResize).mockClear();
    return terminalInstances[0];
  };

  it("is made with the stored size", () => {
    changeTextSize("big", 1);
    render(<TerminalPane paneId="big" focused theme="dark" />);
    expect(terminalInstances[0].options.fontSize).toBe(14);
  });

  it("follows a change without starting again, and resizes the program once", async () => {
    const inst = await started("size");
    expect(inst.options.fontSize).toBe(13);
    fitSpy.mockImplementationOnce(() => {
      inst.grid.cols = 72;
    });
    act(() => changeTextSize("size", 1));
    expect(inst.options.fontSize).toBe(14);
    expect(fitSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(api.ptyResize).toHaveBeenCalledWith("size", 72, 24));
    expect(api.ptyResize).toHaveBeenCalledTimes(1);
    expect(terminalInstances).toHaveLength(1);
    expect(inst.disposed).toBe(false);
  });

  it("stays at the bottom if it was there", async () => {
    const inst = await started("bottom");
    Object.assign(inst.buffer, { viewportY: 40, baseY: 40 });
    act(() => changeTextSize("bottom", 1));
    expect(inst.scrollCount).toBe(1);
  });

  it("does not jump down when scrolled up", async () => {
    const inst = await started("up");
    Object.assign(inst.buffer, { viewportY: 10, baseY: 40 });
    act(() => changeTextSize("up", 1));
    expect(inst.scrollCount).toBe(0);
  });

  it("scrolls to the bottom only after the text size actually changed", async () => {
    const inst = await started("only-on-change");
    Object.assign(inst.buffer, { viewportY: 40, baseY: 40 });
    expect(inst.scrollCount).toBe(0);
    // Normal -> Normal is a no-op, so scrollToBottom is not called.
    act(() => changeTextSize("only-on-change", 0));
    expect(inst.scrollCount).toBe(0);
    // Changing to 14 px calls fit before scrollToBottom.
    act(() => changeTextSize("only-on-change", 1));
    expect(inst.options.fontSize).toBe(14);
    expect(fitSpy).toHaveBeenCalledTimes(1);
    expect(inst.scrollCount).toBe(1);
  });
});
