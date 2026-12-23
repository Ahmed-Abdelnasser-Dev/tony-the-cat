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
  const show = (over: Partial<DesktopWorkspace> = {}) => {
    const props = { onSave: vi.fn(), onClose: vi.fn() };
    render(<WorkspaceAppearanceModal workspace={{ ...ws, ...over }} {...props} />);
    return props;
  };
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const search = (value: string) =>
    fireEvent.change(screen.getByRole("searchbox", { name: "Search icons" }), { target: { value } });

  it("saves each choice of icon and color, and shows it on the project", () => {
    const { onSave } = show();
    expect(screen.getByRole("dialog", { name: "Icon and color" })).toHaveTextContent("Tony");
    click("Emerald");
    expect(onSave).toHaveBeenLastCalledWith("ws-1", null, "emerald");
    expect(screen.getByRole("button", { name: "Emerald" })).toHaveAttribute("aria-pressed", "true");
    search("coffee");
    click("Coffee");
    expect(onSave).toHaveBeenLastCalledWith("ws-1", "coffee", "emerald");
    click("No color");
    expect(onSave).toHaveBeenLastCalledWith("ws-1", "coffee", null);
    click("Use the default");
    expect(onSave).toHaveBeenLastCalledWith("ws-1", null, null);
  });

  it("groups the icons, finds a whole group by its name, and says when nothing fits", () => {
    show();
    expect(screen.getByRole("group", { name: "Animals" })).toBeInTheDocument();
    search("animals");
    expect(screen.getByRole("button", { name: "Cat" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Coffee" })).toBeNull();
    search("zzz");
    expect(screen.getByText('No icon called "zzz"')).toBeInTheDocument();
  });

  it("closes with Done", () => {
    const { onClose } = show({ icon: "cat" });
    expect(screen.getByRole("button", { name: "Cat" })).toHaveAttribute("aria-pressed", "true");
    click("Done");
    expect(onClose).toHaveBeenCalled();
  });
});
