import type { DesktopPane, DesktopWorkspace } from "../../types";

export const pane = (id: string, over: Partial<DesktopPane> = {}): DesktopPane => ({
  id,
  title: id,
  kind: { type: "terminal", shell_id: null },
  cwd: "/home/dev",
  running: true,
  ...over,
});

export const project = (id: string, name: string, over: Partial<DesktopWorkspace> = {}): DesktopWorkspace => ({
  id,
  name,
  root_dir: `/home/dev/${name}`,
  git_branch: "main",
  layout: "split70_30",
  focused_pane_id: null,
  panes: [],
  ...over,
});
