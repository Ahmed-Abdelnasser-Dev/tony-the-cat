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

function meterColor(percent: number): string {
  if (percent >= 90) return "var(--color-status-danger)";
  if (percent >= 75) return "var(--color-status-warn)";
  return "var(--color-bg-primary)";
}

function MeterBar({ percent }: { percent: number | null }) {
  const clamped = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  return (
    <div
      className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full"
      style={{ background: "var(--color-border-subtle)" }}
    >
      {percent !== null && (
        <div
          className="h-full rounded-full transition-[width] duration-300"
          style={{ width: `${clamped}%`, background: meterColor(clamped) }}
        />
      )}
    </div>
  );
}

export function PcStrip({ telemetry }: { telemetry: TelemetrySnapshot | null }) {
  if (!telemetry) {
    return (
      <div className="rounded-[8px] px-3 py-2 text-[12px]" style={{ ...cardStyle, ...mutedStyle }}>
        PC: sampling...
      </div>
    );
  }
  const cpuPct = telemetry.cpu_percent;
  const cpu = cpuPct === null ? "--" : `${cpuPct.toFixed(0)}%`;
  const ramPct =
    telemetry.ram_total_bytes > 0
      ? (telemetry.ram_used_bytes / telemetry.ram_total_bytes) * 100
      : null;
  const gpuPct =
    telemetry.gpu.status === "available" && telemetry.gpu.util_percent !== null
      ? telemetry.gpu.util_percent
      : null;
  const gpu = gpuPct !== null ? `${gpuPct.toFixed(0)}%` : "n/a";

  return (
    <div
      className="grid grid-cols-3 gap-2 tabular-nums"
      aria-label="Whole PC usage"
    >
      <div className="rounded-[8px] px-3 py-2" style={cardStyle}>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wide" style={mutedStyle}>
            PC CPU
          </span>
          <span className="text-[13px] font-semibold">{cpu}</span>
        </div>
        <MeterBar percent={cpuPct} />
      </div>
      <div className="rounded-[8px] px-3 py-2" style={cardStyle}>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wide" style={mutedStyle}>
            RAM
          </span>
          <span className="truncate text-[12px] font-semibold">
            {formatBytes(telemetry.ram_used_bytes)} / {formatBytes(telemetry.ram_total_bytes)}
          </span>
        </div>
        <MeterBar percent={ramPct} />
      </div>
      <div className="rounded-[8px] px-3 py-2" style={cardStyle}>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wide" style={mutedStyle}>
            GPU
          </span>
          <span className="text-[13px] font-semibold">{gpu}</span>
        </div>
        <MeterBar percent={gpuPct} />
      </div>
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

function stateBadgeStyle(state: string): { color: string; background: string } {
  if (state === "working") {
    return { color: "var(--color-status-warn)", background: "rgba(245, 158, 11, 0.12)" };
  }
  if (state === "waiting" || state === "live") {
    return { color: "var(--color-status-ok, #22c55e)", background: "rgba(34, 197, 94, 0.12)" };
  }
  return { color: "var(--color-text-muted)", background: "var(--color-bg-hover)" };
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
      <span className="flex w-3.5 shrink-0 items-center justify-center" style={mutedStyle}>
        {hasProcs ? (
          open ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />
        ) : null}
      </span>
      <span className="min-w-0 flex-1 truncate font-medium">{pane.title}</span>
      <span
        className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px]"
        style={{ background: "var(--color-bg-surface)", color: "var(--color-text-muted)" }}
      >
        {pane.kind}
      </span>
      <span
        className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-medium"
        style={stateBadgeStyle(pane.state)}
      >
        {pane.state}
      </span>
      {tabs && (
        <span className="shrink-0 text-[11px]" style={mutedStyle}>
          {tabs}
        </span>
      )}
      <span className="w-16 shrink-0 text-right font-medium tabular-nums">
        {asleep ? "—" : formatBytes(pane.bytes)}
      </span>
    </>
  );
  return (
    <li className="text-[12px]">
      {hasProcs ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex min-h-[28px] w-full items-center gap-2 rounded-[6px] px-1.5 text-left hover:bg-[var(--color-bg-hover)]"
        >
          {head}
        </button>
      ) : (
        <div className="flex min-h-[28px] w-full items-center gap-2 px-1.5">{head}</div>
      )}
      {open && hasProcs && (
        <ul
          className="mt-0.5 mb-1.5 ml-5 flex flex-col gap-0.5 pl-2.5"
          style={{ borderLeft: "1px solid var(--color-border-subtle)" }}
        >
          {pane.processes.map((p) => (
            <li key={p.pid} className="flex items-center gap-2 py-0.5 text-[11.5px]" style={mutedStyle}>
              <span className="min-w-0 flex-1 truncate font-mono">{p.name}</span>
              <span className="shrink-0 font-mono text-[10.5px] tabular-nums opacity-75">
                PID {p.pid}
              </span>
              <span className="w-16 shrink-0 text-right tabular-nums">{formatBytes(p.bytes)}</span>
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
  defaultExpandedIds,
  renderActions,
  renderExtra,
}: {
  workspaces: WorkspaceUsage[];
  defaultExpandedIds?: string[];
  renderActions?: (ws: WorkspaceUsage) => ReactNode;
  renderExtra?: (ws: WorkspaceUsage) => ReactNode;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(defaultExpandedIds ?? []));
  const sorted = [...workspaces].sort((a, b) => Number(b.active) - Number(a.active));
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <ul className="flex flex-col gap-2">
      {sorted.map((ws) => {
        const isOpen = expanded.has(ws.id);
        const statusStyle = ws.active
          ? { color: "var(--color-status-ok, #22c55e)", background: "rgba(34, 197, 94, 0.12)" }
          : ws.asleep
            ? { color: "var(--color-text-muted)", background: "var(--color-bg-hover)" }
            : { color: "var(--color-text-secondary)", background: "var(--color-bg-surface)" };
        return (
          <li key={ws.id} className="rounded-[8px] px-3 py-2" style={cardStyle}>
            <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => toggle(ws.id)}
                className="flex min-h-[28px] min-w-[140px] flex-1 items-center gap-1.5 rounded-[6px] px-1 text-left hover:bg-[var(--color-bg-hover)]"
              >
                {isOpen ? (
                  <ChevronDown size={14} aria-hidden="true" className="shrink-0" style={mutedStyle} />
                ) : (
                  <ChevronRight size={14} aria-hidden="true" className="shrink-0" style={mutedStyle} />
                )}
                <span className="min-w-0 flex-1 truncate font-semibold">{ws.name}</span>
              </button>
              <div className="flex shrink-0 items-center gap-2">
                <span
                  className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={statusStyle}
                >
                  {ws.asleep ? "○ asleep" : ws.active ? "● active" : "○ awake"}
                </span>
                <span className="w-16 text-right font-semibold tabular-nums">
                  {ws.asleep ? "—" : formatBytes(ws.bytes)}
                </span>
                {renderActions?.(ws)}
              </div>
            </div>
            {renderExtra?.(ws)}
            {isOpen && (
              <ul
                className="mt-2 flex flex-col gap-0.5 pt-2"
                style={{ borderTop: "1px solid var(--color-border-subtle)" }}
              >
                {ws.panes.length === 0 ? (
                  <li className="px-2 py-1 text-[12px]" style={mutedStyle}>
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
  onFallbackFocus?: () => void;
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
  onFallbackFocus,
  telemetry,
  onSwitchWorkspace,
  onSnapshot,
  onTelemetryUpdate,
}: TonyUsageModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogEscapeAndRestore(open, onClose, { containerRef: dialogRef, onFallbackFocus });

  useEffect(() => {
    if (open) {
      dialogRef.current?.focus();
    }
  }, [open]);
  const [usage, setUsage] = useState<TonyUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ wsId: string; blockers: IdleBlocker[] } | null>(null);
  const [busyWs, setBusyWs] = useState<string | null>(null);
  const [keepBusy, setKeepBusy] = useState<Set<string>>(new Set());
  const [appCoreOpen, setAppCoreOpen] = useState(false);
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
    const run = runRef.current;
    setBusyWs(wsId);
    setError(null);
    try {
      const res = await api.makeWorkspaceIdle(wsId, force);
      if (run?.cancelled) return;
      setConfirm(res.slept || res.blockers.length === 0 ? null : { wsId, blockers: res.blockers });
      await refreshNow();
    } catch (e) {
      if (!run?.cancelled) setError(String(e));
    } finally {
      if (!run?.cancelled) setBusyWs(null);
    }
  };

  const setKeepAwake = async (wsId: string, keepAwake: boolean) => {
    const run = runRef.current;
    setError(null);
    setKeepBusy((prev) => new Set(prev).add(wsId));
    try {
      const snap = await api.setWorkspaceKeepAwake(wsId, keepAwake);
      if (run?.cancelled) return;
      onSnapshot?.(snap);
      await refreshNow();
    } catch (e) {
      if (!run?.cancelled) setError(String(e));
    } finally {
      if (!run?.cancelled) {
        setKeepBusy((prev) => {
          const next = new Set(prev);
          next.delete(wsId);
          return next;
        });
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: "rgba(0,0,0,0.55)" }}
      onMouseDown={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Tony usage"
        onMouseDown={(e) => e.stopPropagation()}
        className="modal-enter flex max-h-[85vh] w-[640px] max-w-[94vw] flex-col gap-3 overflow-y-auto rounded-[12px] p-5 shadow-2xl outline-none"
        style={{
          background: "var(--color-bg-surface)",
          border: "1px solid var(--color-border-strong)",
        }}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-[15px] font-semibold">Tony usage</h3>
          <button
            type="button"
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
          className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] px-3 py-2.5 text-[13px] tabular-nums"
          style={cardStyle}
        >
          {usage ? (
            <>
              <span className="font-semibold">Tony {formatBytes(usage.total_bytes)}</span>
              <span
                className="rounded-full px-2.5 py-0.5 text-[11.5px] font-medium"
                style={{
                  background: "rgba(34, 197, 94, 0.12)",
                  color: "var(--color-status-ok, #22c55e)",
                }}
              >
                saved by sleeping {formatBytes(usage.saved_bytes)}
              </span>
            </>
          ) : (
            <span style={mutedStyle}>Measuring Tony...</span>
          )}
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
            <div className="rounded-[8px] px-3 py-2 text-[12.5px]" style={cardStyle}>
              {usage.app_core.length > 0 ? (
                <button
                  type="button"
                  aria-expanded={appCoreOpen}
                  onClick={() => setAppCoreOpen((v) => !v)}
                  className="flex min-h-[26px] w-full items-center gap-2 rounded-[6px] px-1 text-left hover:bg-[var(--color-bg-hover)]"
                >
                  {appCoreOpen ? (
                    <ChevronDown size={14} aria-hidden="true" className="shrink-0" style={mutedStyle} />
                  ) : (
                    <ChevronRight size={14} aria-hidden="true" className="shrink-0" style={mutedStyle} />
                  )}
                  <span className="min-w-0 flex-1 font-semibold">App core</span>
                  <span className="text-[11.5px]" style={mutedStyle}>
                    UI + browser engine ({usage.app_core.length})
                  </span>
                  <span className="w-16 text-right font-semibold tabular-nums">
                    {formatBytes(usage.app_core_bytes)}
                  </span>
                </button>
              ) : (
                <div className="flex min-h-[26px] items-center gap-2 px-1">
                  <span className="min-w-0 flex-1 font-semibold">App core</span>
                  <span className="text-[11.5px]" style={mutedStyle}>
                    UI + browser engine
                  </span>
                  <span className="w-16 text-right font-semibold tabular-nums">
                    {formatBytes(usage.app_core_bytes)}
                  </span>
                </div>
              )}
              {appCoreOpen && usage.app_core.length > 0 && (
                <ul
                  className="mt-2 flex flex-col gap-0.5 pt-2 pl-5"
                  style={{ borderTop: "1px solid var(--color-border-subtle)" }}
                >
                  {usage.app_core.map((p) => (
                    <li key={p.pid} className="flex items-center gap-2 py-0.5 text-[11.5px]" style={mutedStyle}>
                      <span className="min-w-0 flex-1 truncate font-mono">{p.name}</span>
                      <span className="shrink-0 font-mono text-[10.5px] tabular-nums opacity-75">
                        PID {p.pid}
                      </span>
                      <span className="w-16 shrink-0 text-right tabular-nums">{formatBytes(p.bytes)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
