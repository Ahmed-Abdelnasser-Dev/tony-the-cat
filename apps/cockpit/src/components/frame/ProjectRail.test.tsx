import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { noteEnded, noteStarted, startAgentStatus } from "../../lib/agentStatus";
import { api } from "../../types";
import { ProjectRail, type ProjectRailProps } from "./ProjectRail";
import { shortName } from "./shortName";
import { pane, project } from "./testData";

const LONG = "acme-storefront-orders-service";
const projects = () => [
  project("ws-1", "tony-the-cat", { panes: [pane("p1"), pane("p2")] }),
  project("ws-2", LONG, { panes: [pane("p3"), pane("p4")] }),
];

function renderRail(over: Partial<ProjectRailProps> = {}) {
  const props: ProjectRailProps = {
    loading: false,
    workspaces: projects(),
    activeWorkspaceId: "ws-1",
    pendingWorkspaceId: null,
    asleepWorkspaceIds: new Set(),
    listOpen: true,
    onSwitch: vi.fn(),
    onNew: vi.fn(),
    onReorder: vi.fn(),
    menu: {
      onRename: vi.fn().mockResolvedValue(undefined),
      onCustomize: vi.fn(),
      onKeepAwake: vi.fn(),
      onPark: vi.fn(),
      onSleep: vi.fn(),
      onRemove: vi.fn(),
    },
    foot: <div data-testid="foot" />,
    ...over,
  };
  return { ...render(<ProjectRail {...props} />), props };
}

const tile = (name: string | RegExp) => screen.getByRole("button", { name });
const choose = async (user: ReturnType<typeof userEvent.setup>, project: string | RegExp, item: string | RegExp) => {
  fireEvent.contextMenu(tile(project));
  await user.click(screen.getByRole("menuitem", { name: item }));
};

afterEach(() => act(() => ["p1", "p2", "p3", "p4"].forEach(noteStarted)));

