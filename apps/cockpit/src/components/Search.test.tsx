import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { noteEnded, noteStarted } from "../lib/agentStatus";
import type { PaletteAction } from "../lib/search";
import { pane, project } from "./frame/testData";
import { Search } from "./Search";

const shop = project("w1", "corner-shop", { panes: [pane("p1", { title: "pnpm dev" })] });
const notes = project("w2", "field-notes");

function start() {
  const newTerminal: PaletteAction = { id: "new-term", label: "New terminal", hint: "Ctrl+T", icon: "terminal", run: vi.fn() };
  const props = {
    projects: [shop, notes],
    commands: [newTerminal],
    onProject: vi.fn(),
    onSession: vi.fn(),
    onClose: vi.fn(),
  };
  const view = render(<Search open {...props} />);
  return { ...props, newTerminal, view, user: userEvent.setup(), input: screen.getByRole("combobox", { name: "Search" }) };
}
const chosen = () => screen.getByRole("option", { selected: true });

describe("Search", () => {
  it("is a dialog with headings, and types into the search field at once", () => {
    const { input } = start();
    expect(screen.getByRole("dialog", { name: "Search" })).toHaveAttribute("aria-modal", "true");
    expect(input).toHaveFocus();
    expect(within(screen.getByRole("group", { name: "Projects" })).getAllByRole("option")).toHaveLength(2);
    expect(within(screen.getByRole("group", { name: "Commands" })).getByRole("option")).toHaveTextContent("New terminalCtrl+T");
  });

  it("moves with the arrow keys and names the choice to a screen reader", async () => {
    const { user, input } = start();
    expect(chosen()).toHaveTextContent("corner-shop");
    await user.keyboard("{ArrowDown}");
    expect(chosen()).toHaveTextContent("field-notes");
    expect(input).toHaveAttribute("aria-activedescendant", chosen().id);
    await user.keyboard("{End}");
    expect(chosen()).toHaveTextContent("New terminal");
    await user.keyboard("{ArrowDown}{Home}{ArrowUp}");
    expect(chosen()).toHaveTextContent("corner-shop");
  });

  it("opens a project, a session or a command", async () => {
    const { user, input, onProject, onSession, onClose, newTerminal } = start();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onProject).toHaveBeenCalledWith("w2");
    await user.type(input, "pnpm{Enter}");
    expect(onSession).toHaveBeenCalledWith("w1", "p1");
    await user.clear(input);
    await user.click(screen.getByRole("option", { name: /New terminal/ }));
    expect(newTerminal.run).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("keeps the choice where it is while sessions change by themselves", async () => {
    const { user } = start();
    await user.keyboard("{ArrowDown}");
    act(() => noteEnded("p1", 1));
    expect(chosen()).toHaveTextContent("field-notes");
    act(() => noteStarted("p1"));
  });

  it("shows the looking cat when nothing is found, and clears the search", async () => {
    const { user, input, onProject } = start();
    await user.type(input, "zebra{Enter}");
    expect(screen.getByRole("heading", { name: 'Nothing called "zebra"' })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pet Tony" }).querySelector("svg")).toHaveAttribute("aria-label", "Tony, looking");
    expect(onProject).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
  });

  it("closes on Escape and starts empty the next time", async () => {
    const { user, input, onClose, view, newTerminal: _, ...props } = start();
    await user.type(input, "pnpm{Escape}");
    expect(onClose).toHaveBeenCalled();
    view.rerender(<Search open={false} {...props} onClose={onClose} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    view.rerender(<Search open {...props} onClose={onClose} />);
    expect(screen.getByRole("combobox")).toHaveValue("");
  });

  it("Escape closes the cat's menu first without closing an empty Search", async () => {
    const { user, input, onClose } = start();
    await user.type(input, "zebra");
    const cat = screen.getByRole("button", { name: "Pet Tony" });
    fireEvent.contextMenu(cat);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
