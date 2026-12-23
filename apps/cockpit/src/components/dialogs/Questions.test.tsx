import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { pane, project } from "../frame/testData";
import { CloseQuestion, RemoveQuestion, SleepQuestion } from "./Questions";

const button = (name: string) => screen.getByRole("button", { name });
const codex = pane("p1", { title: "Fix coupon total", kind: { type: "agent", agent: "codex" } });
const server = pane("p2", { title: "pnpm dev" });
const shop = project("w1", "corner-shop", { panes: [codex, server, pane("p3")] });

/** The safe answer has the focus, so Enter alone never loses anything. */
async function answers(safe: string, danger: string, onCancel: () => void, onConfirm: () => void) {
  const user = userEvent.setup();
  expect(button(safe)).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  expect(onCancel).toHaveBeenCalledTimes(2);
  await user.keyboard("{ArrowRight}");
  expect(button(danger)).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(onConfirm).toHaveBeenCalledTimes(1);
}

describe("questions", () => {
  it("closing a session that still runs", async () => {
    const [onCancel, onConfirm] = [vi.fn(), vi.fn()];
    render(<CloseQuestion pane={codex} reason="process" onCancel={onCancel} onConfirm={onConfirm} />);
    const question = screen.getByRole("alertdialog", { name: 'Close "Fix coupon total"?' });
    expect(question).toHaveAttribute("aria-modal", "true");
    expect(question).toHaveAccessibleDescription("Codex is still running. Closing the session stops it.");
    await answers("Keep it open", "Close session", onCancel, onConfirm);
  });

  it("closing a terminal with a program in it", () => {
    render(<CloseQuestion pane={server} reason="process" onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByRole("alertdialog")).toHaveTextContent("A program is still running in it.");
  });

  it("closing a file that is not saved", async () => {
    const [onCancel, onConfirm] = [vi.fn(), vi.fn()];
    const file = pane("p4", { title: "total.ts", kind: { type: "editor", file_path: "/p/total.ts" } });
    render(<CloseQuestion pane={file} reason="unsaved" onCancel={onCancel} onConfirm={onConfirm} />);
    expect(screen.getByRole("alertdialog", { name: "Close total.ts without saving?" })).toHaveAccessibleDescription(
      "You changed this file and have not saved it. Closing it loses those changes."
    );
    await answers("Keep editing", "Close without saving", onCancel, onConfirm);
  });

  it("removing a project", async () => {
    const [onCancel, onConfirm] = [vi.fn(), vi.fn()];
    render(<RemoveQuestion project={shop} running={2} onCancel={onCancel} onConfirm={onConfirm} />);
    expect(screen.getByRole("alertdialog", { name: "Remove corner-shop from Tony?" })).toHaveAccessibleDescription(
      "This closes its 3 sessions. 2 of them are still running and would be stopped. Your files stay where they are."
    );
    await answers("Cancel", "Remove project", onCancel, onConfirm);
  });

  it("removing a project where nothing runs, or that is empty", () => {
    const view = render(
      <RemoveQuestion project={{ ...shop, panes: [server] }} running={0} onCancel={vi.fn()} onConfirm={vi.fn()} />
    );
    expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
      "This closes its session. Your files stay where they are."
    );
    view.rerender(<RemoveQuestion project={{ ...shop, panes: [] }} running={0} onCancel={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription("Your files stay where they are.");
  });

  it("putting a project to sleep names everything that would be lost", async () => {
    const [onCancel, onConfirm] = [vi.fn(), vi.fn()];
    render(
      <SleepQuestion
        project={shop}
        blockers={[
          { pane_id: "p1", title: "Fix coupon total", reason: "agent_working" },
          { pane_id: "p2", title: "pnpm dev", reason: "process_running" },
          { pane_id: "p1", title: "Fix coupon total", reason: "agent_not_resumable" },
        ]}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
    expect(screen.getByRole("alertdialog", { name: "Put corner-shop to sleep?" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Fix coupon totalStill working",
      "pnpm devA program is running",
      "Fix coupon totalCannot continue its chat later",
    ]);
    await answers("Cancel", "Stop them and sleep", onCancel, onConfirm);
  });

  it("shows nothing without something to ask about", () => {
    render(
      <>
        <CloseQuestion pane={null} reason="process" onCancel={vi.fn()} onConfirm={vi.fn()} />
        <RemoveQuestion project={null} running={0} onCancel={vi.fn()} onConfirm={vi.fn()} />
        <SleepQuestion project={null} blockers={[]} onCancel={vi.fn()} onConfirm={vi.fn()} />
      </>
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
