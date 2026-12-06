import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import {
  api,
  type BootstrapSnapshot,
  type IdleBlocker,
  type IdleBlockerReason,
  type PaneUsage,
  type TelemetrySnapshot,
  type TonyUsage,
  type WorkspaceUsage,
} from "../types";
import { useDialogEscapeAndRestore } from "./Overlays";

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const POLL_MS = 3000;

export function formatBytes(n: number): string {
  if (n <= 0) return "0 MB";
  if (n < GIB) return `${Math.round(n / MIB)} MB`;
  return `${(n / GIB).toFixed(1)} GB`;
}

export function blockerText(b: Pick<IdleBlocker, "title" | "reason">): string {
  const map: Record<IdleBlockerReason, string> = {
    agent_working: `${b.title} is still working`,
    process_running: `A program is running in ${b.title}`,
    agent_not_resumable: `${b.title} can't resume its chat after stopping`,
    audio_playing: `${b.title} is playing audio`,
    keep_awake: `${b.title} is set to keep awake`,
  };
  return map[b.reason];
}

const mutedStyle = { color: "var(--color-text-muted)" } as const;
const cardStyle = {
  background: "var(--color-bg-canvas)",
  border: "1px solid var(--color-border-subtle)",
} as const;

export function PcStrip({ telemetry }: { telemetry: TelemetrySnapshot | null }) {
  if (!telemetry) {
    return (
      <div className="text-[12px]" style={mutedStyle}>
        PC: sampling...
      </div>
    );
  }
  const cpu = telemetry.cpu_percent === null ? "--" : `${telemetry.cpu_percent.toFixed(0)}%`;
  const gpu =
    telemetry.gpu.status === "available" && telemetry.gpu.util_percent !== null
      ? `${telemetry.gpu.util_percent.toFixed(0)}%`
      : "n/a";
  return (
    <div className="text-[12px] tabular-nums" aria-label="Whole PC usage">
      <span style={mutedStyle}>PC </span>
      <span>
        CPU {cpu} · RAM {formatBytes(telemetry.ram_used_bytes)} / {formatBytes(telemetry.ram_total_bytes)} · GPU{" "}
        {gpu}
      </span>
    </div>
  );
}

