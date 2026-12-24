import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  resetAllShortcuts,
  setBinding,
  setShortcutRecording,
  setShortcutsEnabled,
} from "./lib/shortcutStore";
import { changeTextSize, keepTextSizes, textSize } from "./lib/textSize";
import { api, type BootstrapSnapshot, type DesktopPane, type DesktopWorkspace } from "./types";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock("./types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      getBootstrapState: vi.fn(),
      takeStartupNotice: vi.fn().mockResolvedValue(null),
      getTelemetry: vi.fn().mockResolvedValue(null),
      getTonyUsage: vi.fn().mockResolvedValue({
        total_bytes: 0,
        saved_bytes: 0,
        app_core_bytes: 0,
        app_core: [],
        workspaces: [],
        sampled_ms_ago: null,
      }),
      listDirEntries: vi.fn().mockResolvedValue([]),
      setWorkspaceLayoutTree: vi.fn(),
      openPane: vi.fn(),
      focusPane: vi.fn(),
      closePane: vi.fn(),
      switchWorkspace: vi.fn(),
      parkWorkspaceIdle: vi.fn(),
      deactivateWorkspace: vi.fn(),
      reorderWorkspaces: vi.fn(),
      updateWorkspaceAppearance: vi.fn(),
      browserGetState: vi.fn().mockResolvedValue({ panes: {}, history_by_workspace: {} }),
      browserSavePaneState: vi.fn().mockResolvedValue(undefined),
      browserShow: vi.fn().mockResolvedValue(undefined),
      browserHide: vi.fn().mockResolvedValue(undefined),
      browserSetShortcutKeys: vi.fn().mockResolvedValue(undefined),
      onBrowserNavigated: vi.fn().mockResolvedValue(() => {}),
      onBrowserTabMeta: vi.fn().mockResolvedValue(() => {}),
      onBrowserLoadError: vi.fn().mockResolvedValue(() => {}),
      onBrowserNewTabRequested: vi.fn().mockResolvedValue(() => {}),
      onBrowserFindResult: vi.fn().mockResolvedValue(() => {}),
    },
  };
});

function makePane(id: string, title: string, kind: DesktopPane["kind"] = { type: "files" }): DesktopPane {
  return {
    id,
    title,
    kind,
    cwd: "/tmp/ws",
    running: false,
  };
}

function makeSnapshot(overrides: Partial<DesktopWorkspace> = {}): BootstrapSnapshot {
  const panes = overrides.panes ?? [
    makePane("p1", "Files", { type: "files" }),
    makePane("p2", "System", { type: "system" }),
    makePane("p3", "Files 2", { type: "files" }),
  ];
  const ws: DesktopWorkspace = {
    id: "ws-1",
    name: "tony-the-cat",
    root_dir: "/tmp/ws",
    git_branch: "main",
    layout: "split70_30",
    focused_pane_id: panes[0]?.id ?? null,
    panes,
    ...overrides,
  };
  return {
    workspaces: [ws],
    active_workspace_id: ws.id,
    available_shells: [],
    suggested_folders: [],
    integrations: [],
  };
}

