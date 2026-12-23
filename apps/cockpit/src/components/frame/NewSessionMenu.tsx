import { Folder, Gauge, Globe, SquareTerminal } from "lucide-react";
import { DEFAULT_BROWSER_HOME_URL } from "../../lib/browserUrl";
import type { AgentKind, PaneKind, ShellOption } from "../../types";
import { AGENT_BRAND, AgentBrandIcon } from "../BrandIcons";
import { Menu } from "../ui";

export interface NewSessionMenuProps {
  shells: ShellOption[];
  /** Agents found on this computer. Unknown means that every one may work. */
  agents?: AgentKind[];
  onOpenPane: (kind: PaneKind, forceNew: boolean, title?: string) => void;
}

const AGENTS: AgentKind[] = ["claude", "codex", "gemini", "opencode", "ollama"];

export function NewSessionMenu({
  shells,
  agents,
  onOpenPane,
  anchor,
  onClose,
}: NewSessionMenuProps & { anchor: HTMLElement; onClose: () => void }) {
  const terminal = <SquareTerminal size={16} />;
  const missing = (agent: AgentKind) => agents !== undefined && !agents.includes(agent);
  return (
    <Menu
      label="New session"
      anchor={anchor}
      onClose={onClose}
      items={[
        { heading: "Agents" },
        ...AGENTS.map((agent) => ({
          label: agent === "claude" ? "Claude Code" : AGENT_BRAND[agent].label,
          icon: <AgentBrandIcon agent={agent} size={16} />,
          note: missing(agent) ? "not installed" : undefined,
          disabled: missing(agent),
          onSelect: () => onOpenPane({ type: "agent", agent }, true),
        })),
        { heading: "Terminals" },
        ...(shells.length > 0
          ? shells.map((shell) => ({
              label: shell.name,
              icon: terminal,
              note: shell.is_default ? "default" : undefined,
              onSelect: () => onOpenPane({ type: "terminal", shell_id: shell.id }, true, shell.name),
            }))
          : [
              {
                label: "Terminal",
                icon: terminal,
                onSelect: () => onOpenPane({ type: "terminal", shell_id: null }, true, "Terminal"),
              },
            ]),
        { heading: "Tools" },
        {
          label: "Web page",
          icon: <Globe size={16} />,
          onSelect: () => onOpenPane({ type: "webpage", url: DEFAULT_BROWSER_HOME_URL }, true),
        },
        { label: "Files", icon: <Folder size={16} />, onSelect: () => onOpenPane({ type: "files" }, false) },
        {
          label: "System and containers",
          icon: <Gauge size={16} />,
          onSelect: () => onOpenPane({ type: "system" }, false),
        },
      ]}
    />
  );
}
