import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusBar } from "./StatusBar";
import type { DesktopWorkspace } from "../types";

const sampleWorkspace: DesktopWorkspace = {
  id: "ws-1",
  name: "tony-the-cat",
  root_dir: "/tmp/kpm",
  git_branch: "main",
  layout: "split70_30",
  focused_pane_id: "p1",
  panes: [],
};

describe("StatusBar", () => {
  it("shows a placeholder when no workspace is active", () => {
    render(<StatusBar workspace={null} />);
    expect(screen.getByRole("contentinfo", { name: "Status bar" })).toBeInTheDocument();
    expect(screen.getByText("No Workspace")).toBeInTheDocument();
  });

  it("shows the workspace name and branch", () => {
    render(<StatusBar workspace={sampleWorkspace} />);
    expect(screen.getByText("tony-the-cat · main")).toBeInTheDocument();
  });

  it("status bar no longer shows system or docker buttons", () => {
    render(<StatusBar workspace={sampleWorkspace} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/System:|Docker/)).not.toBeInTheDocument();
  });
});
