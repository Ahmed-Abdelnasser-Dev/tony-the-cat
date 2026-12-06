import type { DesktopWorkspace } from "../types";

export interface StatusBarProps {
  workspace: DesktopWorkspace | null;
}

export function StatusBar({ workspace }: StatusBarProps) {
  const workspaceText = workspace
    ? `${workspace.name}${workspace.git_branch ? ` · ${workspace.git_branch}` : ""}`
    : "No Workspace";

  return (
    <footer
      aria-label="Status bar"
      className="flex h-[28px] min-w-0 shrink-0 items-center justify-between gap-3 px-3 text-[11.5px]"
      style={{
        background: "var(--color-bg-shell)",
        borderTop: "1px solid var(--color-border-subtle)",
      }}
    >
      <div
        className="min-w-0 flex-1 truncate"
        title={workspace ? `${workspace.name} (${workspace.root_dir})` : "No Workspace"}
        style={{ color: "var(--color-text-muted)" }}
      >
        {workspaceText}
      </div>

    </footer>
  );
}