function DockerSection({
  telemetry,
  onTelemetryUpdate,
}: {
  telemetry: TelemetrySnapshot | null;
  onTelemetryUpdate?: (snap: TelemetrySnapshot) => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  if (!telemetry) return null;
  const docker = telemetry.docker;

  const toggle = async (idOrName: string, isRunning: boolean) => {
    setBusyId(idOrName);
    setActionErr(null);
    try {
      const next = isRunning ? await api.stopContainer(idOrName) : await api.startContainer(idOrName);
      onTelemetryUpdate?.(next);
    } catch (e) {
      setActionErr(String(e));
    } finally {
      setBusyId(null);
    }
  };

  const summary =
    docker.status === "off" ? "off or unreachable" : `${docker.running_count} running`;

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[24px] items-center gap-1 rounded text-[12px] hover:bg-[var(--color-bg-hover)]"
      >
        {open ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
        <span>Docker: {summary}</span>
      </button>
      {open && (
        <div className="mt-1.5 flex flex-col gap-1.5">
          {actionErr && (
            <div
              role="alert"
              className="rounded-[6px] px-2.5 py-1.5 text-[12px]"
              style={{ ...cardStyle, border: "1px solid var(--color-status-danger)", color: "var(--color-status-danger)" }}
            >
              {actionErr}
            </div>
          )}
          {docker.status === "off" ? (
            <div className="rounded-[8px] p-2.5 text-[12px]" style={{ ...cardStyle, ...mutedStyle }}>
              Docker daemon is off or unreachable.
            </div>
          ) : docker.containers.length === 0 ? (
            <div className="rounded-[8px] p-2.5 text-[12px]" style={{ ...cardStyle, ...mutedStyle }}>
              No containers found.
            </div>
          ) : (
            docker.containers.map((c) => {
              const isRunning = c.state.toLowerCase() === "running";
              const isBusy = busyId === c.id;
              const label = isBusy
                ? isRunning
                  ? `Stopping ${c.name}...`
                  : `Starting ${c.name}...`
                : isRunning
                ? `Stop ${c.name}`
                : `Start ${c.name}`;
              return (
                <div key={c.id} className="flex items-center gap-3 rounded-[8px] px-3 py-2" style={cardStyle}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium">{c.name}</div>
                    <div className="truncate text-[11.5px]" style={mutedStyle}>
                      {c.image} · {c.status}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-label={label}
                    onClick={() => void toggle(c.id, isRunning)}
                    className="min-h-[26px] rounded-[6px] px-3 py-0.5 text-[12px] font-medium disabled:opacity-50"
                    style={
                      isRunning
                        ? {
                            background: "var(--color-bg-surface)",
                            border: "1px solid var(--color-border-strong)",
                            color: "var(--color-text-primary)",
                          }
                        : { background: "var(--color-bg-primary)", color: "var(--color-text-on-primary)" }
                    }
                  >
                    {isBusy ? (isRunning ? "Stopping..." : "Starting...") : isRunning ? "Stop" : "Start"}
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

function PaneRow({ pane }: { pane: PaneUsage }) {
  const [open, setOpen] = useState(false);
  const hasProcs = pane.processes.length > 0;
  const tabs =
    pane.kind === "webpage" && pane.tabs_live + pane.tabs_asleep > 0
      ? `${pane.tabs_live} live · ${pane.tabs_asleep} asleep`
      : null;
  const asleep = pane.state === "asleep";
  const head = (
    <>
      <span className="min-w-0 flex-1 truncate">{pane.title}</span>
      <span style={mutedStyle}>{pane.kind}</span>
      <span style={mutedStyle}>{pane.state}</span>
      {tabs && <span style={mutedStyle}>{tabs}</span>}
      <span className="w-16 text-right tabular-nums">{asleep ? "—" : formatBytes(pane.bytes)}</span>
    </>
  );
  return (
    <li className="text-[12px]">
      {hasProcs ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex min-h-[24px] w-full items-center gap-2 rounded px-1 text-left hover:bg-[var(--color-bg-hover)]"
        >
          {head}
        </button>
      ) : (
        <div className="flex min-h-[24px] w-full items-center gap-2 px-1">{head}</div>
      )}
      {open && hasProcs && (
        <ul className="ml-4 mb-1">
          {pane.processes.map((p) => (
            <li key={p.pid} className="flex items-center gap-2 px-1 text-[11.5px]" style={mutedStyle}>
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="tabular-nums">{p.pid}</span>
              <span className="w-16 text-right tabular-nums">{formatBytes(p.bytes)}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Expandable Workspace rows (active first). `renderActions` adds per-Workspace controls. */
export function UsageTree({
  workspaces,
  renderActions,
  renderExtra,
}: {
  workspaces: WorkspaceUsage[];
  renderActions?: (ws: WorkspaceUsage) => ReactNode;
  renderExtra?: (ws: WorkspaceUsage) => ReactNode;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const sorted = [...workspaces].sort((a, b) => Number(b.active) - Number(a.active));
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <ul className="flex flex-col gap-1.5">
      {sorted.map((ws) => {
        const isOpen = expanded.has(ws.id);
        return (
          <li key={ws.id} className="rounded-[8px] px-2 py-1.5" style={cardStyle}>
            <div className="flex items-center gap-2 text-[12.5px]">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => toggle(ws.id)}
                className="flex min-h-[26px] min-w-0 flex-1 items-center gap-1.5 rounded text-left hover:bg-[var(--color-bg-hover)]"
              >
                {isOpen ? (
                  <ChevronDown size={13} aria-hidden="true" />
                ) : (
                  <ChevronRight size={13} aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate font-medium">{ws.name}</span>
              </button>
              <span className="tabular-nums">{ws.asleep ? "—" : formatBytes(ws.bytes)}</span>
              <span className="w-[64px]" style={mutedStyle}>
                {ws.asleep ? "○ asleep" : ws.active ? "● active" : "○ awake"}
              </span>
              {renderActions?.(ws)}
            </div>
            {renderExtra?.(ws)}
            {isOpen && (
              <ul className="mt-1 ml-5 flex flex-col">
                {ws.panes.length === 0 ? (
                  <li className="text-[12px]" style={mutedStyle}>
                    No panes.
                  </li>
                ) : (
                  ws.panes.map((p) => <PaneRow key={p.id} pane={p} />)
                )}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const smallBtn =
  "min-h-[24px] rounded-[6px] px-2 py-0.5 text-[11.5px] font-medium hover:bg-[var(--color-bg-hover)] disabled:opacity-50";
const smallBtnStyle = {
  border: "1px solid var(--color-border-strong)",
  color: "var(--color-text-primary)",
} as const;

export interface TonyUsageModalProps {
  open: boolean;
  onClose: () => void;
  telemetry: TelemetrySnapshot | null;
  activeWorkspaceId: string | null;
  onSwitchWorkspace: (id: string) => void | Promise<unknown>;
  /** Applies the snapshot returned by keep-awake changes. */
  onSnapshot?: (snap: BootstrapSnapshot) => void;
  onTelemetryUpdate?: (snap: TelemetrySnapshot) => void;
}

export function TonyUsageModal({
  open,
  onClose,
  telemetry,
  onSwitchWorkspace,
  onSnapshot,
  onTelemetryUpdate,
}: TonyUsageModalProps) {
  useDialogEscapeAndRestore(open, onClose);
  const [usage, setUsage] = useState<TonyUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ wsId: string; blockers: IdleBlocker[] } | null>(null);
  const [busyWs, setBusyWs] = useState<string | null>(null);
  const [keepBusy, setKeepBusy] = useState<Set<string>>(new Set());
  const runRef = useRef<{ cancelled: boolean } | null>(null);

  const fetchUsage = useCallback(async (refresh: boolean, run: { cancelled: boolean }) => {
    try {
      const next = await api.getTonyUsage(refresh);
      if (!run.cancelled) setUsage(next);
    } catch (e) {
      if (!run.cancelled) setError(String(e));
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const run = { cancelled: false };
    runRef.current = run;
    let timer: number | undefined;
    const tick = async (refresh: boolean) => {
      await fetchUsage(refresh, run);
      if (!run.cancelled) timer = window.setTimeout(() => void tick(false), POLL_MS);
    };
    void tick(true);
    return () => {
      run.cancelled = true;
      window.clearTimeout(timer);
      runRef.current = null;
      setUsage(null);
      setConfirm(null);
      setError(null);
    };
  }, [open, fetchUsage]);

  const confirmWsId = confirm?.wsId ?? null;
  useEffect(() => {
    if (!confirmWsId || !usage) return;
    const ws = usage.workspaces.find((w) => w.id === confirmWsId);
    if (!ws || ws.active || ws.asleep) setConfirm(null);
  }, [confirmWsId, usage]);

  const refreshNow = async () => {
    const run = runRef.current;
    if (run) await fetchUsage(false, run);
  };

  if (!open) return null;

  const makeIdle = async (wsId: string, force: boolean) => {
    setBusyWs(wsId);
    setError(null);
    try {
      const res = await api.makeWorkspaceIdle(wsId, force);
      setConfirm(res.slept || res.blockers.length === 0 ? null : { wsId, blockers: res.blockers });
      await refreshNow();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyWs(null);
    }
  };

  const setKeepAwake = async (wsId: string, keepAwake: boolean) => {
    setError(null);
    setKeepBusy((prev) => new Set(prev).add(wsId));
    try {
      const snap = await api.setWorkspaceKeepAwake(wsId, keepAwake);
      onSnapshot?.(snap);
      await refreshNow();
    } catch (e) {
      setError(String(e));
    } finally {
      setKeepBusy((prev) => {
        const next = new Set(prev);
        next.delete(wsId);
        return next;
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Tony usage"
        onMouseDown={(e) => e.stopPropagation()}
        className="modal-enter flex max-h-[85vh] w-[640px] max-w-[94vw] flex-col gap-3 overflow-y-auto rounded-[12px] p-5 shadow-2xl"
        style={{
          background: "var(--color-bg-surface)",
          border: "1px solid var(--color-border-strong)",
        }}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-semibold">Tony usage</h3>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label="Close dialog"
            className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded hover:bg-[var(--color-bg-hover)]"
            style={mutedStyle}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <PcStrip telemetry={telemetry} />
        <DockerSection telemetry={telemetry} onTelemetryUpdate={onTelemetryUpdate} />

        <div
          className="pt-3 text-[13px] font-medium tabular-nums"
          style={{ borderTop: "1px solid var(--color-border-subtle)" }}
        >
          {usage
            ? `Tony ${formatBytes(usage.total_bytes)} · saved by sleeping ${formatBytes(usage.saved_bytes)}`
            : "Measuring Tony..."}
        </div>

        {error && (
          <div role="alert" className="text-[12px]" style={{ color: "var(--color-status-danger)" }}>
            {error}
          </div>
        )}

        {usage && (
          <>
            <UsageTree
              workspaces={usage.workspaces}
              renderActions={(ws) => (
                <>
                  <label className="flex items-center gap-1 text-[11.5px]" style={mutedStyle}>
                    <input
                      type="checkbox"
                      aria-label={`Keep awake ${ws.name}`}
                      checked={ws.keep_awake}
                      disabled={keepBusy.has(ws.id)}
                      onChange={(e) => void setKeepAwake(ws.id, e.target.checked)}
                    />
                    Keep awake
                  </label>
                  {!ws.active && !ws.asleep && (
                    <button
                      type="button"
                      aria-label={`Make idle ${ws.name}`}
                      disabled={busyWs === ws.id}
                      onClick={() => void makeIdle(ws.id, false)}
                      className={smallBtn}
                      style={smallBtnStyle}
                    >
                      Make idle
                    </button>
                  )}
                  {ws.asleep && (
                    <button
                      type="button"
                      aria-label={`Wake ${ws.name}`}
                      onClick={() => {
                        void onSwitchWorkspace(ws.id);
                        onClose();
                      }}
                      className={smallBtn}
                      style={smallBtnStyle}
                    >
                      Wake
                    </button>
                  )}
                </>
              )}
              renderExtra={(ws) =>
                confirm?.wsId === ws.id ? (
                  <div
                    role="group"
                    aria-label={`Confirm make idle ${ws.name}`}
                    className="mt-1.5 rounded-[6px] p-2 text-[12px]"
                    style={{ border: "1px solid var(--color-status-warn)" }}
                  >
                    <ul className="mb-1.5">
                      {confirm.blockers.map((b, i) => (
                        <li key={`${b.pane_id}-${b.reason}-${i}`}>{blockerText(b)}</li>
                      ))}
                    </ul>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busyWs === ws.id}
                        onClick={() => void makeIdle(ws.id, true)}
                        className={smallBtn}
                        style={smallBtnStyle}
                      >
                        Stop anyway
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirm(null)}
                        className={smallBtn}
                        style={smallBtnStyle}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : null
              }
            />
            <div
              className="flex items-center gap-2 rounded-[8px] px-3 py-2 text-[12.5px]"
              style={cardStyle}
            >
              <span className="min-w-0 flex-1 font-medium">App core</span>
              <span style={mutedStyle}>UI + browser engine</span>
              <span className="tabular-nums">{formatBytes(usage.app_core_bytes)}</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
