import type { ReactNode } from "react";

/** What a session has to say. `null` says nothing. */
export type SessionMark = "working" | "needs-you" | "done" | "failed" | "running" | null;

const MARKS: Record<Exclude<SessionMark, null>, { name: string; shape: string; draw: ReactNode }> = {
  working: { name: "Working", shape: "ring", draw: <path d="M12 3a9 9 0 1 0 9 9" /> },
  "needs-you": {
    name: "Needs you",
    shape: "bubble",
    draw: (
      <path
        fill="currentColor"
        d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z"
      />
    ),
  },
  done: { name: "Done", shape: "check", draw: <path d="M5 13l4.5 4.5L19 7" /> },
  failed: {
    name: "Ended with an error",
    shape: "triangle",
    draw: <path d="M12 3 22 20H2ZM12 10v4M12 17v.2" />,
  },
  running: { name: "Running", shape: "dot", draw: <circle cx="12" cy="12" r="3" fill="currentColor" /> },
};

export function markName(status: SessionMark): string | null {
  return status && MARKS[status].name;
}

export function StatusMark({ status, size = 16 }: { status: SessionMark; size?: number }) {
  if (!status) return null;
  const { name, shape, draw } = MARKS[status];
  return (
    <svg
      role="img"
      aria-label={name}
      data-shape={shape}
      data-status={status}
      className="ui-status"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {draw}
    </svg>
  );
}
