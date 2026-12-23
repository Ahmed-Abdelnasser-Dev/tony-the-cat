import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noteKey, startMotion } from "../../lib/motion";
import { SessionList, type SessionListProps } from "./SessionList";
import { DEFAULT_BROWSER_HOME_URL } from "../../lib/browserUrl";
import { sessionLine } from "./sessionLine";
import { pane, project } from "./testData";

const shell = (id: string, is_default: boolean) => ({ id, name: id, program: `/bin/${id}`, args: [], is_default });

function renderList(over: Partial<SessionListProps> = {}) {
  const props: SessionListProps = {
    workspace: project("ws-1", "corner-shop", {
      git_branch: "fix/coupon-tax",
      focused_pane_id: "p1",
      panes: [
        pane("p1", { title: "Fix coupon total", kind: { type: "agent", agent: "claude" } }),
        pane("p2", { title: "total.ts", kind: { type: "editor", file_path: "/home/dev/corner-shop/src/total.ts" } }),
      ],
    }),
    dirtyPanes: {},
    onFocusPane: vi.fn(),
    onClosePane: vi.fn(),
    onRename: vi.fn().mockResolvedValue(undefined),
    newMenu: {
      shells: [shell("zsh", true), shell("bash", false)],
      agents: ["claude", "codex"],
      onOpenPane: vi.fn(),
    },
    ...over,
  };
  return { ...render(<SessionList {...props} />), props };
}

describe("what a session is doing", () => {
  const web = pane("w", { running: false, kind: { type: "webpage", url: "http://localhost:5173/cart?x=1" } });
  const agent = pane("a", { kind: { type: "agent", agent: "claude" } });
  const editor = pane("e", { running: false, cwd: "/p", kind: { type: "editor", file_path: "/p/src/a.ts" } });
  it.each([
    ["the question", agent, "needs-you", "Run the tests?", null, true, "Run the tests?"],
    ["a question without words", agent, "needs-you", null, null, false, "Needs you"],
    ["working", agent, "working", null, null, true, "Working"],
    ["done", agent, "done", null, null, false, "Done"],
    ["an error", agent, "failed", null, 1, false, "Ended with code 1"],
    ["unsaved changes", editor, null, null, null, true, "Unsaved changes"],
    ["the file's folder", editor, null, null, null, false, "src"],
    ["the address", web, null, null, null, false, "localhost:5173/cart"],
    ["running", agent, "running", null, null, false, "Running"],
    ["an agent that waits", agent, null, null, null, false, "Ready"],
    ["ended by itself", { ...agent, running: false }, null, null, 0, false, "Stopped"],
    ["not started", { ...agent, running: false }, null, null, null, false, "Stopped"],
    ["files", pane("f", { running: false, cwd: "/p", kind: { type: "files" } }), null, null, null, false, ""],
  ] as const)("says %s", (_, p, mark, question, code, dirty, line) => {
    expect(sessionLine(p, "/p", mark, question, code, dirty)).toBe(line);
  });

  it("calls a browser on its start page a new tab", () => {
    const fresh = pane("w", { running: false, kind: { type: "webpage", url: DEFAULT_BROWSER_HOME_URL } });
    expect(sessionLine(fresh, "/p", null, null, null, false)).toBe("New tab");
  });

  it("does not break on an address that is not one", () => {
    const odd = pane("w", { running: false, kind: { type: "webpage", url: "not a url" } });
    expect(sessionLine(odd, "/p", null, null, null, false)).toBe("not a url");
  });
});

describe("sessions", () => {
  it("show the project, its branch and what each is doing", () => {
    renderList({ dirtyPanes: { p2: true } });
    const list = screen.getByRole("region", { name: "Sessions" });
    expect(within(list).getByRole("heading", { name: "corner-shop" })).toBeInTheDocument();
    expect(within(list).getByText("fix/coupon-tax").closest("[data-tip]")).toHaveAttribute("data-tip", "fix/coupon-tax");
    expect(within(list).getByRole("button", { name: /^Fix coupon total/ })).toHaveAttribute("aria-current", "true");
    expect(within(list).getByRole("button", { name: /^total\.ts/ })).toHaveTextContent("Unsaved changes");
  });

  it("get the keyboard with a click and close with a button or Delete", async () => {
    const user = userEvent.setup();
    const { props } = renderList();
    await user.click(screen.getByRole("button", { name: /^total\.ts/ }));
    expect(props.onFocusPane).toHaveBeenCalledWith("p2");
    await user.click(screen.getByRole("button", { name: "Close total.ts" }));
    expect(props.onClosePane).toHaveBeenLastCalledWith(expect.objectContaining({ id: "p2" }));
    fireEvent.keyDown(screen.getByRole("button", { name: /^Fix coupon/ }), { key: "Delete" });
    expect(props.onClosePane).toHaveBeenLastCalledWith(expect.objectContaining({ id: "p1" }));
  });

  it("rename the project by clicking its name", async () => {
    const user = userEvent.setup();
    const { props } = renderList();
    await user.click(screen.getByRole("button", { name: "Rename corner-shop" }));
    const input = screen.getByRole("textbox", { name: "Project name" });
    expect(input).toHaveFocus();
    await user.clear(input);
    await user.type(input, "shop{Enter}");
    expect(props.onRename).toHaveBeenCalledWith("shop");
    await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument());
  });
});

