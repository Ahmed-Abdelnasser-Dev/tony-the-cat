import { AGENT_BRAND } from "../components/BrandIcons";
import type { SessionMark } from "../components/ui";
import type { AgentKind, DesktopPane, DesktopWorkspace } from "../types";

export interface PaletteAction {
  id: string;
  label: string;
  /** Other words it is found by, such as the name it had before. */
  also?: string[];
  hint?: string;
  icon: "workspace" | "terminal" | "settings" | AgentKind;
  run: () => void;
}

export interface SessionEntry {
  project: DesktopWorkspace;
  pane: DesktopPane;
  mark: SessionMark;
}

export type SearchItem = { id: string } & (
  | { type: "project"; project: DesktopWorkspace }
  | ({ type: "session" } & SessionEntry)
  | { type: "command"; command: PaletteAction }
);

export interface SearchSection {
  heading: "Needs you" | "Projects" | "Sessions" | "Commands";
  items: SearchItem[];
}

export function searchAll(
  query: string,
  projects: DesktopWorkspace[],
  sessions: SessionEntry[],
  commands: PaletteAction[]
): SearchSection[] {
  const wanted = query.trim().toLowerCase();
  const words = wanted.split(/\s+/);
  // Only for someone who begins with it: "to" or "it" alone must not list every project.
  const switching = words[0].length > 2 && "switch".startsWith(words[0]);

  /** Those that contain every word; names that begin with the query first. */
  function matching<T>(from: T[], name: (item: T) => string, others: (item: T) => (string | null | undefined)[]): T[] {
    if (!wanted) return from;
    const begins = (item: T) => Number(name(item).toLowerCase().startsWith(wanted));
    return from
      .filter((item) => {
        const text = [name(item), ...others(item)].join("\n").toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .sort((a, b) => begins(b) - begins(a));
  }

  const foundSessions = matching(
    sessions,
    (s) => s.pane.title,
    ({ project, pane }) => [
      project.name,
      project.git_branch,
      pane.kind.type === "agent" ? AGENT_BRAND[pane.kind.agent].label : null,
    ]
  );
  const asItems = (list: SessionEntry[]): SearchItem[] =>
    list.map((s) => ({ type: "session", id: `session-${s.pane.id}`, ...s }));

  const sections: SearchSection[] = [
    { heading: "Needs you", items: asItems(foundSessions.filter((s) => s.mark === "needs-you")) },
    {
      heading: "Projects",
      items: matching(
        projects,
        (p) => p.name,
        (p) => [p.root_dir, p.git_branch, switching ? "switch to" : null]
      ).map((project) => ({ type: "project", id: `project-${project.id}`, project })),
    },
    // Without a query they would only push the commands out of sight.
    { heading: "Sessions", items: wanted ? asItems(foundSessions.filter((s) => s.mark !== "needs-you")) : [] },
    {
      heading: "Commands",
      items: matching(
        commands,
        (c) => c.label,
        (c) => c.also ?? []
      ).map((command) => ({ type: "command", id: `command-${command.id}`, command })),
    },
  ];
  return sections.filter((s) => s.items.length > 0);
}