describe("App dynamic layout wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.setWorkspaceLayoutTree).mockImplementation(
      async (_wsId, _layout, _tree, _order) => undefined as unknown as BootstrapSnapshot
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("applies LayoutPicker presets, Equalize Sizes, Focus toggle, and exposes CommandPalette layout actions", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(makeSnapshot());

    render(<App />);
    const layoutBtn = await screen.findByRole("button", { name: "Layout: 70 / 30" });
    expect(layoutBtn).not.toBeDisabled();

    // Apply 2+1 (Wide Bottom) from LayoutPicker
    await user.click(layoutBtn);
    await user.click(screen.getByRole("menuitem", { name: "2 + 1" }));

    expect(api.setWorkspaceLayoutTree).toHaveBeenCalledWith(
      "ws-1",
      "split50_50",
      {
        type: "split",
        axis: "row",
        ratio_bp: 550,
        first: {
          type: "split",
          axis: "col",
          ratio_bp: 500,
          first: { type: "leaf", pane_id: "p1" },
          second: { type: "leaf", pane_id: "p2" },
        },
        second: { type: "leaf", pane_id: "p3" },
      },
      ["p1", "p2", "p3"]
    );

    // Equalize Sizes updates root ratio proportionally (2 leaves top vs 1 leaf bottom -> 667)
    vi.mocked(api.setWorkspaceLayoutTree).mockClear();
    await user.click(screen.getByRole("button", { name: /Layout:/i }));
    await user.click(screen.getByRole("menuitem", { name: "Make all the same size" }));
    expect(api.setWorkspaceLayoutTree).toHaveBeenCalledWith(
      "ws-1",
      "split50_50",
      expect.objectContaining({ type: "split", axis: "row", ratio_bp: 667 }),
      ["p1", "p2", "p3"]
    );

    // Toggle Focus on then off restores prior split layout (split50_50)
    vi.mocked(api.setWorkspaceLayoutTree).mockClear();
    await user.click(screen.getByRole("button", { name: /Layout:/i }));
    await user.click(screen.getByRole("menuitem", { name: /^Show (only this session|all sessions)/ }));
    expect(api.setWorkspaceLayoutTree).toHaveBeenLastCalledWith(
      "ws-1",
      "focus",
      expect.objectContaining({ type: "split" }),
      null
    );

    await user.click(screen.getByRole("button", { name: "Layout: one session" }));
    await user.click(screen.getByRole("menuitem", { name: /^Show (only this session|all sessions)/ }));
    expect(api.setWorkspaceLayoutTree).toHaveBeenLastCalledWith(
      "ws-1",
      "split50_50",
      expect.objectContaining({ type: "split" }),
      null
    );

    // CommandPalette exposes all layout actions
    await user.click(screen.getByRole("button", { name: "Search" }));
    const paletteInput = screen.getByRole("combobox", { name: "Search" });
    for (const label of [
      "Auto",
      "1 + 2",
      "2 + 1",
      "Grid",
      "Columns",
      "Rows",
      "Make all the same size",
      "Show only this session",
    ]) {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(screen.getByRole("option", { name: new RegExp(escaped, "i") })).toBeInTheDocument();
    }

    // Each is still found by the name it had before.
    for (const [before, now] of [
      ["Open Claude in Terminal", "New Claude Code session"],
      ["Focus Next Pane", "Next session"],
      ["Focus Previous Pane", "Previous session"],
      ["New Terminal", "New terminal"],
      ["Open File Explorer", "Open files"],
      ["Tony usage", "Open usage"],
      ["Auto Balance", "Layout: Auto"],
      ["1+2 Split", "Layout: 1 + 2"],
      ["Wide Bottom", "Layout: 2 + 1"],
      ["2x2 Grid", "Layout: Grid"],
      ["70/30 Split", "Layout: 70 / 30"],
      ["50/50 Split", "Layout: 50 / 50"],
      ["Equalize Sizes", "Make all the same size"],
      ["Toggle Focus", "Show only this session"],
      ["New Workspace", "Open a folder"],
      ["Sidebar", "Hide the list"],
      ["Light Theme", "Use the light theme"],
      ["Settings", "Open settings"],
    ]) {
      await user.clear(paletteInput);
      await user.type(paletteInput, before);
      expect(screen.getByRole("option", { name: new RegExp(now.replace(/[+/]/g, "\\$&")) })).toBeInTheDocument();
    }
    await user.clear(paletteInput);

    vi.mocked(api.setWorkspaceLayoutTree).mockClear();
    await user.type(paletteInput, "Grid");
    await user.click(screen.getByRole("option", { name: /Layout: Grid/i }));
    expect(api.setWorkspaceLayoutTree).toHaveBeenCalledWith(
      "ws-1",
      "split50_50",
      expect.objectContaining({ type: "split", axis: "row", ratio_bp: 500 }),
      ["p1", "p2", "p3"]
    );
  });

  it("debounces divider drag persistence (150ms) and resets divider immediately", async () => {
    vi.useFakeTimers();
    const panes = [makePane("p1", "Files"), makePane("p2", "System")];
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(
      makeSnapshot({
        panes,
        layout_tree: {
          type: "split",
          axis: "col",
          ratio_bp: 500,
          first: { type: "leaf", pane_id: "p1" },
          second: { type: "leaf", pane_id: "p2" },
        },
      })
    );

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const divider = screen.getByRole("separator", { name: "Resize panes" });
    expect(divider).toHaveAttribute("aria-valuenow", "50");

    // Continuous pointer drag updates optimistic aria-valuenow immediately and debounces persistence
    fireEvent.pointerDown(divider, { button: 0, clientX: 596, clientY: 200 });
    fireEvent.pointerMove(window, { clientX: 700, clientY: 200 });
    fireEvent.pointerMove(window, { clientX: 740, clientY: 200 });
    expect(api.setWorkspaceLayoutTree).not.toHaveBeenCalled();

    // Pointer moves are coalesced to one commit per frame; the 150ms debounce starts there.
    vi.advanceTimersByTime(32);
    expect(api.setWorkspaceLayoutTree).not.toHaveBeenCalled();
    vi.advanceTimersByTime(149);
    expect(api.setWorkspaceLayoutTree).toHaveBeenCalledTimes(1);

    fireEvent.pointerUp(window, { clientX: 740, clientY: 200 });

    // Enter resets divider immediately
    vi.mocked(api.setWorkspaceLayoutTree).mockClear();
    fireEvent.keyDown(divider, { key: "Enter" });
    expect(api.setWorkspaceLayoutTree).toHaveBeenCalledTimes(1);
    expect(api.setWorkspaceLayoutTree).toHaveBeenCalledWith(
      "ws-1",
      "split70_30",
      {
        type: "split",
        axis: "col",
        ratio_bp: 700,
        first: { type: "leaf", pane_id: "p1" },
        second: { type: "leaf", pane_id: "p2" },
      },
      null
    );
  });

  it("auto-places newly created Panes with insertPaneAuto and exits Focus only when created is true", async () => {
    const user = userEvent.setup();
    const p1 = makePane("p1", "Files");
    const p2 = makePane("p2", "System");
    const initialTree = {
      type: "split" as const,
      axis: "col" as const,
      ratio_bp: 650,
      first: { type: "leaf" as const, pane_id: "p1" },
      second: { type: "leaf" as const, pane_id: "p2" },
    };

    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(
      makeSnapshot({
        layout: "split50_50",
        layout_tree: initialTree,
        panes: [p1, p2],
      })
    );

    render(<App />);
    const canvas = await screen.findByLabelText("Open sessions");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1200,
      bottom: 800,
      width: 1200,
      height: 800,
      toJSON: () => ({}),
    });

    // Enter Focus mode
    const layoutBtn = await screen.findByRole("button", { name: "Layout: 50 / 50" });
    await user.click(layoutBtn);
    await user.click(screen.getByRole("menuitem", { name: /^Show (only this session|all sessions)/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Layout: one session" })).toBeInTheDocument()
    );

    // Focusing an existing Pane (created: false) keeps Focus active
    vi.mocked(api.openPane).mockResolvedValueOnce({
      created: false,
      pane_id: "p2",
      snapshot: makeSnapshot({
        layout: "focus",
        layout_tree: initialTree,
        focused_pane_id: "p2",
        panes: [p1, p2],
      }),
    });
    vi.mocked(api.setWorkspaceLayoutTree).mockClear();
    await user.click(screen.getByRole("button", { name: "New session" }));
    await user.click(screen.getByRole("menuitem", { name: "System and containers" }));
    await waitFor(() => expect(api.openPane).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Layout: one session" })).toBeInTheDocument();
    expect(api.setWorkspaceLayoutTree).not.toHaveBeenCalled();

    // Creating a new Pane (created: true) exits Focus -> split50_50, preserves 650 ratio, inserts p3
    const p3 = makePane("p3", "Webpage", { type: "webpage", url: "http://localhost:5173" });
    vi.mocked(api.openPane).mockResolvedValueOnce({
      created: true,
      pane_id: "p3",
      snapshot: makeSnapshot({
        layout: "focus",
        layout_tree: initialTree,
        focused_pane_id: "p3",
        panes: [p1, p2, p3],
      }),
    });

    await user.click(screen.getByRole("button", { name: "New session" }));
    await user.click(screen.getByRole("menuitem", { name: "Web page" }));

    await waitFor(() =>
      expect(api.setWorkspaceLayoutTree).toHaveBeenCalledWith(
        "ws-1",
        "split50_50",
        {
          type: "split",
          axis: "col",
          ratio_bp: 650,
          first: {
            type: "split",
            axis: "row",
            ratio_bp: 500,
            first: { type: "leaf", pane_id: "p1" },
            second: { type: "leaf", pane_id: "p3" },
          },
          second: { type: "leaf", pane_id: "p2" },
        },
        ["p1", "p3", "p2"]
      )
    );
    expect(screen.getByRole("button", { name: "Layout: 50 / 50" })).toBeInTheDocument();
  });

  it("commits drag-and-drop Pane moves immediately via setWorkspaceLayoutTree with visual paneOrder", async () => {
    const p1 = makePane("p1", "Files");
    const p2 = makePane("p2", "System");
    const p3 = makePane("p3", "Files 2");
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(
      makeSnapshot({
        layout: "split50_50",
        panes: [p1, p2, p3],
        layout_tree: {
          type: "split",
          axis: "col",
          ratio_bp: 500,
          first: { type: "leaf", pane_id: "p1" },
          second: {
            type: "split",
            axis: "row",
            ratio_bp: 500,
            first: { type: "leaf", pane_id: "p2" },
            second: { type: "leaf", pane_id: "p3" },
          },
        },
      })
    );

    render(<App />);
    const p3Handle = await screen.findByRole("button", { name: "Reorder Files 2" });

    fireEvent.pointerDown(p3Handle, { button: 0, clientX: 700, clientY: 500 });
    fireEvent.pointerMove(window, { clientX: 600, clientY: 790 });
    fireEvent.pointerUp(window, { clientX: 600, clientY: 790 });

    expect(api.setWorkspaceLayoutTree).toHaveBeenCalledTimes(1);
    expect(api.setWorkspaceLayoutTree).toHaveBeenCalledWith(
      "ws-1",
      "split50_50",
      {
        type: "split",
        axis: "row",
        ratio_bp: 667,
        first: {
          type: "split",
          axis: "col",
          ratio_bp: 500,
          first: { type: "leaf", pane_id: "p1" },
          second: { type: "leaf", pane_id: "p2" },
        },
        second: { type: "leaf", pane_id: "p3" },
      },
      ["p1", "p2", "p3"]
    );
  });

  it("ignores stale setWorkspaceLayoutTree responses after switchWorkspace and suppresses missing-command errors", async () => {
    const user = userEvent.setup();
    const ws1: DesktopWorkspace = {
      id: "ws-1",
      name: "Workspace One",
      root_dir: "/tmp/ws-1",
      git_branch: "main",
      layout: "split50_50",
      layout_tree: {
        type: "split",
        axis: "col",
        ratio_bp: 500,
        first: { type: "leaf", pane_id: "p1" },
        second: { type: "leaf", pane_id: "p2" },
      },
      focused_pane_id: "p1",
      panes: [makePane("p1", "Files"), makePane("p2", "System")],
    };
    const ws2: DesktopWorkspace = {
      id: "ws-2",
      name: "Workspace Two",
      root_dir: "/tmp/ws-2",
      git_branch: "main",
      layout: "split70_30",
      focused_pane_id: "p3",
      panes: [makePane("p3", "Files 3")],
    };

    const initialSnap: BootstrapSnapshot = {
      workspaces: [ws1, ws2],
      active_workspace_id: "ws-1",
      available_shells: [],
      suggested_folders: [],
      integrations: [],
    };
    const ws2ActiveSnap: BootstrapSnapshot = {
      workspaces: [ws1, ws2],
      active_workspace_id: "ws-2",
      available_shells: [],
      suggested_folders: [],
      integrations: [],
    };

    let resolveSlowPersist: ((snap: BootstrapSnapshot) => void) | undefined;
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(initialSnap);
    vi.mocked(api.setWorkspaceLayoutTree).mockImplementationOnce(
      () =>
        new Promise<BootstrapSnapshot>((resolve) => {
          resolveSlowPersist = resolve;
        })
    );
    vi.mocked(api.switchWorkspace).mockResolvedValueOnce(ws2ActiveSnap);

    render(<App />);
    const divider = await screen.findByRole("separator", { name: "Resize panes" });

    // Start dragging divider on ws-1 (schedules 150ms debounced persist)
    fireEvent.pointerDown(divider, { button: 0, clientX: 596, clientY: 200 });
    fireEvent.pointerMove(window, { clientX: 700, clientY: 200 });

    // Switch to ws-2 within 150ms (flushes ws-1 persist in-flight, then switches to ws-2)
    await user.click(screen.getByRole("button", { name: "Workspace Two" }));

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Workspace Two" })
      ).toBeInTheDocument()
    );
    expect(api.setWorkspaceLayoutTree).toHaveBeenCalledTimes(1);

    // Slow ws-1 persist resolves AFTER switchWorkspace("ws-2") with active_workspace_id: "ws-1"
    await act(async () => {
      resolveSlowPersist?.(initialSnap);
      await Promise.resolve();
    });

    // Must remain on Workspace Two, never reverted to Workspace One
    expect(
      screen.getByRole("heading", { name: "Workspace Two" })
    ).toBeInTheDocument();

    // Real IPC errors surface an error banner
    vi.mocked(api.setWorkspaceLayoutTree).mockRejectedValueOnce(new Error("Disk full"));
    await user.click(screen.getByRole("button", { name: /Layout:/i }));
    await user.click(screen.getByRole("menuitem", { name: /^Show (only this session|all sessions)/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Disk full");
  });

  it("cancels a pending debounced divider persist when closing a Pane within 150ms", async () => {
    vi.useFakeTimers();
    const p1 = makePane("p1", "Files", { type: "files" });
    const p2 = makePane("p2", "System", { type: "system" });
    const initialTree = {
      type: "split" as const,
      axis: "col" as const,
      ratio_bp: 500,
      first: { type: "leaf" as const, pane_id: "p1" },
      second: { type: "leaf" as const, pane_id: "p2" },
    };

    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(
      makeSnapshot({
        layout: "split50_50",
        panes: [p1, p2],
        layout_tree: initialTree,
      })
    );
    vi.mocked(api.closePane).mockResolvedValueOnce(
      makeSnapshot({
        layout: "split50_50",
        panes: [p1],
        focused_pane_id: "p1",
        layout_tree: { type: "leaf", pane_id: "p1" },
      })
    );

    render(<App />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const divider = screen.getByRole("separator", { name: "Resize panes" });
    // Start a debounced divider resize (schedules 150ms persist timer)
    fireEvent.pointerDown(divider, { button: 0, clientX: 596, clientY: 200 });
    fireEvent.pointerMove(window, { clientX: 720, clientY: 200 });
    expect(api.setWorkspaceLayoutTree).not.toHaveBeenCalled();

    // Close p2 within 150ms before the debounce timer fires
    const systemPane = screen.getByRole("region", { name: "System" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
      fireEvent.click(within(systemPane).getByRole("button", { name: "Close System" }));
      await Promise.resolve();
    });

    expect(api.closePane).toHaveBeenCalledWith("ws-1", "p2");

    // Advance well past 150ms and release pointer; stale divider persist must never fire
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    fireEvent.pointerUp(window, { clientX: 720, clientY: 200 });

    expect(api.setWorkspaceLayoutTree).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Files" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "System" })).not.toBeInTheDocument();
  });

  it("preserves concurrently opened Panes when two openPane calls overlap before resolving", async () => {
    const user = userEvent.setup();
    const p1 = makePane("p1", "Files", { type: "files" });
    const p2 = makePane("p2", "System", { type: "system" });
    const p3 = makePane("p3", "Webpage", { type: "webpage", url: "http://localhost:5173" });

    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(
      makeSnapshot({
        layout: "split50_50",
        panes: [p1],
        layout_tree: { type: "leaf", pane_id: "p1" },
      })
    );

    let resolveFirst!: (res: Awaited<ReturnType<typeof api.openPane>>) => void;
    let resolveSecond!: (res: Awaited<ReturnType<typeof api.openPane>>) => void;
    vi.mocked(api.openPane)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          })
      );

    render(<App />);
    const canvas = await screen.findByLabelText("Open sessions");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1200,
      bottom: 800,
      width: 1200,
      height: 800,
      toJSON: () => ({}),
    });

    // Trigger two openPane actions before either resolves
    await screen.findByRole("button", { name: "Layout: 50 / 50" });
    await user.click(screen.getByRole("button", { name: "New session" }));
    await user.click(screen.getByRole("menuitem", { name: "System and containers" }));
    await user.click(screen.getByRole("button", { name: "New session" }));
    await user.click(screen.getByRole("menuitem", { name: "Web page" }));

    expect(api.openPane).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveFirst({
        created: true,
        pane_id: "p2",
        snapshot: makeSnapshot({
          layout: "split50_50",
          panes: [p1, p2],
          focused_pane_id: "p2",
        }),
      });
      await Promise.resolve();
    });

    await act(async () => {
      resolveSecond({
        created: true,
        pane_id: "p3",
        snapshot: makeSnapshot({
          layout: "split50_50",
          panes: [p1, p2, p3],
          focused_pane_id: "p3",
        }),
      });
      await Promise.resolve();
    });

    await waitFor(() => expect(api.setWorkspaceLayoutTree).toHaveBeenCalledTimes(2));

    expect(api.setWorkspaceLayoutTree).toHaveBeenLastCalledWith(
      "ws-1",
      "split50_50",
      {
        type: "split",
        axis: "col",
        ratio_bp: 500,
        first: { type: "leaf", pane_id: "p1" },
        second: {
          type: "split",
          axis: "row",
          ratio_bp: 500,
          first: { type: "leaf", pane_id: "p2" },
          second: { type: "leaf", pane_id: "p3" },
        },
      },
      ["p1", "p2", "p3"]
    );
  });

  it("tells the user when damaged settings were set aside at startup", async () => {
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(makeSnapshot());
    vi.mocked(api.takeStartupNotice).mockResolvedValueOnce("Tony could not read its settings");
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Tony could not read its settings");
  });

  it("Ctrl+Alt+R opens Tony usage", async () => {
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(makeSnapshot());
    render(<App />);
    await screen.findByRole("button", { name: "Layout: 70 / 30" });
    expect(screen.queryByRole("dialog", { name: "Usage" })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "r", ctrlKey: true, altKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Usage" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(api.openPane).not.toHaveBeenCalled();
  });

  it("Ctrl+Tab cycles workspaces in MRU overlay without waking intermediate workspaces until Ctrl release", async () => {
    const base = makeSnapshot();
    const multiSnap: BootstrapSnapshot = {
      ...base,
      active_workspace_id: "ws-1",
      workspaces: [
        base.workspaces[0],
        {
          ...base.workspaces[0],
          id: "ws-2",
          name: "beta",
          root_dir: "/tmp/beta",
          panes: [
            {
              id: "p-beta",
              title: "Files",
              kind: { type: "files" },
              cwd: null,
              running: false,
            },
          ],
          focused_pane_id: "p-beta",
          layout_tree: null,
        },
        {
          ...base.workspaces[0],
          id: "ws-3",
          name: "gamma",
          root_dir: "/tmp/gamma",
          panes: [
            {
              id: "p-gamma",
              title: "Files",
              kind: { type: "files" },
              cwd: null,
              running: false,
            },
          ],
          focused_pane_id: "p-gamma",
          layout_tree: null,
        },
      ],
    };
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(multiSnap);
    vi.mocked(api.switchWorkspace).mockResolvedValueOnce({
      ...multiSnap,
      active_workspace_id: "ws-3",
    });

    render(<App />);
    await screen.findByText("beta");

    // Hold Ctrl + Tab: opens switcher highlighting ws-2 (index 1), does NOT wake ws-2
    fireEvent.keyDown(window, { key: "Tab", code: "Tab", ctrlKey: true });
    const switcher = await screen.findByRole("dialog", { name: "Switch project" });
    expect(switcher).toHaveAttribute("data-cockpit-overlay", "true");
    expect(api.switchWorkspace).not.toHaveBeenCalled();

    // Tap Tab again while holding Ctrl: highlights ws-3 (index 2), still 0 backend calls
    fireEvent.keyDown(window, { key: "Tab", code: "Tab", ctrlKey: true });
    const options = screen.getAllByRole("option");
    expect(options[2]).toHaveAttribute("aria-selected", "true");
    expect(api.switchWorkspace).not.toHaveBeenCalled();

    // Release Control: commits ws-3 once
    fireEvent.keyUp(window, { key: "Control" });
    await waitFor(() => expect(api.switchWorkspace).toHaveBeenCalledTimes(1));
    expect(api.switchWorkspace).toHaveBeenCalledWith("ws-3");

    // Re-open with Ctrl+Tab and cancel with Escape: zero additional switchWorkspace calls
    fireEvent.keyDown(window, { key: "Tab", code: "Tab", ctrlKey: true });
    await screen.findByRole("dialog", { name: "Switch project" });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Switch project" })).not.toBeInTheDocument();
    expect(api.switchWorkspace).toHaveBeenCalledTimes(1);
  });

  it("Ctrl+Alt+2 jumps directly to the second workspace", async () => {
    const base = makeSnapshot();
    const multiSnap: BootstrapSnapshot = {
      ...base,
      active_workspace_id: "ws-1",
      workspaces: [
        base.workspaces[0],
        {
          ...base.workspaces[0],
          id: "ws-2",
          name: "beta",
          root_dir: "/tmp/beta",
          panes: [
            {
              id: "p-beta",
              title: "Files",
              kind: { type: "files" },
              cwd: null,
              running: false,
            },
          ],
          focused_pane_id: "p-beta",
          layout_tree: null,
        },
      ],
    };
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(multiSnap);
    vi.mocked(api.switchWorkspace).mockResolvedValueOnce({
      ...multiSnap,
      active_workspace_id: "ws-2",
    });

    render(<App />);
    await screen.findByText("beta");

    fireEvent.keyDown(window, { key: "2", code: "Digit2", ctrlKey: true, altKey: true });
    await waitFor(() => expect(api.switchWorkspace).toHaveBeenCalledWith("ws-2"));
  });

  it("Ctrl+Alt+ArrowRight and Ctrl+Alt+] navigate between panes and transfer real DOM focus", async () => {
    const base = makeSnapshot();
    const editorSnap: BootstrapSnapshot = {
      ...base,
      workspaces: [
        {
          ...base.workspaces[0],
          focused_pane_id: "p1",
          panes: [
            {
              id: "p1",
              title: "Files",
              kind: { type: "files" },
              cwd: null,
              running: false,
            },
            {
              id: "p2",
              title: "main.ts",
              kind: { type: "editor", file_path: "/tmp/alpha/main.ts" },
              cwd: null,
              running: false,
            },
          ],
          layout_tree: {
            type: "split",
            axis: "col",
            ratio_bp: 500,
            first: { type: "leaf", pane_id: "p1" },
            second: { type: "leaf", pane_id: "p2" },
          },
        },
      ],
    };
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(editorSnap);
    vi.mocked(api.focusPane).mockResolvedValueOnce({
      ...editorSnap,
      workspaces: [{ ...editorSnap.workspaces[0], focused_pane_id: "p2" }],
    });

    vi.spyOn(api, "readTextFile").mockResolvedValue({
      content: "export {};",
      version: "v1",
      line_ending: "lf",
      mixed_endings: false,
    });
    vi.spyOn(api, "draftLoad").mockResolvedValue(null);

    render(<App />);
    const editorTextarea = await screen.findByRole("textbox", { name: "File editor" });
    expect(document.activeElement).not.toBe(editorTextarea);

    fireEvent.keyDown(window, { key: "ArrowRight", ctrlKey: true, altKey: true });
    await waitFor(() => expect(api.focusPane).toHaveBeenCalledWith("ws-1", "p2"));
    await waitFor(() => expect(document.activeElement).toBe(editorTextarea));
  });

  it("ignores key-repeat on toggle shortcuts so holding Ctrl+K or Ctrl+Alt+F does not double-toggle", async () => {
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(makeSnapshot());
    render(<App />);
    await screen.findByRole("button", { name: "Layout: 70 / 30" });

    fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true, repeat: false });
    expect(await screen.findByRole("dialog", { name: "Search" })).toBeInTheDocument();

    // Key repeat while still holding Ctrl+K must NOT close the palette
    fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true, repeat: true });
    expect(screen.getByRole("dialog", { name: "Search" })).toBeInTheDocument();
  });

  it("advances across multiple panes on rapid Ctrl+Alt+] presses before focusPane IPC resolves", async () => {
    const base = makeSnapshot();
    const threePaneSnap: BootstrapSnapshot = {
      ...base,
      workspaces: [
        {
          ...base.workspaces[0],
          focused_pane_id: "p1",
          panes: [
            makePane("p1", "Files", { type: "files" }),
            makePane("p2", "System", { type: "system" }),
            makePane("p3", "Editor", { type: "editor", file_path: "/tmp/a.txt" }),
          ],
          layout_tree: {
            type: "split",
            axis: "col",
            ratio_bp: 500,
            first: { type: "leaf", pane_id: "p1" },
            second: {
              type: "split",
              axis: "row",
              ratio_bp: 500,
              first: { type: "leaf", pane_id: "p2" },
              second: { type: "leaf", pane_id: "p3" },
            },
          },
        },
      ],
    };
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(threePaneSnap);
    // Keep IPC pending to simulate rapid consecutive shortcuts
    vi.mocked(api.focusPane).mockImplementation(() => new Promise(() => {}));

    render(<App />);
    await screen.findByRole("button", { name: "Layout: 70 / 30" });

    fireEvent.keyDown(window, { key: "]", code: "BracketRight", ctrlKey: true, altKey: true });
    fireEvent.keyDown(window, { key: "]", code: "BracketRight", ctrlKey: true, altKey: true });

    expect(api.focusPane).toHaveBeenNthCalledWith(1, "ws-1", "p2");
    expect(api.focusPane).toHaveBeenNthCalledWith(2, "ws-1", "p3");
  });

  it("commits WorkspaceSwitcher on ControlLeft keyup even when e.key is Unidentified", async () => {
    const base = makeSnapshot();
    const multiSnap: BootstrapSnapshot = {
      ...base,
      active_workspace_id: "ws-1",
      workspaces: [
        base.workspaces[0],
        {
          ...base.workspaces[0],
          id: "ws-2",
          name: "beta",
          root_dir: "/tmp/beta",
          panes: [makePane("p-beta", "Files", { type: "files" })],
          focused_pane_id: "p-beta",
          layout_tree: null,
        },
      ],
    };
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(multiSnap);
    vi.mocked(api.switchWorkspace).mockResolvedValueOnce({
      ...multiSnap,
      active_workspace_id: "ws-2",
    });

    render(<App />);
    await screen.findByText("beta");

    fireEvent.keyDown(window, { key: "Tab", code: "Tab", ctrlKey: true });
    await screen.findByRole("dialog", { name: "Switch project" });

    fireEvent.keyUp(window, { key: "Unidentified", code: "ControlLeft", ctrlKey: false });
    await waitFor(() => expect(api.switchWorkspace).toHaveBeenCalledWith("ws-2"));
  });

  it("handles global shortcuts forwarded from child browser webviews via browser-shortcut event", async () => {
    const { listen } = await import("@tauri-apps/api/event");
    const listeners = new Map<string, (ev: { payload: unknown }) => void>();
    vi.mocked(listen).mockImplementation(async (eventName, handler) => {
      listeners.set(eventName, handler as (ev: { payload: unknown }) => void);
      return () => {
        listeners.delete(eventName);
      };
    });

    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(makeSnapshot());
    render(<App />);
    await screen.findByRole("button", { name: "Layout: 70 / 30" });

    const handler = listeners.get("browser-shortcut");
    expect(handler).toBeDefined();

    act(() => {
      handler?.({
        payload: {
          event_type: "keydown",
          key: "k",
          code: "KeyK",
          ctrl_key: true,
          shift_key: false,
          alt_key: false,
          meta_key: false,
          repeat: false,
        },
      });
    });

    expect(await screen.findByRole("dialog", { name: "Search" })).toBeInTheDocument();
  });

  it("renders the No active workspace resting screen on startup and activates on click", async () => {
    const restingSnap: BootstrapSnapshot = {
      ...makeSnapshot(),
      active_workspace_id: null,
    };
    const activeSnap: BootstrapSnapshot = {
      ...restingSnap,
      active_workspace_id: "ws-1",
    };
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(restingSnap);
    vi.mocked(api.switchWorkspace).mockResolvedValueOnce(activeSnap);

    render(<App />);
    expect(await screen.findByText("tony-the-cat is asleep")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Wake it" }));
    await waitFor(() => expect(api.switchWorkspace).toHaveBeenCalledWith("ws-1"));
  });

  it("asks for confirmation before forcing sleep when deactivateWorkspace reports blockers", async () => {
    const user = userEvent.setup();
    const activeSnap = makeSnapshot();
    const restingSnap: BootstrapSnapshot = { ...activeSnap, active_workspace_id: null };
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(activeSnap);
    vi.mocked(api.deactivateWorkspace)
      .mockResolvedValueOnce({
        snapshot: activeSnap,
        slept: false,
        blockers: [{ pane_id: "p1", title: "Main Shell", reason: "process_running" }],
      })
      .mockResolvedValueOnce({
        snapshot: restingSnap,
        slept: true,
        blockers: [],
      });

    render(<App />);
    fireEvent.contextMenu(await screen.findByRole("button", { name: "tony-the-cat" }));
    await user.click(screen.getByRole("menuitem", { name: "Put to sleep" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Put tony-the-cat to sleep?" });
    expect(dialog).toHaveTextContent("A program is running");

    await user.click(screen.getByRole("button", { name: "Stop them and sleep" }));
    await waitFor(() => expect(api.deactivateWorkspace).toHaveBeenLastCalledWith("ws-1", true));
    expect(await screen.findByText("tony-the-cat is asleep")).toBeInTheDocument();
  });
});

describe("App text sizes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    keepTextSizes([]);
    for (const id of ["p1", "asleep", "gone"]) changeTextSize(id, 1);
  });

  it("forgets the size of closed panes only, also not those of sleeping projects", async () => {
    const snap = makeSnapshot();
    const sleeping: DesktopWorkspace = {
      ...snap.workspaces[0],
      id: "ws-2",
      name: "sleeping",
      panes: [makePane("asleep", "Files")],
    };
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce({
      ...snap,
      workspaces: [...snap.workspaces, sleeping],
    });
    render(<App />);
    await waitFor(() => expect(textSize("gone")).toBe(13));
    expect(textSize("p1")).toBe(14);
    expect(textSize("asleep")).toBe(14);
  });

  it("forgets nothing before the first snapshot", async () => {
    vi.mocked(api.getBootstrapState).mockReturnValueOnce(new Promise(() => {}));
    render(<App />);
    await act(async () => {});
    expect(textSize("gone")).toBe(14);
  });
});

