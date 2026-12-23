import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DesktopWorkspace } from "../types";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

function mkWorkspace(id: string, name: string, paneCount = 1): DesktopWorkspace {
  return {
    id,
    name,
    root_dir: `/home/user/${name.toLowerCase()}`,
    git_branch: null,
    layout: "split70_30",
    layout_tree: null,
    focused_pane_id: paneCount > 0 ? `${id}-p1` : null,
    panes: Array.from({ length: paneCount }, (_, i) => ({
      id: `${id}-p${i + 1}`,
      title: `Pane ${i + 1}`,
      kind: { type: "terminal", shell_id: null },
      cwd: null,
      running: false,
    })),
  };
}

describe("WorkspaceSwitcher", () => {
  it("renders nothing when closed", () => {
    const { container } = render(
      <WorkspaceSwitcher
        open={false}
        workspaces={[mkWorkspace("w1", "Alpha"), mkWorkspace("w2", "Beta")]}
        activeWorkspaceId="w1"
        selectedIndex={1}
        holdLabel="Ctrl"
        asleepWorkspaceIds={new Set()}
        onSelectIndex={vi.fn()}
        onCommit={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it("marks overlay with data-cockpit-overlay, tells which is open and which asleep, and commits on click", () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    render(
      <WorkspaceSwitcher
        open={true}
        workspaces={[mkWorkspace("w1", "Alpha", 2), mkWorkspace("w2", "Beta", 1)]}
        activeWorkspaceId="w1"
        selectedIndex={1}
        holdLabel="Ctrl"
        asleepWorkspaceIds={new Set(["w2"])}
        onSelectIndex={vi.fn()}
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );

    const dialog = screen.getByRole("dialog", { name: "Switch project" });
    expect(dialog.getAttribute("data-cockpit-overlay")).toBe("true");
    expect(dialog).toHaveTextContent("Keep holding Ctrl. Let go to switch.");
    expect(screen.getByRole("option", { name: "Alpha, open now" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Beta, asleep" })).toBeInTheDocument();

    const options = screen.getAllByRole("option");
    expect(options[1].getAttribute("aria-selected")).toBe("true");

    fireEvent.click(options[1]);
    expect(onCommit).toHaveBeenCalledWith("w2");
  });
});
