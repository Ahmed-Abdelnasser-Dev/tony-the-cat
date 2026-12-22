import { DEFAULT_BROWSER_HOME_URL } from "../../lib/browserUrl";
import type { DesktopPane } from "../../types";
import type { SessionMark } from "../ui";

function inside(root: string, path: string): string {
  return path.startsWith(`${root}/`) || path.startsWith(`${root}\\`) ? path.slice(root.length + 1) : path;
}

function address(url: string): string {
  try {
    const { host, pathname } = new URL(url);
    return host ? host + (pathname === "/" ? "" : pathname) : url;
  } catch {
    return url;
  }
}

/** One line on what a session is doing. */
export function sessionLine(
  pane: DesktopPane,
  rootDir: string,
  mark: SessionMark,
  question: string | null,
  endedCode: number | null,
  dirty: boolean
): string {
  if (mark === "needs-you") return question || "Needs you";
  if (mark === "working") return "Working";
  if (mark === "done") return "Done";
  if (mark === "failed") return `Ended with code ${endedCode}`;
  const { kind } = pane;
  switch (kind.type) {
    case "editor":
      if (dirty) return "Unsaved changes";
      return inside(rootDir, kind.file_path ?? "").replace(/[\\/]?[^\\/]*$/, "");
    case "webpage":
      return kind.url === DEFAULT_BROWSER_HOME_URL ? "New tab" : address(kind.url);
    case "files":
    case "system":
      return "";
  }
  if (!pane.running || endedCode !== null) return "Stopped";
  return mark === "running" ? "Running" : "Ready";
}
