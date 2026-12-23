import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Box, ChevronDown, ChevronRight, Cpu, FolderKanban, MemoryStick, Monitor } from "lucide-react";
import {
  api,
  type BootstrapSnapshot,
  type IdleBlocker,
  type PaneUsage,
  type TelemetrySnapshot,
  type TonyUsage,
} from "../types";
import { setTelemetry, useTelemetry } from "../lib/telemetryStore";
import { BlockerList } from "./dialogs/Questions";
import { Button, Dialog, SemiCircleGauge, Switch } from "./ui";

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const POLL_MS = 3000;

export function formatBytes(n: number): string {
  if (n <= 0) return "0 MB";
  if (n < GIB) return `${Math.round(n / MIB)} MB`;
  return `${(n / GIB).toFixed(1)} GB`;
}

export function PcStrip({ telemetry }: { telemetry: TelemetrySnapshot | null }) {
  if (!telemetry) return <p className="pane-heading">Measuring this computer...</p>;
  const { cpu_percent: cpu, ram_used_bytes: used, ram_total_bytes: total, gpu } = telemetry;
  const ramPercent = total > 0 ? (used / total) * 100 : null;
  const gpuAvailable = gpu.status === "available";
  const gpuPercent = gpuAvailable ? gpu.util_percent : null;

  return (
    <div role="group" aria-label="Whole PC usage" className="pc-strip">
      <SemiCircleGauge
        label="Processor"
        value={cpu}
        displayValue={cpu === null ? "..." : `${cpu.toFixed(0)}%`}
        icon={<Cpu size={14} />}
      />
      <SemiCircleGauge
        label="Memory"
        value={ramPercent}
        displayValue={ramPercent === null ? "..." : `${Math.round(ramPercent)}%`}
        sublabel={`${(used / GIB).toFixed(1)} / ${(total / GIB).toFixed(1)} GB`}
        icon={<MemoryStick size={14} />}
      />
      <SemiCircleGauge
        label="Graphics"
        value={gpuPercent}
        displayValue={gpuPercent === null ? "N/A" : `${gpuPercent.toFixed(0)}%`}
        sublabel={gpuAvailable && gpu.name ? gpu.name : undefined}
        icon={<Monitor size={14} />}
        unavailable={!gpuAvailable}
      />
    </div>
  );
}

/** The containers on this computer, with a button to start or stop each. */
export function ContainerList({ telemetry }: { telemetry: TelemetrySnapshot | null }) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  if (!telemetry) return null;
  const { docker } = telemetry;

  const toggle = async (id: string, running: boolean) => {
    setBusyId(id);
    setActionErr(null);
    try {
      setTelemetry(running ? await api.stopContainer(id) : await api.startContainer(id));
    } catch (e) {
      setActionErr(String(e));
    } finally {
      setBusyId(null);
    }
  };

  if (docker.status === "off") return <p className="pane-heading">Docker is not running.</p>;
  if (docker.containers.length === 0) return <p className="pane-heading">There are no containers.</p>;
  return (
    <>
      {actionErr && (
        <div role="alert" className="pane-strip" data-bad="true">
          {actionErr}
        </div>
      )}
      {docker.containers.map((c) => {
        const running = c.state.toLowerCase() === "running";
        const busy = busyId === c.id;
        return (
          <div key={c.id} className="pane-row" title={`${c.image}, ${c.status}`}>
            <Box size={16} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            <span className="usage-pill" data-state={running ? "running" : "stopped"}>
              {busy ? (running ? "Stopping..." : "Starting...") : running ? "Running" : "Stopped"}
            </span>
            <Button small disabled={busy} aria-label={`${running ? "Stop" : "Start"} ${c.name}`} onClick={() => void toggle(c.id, running)}>
              {running ? "Stop" : "Start"}
            </Button>
          </div>
        );
      })}
    </>
  );
}

/** A name that opens what is inside it, or only a name when there is nothing. */
function Name({
  name,
  open,
  icon,
  onToggle,
}: {
  name: string;
  open: boolean;
  icon?: ReactNode;
  onToggle: (() => void) | null;
}) {
  const text = (
    <>
      {icon}
      <span className="truncate">{name}</span>
    </>
  );
  if (!onToggle) return <span className="usage-name pl-8">{text}</span>;
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className="usage-name">
      {open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
      {text}
    </button>
  );
}

