import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import { EditorView } from "@codemirror/view";
import { noteEnded, noteStarted } from "../lib/agentStatus";
import { changeTextSize, keepTextSizes, textSize } from "../lib/textSize";
import { noteKey, startMotion } from "../lib/motion";
import { CockpitCanvas, type CockpitCanvasProps } from "./CockpitCanvas";
import {
  api,
  type DesktopPane,
  type DesktopWorkspace,
  type LayoutNode,
} from "../types";

// The real one needs a canvas; it has its own tests.
vi.mock("./TerminalPane", () => ({ TerminalPane: () => null }));

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      listDirEntries: vi.fn().mockResolvedValue([]),
      readTextFile: vi.fn().mockResolvedValue({
        content: "hello",
        version: "v1",
        line_ending: "lf",
        mixed_endings: false,
      }),
      browserGetState: vi.fn().mockResolvedValue({ panes: {}, history_by_workspace: {} }),
      browserSavePaneState: vi.fn().mockResolvedValue(undefined),
      browserRecordHistory: vi.fn().mockResolvedValue([]),
      browserShow: vi.fn().mockResolvedValue(undefined),
      browserSetBounds: vi.fn().mockResolvedValue(undefined),
      browserHide: vi.fn().mockResolvedValue(undefined),
      browserHidePane: vi.fn().mockResolvedValue(undefined),
      browserNavigate: vi.fn().mockResolvedValue(undefined),
      browserCloseTab: vi.fn().mockResolvedValue(undefined),
      onBrowserNavigated: vi.fn().mockResolvedValue(() => {}),
      onBrowserTabMeta: vi.fn().mockResolvedValue(() => {}),
      onBrowserLoadError: vi.fn().mockResolvedValue(() => {}),
      onBrowserNewTabRequested: vi.fn().mockResolvedValue(() => {}),
      onBrowserFindResult: vi.fn().mockResolvedValue(() => {}),
    },
  };
});

function makePane(id: string, title: string, kind: DesktopPane["kind"]): DesktopPane {
  return {
    id,
    title,
    kind,
    cwd: "/tmp/ws",
    running: false,
  };
}

function makeWorkspace(panes: DesktopPane[]): DesktopWorkspace {
  return {
    id: "ws-1",
    name: "tony-the-cat",
    root_dir: "/tmp/ws",
    git_branch: "main",
    layout: "split70_30",
    focused_pane_id: panes[0]?.id ?? null,
    panes,
  };
}

function renderCanvas(overrides: Partial<CockpitCanvasProps> = {}) {
  const panes = [
    makePane("p1", "File Explorer", { type: "files" }),
    makePane("p2", "System & Containers", { type: "system" }),
  ];
  const props: CockpitCanvasProps = {
    workspace: makeWorkspace(panes),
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
    ...overrides,
  };
  return { ...render(<CockpitCanvas {...props} />), props };
}

