import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TonyUsageModal, formatBytes } from "./TonyUsage";
import { api, type TelemetrySnapshot, type TonyUsage } from "../types";

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      getTelemetry: vi.fn(),
      getTonyUsage: vi.fn(),
      makeWorkspaceIdle: vi.fn(),
      setWorkspaceKeepAwake: vi.fn(),
      startContainer: vi.fn(),
      stopContainer: vi.fn(),
    },
  };
});

const MB = 1024 * 1024;
const GB = 1024 * MB;

const telemetry: TelemetrySnapshot = {
  cpu_percent: 23,
  ram_used_bytes: 18 * GB,
  ram_total_bytes: 32 * GB,
  gpu: { status: "available", name: "RTX", util_percent: 12, vram_used_mb: 1, vram_total_mb: 2 },
  net_rx_bytes_per_sec: 0,
  net_tx_bytes_per_sec: 0,
  docker: { status: "running", running_count: 1, total_count: 1, containers: [] },
  top_processes: [],
};

function usage(): TonyUsage {
  return {
    total_bytes: 3 * GB,
    saved_bytes: 2 * GB,
    app_core_bytes: 600 * MB,
    app_core: [],
    sampled_ms_ago: 100,
    workspaces: [
      {
        id: "ws-1",
        name: "Mea Cuisine",
        active: true,
        asleep: false,
        keep_awake: false,
        bytes: 1 * GB,
        panes: [
          {
            id: "p1",
            title: "Claude",
            kind: "agent",
            state: "working",
            bytes: 800 * MB,
            processes: [{ pid: 7, name: "node.exe", bytes: 100 * MB }],
            tabs_live: 0,
            tabs_asleep: 0,
          },
        ],
      },
      {
        id: "ws-2",
        name: "Bloom",
        active: false,
        asleep: false,
        keep_awake: false,
        bytes: 500 * MB,
        panes: [],
      },
      {
        id: "ws-3",
        name: "Napper",
        active: false,
        asleep: true,
        keep_awake: false,
        bytes: 0,
        panes: [],
      },
    ],
  };
}

function renderModal(props: Partial<React.ComponentProps<typeof TonyUsageModal>> = {}) {
  const onClose = vi.fn();
  const onSwitchWorkspace = vi.fn();
  render(
    <TonyUsageModal
      open
      onClose={onClose}
      activeWorkspaceId="ws-1"
      onSwitchWorkspace={onSwitchWorkspace}
      {...props}
    />
  );
  return { onClose, onSwitchWorkspace };
}

