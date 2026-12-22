import type { ReactNode } from "react";
import type { DesktopPane, DesktopWorkspace, IdleBlocker } from "../../types";
import { AGENT_BRAND } from "../BrandIcons";
import { PaneKindIcon } from "../PaneKindIcon";
import { Button, Dialog } from "../ui";

interface Answers {
  onCancel: () => void;
  onConfirm: () => void;
  onFallbackFocus?: () => void;
}

/** Asked before something is lost. The safe answer comes first and has the focus. */
function Question({
  title,
  no,
  yes,
  children,
  onCancel,
  onConfirm,
  onFallbackFocus,
}: Answers & { title: string; no: string; yes: string; children: ReactNode }) {
  return (
    <Dialog
      open
      alert
      title={title}
      onClose={onCancel}
      onFallbackFocus={onFallbackFocus}
      footer={
        <>
          <Button kind="quiet" onClick={onCancel}>
            {no}
          </Button>
          <Button kind="danger" onClick={onConfirm}>
            {yes}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

export function CloseQuestion({
  pane,
  reason,
  ...answers
}: Answers & { pane: DesktopPane | null; reason: "process" | "unsaved" }) {
  if (!pane) return null;
  if (reason === "unsaved") {
    return (
      <Question title={`Close ${pane.title} without saving?`} no="Keep editing" yes="Close without saving" {...answers}>
        <p>You changed this file and have not saved it. Closing it loses those changes.</p>
      </Question>
    );
  }
  const running =
    pane.kind.type === "agent"
      ? `${AGENT_BRAND[pane.kind.agent].label} is still running.`
      : "A program is still running in it.";
  return (
    <Question title={`Close "${pane.title}"?`} no="Keep it open" yes="Close session" {...answers}>
      <p>{running} Closing the session stops it.</p>
    </Question>
  );
}

export function RemoveQuestion({
  project,
  running,
  ...answers
}: Answers & {
  project: DesktopWorkspace | null;
  /** How many of its sessions still run something. */
  running: number;
}) {
  if (!project) return null;
  const count = project.panes.length;
  const says = [
    count > 0 && `This closes its ${count === 1 ? "session" : `${count} sessions`}.`,
    running > 0 &&
      (count === 1
        ? "It is still running and would be stopped."
        : `${running} of them ${running === 1 ? "is" : "are"} still running and would be stopped.`),
    "Your files stay where they are.",
  ];
  return (
    <Question title={`Remove ${project.name} from Tony?`} no="Cancel" yes="Remove project" {...answers}>
      <p>{says.filter(Boolean).join(" ")}</p>
    </Question>
  );
}

const REASONS: Record<IdleBlocker["reason"], string> = {
  agent_working: "Still working",
  process_running: "A program is running",
  agent_not_resumable: "Cannot continue its chat later",
  audio_playing: "Playing audio",
  keep_awake: "Set to keep awake",
};

export function BlockerList({ project, blockers }: { project?: DesktopWorkspace; blockers: IdleBlocker[] }) {
  return (
    <ul className="blockers">
      {blockers.map((b) => {
        const kind = project?.panes.find((p) => p.id === b.pane_id)?.kind;
        return (
          <li key={`${b.pane_id}-${b.reason}`} className="dialog-row">
            {kind && <PaneKindIcon kind={kind} />}
            <span className="min-w-0 flex-1 truncate">{b.title}</span>
            <span className="dialog-note">{REASONS[b.reason]}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function SleepQuestion({
  project,
  blockers,
  ...answers
}: Answers & { project: DesktopWorkspace | null; blockers: IdleBlocker[] }) {
  if (!project) return null;
  return (
    <Question title={`Put ${project.name} to sleep?`} no="Cancel" yes="Stop them and sleep" {...answers}>
      <p>This would be interrupted:</p>
      <BlockerList project={project} blockers={blockers} />
    </Question>
  );
}
