import { useEffect, useState } from "react";
import { X } from "lucide-react";
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_IDS,
  checkChord,
  chordFromEvent,
  findConflict,
  formatChord,
  isGroupChord,
  matchesChord,
  type Chord,
  type ShortcutId,
  type ShortcutSlot,
} from "../lib/shortcuts";
import {
  getShortcutConfig,
  isDefaultBinding,
  moveBinding,
  resetAllShortcuts,
  resetShortcut,
  setBinding,
  setShortcutRecording,
  setShortcutsEnabled,
  useShortcutConfig,
  type KeyConflict,
} from "../lib/shortcutStore";

const NAMES: Record<ShortcutId, string> = {
  palette: "Search",
  sidebar: "Show or hide the list",
  "workspace-next": "Next project",
  "workspace-prev": "Previous project",
  "workspace-jump": "Go to a project by number",
  "pane-direction": "Go to the session in a direction",
  "pane-next": "Next session",
  "pane-prev": "Previous session",
  usage: "Usage",
  "focus-layout": "Show only this session",
};

interface Target {
  id: ShortcutId;
  slot: ShortcutSlot;
}

const REFUSED = {
  "needs-modifier": "Add Ctrl, Alt or Meta.",
  "terminal-key": "The terminal uses this key.",
};

/** True for keys such as Ctrl+G, which agents and shells often use themselves. */
function isAgentKey(c: Chord | null): boolean {
  return Boolean(c && c.ctrl && !c.alt && !c.shift && !c.meta && /^[a-z]$/.test(c.key));
}

const BUTTON =
  "min-h-[26px] rounded-[6px] px-2 py-0.5 text-[11.5px] font-medium transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-40";
const OUTLINED = { border: "1px solid var(--color-border-strong)" };