describe("TonyUsageModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getTonyUsage).mockResolvedValue(usage());
    vi.mocked(api.getTelemetry).mockResolvedValue(telemetry);
  });

  it("reads the PC only while open", async () => {
    const props = { activeWorkspaceId: "ws-1", onSwitchWorkspace: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(<TonyUsageModal open={false} {...props} />);
    await act(async () => {});
    expect(api.getTelemetry).not.toHaveBeenCalled();
    rerender(<TonyUsageModal open {...props} />);
    expect(await screen.findByLabelText("Whole PC usage")).toHaveTextContent("23%");
    expect(api.getTelemetry).toHaveBeenCalledTimes(1);
  });

  it("shows the result of stopping a container at once", async () => {
    const container = { id: "c1", name: "shop-db", image: "postgres", status: "Up", state: "running", ports: "" };
    vi.mocked(api.getTelemetry).mockResolvedValue({
      ...telemetry,
      docker: { status: "running", running_count: 1, total_count: 1, containers: [container] },
    } as never);
    vi.mocked(api.stopContainer).mockResolvedValue({
      ...telemetry,
      docker: { status: "running", running_count: 0, total_count: 1, containers: [{ ...container, state: "exited" }] },
    } as never);
    renderModal();
    await userEvent.click(await screen.findByRole("button", { name: /1 running/ }));
    await userEvent.click(screen.getByRole("button", { name: /stop/i }));
    expect(await screen.findByRole("button", { name: /0 running/ })).toBeInTheDocument();
  });

  it("renders total saved and workspace rows", async () => {
    renderModal();
    expect((await screen.findByText("Total")).parentElement).toHaveTextContent("3.0 GB");
    expect(screen.getByText("Sleeping projects save 2.0 GB")).toBeInTheDocument();
    expect(screen.getByText("Mea Cuisine")).toBeInTheDocument();
    expect(screen.getByText("Bloom")).toBeInTheDocument();
    expect(screen.getByText("Napper")).toBeInTheDocument();
    expect(screen.getByText("Tony itself")).toBeInTheDocument();
    expect(api.getTonyUsage).toHaveBeenCalledWith(true);
  });

  it("renders 3 semi-circle gauges and structured Projects and Docker cards", async () => {
    renderModal();
    const dialog = await screen.findByRole("dialog", { name: "Usage" });
    await screen.findByText("Mea Cuisine");

    const meters = within(dialog).getAllByRole("meter");
    expect(meters.map((m) => m.getAttribute("aria-label"))).toEqual([
      "Processor",
      "Memory",
      "Graphics",
    ]);
    expect(meters[0]).toHaveAttribute("aria-valuenow", "23");
    expect(meters[2]).toHaveAttribute("aria-valuenow", "12");

    expect(dialog.querySelectorAll(".usage-card").length).toBeGreaterThanOrEqual(2);
    expect(within(dialog).getByRole("heading", { name: "Projects" })).toBeInTheDocument();
    expect(within(dialog).getByText(/Docker containers/)).toBeInTheDocument();
    expect(dialog.querySelectorAll(".usage-pill").length).toBeGreaterThanOrEqual(3);
  });

  it("sleep with blockers asks for confirmation then forces", async () => {
    const user = userEvent.setup();
    vi.mocked(api.makeWorkspaceIdle)
      .mockResolvedValueOnce({
        slept: false,
        blockers: [
          { pane_id: "p9", title: "Claude", reason: "agent_working" },
          { pane_id: "p8", title: "Terminal", reason: "process_running" },
        ],
      })
      .mockResolvedValueOnce({ slept: true, blockers: [] });
    renderModal();
    await screen.findByText("Bloom");

    await user.click(screen.getByRole("button", { name: "Put Bloom to sleep" }));
    expect(api.makeWorkspaceIdle).toHaveBeenCalledWith("ws-2", false);
    expect(await screen.findByText("Still working")).toBeInTheDocument();
    expect(screen.getByText("A program is running")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Stop them and sleep" }));
    expect(api.makeWorkspaceIdle).toHaveBeenLastCalledWith("ws-2", true);
    await waitFor(() => expect(screen.queryByText("Still working")).not.toBeInTheDocument());
  });

  it("cancel dismisses the blocker confirmation without forcing", async () => {
    const user = userEvent.setup();
    vi.mocked(api.makeWorkspaceIdle).mockResolvedValueOnce({
      slept: false,
      blockers: [{ pane_id: "p9", title: "Claude", reason: "agent_not_resumable" }],
    });
    renderModal();
    await user.click(await screen.findByRole("button", { name: "Put Bloom to sleep" }));
    expect(await screen.findByText("Cannot continue its chat later")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText(/Cannot continue/)).not.toBeInTheDocument();
    expect(api.makeWorkspaceIdle).toHaveBeenCalledTimes(1);
  });

  it("only offers sleep for inactive awake workspaces", async () => {
    renderModal();
    await screen.findByText("Bloom");
    expect(screen.queryByRole("button", { name: "Put Mea Cuisine to sleep" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Put Napper to sleep" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Wake Bloom" })).not.toBeInTheDocument();
  });

  it("wake switches to the workspace", async () => {
    const user = userEvent.setup();
    const { onSwitchWorkspace, onClose } = renderModal();
    await user.click(await screen.findByRole("button", { name: "Wake Napper" }));
    expect(onSwitchWorkspace).toHaveBeenCalledWith("ws-3");
    expect(onClose).toHaveBeenCalled();
  });

  it("keep awake toggles via api", async () => {
    const user = userEvent.setup();
    vi.mocked(api.setWorkspaceKeepAwake).mockResolvedValue({} as never);
    const onSnapshot = vi.fn();
    renderModal({ onSnapshot });
    await user.click(await screen.findByRole("switch", { name: "Keep awake Bloom" }));
    expect(api.setWorkspaceKeepAwake).toHaveBeenCalledWith("ws-2", true);
    await waitFor(() => expect(onSnapshot).toHaveBeenCalled());
  });

  it("expands a workspace to show panes and processes", async () => {
    const user = userEvent.setup();
    renderModal();
    await screen.findByText("Mea Cuisine");
    await user.click(screen.getByRole("button", { name: /Mea Cuisine/ }));
    expect(screen.getByText("Claude")).toBeInTheDocument();
    expect(screen.getByText("Working")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Claude/ }));
    expect(screen.getByText("node.exe")).toBeInTheDocument();
  });

  it("dialog is aria-modal and Escape closes", async () => {
    const user = userEvent.setup();
    const { onClose } = renderModal();
    const dialog = await screen.findByRole("dialog", { name: "Usage" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("renders nothing and does not poll when closed", () => {
    renderModal({ open: false });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.getTonyUsage).not.toHaveBeenCalled();
  });
});

describe("TonyUsageModal polling and in-flight state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.mocked(api.getTonyUsage).mockResolvedValue(usage());
    vi.mocked(api.getTelemetry).mockResolvedValue(telemetry);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const flush = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it("polls every 3 s while open and stops after close", async () => {
    const view = render(
      <TonyUsageModal open onClose={vi.fn()} activeWorkspaceId="ws-1" onSwitchWorkspace={vi.fn()} />
    );
    await flush(0);
    expect(api.getTonyUsage).toHaveBeenCalledTimes(1);
    expect(api.getTonyUsage).toHaveBeenLastCalledWith(true);
    await flush(3000);
    expect(api.getTonyUsage).toHaveBeenCalledTimes(2);
    expect(api.getTonyUsage).toHaveBeenLastCalledWith(false);
    await flush(3000);
    expect(api.getTonyUsage).toHaveBeenCalledTimes(3);
    view.rerender(
      <TonyUsageModal open={false} onClose={vi.fn()} activeWorkspaceId="ws-1" onSwitchWorkspace={vi.fn()} />
    );
    await flush(10000);
    expect(api.getTonyUsage).toHaveBeenCalledTimes(3);
  });

  it("does not stack requests while one is in flight", async () => {
    vi.mocked(api.getTonyUsage).mockImplementation(() => new Promise(() => {}));
    render(
      <TonyUsageModal open onClose={vi.fn()} activeWorkspaceId="ws-1" onSwitchWorkspace={vi.fn()} />
    );
    await flush(10000);
    expect(api.getTonyUsage).toHaveBeenCalledTimes(1);
  });

  it("ignores a response that resolves after close", async () => {
    let resolve!: (u: TonyUsage) => void;
    vi.mocked(api.getTonyUsage).mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    const props = { activeWorkspaceId: "ws-1", onSwitchWorkspace: vi.fn(), onClose: vi.fn() };
    const view = render(<TonyUsageModal open {...props} />);
    await flush(0);
    view.rerender(<TonyUsageModal open={false} {...props} />);
    vi.mocked(api.getTonyUsage).mockImplementation(() => new Promise(() => {}));
    view.rerender(<TonyUsageModal open {...props} />);
    await act(async () => { resolve(usage()); });
    expect(screen.queryByText("Mea Cuisine")).not.toBeInTheDocument();
    expect(screen.getByText("Measuring Tony...")).toBeInTheDocument();
  });

  it("shows the error text when make idle rejects", async () => {
    vi.mocked(api.makeWorkspaceIdle).mockRejectedValueOnce("workspace is active");
    render(
      <TonyUsageModal open onClose={vi.fn()} activeWorkspaceId="ws-1" onSwitchWorkspace={vi.fn()} />
    );
    await flush(0);
    fireEvent.click(screen.getByRole("button", { name: "Put Bloom to sleep" }));
    await flush(0);
    expect(screen.getByRole("alert")).toHaveTextContent("workspace is active");
  });

  it("disables make idle and keep awake while their request is in flight", async () => {
    vi.mocked(api.makeWorkspaceIdle).mockImplementation(() => new Promise(() => {}));
    vi.mocked(api.setWorkspaceKeepAwake).mockImplementation(() => new Promise(() => {}));
    render(
      <TonyUsageModal open onClose={vi.fn()} activeWorkspaceId="ws-1" onSwitchWorkspace={vi.fn()} />
    );
    await flush(0);
    fireEvent.click(screen.getByRole("button", { name: "Put Bloom to sleep" }));
    await flush(0);
    expect(screen.getByRole("button", { name: "Put Bloom to sleep" })).toBeDisabled();
    fireEvent.click(screen.getByRole("switch", { name: "Keep awake Bloom" }));
    await flush(0);
    expect(screen.getByRole("switch", { name: "Keep awake Bloom" })).toBeDisabled();
  });

  it("clears the confirm panel when the workspace is no longer eligible", async () => {
    vi.mocked(api.makeWorkspaceIdle).mockResolvedValueOnce({
      slept: false,
      blockers: [{ pane_id: "p9", title: "Claude", reason: "agent_working" }],
    });
    render(
      <TonyUsageModal open onClose={vi.fn()} activeWorkspaceId="ws-1" onSwitchWorkspace={vi.fn()} />
    );
    await flush(0);
    fireEvent.click(screen.getByRole("button", { name: "Put Bloom to sleep" }));
    await flush(0);
    expect(screen.getByText("Still working")).toBeInTheDocument();
    const u = usage();
    u.workspaces[1].asleep = true;
    vi.mocked(api.getTonyUsage).mockResolvedValue(u);
    await flush(3000);
    expect(screen.queryByText("Still working")).not.toBeInTheDocument();
  });
});

describe("formatBytes", () => {
  it("formats MB and GB", () => {
    expect(formatBytes(0)).toBe("0 MB");
    expect(formatBytes(512 * MB)).toBe("512 MB");
    expect(formatBytes(1023 * MB)).toBe("1023 MB");
    expect(formatBytes(1 * GB)).toBe("1.0 GB");
    expect(formatBytes(1.55 * GB)).toBe("1.6 GB");
  });
});