function MemoryCell({ bytes, totalBytes }: { bytes: number; totalBytes: number }) {
  const share = totalBytes > 0 && bytes > 0 ? Math.min(100, Math.max(2, Math.round((bytes / totalBytes) * 100))) : 0;
  return (
    <span className="usage-mem">
      {share > 0 && (
        <span className="usage-bar" aria-hidden="true">
          <span className="usage-bar-fill" style={{ width: `${share}%` }} />
        </span>
      )}
      <span className="usage-size">{bytes > 0 ? formatBytes(bytes) : ""}</span>
    </span>
  );
}

function DockerSection({ telemetry }: { telemetry: TelemetrySnapshot | null }) {
  const [open, setOpen] = useState(false);
  if (!telemetry) return null;
  const { docker } = telemetry;
  const name = docker.status === "off" ? "Docker is not running" : `Docker containers, ${docker.running_count} running`;
  return (
    <section className="usage-card" aria-label="Docker containers">
      <div className="usage-row">
        <Name
          name={name}
          open={open}
          icon={<Box size={15} aria-hidden="true" />}
          onToggle={docker.status === "off" ? null : () => setOpen((v) => !v)}
        />
        <span className="usage-pill" data-state={docker.status === "off" ? "stopped" : docker.running_count > 0 ? "running" : "stopped"}>
          {docker.status === "off" ? "Off" : `${docker.running_count} / ${docker.total_count}`}
        </span>
      </div>
      {open && (
        <div className="usage-inside">
          <ContainerList telemetry={telemetry} />
        </div>
      )}
    </section>
  );
}

