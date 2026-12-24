import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { pane, project } from "./components/frame/testData";
import { api, type BootstrapSnapshot } from "./types";

/** Every control of the old window has a place in the new one: spec section 2, "Where today's controls go". */

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("./types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./types")>();
  return { ...mod, api: { ...mod.api } };
});

const snapshot = (): BootstrapSnapshot => ({
  workspaces: [
    project("ws-1", "corner-shop", {
      focused_pane_id: "f1",
      panes: [pane("f1", { title: "Files", kind: { type: "files" } }), pane("s1", { title: "System", kind: { type: "system" } })],
    }),
    project("ws-2", "field-notes"),
  ],
  active_workspace_id: "ws-1",
  available_shells: [],
  available_agents: ["claude"],
  suggested_folders: [],
  integrations: [],
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const item = (name: string | RegExp) => screen.getByRole("menuitem", { name });

beforeEach(() => {
  vi.restoreAllMocks();
  const answers = {
    getBootstrapState: snapshot(),
    takeStartupNotice: null,
    getTelemetry: null,
    listDirEntries: [],
    browserSetShortcutKeys: undefined,
    focusCockpit: undefined,
    switchWorkspace: snapshot(),
    renameWorkspace: snapshot(),
    reorderWorkspaces: snapshot(),
    setWorkspaceKeepAwake: snapshot(),
    parkWorkspaceIdle: snapshot(),
    deactivateWorkspace: { snapshot: snapshot(), slept: true, blockers: [] },
    closePane: snapshot(),
    focusPane: snapshot(),
    openPane: { snapshot: snapshot(), pane: pane("n1"), created: true },
  };
  for (const [name, answer] of Object.entries(answers)) {
    vi.spyOn(api as unknown as Record<string, () => Promise<unknown>>, name).mockResolvedValue(answer);
  }
});

async function start() {
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("button", { name: "corner-shop" });
  return user;
}

async function projectMenu(user: Awaited<ReturnType<typeof start>>, name: string | RegExp) {
  fireEvent.contextMenu(button("corner-shop"));
  await user.click(screen.getByRole(/keep/i.test(String(name)) ? "menuitemcheckbox" : "menuitem", { name }));
}

it("workspace menu and filter box: the projects, and Search", async () => {
  const user = await start();
  await user.click(button("field-notes"));
  expect(api.switchWorkspace).toHaveBeenCalledWith("ws-2");
  await user.click(button("Search"));
  await user.type(screen.getByRole("combobox"), "field-n");
  expect(screen.getByRole("option", { name: /field-notes/ })).toBeInTheDocument();
});

it("sort and new workspace: the + under the projects", async () => {
  const user = await start();
  await user.click(button("Add or sort projects"));
  await user.click(item("Name, Z to A"));
  expect(api.reorderWorkspaces).toHaveBeenCalledWith(["ws-2", "ws-1"]);
  await user.click(button("Add or sort projects"));
  await user.click(item("Open a folder"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

it("rename, icon and color, keep awake, idle, sleep, remove: the project's menu", async () => {
  const user = await start();
  await projectMenu(user, /^Rename/);
  const name = screen.getByRole("textbox", { name: "Project name" });
  await waitFor(() => expect(name).toHaveFocus());
  await user.keyboard("shop{Enter}");
  expect(api.renameWorkspace).toHaveBeenCalledWith("ws-1", "shop");
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "Project name" })).toBeNull());
  await projectMenu(user, "Keep awake");
  expect(api.setWorkspaceKeepAwake).toHaveBeenCalledWith("ws-1", true);
  await projectMenu(user, "Make idle");
  expect(api.parkWorkspaceIdle).toHaveBeenCalledWith("ws-1");
  await projectMenu(user, "Put to sleep");
  expect(api.deactivateWorkspace).toHaveBeenCalledWith("ws-1", false);
  await projectMenu(user, "Change icon and color");
  expect(screen.getByRole("dialog")).toHaveTextContent("corner-shop");
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
  await projectMenu(user, "Remove from Tony");
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("corner-shop");
});

it("order: Alt and the arrow keys", async () => {
  await start();
  fireEvent.keyDown(button("corner-shop"), { key: "ArrowDown", altKey: true });
  expect(api.reorderWorkspaces).toHaveBeenCalledWith(["ws-2", "ws-1"]);
});

it("new pane: the + next to the project's name", async () => {
  const user = await start();
  await user.click(button("New session"));
  await user.click(item("Claude Code"));
  expect(api.openPane).toHaveBeenCalledWith("ws-1", { type: "agent", agent: "claude" }, true, null);
});

it("theme: Settings", async () => {
  const user = await start();
  await user.click(button("Settings"));
  expect(within(screen.getByRole("dialog")).getByRole("radio", { name: "Light" })).toBeInTheDocument();
});

it("close, move and focus: the header of the session", async () => {
  const user = await start();
  const system = screen.getByRole("region", { name: "System" });
  expect(within(system).getByRole("button", { name: "Reorder System" })).toBeInTheDocument();
  await user.click(within(system).getByRole("button", { name: "Close System" }));
  expect(api.closePane).toHaveBeenCalledWith("ws-1", "s1");
});

it("hiding the list leaves only the projects and the sessions", async () => {
  const user = await start();
  await user.click(button("Hide the list"));
  expect(screen.queryByRole("region", { name: "Sessions" })).toBeNull();
  expect(screen.getByRole("navigation", { name: "Projects" })).toBeInTheDocument();
  await user.click(button("Show the list"));
  expect(screen.getByRole("region", { name: "Sessions" })).toBeInTheDocument();
});

it("a file that is already open: its session comes forward instead of a second editor", async () => {
  vi.mocked(api.listDirEntries).mockResolvedValue([
    { name: "main.ts", path: "/p/main.ts", is_dir: false, size_bytes: 1, modified_ms: null, is_hidden: false },
  ]);
  const user = await start();
  await user.dblClick(await screen.findByTitle("/p/main.ts"));
  // `false`: not always a new session.
  expect(api.openPane).toHaveBeenCalledWith("ws-1", { type: "editor", file_path: "/p/main.ts" }, false, null);
});
