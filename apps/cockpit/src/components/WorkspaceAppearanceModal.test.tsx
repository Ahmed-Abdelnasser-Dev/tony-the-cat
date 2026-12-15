import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DesktopWorkspace } from "../types";
import { WorkspaceAppearanceModal } from "./WorkspaceAppearanceModal";

const ws: DesktopWorkspace = {
  id: "ws-1",
  name: "Tony",
  root_dir: "/tmp/tony",
  git_branch: "main",
  layout: "split70_30",
  focused_pane_id: null,
  panes: [],
};

describe("WorkspaceAppearanceModal", () => {
  it("allows searching icons, filtering categories, picking color/icon, moving, and resetting", () => {
    const onSave = vi.fn();
    const onMove = vi.fn();
    const onClose = vi.fn();

    render(
      <WorkspaceAppearanceModal
        workspace={ws}
        state="active"
        canMoveUp={true}
        canMoveDown={true}
        onMove={onMove}
        onSave={onSave}
        onClose={onClose}
      />
    );

    expect(screen.getByRole("dialog", { name: "Customize Tony" })).toHaveAttribute(
      "data-cockpit-overlay",
      "true"
    );

    // Pick a color swatch
    fireEvent.click(screen.getByRole("button", { name: "Emerald" }));
    expect(onSave).toHaveBeenLastCalledWith("ws-1", null, "emerald");

    // Filter to Animals category and select Cat
    fireEvent.click(screen.getByRole("tab", { name: "Animals" }));
    fireEvent.click(screen.getByRole("button", { name: "Cat" }));
    expect(onSave).toHaveBeenLastCalledWith("ws-1", "cat", "emerald");

    // Search for food icon
    fireEvent.click(screen.getByRole("tab", { name: "All" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search icons" }), {
      target: { value: "coffee" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Coffee" }));
    expect(onSave).toHaveBeenLastCalledWith("ws-1", "coffee", "emerald");

    // WCAG single-pointer move controls
    fireEvent.click(screen.getByRole("button", { name: "Move Tony up" }));
    expect(onMove).toHaveBeenCalledWith(-1);

    // Reset clears both icon and color
    fireEvent.click(screen.getByRole("button", { name: "Reset to default" }));
    expect(onSave).toHaveBeenLastCalledWith("ws-1", null, null);
  });
});