describe("CockpitCanvas", () => {
  afterEach(() => void vi.useRealTimers());

  it("first start: says what to do, and offers the folders it found", async () => {
    const user = userEvent.setup();
    const folder = { name: "corner-shop", path: "/home/dev/corner-shop", source_root: "/home/dev" };
    const { props } = renderCanvas({ workspace: null, visiblePanes: [], suggestions: [folder] });
    expect(screen.getByRole("heading", { name: "Open a project to start" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open a folder" }));
    expect(props.onNewWorkspace).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: /corner-shop/ }));
    expect(props.onOpenFolder).toHaveBeenCalledWith(folder);
  });

  it("says nothing before it knows whether there are projects", () => {
    renderCanvas({ workspace: null, visiblePanes: [], loading: true });
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("empty project: offers what can run here", async () => {
    const user = userEvent.setup();
    const { props } = renderCanvas({ workspace: makeWorkspace([]), visiblePanes: [], agents: ["codex"] });
    expect(screen.getByRole("heading", { name: "What should run in tony-the-cat?" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Claude Code" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Codex" }));
    expect(props.onOpenSession).toHaveBeenLastCalledWith({ type: "agent", agent: "codex" });
    await user.click(screen.getByRole("button", { name: "Terminal" }));
    expect(props.onOpenSession).toHaveBeenLastCalledWith({ type: "terminal", shell_id: null });
  });

  it("asleep: one project offers to wake it, several can be picked", async () => {
    const user = userEvent.setup();
    const onSelectWorkspace = vi.fn();
    const one = makeWorkspace([]);
    const { rerender, props } = renderCanvas({ workspace: null, workspaces: [one], visiblePanes: [], onSelectWorkspace });
    expect(screen.getByRole("heading", { name: "tony-the-cat is asleep" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Wake it" }));
    expect(onSelectWorkspace).toHaveBeenCalledWith(one.id);
    rerender(<CockpitCanvas {...props} workspaces={[one, { ...one, id: "ws-9", name: "field-notes" }]} />);
    await user.click(within(screen.getByRole("list", { name: "Projects" })).getByRole("button", { name: /field-notes/ }));
    expect(onSelectWorkspace).toHaveBeenLastCalledWith("ws-9");
  });

  it("waking: only when it takes long enough to notice", () => {
    vi.useFakeTimers();
    renderCanvas({ workspace: null, workspaces: [makeWorkspace([])], visiblePanes: [], waking: "tony-the-cat" });
    expect(screen.queryByRole("heading", { name: "Waking tony-the-cat" })).toBeNull();
    act(() => void vi.advanceTimersByTime(250));
    expect(screen.getByRole("heading", { name: "Waking tony-the-cat" })).toBeInTheDocument();
    expect(document.querySelectorAll("[data-cat]")).toHaveLength(1);
  });

  it("waking another project leaves the open sessions alone", () => {
    vi.useFakeTimers();
    const panes = [makePane("p1", "Files", { type: "files" })];
    const { rerender, props } = renderCanvas({ workspace: makeWorkspace(panes), visiblePanes: panes });
    const session = screen.getByRole("region", { name: "Files" });
    rerender(<CockpitCanvas {...props} waking="field-notes" />);
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.getByRole("region", { name: "Files" })).toBe(session);
  });

  it("the active session is lighter; nothing gets an outline", () => {
    const panes = [makePane("p1", "Files", { type: "files" }), makePane("p2", "Shell", { type: "terminal", shell_id: null })];
    const { rerender, props } = renderCanvas({ workspace: { ...makeWorkspace(panes), focused_pane_id: "p1" }, visiblePanes: panes });
    const session = (name: string) => screen.getByRole("region", { name });
    expect(session("Files")).toHaveAttribute("data-active", "true");
    expect(session("Shell")).toHaveAttribute("data-active", "false");
    expect(session("Files").style.border).toBe("");
    rerender(<CockpitCanvas {...props} keyboardInPanes={false} />);
    expect(session("Files")).toHaveAttribute("data-active", "false");
  });

  it("its header has the icon to move it by, the title, the status and the actions", async () => {
    const user = userEvent.setup();
    const panes = [makePane("p1", "Files", { type: "files" }), makePane("p2", "Shell", { type: "terminal", shell_id: null })];
    const { props } = renderCanvas({ workspace: makeWorkspace(panes), visiblePanes: panes });
    act(() => noteEnded("p2", 1));
    const shell = within(screen.getByRole("region", { name: "Shell" }));
    expect(shell.getByRole("img", { name: "Ended with an error" })).toBeInTheDocument();
    act(() => noteStarted("p2"));
    // In the tab order although they only show when needed.
    const close = shell.getByRole("button", { name: "Close Shell" });
    expect(close).not.toHaveAttribute("tabindex", "-1");
    expect(shell.getByRole("button", { name: "Reorder Shell" }).querySelector("svg")).not.toBeNull();
    await user.click(shell.getByRole("button", { name: "Show only this session" }));
    expect(props.onToggleFocus).toHaveBeenCalledTimes(1);
  });

  it("renders pane region labels, accessible close buttons, and keyboard-resizable split divider", async () => {
    const user = userEvent.setup();
    const onSplitRatioChange = vi.fn();
    const onClosePane = vi.fn();
    renderCanvas({ splitRatio: 70, onSplitRatioChange, onClosePane });

    expect(screen.getByRole("region", { name: "File Explorer" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "System & Containers" })).toBeInTheDocument();

    const divider = screen.getByRole("separator", { name: "Resize panes" });
    expect(divider).toHaveAttribute("aria-valuenow", "70");
    divider.focus();
    await user.keyboard("{ArrowLeft}");
    expect(onSplitRatioChange).toHaveBeenCalledWith(65);
    await user.keyboard("{ArrowRight}");
    expect(onSplitRatioChange).toHaveBeenCalledWith(75);

    await user.click(screen.getByRole("button", { name: "Close File Explorer" }));
    expect(onClosePane).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }));
  });

  it("reorders panes via keyboard on the reorder handle and pointer drag-and-drop", async () => {
    const user = userEvent.setup();
    const onSwapPanes = vi.fn();
    renderCanvas({ onSwapPanes });

    const p1Handle = screen.getByRole("button", { name: "Reorder File Explorer" });
    p1Handle.focus();
    await user.keyboard("{ArrowRight}");
    expect(onSwapPanes).toHaveBeenCalledWith("p1", "p2");

    onSwapPanes.mockClear();
    const p1Region = screen.getByRole("region", { name: "File Explorer" });
    const p2Region = screen.getByRole("region", { name: "System & Containers" });
    vi.spyOn(p1Region, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 400,
      bottom: 600,
      width: 400,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    vi.spyOn(p2Region, "getBoundingClientRect").mockReturnValue({
      left: 420,
      top: 0,
      right: 800,
      bottom: 600,
      width: 380,
      height: 600,
      x: 420,
      y: 0,
      toJSON: () => {},
    });

    fireEvent.pointerDown(p1Handle, { button: 0, clientX: 40, clientY: 16 });
    fireEvent.pointerMove(window, { clientX: 520, clientY: 120 });
    fireEvent.pointerUp(window, { clientX: 520, clientY: 120 });

    expect(onSwapPanes).toHaveBeenCalledWith("p1", "p2");
  });

  it("renders a separator for every split node in a 2x2 layout with orientation and ratio", () => {
    const panes = [
      makePane("p1", "Pane 1", { type: "files" }),
      makePane("p2", "Pane 2", { type: "system" }),
      makePane("p3", "Pane 3", { type: "files" }),
      makePane("p4", "Pane 4", { type: "system" }),
    ];
    const layoutTree: LayoutNode = {
      type: "split",
      axis: "row",
      ratio_bp: 500,
      first: {
        type: "split",
        axis: "col",
        ratio_bp: 500,
        first: { type: "leaf", pane_id: "p1" },
        second: { type: "leaf", pane_id: "p2" },
      },
      second: {
        type: "split",
        axis: "col",
        ratio_bp: 600,
        first: { type: "leaf", pane_id: "p3" },
        second: { type: "leaf", pane_id: "p4" },
      },
    };

    renderCanvas({
      workspace: makeWorkspace(panes),
      visiblePanes: panes,
      layoutTree,
      onUpdateSplitRatio: vi.fn(),
      onResetSplitRatio: vi.fn(),
      onDropPane: vi.fn(),
    });

    const separators = screen.getAllByRole("separator");
    expect(separators).toHaveLength(3);
    expect(separators.filter((el) => el.getAttribute("aria-orientation") === "horizontal")).toHaveLength(1);
    expect(separators.filter((el) => el.getAttribute("aria-orientation") === "vertical")).toHaveLength(2);
    expect(separators.map((el) => el.getAttribute("aria-valuenow"))).toEqual(["50", "50", "60"]);
  });

  it("resizes and resets dividers via keyboard arrows, Shift+arrows, Home/End, Enter, and pointer drag", async () => {
    const user = userEvent.setup();
    const onUpdateSplitRatio = vi.fn();
    const onResetSplitRatio = vi.fn();
    const panes = [
      makePane("p1", "Pane 1", { type: "files" }),
      makePane("p2", "Pane 2", { type: "system" }),
      makePane("p3", "Pane 3", { type: "files" }),
    ];
    const layoutTree: LayoutNode = {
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
    };

    renderCanvas({
      workspace: makeWorkspace(panes),
      visiblePanes: panes,
      layoutTree,
      onUpdateSplitRatio,
      onResetSplitRatio,
      onDropPane: vi.fn(),
    });

    const separators = screen.getAllByRole("separator");
    const colDivider = separators.find((el) => el.getAttribute("aria-orientation") === "vertical")!;
    const rowDivider = separators.find((el) => el.getAttribute("aria-orientation") === "horizontal")!;

    colDivider.focus();
    await user.keyboard("{ArrowLeft}");
    expect(onUpdateSplitRatio).toHaveBeenLastCalledWith("root", 450);

    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(onUpdateSplitRatio).toHaveBeenLastCalledWith("root", 600);

    await user.keyboard("{Home}");
    expect(onUpdateSplitRatio).toHaveBeenLastCalledWith("root", 168);

    await user.keyboard("{End}");
    expect(onUpdateSplitRatio).toHaveBeenLastCalledWith("root", 832);

    await user.keyboard("{Enter}");
    expect(onResetSplitRatio).toHaveBeenCalledWith("root");

    rowDivider.focus();
    await user.keyboard("{ArrowDown}");
    expect(onUpdateSplitRatio).toHaveBeenLastCalledWith("root.second", 550);

    await user.dblClick(rowDivider);
    expect(onResetSplitRatio).toHaveBeenLastCalledWith("root.second");

    onUpdateSplitRatio.mockClear();
    const canvasRoot = screen.getByLabelText("Open sessions");

    const colBar = colDivider.firstElementChild as HTMLElement;
    expect(colDivider.className).not.toContain("focus-visible:outline-none");
    expect(colDivider.className).toContain("focus-visible:outline-2");
    expect(colBar.className).not.toContain("bg-[var(--color-line-strong)]");
    expect(colBar.className).toContain("group-hover:bg-[var(--color-accent)]");
    expect(colBar.className).toContain("group-focus-visible:bg-[var(--color-accent)]");
    expect(colBar.style.background).toBe("");

    fireEvent.pointerDown(colDivider, { button: 0, clientX: 596, clientY: 200 });
    expect(canvasRoot).toHaveAttribute("data-layout-interacting", "true");
    expect(colBar.style.background).toBe("var(--color-accent)");
    fireEvent.pointerMove(window, { clientX: 716, clientY: 200 });
    fireEvent.pointerUp(window, { clientX: 716, clientY: 200 });
    expect(onUpdateSplitRatio).toHaveBeenCalledWith("root", expect.any(Number));
    expect(canvasRoot).not.toHaveAttribute("data-layout-interacting");
    expect(colBar.style.background).toBe("");
  });

  it("renders floating drag ghost and drop-zone preview ghost, and dispatches onDropPane on release", () => {
    const onDropPane = vi.fn();
    const onLayoutInteractingChange = vi.fn();
    const panes = [
      makePane("p1", "File Explorer", { type: "files" }),
      makePane("p2", "System & Containers", { type: "system" }),
    ];
    const layoutTree: LayoutNode = {
      type: "split",
      axis: "col",
      ratio_bp: 500,
      first: { type: "leaf", pane_id: "p1" },
      second: { type: "leaf", pane_id: "p2" },
    };

    renderCanvas({
      workspace: makeWorkspace(panes),
      visiblePanes: panes,
      layoutTree,
      onUpdateSplitRatio: vi.fn(),
      onResetSplitRatio: vi.fn(),
      onDropPane,
      onLayoutInteractingChange,
    });

    const p1Handle = screen.getByRole("button", { name: "Reorder File Explorer" });
    const canvasRoot = screen.getByLabelText("Open sessions");

    fireEvent.pointerDown(p1Handle, { button: 0, clientX: 40, clientY: 16 });
    fireEvent.pointerMove(window, { clientX: 640, clientY: 400 });

    expect(canvasRoot).toHaveAttribute("data-layout-interacting", "true");
    expect(onLayoutInteractingChange).toHaveBeenCalledWith(true);

    const dragGhost = screen.getByTestId("pane-drag-ghost");
    expect(dragGhost).toHaveAttribute("role", "status");
    expect(dragGhost).toHaveTextContent("File Explorer");

    const dropGhost = screen.getByTestId("drop-zone-ghost");
    expect(dropGhost).toHaveTextContent("Split Left");

    fireEvent.pointerMove(window, { clientX: 600, clientY: 790 });
    expect(screen.getByTestId("drop-zone-ghost")).toHaveTextContent("Split Bottom (Full Width)");

    fireEvent.pointerUp(window, { clientX: 600, clientY: 790 });
    expect(onDropPane).toHaveBeenCalledWith("p1", { kind: "canvas-edge", edge: "bottom" });
    expect(screen.queryByTestId("pane-drag-ghost")).not.toBeInTheDocument();
    expect(screen.queryByTestId("drop-zone-ghost")).not.toBeInTheDocument();
    expect(canvasRoot).not.toHaveAttribute("data-layout-interacting");
    expect(onLayoutInteractingChange).toHaveBeenLastCalledWith(false);

    onDropPane.mockClear();
    fireEvent.pointerDown(p1Handle, { button: 0, clientX: 40, clientY: 16 });
    fireEvent.pointerMove(window, { clientX: 640, clientY: 400 });
    expect(screen.getByTestId("drop-zone-ghost")).toHaveTextContent("Split Left");
    fireEvent.pointerUp(window, { clientX: 640, clientY: 400 });
    expect(onDropPane).toHaveBeenCalledWith("p1", {
      kind: "pane-edge",
      targetPaneId: "p2",
      edge: "left",
    });

    onDropPane.mockClear();
    fireEvent.pointerDown(p1Handle, { button: 0, clientX: 40, clientY: 16 });
    fireEvent.pointerMove(window, { clientX: 900, clientY: 400 });
    expect(screen.getByTestId("drop-zone-ghost")).toHaveTextContent("Swap");
    fireEvent.pointerUp(window, { clientX: 900, clientY: 400 });
    expect(onDropPane).toHaveBeenCalledWith("p1", {
      kind: "swap",
      targetPaneId: "p2",
    });
  });

  it("preserves existing PaneContainer DOM nodes when visiblePanes or layoutTree order changes", () => {
    const p1 = makePane("p1", "File Explorer", { type: "files" });
    const p2 = makePane("p2", "System & Containers", { type: "system" });
    const initialTree: LayoutNode = {
      type: "split",
      axis: "col",
      ratio_bp: 500,
      first: { type: "leaf", pane_id: "p1" },
      second: { type: "leaf", pane_id: "p2" },
    };

    const { rerender, props } = renderCanvas({
      workspace: makeWorkspace([p1, p2]),
      visiblePanes: [p1, p2],
      layoutTree: initialTree,
      onUpdateSplitRatio: vi.fn(),
      onResetSplitRatio: vi.fn(),
      onDropPane: vi.fn(),
    });

    const p1NodeBefore = screen.getByRole("region", { name: "File Explorer" });
    const p2NodeBefore = screen.getByRole("region", { name: "System & Containers" });

    const rearrangedTree: LayoutNode = {
      type: "split",
      axis: "col",
      ratio_bp: 500,
      first: { type: "leaf", pane_id: "p2" },
      second: { type: "leaf", pane_id: "p1" },
    };

    rerender(
      <CockpitCanvas
        {...props}
        workspace={makeWorkspace([p2, p1])}
        visiblePanes={[p2, p1]}
        layoutTree={rearrangedTree}
      />
    );

    expect(screen.getByRole("region", { name: "File Explorer" })).toBe(p1NodeBefore);
    expect(screen.getByRole("region", { name: "System & Containers" })).toBe(p2NodeBefore);
    expect(parseFloat(p2NodeBefore.style.left)).toBe(0);
    expect(parseFloat(p1NodeBefore.style.left)).toBeGreaterThan(500);
  });

  it("expands virtual width for 5+ columns and falls back to compact stack below 680px", () => {
    let resizeCallback: ResizeObserverCallback | null = null;
    const originalRO = globalThis.ResizeObserver;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    try {
      const panes = ["p1", "p2", "p3", "p4", "p5"].map((id, i) =>
        makePane(id, `Pane ${i + 1}`, { type: "files" })
      );
      const colTree: LayoutNode = {
        type: "split",
        axis: "col",
        ratio_bp: 200,
        first: { type: "leaf", pane_id: "p1" },
        second: {
          type: "split",
          axis: "col",
          ratio_bp: 250,
          first: { type: "leaf", pane_id: "p2" },
          second: {
            type: "split",
            axis: "col",
            ratio_bp: 333,
            first: { type: "leaf", pane_id: "p3" },
            second: {
              type: "split",
              axis: "col",
              ratio_bp: 500,
              first: { type: "leaf", pane_id: "p4" },
              second: { type: "leaf", pane_id: "p5" },
            },
          },
        },
      };

      renderCanvas({
        workspace: makeWorkspace(panes),
        visiblePanes: panes,
        layoutTree: colTree,
        onUpdateSplitRatio: vi.fn(),
        onResetSplitRatio: vi.fn(),
        onDropPane: vi.fn(),
      });

      const stage = screen.getByTestId("cockpit-stage");
      act(() => {
        resizeCallback?.(
          [{ contentRect: { width: 900, height: 700 } } as ResizeObserverEntry],
          {} as ResizeObserver
        );
      });

      expect(stage.style.width).toBe("1032px");
      expect(screen.getAllByRole("separator")).toHaveLength(4);
      expect(parseFloat(screen.getByRole("region", { name: "Pane 1" }).style.width)).toBeGreaterThanOrEqual(200);

      act(() => {
        resizeCallback?.(
          [{ contentRect: { width: 640, height: 700 } } as ResizeObserverEntry],
          {} as ResizeObserver
        );
      });

      expect(screen.queryAllByRole("separator")).toHaveLength(0);
      expect(stage.className).toContain("min-h-full");
      const compactPane1 = screen.getByRole("region", { name: "Pane 1" });
      expect(compactPane1.className).toContain("min-h-[220px]");
      expect(compactPane1.className).toContain("flex-1");
      expect(compactPane1.style.height).toBe("220px");
    } finally {
      globalThis.ResizeObserver = originalRO;
    }
  });

  it("fills viewport height for 1-2 panes in compact mode below 680px", () => {
    let resizeCallback: ResizeObserverCallback | null = null;
    const originalRO = globalThis.ResizeObserver;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    try {
      const p1 = makePane("p1", "Pane 1", { type: "files" });
      const p2 = makePane("p2", "Pane 2", { type: "system" });
      const { rerender, props } = renderCanvas({
        workspace: makeWorkspace([p1]),
        visiblePanes: [p1],
        layoutTree: { type: "leaf", pane_id: "p1" },
      });

      act(() => {
        resizeCallback?.(
          [{ contentRect: { width: 640, height: 700 } } as ResizeObserverEntry],
          {} as ResizeObserver
        );
      });

      const stage = screen.getByTestId("cockpit-stage");
      expect(stage.className).toContain("min-h-full");
      expect(stage.className).toContain("relative");
      const singlePane = screen.getByRole("region", { name: "Pane 1" });
      expect(singlePane.className).toContain("flex-1");
      expect(singlePane.style.height).toBe("700px");

      rerender(
        <CockpitCanvas
          {...props}
          workspace={makeWorkspace([p1, p2])}
          visiblePanes={[p1, p2]}
          layoutTree={{
            type: "split",
            axis: "col",
            ratio_bp: 500,
            first: { type: "leaf", pane_id: "p1" },
            second: { type: "leaf", pane_id: "p2" },
          }}
        />
      );

      expect(screen.getByRole("region", { name: "Pane 1" }).style.height).toBe("346px");
      expect(screen.getByRole("region", { name: "Pane 2" }).style.height).toBe("346px");
    } finally {
      globalThis.ResizeObserver = originalRO;
    }
  });

  it("resets active Pane and divider drag state when workspace.id or Focus mode changes mid-drag", () => {
    const onDropPane = vi.fn();
    const onUpdateSplitRatio = vi.fn();
    const panes = [
      makePane("p1", "File Explorer", { type: "files" }),
      makePane("p2", "System & Containers", { type: "system" }),
    ];
    const layoutTree: LayoutNode = {
      type: "split",
      axis: "col",
      ratio_bp: 500,
      first: { type: "leaf", pane_id: "p1" },
      second: { type: "leaf", pane_id: "p2" },
    };

    const { rerender, props } = renderCanvas({
      workspace: makeWorkspace(panes),
      visiblePanes: panes,
      layoutTree,
      onDropPane,
      onUpdateSplitRatio,
      onResetSplitRatio: vi.fn(),
    });

    const canvasRoot = screen.getByLabelText("Open sessions");
    const p1Handle = screen.getByRole("button", { name: "Reorder File Explorer" });

    // Start a Pane drag, then switch workspace.id mid-drag
    fireEvent.pointerDown(p1Handle, { button: 0, clientX: 40, clientY: 16 });
    fireEvent.pointerMove(window, { clientX: 640, clientY: 400 });
    expect(canvasRoot).toHaveAttribute("data-layout-interacting", "true");
    expect(screen.getByTestId("pane-drag-ghost")).toBeInTheDocument();
    expect(screen.getByTestId("drop-zone-ghost")).toBeInTheDocument();

    const ws2: DesktopWorkspace = {
      ...makeWorkspace(panes),
      id: "ws-2",
      name: "workspace-two",
    };
    rerender(<CockpitCanvas {...props} workspace={ws2} />);

    expect(canvasRoot).not.toHaveAttribute("data-layout-interacting");
    expect(screen.queryByTestId("pane-drag-ghost")).not.toBeInTheDocument();
    expect(screen.queryByTestId("drop-zone-ghost")).not.toBeInTheDocument();

    fireEvent.pointerUp(window, { clientX: 640, clientY: 400 });
    expect(onDropPane).not.toHaveBeenCalled();

    // Start a divider drag, then enter Focus mode mid-drag
    const divider = screen.getByRole("separator", { name: "Resize panes" });
    fireEvent.pointerDown(divider, { button: 0, clientX: 596, clientY: 200 });
    expect(canvasRoot).toHaveAttribute("data-layout-interacting", "true");

    rerender(
      <CockpitCanvas
        {...props}
        workspace={{ ...ws2, layout: "focus" }}
        visiblePanes={[panes[0]]}
      />
    );

    expect(canvasRoot).not.toHaveAttribute("data-layout-interacting");
    fireEvent.pointerMove(window, { clientX: 720, clientY: 200 });
    fireEvent.pointerUp(window, { clientX: 720, clientY: 200 });
    expect(onUpdateSplitRatio).not.toHaveBeenCalled();
  });

  it("clamps floating pane-drag-ghost inside the viewport bounds", () => {
    const panes = [
      makePane("p1", "File Explorer", { type: "files" }),
      makePane("p2", "System & Containers", { type: "system" }),
    ];
    renderCanvas({
      workspace: makeWorkspace(panes),
      visiblePanes: panes,
      onDropPane: vi.fn(),
    });

    const p1Handle = screen.getByRole("button", { name: "Reorder File Explorer" });
    fireEvent.pointerDown(p1Handle, { button: 0, clientX: 40, clientY: 16 });
    fireEvent.pointerMove(window, {
      clientX: window.innerWidth + 100,
      clientY: window.innerHeight + 100,
    });

    const dragGhost = screen.getByTestId("pane-drag-ghost");
    expect(parseFloat(dragGhost.style.left)).toBe(Math.max(8, window.innerWidth - 260));
    expect(parseFloat(dragGhost.style.top)).toBe(Math.max(8, window.innerHeight - 90));

    fireEvent.pointerUp(window, { clientX: 100, clientY: 100 });
  });

  it("a browser has its tabs in the header, an editor its Save button", async () => {
    vi.spyOn(api, "readTextFile").mockResolvedValue({ content: "a", version: "v", line_ending: "lf", mixed_endings: false });
    vi.spyOn(api, "draftLoad").mockResolvedValue(null);
    vi.spyOn(api, "draftSave").mockResolvedValue(undefined);
    const panes = [
      makePane("p-web", "Browser", { type: "webpage", url: "http://localhost:5173" }),
      makePane("p-edit", "total.ts", { type: "editor", file_path: "/shop/total.ts" }),
    ];
    renderCanvas({ workspace: makeWorkspace(panes), visiblePanes: panes });
    const header = (name: string) =>
      within(screen.getByRole("region", { name }).querySelector<HTMLElement>("[data-pane-header]")!);
    expect(header("Browser").getByRole("tab", { name: /localhost/ })).toBeInTheDocument();
    expect(header("Browser").getByRole("button", { name: "New tab" })).toBeInTheDocument();

    expect(header("total.ts").queryByRole("button", { name: "Save" })).toBeNull();
    const text = await screen.findByRole("textbox", { name: "File editor" });
    await waitFor(() => expect(text).toHaveTextContent("a"));
    const view = EditorView.findFromDOM(text)!;
    act(() => {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "ab" } });
    });
    expect(header("total.ts").getByText("Unsaved")).toBeInTheDocument();
    expect(header("total.ts").getByRole("button", { name: "Save" })).toBeEnabled();
  });
});