export function ShortcutSettings() {
  const config = useShortcutConfig();
  const [recording, setRecording] = useState<Target | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [conflict, setConflict] = useState<KeyConflict | null>(null);

  const startRecording = (target: Target) => {
    setRefusal(null);
    setConflict(null);
    setRecording(target);
  };

  useEffect(() => {
    if (!recording) return;
    const { id, slot } = recording;
    setShortcutRecording(true);

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.key === "Escape") {
        setRecording(null);
        return;
      }
      const pressed = chordFromEvent(e);
      if (!pressed) return;

      const group = DEFAULT_SHORTCUTS.bindings[id].everywhere;
      let chord = pressed;
      if (group && isGroupChord(group)) {
        chord = { ...pressed, code: group.code, key: group.key };
        if (!matchesChord(e, chord)) {
          const wanted = id === "workspace-jump" ? "a number" : "an arrow key";
          setRefusal(`Hold the modifiers and press ${wanted}.`);
          return;
        }
      }
      const check = checkChord(chord);
      if (check !== "ok") {
        setRefusal(REFUSED[check]);
        return;
      }
      const usedBy = findConflict(getShortcutConfig(), chord, recording);
      if (usedBy) setConflict({ id, slot, chord, usedBy: usedBy.id });
      else setBinding(id, slot, chord);
      setRecording(null);
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      setShortcutRecording(false);
      setRefusal(null);
    };
  }, [recording]);

  const keyButton = (id: ShortcutId, slot: ShortcutSlot) => {
    const chord = config.bindings[id][slot];
    const label = chord ? formatChord(chord) : "Off";
    const active = recording?.id === id && recording.slot === slot;
    const where = slot === "outsideTerminal" ? " outside terminals" : "";
    return (
      <button
        key={slot}
        type="button"
        disabled={!config.enabled}
        aria-label={active ? undefined : `${NAMES[id]}${where}: ${label}`}
        title="Click, then press the new key"
        onClick={(e) => {
          e.currentTarget.focus();
          startRecording({ id, slot });
        }}
        onBlur={() => {
          if (active) setRecording(null);
        }}
        className={BUTTON}
        style={{
          border: `1px solid ${active ? "var(--color-accent)" : "var(--color-border-subtle)"}`,
          background: "var(--color-bg-canvas)",
          color: chord || active ? "var(--color-text-primary)" : "var(--color-text-muted)",
        }}
      >
        {active ? "Press a key…" : label}
        {!active && chord && slot === "outsideTerminal" && <span aria-hidden="true">*</span>}
      </button>
    );
  };

  return (
    <section className="py-2" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
      <div className="flex items-center gap-2 py-1">
        <span className="flex-1 text-[13px]">Keyboard shortcuts</span>
        <button
          type="button"
          role="switch"
          aria-checked={config.enabled}
          aria-label="Keyboard shortcuts"
          onClick={() => setShortcutsEnabled(!config.enabled)}
          className={BUTTON}
          style={{ background: "var(--color-bg-hover)", color: "var(--color-text-primary)" }}
        >
          {config.enabled ? "On" : "Off"}
        </button>
        <button
          type="button"
          onClick={() => {
            setConflict(null);
            resetAllShortcuts();
          }}
          className={BUTTON}
          style={{ color: "var(--color-text-secondary)" }}
        >
          Reset all
        </button>
      </div>

      <ul aria-label="Keyboard shortcuts">
        {SHORTCUT_IDS.map((id) => {
          const { everywhere, outsideTerminal } = config.bindings[id];
          const isOff = !everywhere && !outsideTerminal;
          const hasSecondKey = Boolean(DEFAULT_SHORTCUTS.bindings[id].outsideTerminal);
          return (
            <li key={id} className="py-1">
              <div className="flex min-h-[28px] items-center gap-1.5">
                <span
                  className="min-w-0 flex-1 truncate text-[12.5px]"
                  style={{ color: "var(--color-text-secondary)" }}
                >
                  {NAMES[id]}
                </span>
                {keyButton(id, "everywhere")}
                {hasSecondKey && !isOff && keyButton(id, "outsideTerminal")}
                {!isDefaultBinding(config, id) && (
                  <button
                    type="button"
                    disabled={!config.enabled}
                    aria-label={`Reset ${NAMES[id]}`}
                    onClick={() => setConflict(resetShortcut(id))}
                    className={BUTTON}
                    style={{ color: "var(--color-text-secondary)" }}
                  >
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  disabled={!config.enabled || isOff}
                  aria-label={`Turn off ${NAMES[id]}`}
                  title="Turn off"
                  onClick={() => {
                    setConflict(null);
                    setBinding(id, "everywhere", null);
                    setBinding(id, "outsideTerminal", null);
                  }}
                  className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[6px] hover:bg-[var(--color-bg-hover)] disabled:invisible"
                  style={{ color: "var(--color-text-muted)" }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>

              <div
                role="status"
                className="text-[11.5px]"
                style={{ color: "var(--color-status-warn)" }}
              >
                {recording?.id === id && refusal
                  ? refusal
                  : isAgentKey(everywhere) && "Agents will no longer receive this key."}
              </div>
              {conflict?.id === id && (
                <div
                  className="flex items-center gap-1.5 py-1 text-[11.5px]"
                  style={{ color: "var(--color-status-warn)" }}
                >
                  <span role="alert" className="flex-1">
                    {`Already used by ${NAMES[conflict.usedBy]}.`}
                  </span>
                  <button
                    type="button"
                    autoFocus
                    onClick={() => {
                      moveBinding(conflict);
                      setConflict(null);
                    }}
                    className={BUTTON}
                    style={{ ...OUTLINED, color: "var(--color-text-primary)" }}
                  >
                    Move it here
                  </button>
                  <button
                    type="button"
                    onClick={() => setConflict(null)}
                    className={BUTTON}
                    style={{ ...OUTLINED, color: "var(--color-text-primary)" }}
                  >
                    Cancel
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="pt-1 text-[11.5px]" style={{ color: "var(--color-text-muted)" }}>
        * Goes to the agent when a terminal or agent is focused
      </p>
    </section>
  );
}