describe("new session", () => {
  const open = async (over: Partial<SessionListProps> = {}) => {
    const user = userEvent.setup();
    const { props } = renderList(over);
    const opener = screen.getByRole("button", { name: "New session" });
    await user.click(opener);
    return { user, props, opener, item: (name: string | RegExp) => screen.getByRole("menuitem", { name }) };
  };

  it("offers every agent, shell and tool; missing agents are off", async () => {
    const { item } = await open();
    expect(screen.getAllByRole("menuitem")).toHaveLength(5 + 2 + 3);
    for (const name of [/Claude Code/, /Codex/, /^zsh/, /^bash/]) expect(item(name)).toBeEnabled();
    for (const name of [/Gemini/, /Ollama/, /OpenCode/]) {
      expect(item(name)).toBeDisabled();
      expect(item(name)).toHaveTextContent("not installed");
    }
  });

  it.each([
    [/Codex/, [{ type: "agent", agent: "codex" }, true]],
    [/^bash/, [{ type: "terminal", shell_id: "bash" }, true, "bash"]],
    [/Web page/, [{ type: "webpage", url: expect.any(String) }, true]],
    [/Files/, [{ type: "files" }, false]],
    [/System/, [{ type: "system" }, false]],
  ])("%s opens it", async (name, args) => {
    const { user, props, item } = await open();
    await user.click(item(name));
    expect(props.newMenu.onOpenPane).toHaveBeenCalledWith(...args);
  });

  it("still offers a terminal when no shell was found, and every agent when unknown", async () => {
    const { user, props, item } = await open({ newMenu: { shells: [], onOpenPane: vi.fn() } });
    expect(item(/Gemini/)).toBeEnabled();
    await user.click(item(/Terminal/));
    expect(props.newMenu.onOpenPane).toHaveBeenCalledWith({ type: "terminal", shell_id: null }, true, "Terminal");
  });

  it("closes with Escape and gives the focus back", async () => {
    const { user, opener } = await open();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});

describe("the lighter row", () => {
  let stop: () => void;
  const rows = () => [...document.querySelectorAll("li.session")];
  beforeEach(() => {
    stop = startMotion();
    Object.defineProperties(HTMLElement.prototype, {
      offsetTop: { configurable: true, get() { return Math.max(0, rows().indexOf(this)) * 50; } },
      offsetHeight: { configurable: true, get() { return rows().indexOf(this) === 1 ? 60 : 40; } },
    });
  });
  afterEach(() => {
    stop();
    delete (HTMLElement.prototype as { offsetTop?: number }).offsetTop;
    delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
  });

  const glide = () => document.querySelector<HTMLElement>(".session-glide")!;
  const at = (focused: string | null, id = "ws-1") =>
    project(id, "corner-shop", {
      focused_pane_id: focused,
      panes: [pane("p1", { title: "one" }), pane("p2", { title: "two" })],
    });
  const view = (focused: string | null) => {
    const r = renderList({ workspace: at(focused) });
    return {
      ...r,
      show: (next: string | null, id?: string) => r.rerender(<SessionList {...r.props} workspace={at(next, id)} />),
    };
  };
  const stands = (top: number, height: number) => {
    expect(glide().style.transform).toBe(`translateY(${top}px)`);
    expect(glide().style.height).toBe(`${height}px`);
  };

  it("is one, behind the rows, and glides to the current one", () => {
    const { show } = view("p1");
    expect(document.querySelectorAll(".session-glide")).toHaveLength(1);
    expect(glide().compareDocumentPosition(rows()[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    stands(0, 40);
    expect(glide().style.transition).toBe("none");
    show("p2");
    stands(50, 60);
    expect(glide().style.transition).toBe("");
  });

  it("does not glide to another project", () => {
    const { show } = view("p1");
    show("p2", "ws-2");
    stands(50, 60);
    expect(glide().style.transition).toBe("none");
  });

  it("just stands there after a key", () => {
    const { show } = view("p1");
    noteKey();
    show("p2");
    stands(50, 60);
    expect(glide().style.transition).toBe("none");
  });

  it("is gone without a current session, and does not glide back", () => {
    const { show } = view(null);
    expect(glide()).not.toBeVisible();
    show("p2");
    expect(glide()).toBeVisible();
    expect(glide().style.transition).toBe("none");
  });
});

describe("the list", () => {
  let stop: () => void;
  beforeEach(() => void (stop = startMotion()));
  afterEach(() => {
    stop();
    document.body.replaceChildren();
  });

  it("slides in only when it was shown by hand or by room, not at the start", () => {
    const first = renderList();
    expect(screen.getByRole("region", { name: "Sessions" })).not.toHaveAttribute("data-enter");
    first.unmount();
    renderList({ slidesIn: true });
    expect(screen.getByRole("region", { name: "Sessions" })).toHaveAttribute("data-enter");
  });

  it("leaves a picture that slides out", () => {
    const { unmount } = renderList();
    const list = screen.getByRole("region", { name: "Sessions" });
    const parent = list.parentElement!;
    unmount();
    expect(parent.querySelector(".session-list.leaving.leave-slide")).not.toBeNull();
  });
});