describe("App shortcuts", () => {
  type Listener = (ev: { payload: unknown }) => void;
  const listeners = new Map<string, Listener>();
  const chord = (over: Record<string, unknown>) => ({
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
    code: "",
    key: "",
    ...over,
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    resetAllShortcuts();
    listeners.clear();
    const { listen } = await import("@tauri-apps/api/event");
    vi.mocked(listen).mockImplementation(async (name, handler) => {
      listeners.set(name, handler as Listener);
      return () => {
        listeners.delete(name);
      };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => resetAllShortcuts());
  });

  async function renderWorkspaces() {
    const base = makeSnapshot();
    const [first] = base.workspaces;
    const snap: BootstrapSnapshot = {
      ...base,
      workspaces: [
        first,
        ...["beta", "gamma"].map((name, i) => ({
          ...first,
          id: `ws-${i + 2}`,
          name,
          root_dir: `/tmp/${name}`,
          panes: [makePane(`p-${name}`, "Files")],
          focused_pane_id: `p-${name}`,
        })),
      ],
    };
    vi.mocked(api.getBootstrapState).mockResolvedValueOnce(snap);
    vi.mocked(api.switchWorkspace).mockImplementation(async (id) => ({
      ...snap,
      active_workspace_id: id,
    }));
    render(<App />);
    await screen.findByText("gamma");
  }

  /** Sends a key the way a web page's native handler does. */
  function forward(event_type: "keydown" | "keyup", over: Record<string, unknown> = {}) {
    listeners.get("browser-shortcut")?.({
      payload: {
        event_type,
        key: event_type === "keydown" ? "Tab" : "Control",
        code: event_type === "keydown" ? "Tab" : "ControlLeft",
        ctrl_key: event_type === "keydown",
        shift_key: false,
        alt_key: false,
        meta_key: false,
        ...over,
      },
    });
  }
  const switcher = () => screen.queryByRole("dialog", { name: "Switch project" });
  const palette = () => screen.queryByRole("dialog", { name: "Search" });

  it("switches once when Ctrl+Tab and its release arrive before a render", async () => {
    await renderWorkspaces();
    await act(async () => {
      forward("keydown");
      forward("keyup");
    });
    expect(switcher()).toBeNull();
    expect(vi.mocked(api.switchWorkspace).mock.calls).toEqual([["ws-2"]]);
  });

  it("moves two steps for two quick presses before a render", async () => {
    await renderWorkspaces();
    await act(async () => {
      forward("keydown");
      forward("keydown");
      forward("keyup");
    });
    expect(vi.mocked(api.switchWorkspace).mock.calls).toEqual([["ws-3"]]);
  });

  it("switches once when both the web page and the window report the release", async () => {
    await renderWorkspaces();
    await act(async () => {
      forward("keydown");
      forward("keyup");
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Control", code: "ControlLeft" }));
    });
    expect(api.switchWorkspace).toHaveBeenCalledTimes(1);
  });

  it("survives the focus handover from a web page, but not a later loss of focus", async () => {
    await renderWorkspaces();
    vi.useFakeTimers({ toFake: ["Date"] });
    act(() => forward("keydown"));
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(switcher()).toBeInTheDocument();
    vi.setSystemTime(Date.now() + 400);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(switcher()).toBeNull();
    expect(api.switchWorkspace).not.toHaveBeenCalled();
  });

  it("waits for the modifiers of a changed switcher key", async () => {
    setBinding("workspace-next", "everywhere", chord({ ctrl: true, alt: true, code: "KeyN", key: "n" }));
    await renderWorkspaces();
    const press = { key: "n", code: "KeyN", ctrlKey: true, altKey: true };
    fireEvent.keyDown(window, press);
    expect(switcher()).toHaveTextContent("Keep holding Ctrl+Alt.");
    fireEvent.keyDown(window, press);
    await act(async () => {
      fireEvent.keyUp(window, { key: "Alt", code: "AltLeft", ctrlKey: true });
    });
    expect(vi.mocked(api.switchWorkspace).mock.calls).toEqual([["ws-3"]]);
  });

  it("switches at once on a key without modifiers", async () => {
    setBinding("workspace-next", "everywhere", chord({ code: "F8", key: "F8" }));
    await renderWorkspaces();
    await act(async () => {
      fireEvent.keyDown(window, { key: "F8", code: "F8" });
    });
    expect(switcher()).toBeNull();
    expect(vi.mocked(api.switchWorkspace).mock.calls).toEqual([["ws-2"]]);
  });

  it("leaves Ctrl+K to a focused terminal and opens the palette elsewhere", async () => {
    await renderWorkspaces();
    const terminal = document.createElement("div");
    terminal.dataset.terminalPane = "true";
    const input = document.createElement("textarea");
    terminal.append(input);
    document.body.append(terminal);
    input.focus();
    const ctrlK = { key: "k", code: "KeyK", ctrlKey: true };
    expect(fireEvent.keyDown(input, ctrlK)).toBe(true);
    expect(palette()).toBeNull();
    // The page has the keyboard although the DOM still points at the terminal.
    act(() => forward("keydown", { key: "k", code: "KeyK" }));
    expect(palette()).toBeInTheDocument();
    act(() => forward("keydown", { key: "k", code: "KeyK" }));
    expect(palette()).toBeNull();

    terminal.remove();
    fireEvent.keyDown(window, ctrlK);
    expect(palette()).toBeInTheDocument();
  });

  it("tells web pages which keys to hand over, at startup and after changes", async () => {
    await renderWorkspaces();
    const sent = () => {
      const chords = vi.mocked(api.browserSetShortcutKeys).mock.lastCall?.[0] ?? [];
      return chords.map((c) => `${c.ctrl}${c.alt}${c.shift} ${c.code}`);
    };
    expect(api.browserSetShortcutKeys).toHaveBeenCalledTimes(1);
    expect(sent()).toHaveLength(23);
    expect(sent()).toContain("truefalsefalse Tab");

    act(() => setBinding("usage", "everywhere", chord({ code: "F8", key: "F8" })));
    expect(sent()).toContain("falsefalsefalse F8");
    act(() => setShortcutRecording(true));
    expect(sent()).toEqual([]);
    act(() => setShortcutRecording(false));
    expect(sent()).toHaveLength(23);
    act(() => setShortcutsEnabled(false));
    expect(sent()).toEqual([]);
  });

  it("shows the current keys, or none when shortcuts are off", async () => {
    await renderWorkspaces();
    const search = screen.getByRole("button", { name: "Search" });
    expect(search).toHaveTextContent("Ctrl+K");
    act(() =>
      setBinding("palette", "outsideTerminal", chord({ alt: true, code: "KeyJ", key: "j" }))
    );
    expect(search).toHaveTextContent("Alt+J");
    expect(search).toHaveAttribute("aria-keyshortcuts", "Alt+J");
    act(() => setShortcutsEnabled(false));
    expect(search).not.toHaveTextContent("+");
    expect(search).not.toHaveAttribute("aria-keyshortcuts");
    expect(screen.getByRole("button", { name: "Hide the list" })).not.toHaveAttribute(
      "data-tip-key"
    );
  });
});