function Processes({ of }: { of: TonyUsage["app_core"] }) {
  return (
    <ul className="usage-inside">
      {of.map((p) => (
        <li key={p.pid} className="usage-row">
          <span className="usage-name pl-8">
            <span className="truncate">{p.name}</span>
          </span>
          <span className="dialog-note">PID {p.pid}</span>
          <span className="usage-size">{formatBytes(p.bytes)}</span>
          <span className="usage-keep" />
          <span className="usage-act" />
        </li>
      ))}
    </ul>
  );
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

function PaneRow({ pane, totalBytes }: { pane: PaneUsage; totalBytes: number }) {
  const [open, setOpen] = useState(false);
  const tabs = pane.tabs_live + pane.tabs_asleep;
  return (
    <li>
      <div className="usage-row">
        <Name
          name={pane.title}
          open={open}
          onToggle={pane.processes.length > 0 ? () => setOpen((v) => !v) : null}
        />
        {tabs > 0 && (
          <span className="dialog-note">
            {tabs} {tabs === 1 ? "tab" : "tabs"}
            {pane.tabs_asleep > 0 && `, ${pane.tabs_asleep} asleep`}
          </span>
        )}
        <span className="usage-pill" data-state={pane.state === "asleep" ? "asleep" : "awake"}>
          {capital(pane.state)}
        </span>
        <MemoryCell bytes={pane.bytes} totalBytes={totalBytes} />
        <span className="usage-keep" />
        <span className="usage-act" />
      </div>
      {open && <Processes of={pane.processes} />}
    </li>
  );
}

const TONY = "tony";

export interface TonyUsageModalProps {
  open: boolean;
  onClose: () => void;
  onFallbackFocus?: () => void;
  activeWorkspaceId: string | null;
  onSwitchWorkspace: (id: string) => void | Promise<unknown>;
  /** Applies the snapshot returned by keep-awake changes. */
  onSnapshot?: (snap: BootstrapSnapshot) => void;
}

export function TonyUsageModal({
  open,
  onClose,
  onFallbackFocus,
  onSwitchWorkspace,
  onSnapshot,
}: TonyUsageModalProps) {
  const telemetry = useTelemetry(open);
  const [usage, setUsage] = useState<TonyUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ wsId: string; blockers: IdleBlocker[] } | null>(null);
  const [busyWs, setBusyWs] = useState<string | null>(null);
  const [keepBusy, setKeepBusy] = useState<Set<string>>(new Set());
  /** Projects whose sessions are shown; `TONY` is the app itself. */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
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

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const sleep = async (wsId: string, force: boolean) => {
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

  const projects = [...(usage?.workspaces ?? [])].sort((a, b) => Number(b.active) - Number(a.active));
  return (
    <Dialog open title="Usage" width={680} onClose={onClose} onFallbackFocus={onFallbackFocus}>
      <PcStrip telemetry={telemetry} />
      <DockerSection telemetry={telemetry} />
      {error && (
        <p role="alert" className="dialog-error">
          {error}
        </p>
      )}
      {!usage && <p className="pane-heading">Measuring Tony...</p>}
      {usage && (
        <section className="usage-card" aria-label="Projects">
          <div className="usage-card-head">
            <h3 className="usage-card-title">
              <FolderKanban size={15} aria-hidden="true" />
              <span>Projects</span>
            </h3>
            <span className="usage-pill usage-total-pill">
              <span>Total</span>
              <b>{formatBytes(usage.total_bytes)}</b>
            </span>
          </div>
          <div aria-hidden="true" className="usage-row usage-head">
            <span className="flex-1 pl-2">Workspace</span>
            <span className="usage-mem">Memory</span>
            <span className="usage-keep">Keep awake</span>
            <span className="usage-act" />
          </div>
          <ul>
            {projects.map((ws) => {
              const open = expanded.has(ws.id);
              const stateKey = ws.asleep ? "asleep" : ws.active ? "open" : "awake";
              return (
                <li key={ws.id}>
                  <div className="usage-row">
                    <Name name={ws.name} open={open} onToggle={() => toggle(ws.id)} />
                    <span className="usage-pill" data-state={stateKey}>
                      {ws.asleep ? "Asleep" : ws.active ? "Open" : "Awake"}
                    </span>
                    <MemoryCell bytes={ws.asleep ? 0 : ws.bytes} totalBytes={usage.total_bytes} />
                    <span className="usage-keep">
                      <Switch
                        label={`Keep awake ${ws.name}`}
                        checked={ws.keep_awake}
                        disabled={keepBusy.has(ws.id)}
                        onChange={(on) => void setKeepAwake(ws.id, on)}
                      />
                    </span>
                    <span className="usage-act">
                      {!ws.active && !ws.asleep && (
                        <Button
                          small
                          aria-label={`Put ${ws.name} to sleep`}
                          disabled={busyWs === ws.id}
                          onClick={() => void sleep(ws.id, false)}
                        >
                          Put to sleep
                        </Button>
                      )}
                      {ws.asleep && (
                        <Button
                          small
                          aria-label={`Wake ${ws.name}`}
                          onClick={() => {
                            void onSwitchWorkspace(ws.id);
                            onClose();
                          }}
                        >
                          Wake
                        </Button>
                      )}
                    </span>
                  </div>
                  {confirm?.wsId === ws.id && (
                    <div role="group" aria-label={`Put ${ws.name} to sleep?`} className="usage-question">
                      <p>This would be interrupted:</p>
                      <BlockerList blockers={confirm.blockers} />
                      <div data-dialog-actions="true" className="mt-2 flex justify-end gap-2">
                        <Button kind="quiet" small autoFocus onClick={() => setConfirm(null)}>
                          Cancel
                        </Button>
                        <Button kind="danger" small disabled={busyWs === ws.id} onClick={() => void sleep(ws.id, true)}>
                          Stop them and sleep
                        </Button>
                      </div>
                    </div>
                  )}
                  {open && (
                    <ul className="usage-inside">
                      {ws.panes.length === 0 && <li className="pane-heading">No sessions.</li>}
                      {ws.panes.map((p) => (
                        <PaneRow key={p.id} pane={p} totalBytes={usage.total_bytes} />
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="usage-row usage-core">
            <Name
              name="Tony itself"
              open={expanded.has(TONY)}
              icon={<Cpu size={14} aria-hidden="true" />}
              onToggle={usage.app_core.length > 0 ? () => toggle(TONY) : null}
            />
            <MemoryCell bytes={usage.app_core_bytes} totalBytes={usage.total_bytes} />
            <span className="usage-keep" />
            <span className="usage-act" />
          </div>
          {expanded.has(TONY) && <Processes of={usage.app_core} />}
          {usage.saved_bytes > 0 && (
            <p className="dialog-note usage-saved">Sleeping projects save {formatBytes(usage.saved_bytes)}</p>
          )}
        </section>
      )}
    </Dialog>
  );
}