describe("CockpitCanvas text size", () => {
  const panes = [
    makePane("t1", "Shell", { type: "terminal", shell_id: null }),
    makePane("a1", "Claude", { type: "agent", agent: "claude" }),
    makePane("f1", "Files", { type: "files" }),
  ];
  const render3 = () => renderCanvas({ workspace: makeWorkspace(panes), visiblePanes: panes });
  const region = (name: string) => screen.getByRole("region", { name });
  const header = (name: string) =>
    within(region(name).querySelector<HTMLElement>("[data-pane-header]")!);
  const names = (name: string) =>
    header(name)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));
  const openMenu = (name: string) =>
    fireEvent.contextMenu(region(name).querySelector("[data-pane-header]")!);
  const items = () => screen.getAllByRole("menuitem");
  const item = (label: RegExp) => screen.getByRole("menuitem", { name: label });

  beforeEach(() => keepTextSizes([]));

  it("terminals and agents have the two buttons before Expand, other panes do not", () => {
    render3();
    for (const name of ["Shell", "Claude"]) {
      expect(names(name).slice(-4)).toEqual([
        "Smaller text",
        "Larger text",
        "Show only this session",
        `Close ${name}`,
      ]);
    }
    expect(header("Files").queryByRole("button", { name: /text/ })).toBeNull();
    openMenu("Files");
    expect(items().map((i) => i.textContent)).toEqual(["Show only this session", "Close"]);
  });

  it("changes its own pane without moving the focus", async () => {
    const user = userEvent.setup();
    const { props } = render3();
    const button = header("Claude").getByRole("button", { name: "Larger text" });
    // Not prevented would move the keyboard out of the terminal that has it.
    expect(fireEvent.mouseDown(button)).toBe(false);
    await user.click(button);
    await user.click(button);
    await user.click(header("Claude").getByRole("button", { name: "Smaller text" }));
    expect(textSize("a1")).toBe(14);
    expect(textSize("t1")).toBe(13);
    expect(props.onFocusPane).not.toHaveBeenCalled();
  });

  it("stops at 8 and at 28", () => {
    render3();
    const smaller = () => header("Shell").getByRole("button", { name: "Smaller text" });
    const larger = () => header("Shell").getByRole("button", { name: "Larger text" });
    act(() => {
      for (let i = 0; i < 20; i++) changeTextSize("t1", -1);
    });
    expect(smaller()).toBeDisabled();
    expect(larger()).toBeEnabled();
    openMenu("Shell");
    expect(item(/Smaller text/)).toBeDisabled();
    expect(item(/Larger text/)).toBeEnabled();
    act(() => {
      for (let i = 0; i < 30; i++) changeTextSize("t1", 1);
    });
    expect(larger()).toBeDisabled();
    expect(smaller()).toBeEnabled();
    expect(item(/Larger text/)).toBeDisabled();
    expect(item(/Smaller text/)).toBeEnabled();
  });

  it("has the sizes in the title's menu, with their keys", async () => {
    const user = userEvent.setup();
    render3();
    openMenu("Shell");
    expect(items().map((i) => i.textContent)).toEqual([
      "Show only this session",
      "Larger textCtrl++",
      "Smaller textCtrl+-",
      "Normal text sizeCtrl+0",
      "Close",
    ]);
    expect(item(/Normal text size/)).toBeDisabled();
    await user.click(item(/Larger text/));
    expect(textSize("t1")).toBe(14);
    openMenu("Shell");
    await user.click(item(/Normal text size/));
    expect(textSize("t1")).toBe(13);
  });
});