describe("projects", () => {
  it("are a landmark that says when it is loading", () => {
    const { rerender, props } = renderRail({ loading: true, workspaces: [] });
    const nav = screen.getByRole("navigation", { name: "Projects" });
    expect(nav).toHaveAttribute("aria-busy", "true");
    rerender(<ProjectRail {...props} loading={false} workspaces={projects()} />);
    expect(nav).toHaveAttribute("aria-busy", "false");
    expect(tile("tony-the-cat")).toHaveAttribute("aria-current", "true");
    expect(tile(LONG)).not.toHaveAttribute("aria-current");
  });

  it("open with a click", async () => {
    const { props } = renderRail();
    await userEvent.click(tile(LONG));
    expect(props.onSwitch).toHaveBeenCalledWith("ws-2");
  });

  it("say when they sleep; the open one never does", () => {
    renderRail({ asleepWorkspaceIds: new Set(["ws-1", "ws-2"]) });
    expect(tile(`${LONG}, asleep`)).toHaveAttribute("data-asleep", "true");
    expect(tile("tony-the-cat")).not.toHaveAttribute("data-asleep");
  });

  it("show only the most urgent thing, and not for the open one", () => {
    renderRail();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    act(() => {
      noteEnded("p1", 1);
      noteEnded("p3", 1);
    });
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(tile(`${LONG}, ended with an error`)).toBeInTheDocument();
    expect(tile("tony-the-cat")).toBeInTheDocument();
  });

  it("put long names on two lines and keep the part that differs", () => {
    expect(shortName("tony-the-cat")).toEqual(["tony-the-cat"]);
    expect(shortName(LONG)).toEqual(["acme-", "…service"]);
    expect(shortName("corner-shop-admin")).toEqual(["corner-shop-", "admin"]);
    expect(shortName("another-project-with-a-long-name-6")).toEqual(["another-", "…long-name-6"]);
    expect(shortName("supercalifragilistic")).toEqual(["supercalifr…"]);
    expect(shortName("")).toEqual([""]);
    for (const n of ["a b c d e f g h i j k l m n o p", "x".repeat(200), "one-" + "y".repeat(90)]) {
      const lines = shortName(n);
      expect(lines.length).toBeLessThanOrEqual(2);
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(12);
    }
  });

  it("show the full name and the sessions when pointed at", async () => {
    renderRail();
    act(() => noteEnded("p3", 1));
    fireEvent.pointerEnter(tile(new RegExp(LONG)));
    const card = await screen.findByRole("tooltip");
    expect(card).toHaveTextContent(LONG);
    expect(card).toHaveTextContent("p4");
    expect(within(card).getByRole("img", { name: "Ended with an error" })).toBeInTheDocument();
    fireEvent.pointerLeave(tile(new RegExp(LONG)));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("use a plain tooltip when the list is hidden, so nothing lies over a page", async () => {
    renderRail({ listOpen: false });
    expect(tile(LONG)).toHaveAttribute("data-tip", LONG);
    fireEvent.pointerEnter(tile(LONG));
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("scroll on their own: the add button and the cat stay", () => {
    renderRail({ workspaces: Array.from({ length: 20 }, (_, i) => project(`w${i}`, `project-${i}`)) });
    const scroller = tile("project-0").closest("[data-rail-scroll]")!;
    expect(scroller).toContainElement(tile("project-19"));
    expect(scroller).not.toContainElement(tile("Add or sort projects"));
    expect(scroller).not.toContainElement(screen.getByTestId("foot"));
  });
});

describe("a new mark", () => {
  const mark = () => document.querySelector('[data-workspace-id="ws-2"] .rail-mark');

  // jsdom has no AnimationEvent, so React listens for the prefixed name there.
  const ended = (el: Element) => fireEvent(el, new Event("webkitAnimationEnd", { bubbles: true }));

  it("pops once", () => {
    const { rerender, props } = renderRail();
    act(() => noteEnded("p3", 1));
    expect(mark()).toHaveAttribute("data-new");
    ended(mark()!);
    expect(mark()).not.toHaveAttribute("data-new");

    rerender(<ProjectRail {...props} activeWorkspaceId="ws-2" />);
    expect(mark()).toBeNull();
    rerender(<ProjectRail {...props} />);
    expect(mark()).not.toHaveAttribute("data-new");
  });

  it("does not pop when its project is left, even if it came while you were there", () => {
    const { rerender, props } = renderRail({ activeWorkspaceId: "ws-2" });
    act(() => noteEnded("p3", 1));
    rerender(<ProjectRail {...props} activeWorkspaceId="ws-1" />);
    expect(mark()).not.toHaveAttribute("data-new");
  });

  it("forgets the mark of a project that is gone", () => {
    const { rerender, props } = renderRail();
    act(() => noteEnded("p3", 1));
    const without = props.workspaces.filter((w) => !w.panes.some((p) => p.id === "p3"));
    rerender(<ProjectRail {...props} workspaces={without} />);
    // Back with the same id, it is seen for the first time: nothing changed, so nothing pops.
    act(() => noteStarted("p3"));
    act(() => noteEnded("p3", 1));
    rerender(<ProjectRail {...props} />);
    expect(mark()).not.toHaveAttribute("data-new");
  });

  it("pops again when it changes", async () => {
    let say!: Parameters<typeof api.onAgentStatus>[0];
    vi.spyOn(api, "onAgentStatus").mockImplementation(async (handler) => {
      say = handler;
      return () => {};
    });
    const stop = startAgentStatus();
    await waitFor(() => expect(say).toBeDefined());
    renderRail();
    act(() => say({ pane_id: "p3", status: { state: "done" } }));
    const first = mark()!;
    ended(first);
    act(() => say({ pane_id: "p4", status: { state: "blocked" } }));
    expect(mark()).toHaveAttribute("data-new");
    expect(mark()).not.toBe(first);
    act(() => ["p3", "p4"].forEach((pane_id) => say({ pane_id, status: null })));
    stop();
  });
});

describe("project menu", () => {
  it("does everything the old one did", async () => {
    const user = userEvent.setup();
    const { props } = renderRail();
    const own = expect.objectContaining({ id: "ws-1" });
    await choose(user, "tony-the-cat", "Change icon and color");
    expect(props.menu.onCustomize).toHaveBeenCalledWith(own);
    await choose(user, "tony-the-cat", "Make idle");
    expect(props.menu.onPark).toHaveBeenCalledWith(own);
    await choose(user, "tony-the-cat", "Put to sleep");
    expect(props.menu.onSleep).toHaveBeenCalledWith(own);
    await choose(user, "tony-the-cat", "Remove from Tony");
    expect(props.menu.onRemove).toHaveBeenCalledWith(own);
    fireEvent.contextMenu(tile("tony-the-cat"));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Keep awake" }));
    expect(props.menu.onKeepAwake).toHaveBeenCalledWith(own);
  });

  it("offers only what fits the project", () => {
    renderRail({ asleepWorkspaceIds: new Set(["ws-2"]) });
    fireEvent.contextMenu(tile(/acme/));
    expect(screen.queryByRole("menuitem", { name: "Make idle" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Put to sleep" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Move down/ })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Move up/ })).toBeInTheDocument();
  });

  it.each([{ key: "F10", shiftKey: true }, { key: "ContextMenu" }])("opens with %o", (init) => {
    renderRail();
    fireEvent.keyDown(tile("tony-the-cat"), init);
    expect(screen.getByRole("menu", { name: "tony-the-cat" })).toBeInTheDocument();
  });

  it("can remove the last project", async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderRail({ workspaces: [projects()[0]] });
    await choose(user, "tony-the-cat", "Remove from Tony");
    expect(props.menu.onRemove).toHaveBeenCalledTimes(1);
    rerender(<ProjectRail {...props} workspaces={[]} activeWorkspaceId={null} />);
    await user.click(tile("Add or sort projects"));
    await user.click(screen.getByRole("menuitem", { name: "Open a folder" }));
    expect(props.onNew).toHaveBeenCalledTimes(1);
  });
});

describe("renaming", () => {
  it("checks for an empty name, saves, and Escape cancels", async () => {
    const user = userEvent.setup();
    const { props } = renderRail();
    await choose(user, "tony-the-cat", /^Rename/);
    const input = screen.getByRole("textbox", { name: "Project name" });
    expect(input).toHaveValue("tony-the-cat");
    await user.clear(input);
    await user.type(input, "   {Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("The name cannot be empty");
    expect(props.menu.onRename).not.toHaveBeenCalled();
    await user.type(input, "cockpit-v2{Enter}");
    expect(props.menu.onRename).toHaveBeenCalledWith("ws-1", "cockpit-v2");
    await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument());

    tile("tony-the-cat").focus();
    await user.keyboard("{F2}");
    await user.type(screen.getByRole("textbox", { name: "Project name" }), "no{Escape}");
    expect(props.menu.onRename).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows why it failed and keeps the text", async () => {
    const user = userEvent.setup();
    const { props } = renderRail();
    vi.mocked(props.menu.onRename).mockRejectedValue("disk full");
    tile("tony-the-cat").focus();
    await user.keyboard("{F2}x{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("disk full");
    expect(screen.getByRole("textbox")).toHaveValue("x");
  });

  it("keeps an in-progress rename open when switching to another app", async () => {
    const user = userEvent.setup();
    renderRail();
    tile("tony-the-cat").focus();
    await user.keyboard("{F2}");
    const input = screen.getByRole("textbox", { name: "Project name" });
    await user.clear(input);
    await user.type(input, "new-name");
    fireEvent(window, new Event("blur"));
    expect(screen.getByRole("textbox", { name: "Project name" })).toHaveValue("new-name");
  });
});

describe("duplicate names", () => {
  it("distinguishes two workspaces with the same name using their parent folder", () => {
    const dupes = [
      { ...projects()[0], id: "ws-a", name: "app", root_dir: "/home/me/work/app" },
      { ...projects()[1], id: "ws-b", name: "app", root_dir: "/home/me/personal/app" },
    ];
    renderRail({ workspaces: dupes, activeWorkspaceId: "ws-a" });
    expect(tile("app (work)")).toBeInTheDocument();
    expect(tile("app (personal)")).toBeInTheDocument();
    expect(tile("app (work)")).toHaveTextContent("work");
    expect(tile("app (personal)")).toHaveTextContent("personal");
  });
});

describe("order", () => {
  it("can be sorted", async () => {
    const user = userEvent.setup();
    const { props } = renderRail();
    const sort = async (name: string) => {
      await user.click(tile("Add or sort projects"));
      await user.click(screen.getByRole("menuitem", { name }));
      return vi.mocked(props.onReorder).mock.lastCall?.[0];
    };
    expect(await sort("Name, A to Z")).toEqual(["ws-2", "ws-1"]);
    expect(await sort("Name, Z to A")).toEqual(["ws-1", "ws-2"]);
    expect(await sort("Active ones first")).toEqual(["ws-1", "ws-2"]);
  });

  it("changes with Alt and the arrow keys", () => {
    const { props } = renderRail();
    fireEvent.keyDown(tile("tony-the-cat"), { key: "ArrowDown", altKey: true });
    expect(props.onReorder).toHaveBeenLastCalledWith(["ws-2", "ws-1"]);
    fireEvent.keyDown(tile(LONG), { key: "ArrowDown", altKey: true });
    expect(props.onReorder).toHaveBeenCalledTimes(1);
  });

  it("changes by dragging", () => {
    const { props } = renderRail();
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    const [first, second] = ["ws-1", "ws-2"].map((id) => document.querySelector(`[data-workspace-id="${id}"]`)!);
    second.getBoundingClientRect = () => new DOMRect(0, 100, 80, 60);
    fireEvent.dragStart(tile("tony-the-cat"), { dataTransfer });
    const over = createEvent.dragOver(second, { dataTransfer });
    Object.defineProperty(over, "clientY", { value: 155 });
    fireEvent(second, over);
    fireEvent.drop(second, { dataTransfer });
    expect(props.onReorder).toHaveBeenCalledWith(["ws-2", "ws-1"]);
    expect(first).toBeInTheDocument();
  });
});