describe("CockpitCanvas motion", () => {
  const animate = vi.fn();
  const cancel = vi.fn();
  let stop: () => void;
  let resize: (width: number, height: number) => void;
  const originalRO = globalThis.ResizeObserver;

  beforeEach(() => {
    animate.mockReset().mockImplementation(() => ({ cancel }));
    cancel.mockReset();
    Element.prototype.animate = animate;
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) {
        resize = (width, height) =>
          act(() => cb([{ contentRect: { width, height } } as ResizeObserverEntry], this as ResizeObserver));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as typeof ResizeObserver;
    stop = startMotion();
  });
  afterEach(() => {
    stop();
    delete (Element.prototype as Partial<Element>).animate;
    globalThis.ResizeObserver = originalRO;
    vi.useRealTimers();
  });

  const files = (id: string) => makePane(id, id, { type: "files" });
  const web = (id: string) => makePane(id, id, { type: "webpage", url: "http://localhost:5173/" });
  const columns = (ratio_bp: number, a = "p1", b = "p2"): LayoutNode => ({
    type: "split",
    axis: "col",
    ratio_bp,
    first: { type: "leaf", pane_id: a },
    second: { type: "leaf", pane_id: b },
  });
  const pane = (name: string) => screen.getByRole("region", { name });
  const two = (panes = [files("p1"), files("p2")]) => {
    const view = renderCanvas({
      workspace: makeWorkspace(panes),
      visiblePanes: panes,
      layoutTree: columns(500),
      onUpdateSplitRatio: vi.fn(),
      onDropPane: vi.fn(),
    });
    const change = (over: Partial<CockpitCanvasProps>) =>
      view.rerender(<CockpitCanvas {...view.props} {...over} />);
    return { ...view, panes, change };
  };

  it("puts a pane in its final box at once and only uncovers it", () => {
    const { change } = two();
    const before = parseFloat(pane("p1").style.width);
    expect(animate).not.toHaveBeenCalled();
    change({ layoutTree: columns(700) });
    expect(parseFloat(pane("p1").style.width)).toBeGreaterThan(before);
    // Only the one that grew.
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.contexts[0]).toBe(pane("p1"));
    expect(animate.mock.calls[0][1]).toEqual({ duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    change({ layoutTree: columns(700) });
    expect(cancel).not.toHaveBeenCalled();
    change({ layoutTree: columns(800) });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it("reads --t-move and --ease from root styles for pane motion", () => {
    document.documentElement.style.setProperty("--t-move", "150ms");
    document.documentElement.style.setProperty("--ease", "cubic-bezier(0.1, 0.2, 0.3, 1)");
    try {
      const { change } = two();
      change({ layoutTree: columns(700) });
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate.mock.calls[0][1]).toEqual({
        duration: 150,
        easing: "cubic-bezier(0.1, 0.2, 0.3, 1)",
      });
    } finally {
      document.documentElement.style.removeProperty("--t-move");
      document.documentElement.style.removeProperty("--ease");
    }
  });

  it("does not animate on the first measurement of the canvas", () => {
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.dataset.testid === "cockpit-viewport") return new DOMRect(0, 0, 900, 600);
      return new DOMRect(0, 0, 1200, 800);
    });
    try {
      two();
      expect(animate).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps a pane on its way in from bringing scrollbars", () => {
    two();
    expect(screen.getByTestId("cockpit-stage")).toHaveClass("overflow-clip");
  });

  it("does not move while a divider is dragged", () => {
    const { change } = two();
    fireEvent.pointerDown(screen.getByRole("separator"), { button: 0, clientX: 600, clientY: 200 });
    change({ layoutTree: columns(700) });
    expect(animate).not.toHaveBeenCalled();
  });

  it("stays static after release while the persisted echo settles, then moves again", () => {
    const { change } = two();
    vi.useFakeTimers();
    fireEvent.pointerDown(screen.getByRole("separator"), { button: 0, clientX: 600, clientY: 200 });
    fireEvent.pointerUp(window, { clientX: 600, clientY: 200 });
    change({ layoutTree: columns(700) });
    expect(animate).not.toHaveBeenCalled();
    // Still static late inside the 300 ms settle window.
    act(() => void vi.advanceTimersByTime(250));
    change({ layoutTree: columns(750) });
    expect(animate).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(50));
    change({ layoutTree: columns(800) });
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("does not move while the window is resized", () => {
    two();
    resize(1400, 900);
    expect(animate).not.toHaveBeenCalled();
  });

  it("does not move after a key", () => {
    const { change } = two();
    noteKey();
    change({ layoutTree: columns(700) });
    expect(animate).not.toHaveBeenCalled();
  });

  it("never clips a web page pane, which may only fade", () => {
    const { change } = two([web("p1"), files("p2")]);
    change({ layoutTree: columns(700) });
    expect(animate).not.toHaveBeenCalled();
  });

  it("marks a new pane, and none of the project shown at start", () => {
    const { change, panes } = two();
    expect(pane("p1")).not.toHaveAttribute("data-enter");
    const more = [...panes, files("p3"), web("w")];
    change({ workspace: makeWorkspace(more), visiblePanes: more, layoutTree: undefined });
    expect(pane("p1")).not.toHaveAttribute("data-enter");
    expect(pane("p3")).toHaveAttribute("data-enter", "new");
    expect(pane("w")).toHaveAttribute("data-enter", "fade");
  });

  it("forgets how a pane came in once it has, so a moved pane does not replay it", () => {
    const { change, panes } = two();
    const more = [...panes, files("p3")];
    change({ workspace: makeWorkspace(more), visiblePanes: more, layoutTree: undefined });
    // jsdom has no AnimationEvent, so React listens for the prefixed name there.
    const ended = (el: Element) => fireEvent(el, new Event("webkitAnimationEnd", { bubbles: true }));
    // Something inside it that ends is not the pane coming in.
    ended(pane("p3").firstElementChild!);
    expect(pane("p3")).toHaveAttribute("data-enter", "new");
    ended(pane("p3"));
    expect(pane("p3")).not.toHaveAttribute("data-enter");
    change({ workspace: makeWorkspace(more), visiblePanes: more });
    expect(pane("p3")).not.toHaveAttribute("data-enter");
  });

  it("another project arrives from the side of the rail it is on", () => {
    const project = (id: string, ids: string[]) => ({
      ...makeWorkspace([...ids.map(files), web(`${id}-web`)]),
      id,
    });
    const [upper, lower] = [project("upper", ["a"]), project("lower", ["b"])];
    const show = (ws: DesktopWorkspace) => ({
      workspace: ws,
      workspaces: [upper, lower],
      visiblePanes: ws.panes,
      layoutTree: undefined,
    });
    const { rerender, props } = renderCanvas(show(upper));
    rerender(<CockpitCanvas {...props} {...show(lower)} />);
    expect(pane("b")).toHaveAttribute("data-enter", "arrive");
    expect(pane("b").style.getPropertyValue("--way")).toBe("10px");
    expect(pane("lower-web")).toHaveAttribute("data-enter", "fade");
    rerender(<CockpitCanvas {...props} {...show(upper)} />);
    expect(pane("a")).toHaveAttribute("data-enter", "arrive");
    expect(pane("a").style.getPropertyValue("--way")).toBe("-10px");
  });

  describe("a pane that goes", () => {
    const copies = () => document.querySelectorAll('[data-testid="cockpit-stage"] > .leaving');

    it("leaves a picture of its header when closed or hidden by Expand", () => {
      const { change, panes } = two();
      change({ visiblePanes: [panes[0]], layoutTree: undefined });
      expect(copies()).toHaveLength(1);
      expect(copies()[0]).toHaveClass("pane", "leave-fade");
      expect(copies()[0]).toHaveTextContent("p2");
      expect(copies()[0].children).toHaveLength(1);
    });

    it("leaves none when the whole project is left", () => {
      const { change } = two();
      const other = [files("x"), files("y")];
      change({ workspace: { ...makeWorkspace(other), id: "ws-2" }, visiblePanes: other, layoutTree: undefined });
      expect(copies()).toHaveLength(0);
    });
  });
});
