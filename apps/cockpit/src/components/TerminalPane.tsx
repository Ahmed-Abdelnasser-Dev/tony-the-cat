import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClipboardPaste, Copy, RotateCcw, Trash2 } from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api } from "../types";
import { readPaste, writeClipboardText } from "../lib/clipboard";
import { getCopyOnSelect } from "../lib/clipboardSettings";
import { attachDragSelect } from "../lib/dragSelect";
import { formatPaths, sanitizePastedText } from "../lib/pastePaths";
import {
  bytesToBase64,
  chunkBytes,
  classifyTerminalKeyEvent,
  decodeOsc52Payload,
  detectTerminalPlatform,
  getShortcutLabels,
} from "../lib/terminalShortcuts";
import { classifyShortcut } from "../lib/shortcuts";
import { getShortcutConfig } from "../lib/shortcutStore";
import { ContextMenu } from "./ContextMenu";
import { Notice, useNotice } from "./Notice";

interface PtyOutputEvent {
  pane_id: string;
  data_b64: string;
  session?: number;
  end?: number;
}

interface PtyExitEvent {
  pane_id: string;
  code: number | null;
}

interface ContextMenuState {
  x: number;
  y: number;
  /** Kept from when the menu opened: the program may redraw under the selection. */
  selection: string;
  mouseTrackingActive: boolean;
}

const RESTORE_RESET = "\x1b[?1049l\x1b[0m\x1b[?25h";
const RESTORE_DIVIDER = "\r\n\x1b[2m── restored session ──\x1b[0m\r\n";

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function xtermTheme(theme: "dark" | "light") {
  if (theme === "light") {
    return {
      background: "#ffffff",
      foreground: "#09090b",
      cursor: "#09090b",
      cursorAccent: "#ffffff",
      selectionBackground: "rgba(37, 99, 235, 0.18)",
      selectionInactiveBackground: "rgba(37, 99, 235, 0.09)",
      black: "#18181b",
      red: "#dc2626",
      green: "#16a34a",
      yellow: "#ca8a04",
      blue: "#2563eb",
      magenta: "#9333ea",
      cyan: "#0891b2",
      white: "#e4e4e7",
      brightBlack: "#71717a",
      brightRed: "#ef4444",
      brightGreen: "#22c55e",
      brightYellow: "#eab308",
      brightBlue: "#3b82f6",
      brightMagenta: "#a855f7",
      brightCyan: "#06b6d4",
      brightWhite: "#fafafa",
    };
  }
  return {
    background: "#18181b",
    foreground: "#fafafa",
    cursor: "#ffffff",
    cursorAccent: "#18181b",
    selectionBackground: "rgba(59, 130, 246, 0.25)",
    selectionInactiveBackground: "rgba(59, 130, 246, 0.13)",
    black: "#27272a",
    red: "#ef4444",
    green: "#22c55e",
    yellow: "#f59e0b",
    blue: "#3b82f6",
    magenta: "#c084fc",
    cyan: "#22d3ee",
    white: "#e4e4e7",
    brightBlack: "#71717a",
    brightRed: "#f87171",
    brightGreen: "#4ade80",
    brightYellow: "#fbbf24",
    brightBlue: "#60a5fa",
    brightMagenta: "#d8b4fe",
    brightCyan: "#67e8f9",
    brightWhite: "#ffffff",
  };
}

function tracksMouse(term: Terminal): boolean {
  return (term.modes?.mouseTrackingMode ?? "none") !== "none";
}

export function TerminalPane({
  paneId,
  isAgent = false,
  focused,
  focusRequestSeq = 0,
  theme,
}: {
  paneId: string;
  isAgent?: boolean;
  focused: boolean;
  focusRequestSeq?: number;
  theme: "dark" | "light";
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const ptyReadyRef = useRef(false);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;

  const [exitedCode, setExitedCode] = useState<number | null>(null);
  const [ptyError, setPtyError] = useState<string | null>(null);
  const [notice, showNotice] = useNotice();
  /** Whether a drag selects text although the program tracks the mouse. */
  const [dragSelects, setDragSelects] = useState(isAgent);
  const dragSelectsRef = useRef(dragSelects);
  dragSelectsRef.current = dragSelects;
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const platform = useMemo(() => detectTerminalPlatform(), []);
  const shortcutLabels = useMemo(() => getShortcutLabels(platform), [platform]);

  const copyText = useCallback(
    async (text: string) => {
      if (!text) return;
      try {
        await writeClipboardText(text);
        showNotice("Copied");
      } catch {
        showNotice("Copy failed", true);
      }
    },
    [showNotice]
  );

  const pasteText = useCallback((term: Terminal, text: string) => {
    if (text) term.paste(sanitizePastedText(text));
  }, []);

  /** The space keeps what is typed next apart from the path. */
  const pastePaths = useCallback(
    (term: Terminal, paths: string[]) => {
      const text = formatPaths(paths, platform);
      if (text) pasteText(term, `${text} `);
      else showNotice("These file names cannot be pasted", true);
    },
    [pasteText, platform, showNotice]
  );

  const pasteFromClipboard = useCallback(async () => {
    const term = termRef.current;
    if (!term) return;
    try {
      const content = await readPaste(true);
      if (termRef.current !== term) return;
      if (content.kind === "text") pasteText(term, content.text);
      else if (content.kind === "files") pastePaths(term, content.paths);
      else if (content.kind === "image") pastePaths(term, [content.path]);
      else showNotice("Nothing to paste", true);
    } catch {
      showNotice("Paste failed", true);
    }
  }, [pastePaths, pasteText, showNotice]);

  // Files dropped on this terminal. The event reaches every Pane, so each checks the position.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    try {
      void getCurrentWebview()
        .onDragDropEvent(({ payload }) => {
          const term = termRef.current;
          if (payload.type !== "drop" || !term || payload.paths.length === 0) return;
          // GTK reports CSS pixels, whatever the type says.
          const scale = platform === "linux" ? 1 : window.devicePixelRatio || 1;
          const x = payload.position.x / scale;
          const y = payload.position.y / scale;
          const host = containerRef.current;
          if (!host?.contains(document.elementFromPoint(x, y))) return;
          // Gives this Pane the keyboard, as a click in it would.
          host.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          pastePaths(term, payload.paths);
        })
        .then((fn) => {
          if (disposed) fn();
          else unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // Not running inside Tauri.
    }
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [pastePaths, platform]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setExitedCode(null);
    setPtyError(null);
    setContextMenu(null);

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.42,
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      theme: xtermTheme(theme),
      scrollback: 5000,
      allowProposedApi: false,
      macOptionClickForcesSelection: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    try {
      fit.fit();
    } catch {
      // Initial container size may still be settling
    }

    termRef.current = term;
    fitRef.current = fit;

    const encoder = new TextEncoder();
    let writeQueue: Promise<void> = Promise.resolve();
    const enqueuePtyWrite = (text: string) => {
      const chunks = chunkBytes(encoder.encode(text));
      for (const chunk of chunks) {
        const b64 = bytesToBase64(chunk);
        writeQueue = writeQueue
          .then(() => api.ptyWrite(paneId, b64))
          .catch((err) => {
            if (!disposed) setPtyError(String(err));
          });
      }
    };

    const dataSub = term.onData((text) => {
      enqueuePtyWrite(text);
    });

    // Track recent shortcut-initiated pastes so a simultaneous native browser
    // paste event on xterm's hidden textarea never causes a double-paste.
    let lastHandledPasteAt = 0;

    // Platform-adapted clipboard & selection shortcuts + global Cockpit chord guard.
    term.attachCustomKeyEventHandler?.((ev) => {
      if (classifyShortcut(ev, getShortcutConfig(), true)) {
        return false;
      }
      const hasSelection = Boolean(term.getSelection?.());
      const action = classifyTerminalKeyEvent(ev, platform, hasSelection, isAgent);
      if (action === "passthrough") return true;

      ev.preventDefault();
      if (ev.type === "keydown") {
        if (action === "copy") {
          if (!ev.repeat) {
            void copyText(term.getSelection());
            // So that the next Ctrl+C interrupts the program again.
            if (!ev.shiftKey && ev.ctrlKey) term.clearSelection?.();
          }
        } else if (action === "paste") {
          lastHandledPasteAt = Date.now();
          if (!ev.repeat) void pasteFromClipboard();
        } else if (action === "select-all") {
          if (!ev.repeat) term.selectAll?.();
        }
      }
      // Always consume keydown/keypress/keyup for intercepted shortcuts so
      // Ctrl+Shift+C (even with no selection) never falls through as SIGINT.
      return false;
    });

    const detachDragSelect = attachDragSelect(el, {
      takesDrag: () => dragSelectsRef.current && tracksMouse(term),
      forceKey: platform === "macos" ? "altKey" : "shiftKey",
      onSelected: () => {
        if (!disposed && getCopyOnSelect()) void copyText(term.getSelection());
      },
      onClick: () => term.clearSelection?.(),
    });

    // Suppress duplicate native textarea paste events immediately following a
    // shortcut-handled paste.
    const textarea = term.textarea;
    const onNativePaste = (ev: ClipboardEvent) => {
      if (Date.now() - lastHandledPasteAt < 150) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
    };
    textarea?.addEventListener("paste", onNativePaste, true);

    // OSC 52 write support so AI agents (Claude Code, Gemini CLI, Codex) and
    // tools like tmux/neovim can copy directly to the OS clipboard via /copy.
    // OSC 52 read queries (?) are rejected by decodeOsc52Payload for security.
    const osc52Sub = term.parser?.registerOscHandler?.(52, (data) => {
      const decoded = decodeOsc52Payload(data);
      if (decoded !== null) {
        void copyText(decoded);
      }
      return true;
    });

    let unlistenOut: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    let disposed = false;
    ptyReadyRef.current = false;
    // Output that arrives while ensurePtyStarted is pending is held back so it lands after
    // the restored history / backlog instead of before it.
    let startupQueue: { bytes: Uint8Array; session?: number; end?: number }[] | null = [];
    // Output up to here was replayed from the backlog, so its events must not repeat it.
    let replayed: { session?: number; end: number } | null = null;
    const writeOutput = (out: { bytes: Uint8Array; session?: number; end?: number }) => {
      if (replayed && out.session === replayed.session && (out.end ?? 0) <= replayed.end) return;
      term.write(out.bytes);
    };

    const readGridSize = () => ({
      cols: Math.max(20, term.cols || 80),
      rows: Math.max(5, term.rows || 24),
    });

    const setup = async () => {
      try {
        const outUnlisten = await listen<PtyOutputEvent>("pty-output", (event) => {
          if (!disposed && event.payload.pane_id === paneId) {
            const { data_b64, session, end } = event.payload;
            const out = { bytes: base64ToBytes(data_b64), session, end };
            if (startupQueue) startupQueue.push(out);
            else writeOutput(out);
          }
        });
        if (disposed) {
          outUnlisten();
          return;
        }
        unlistenOut = outUnlisten;

        const exitUnlisten = await listen<PtyExitEvent>("pty-exit", (event) => {
          if (!disposed && event.payload.pane_id === paneId) {
            const code = event.payload.code ?? 0;
            setExitedCode(code);
            term.writeln(`\r\n\x1b[90m[Process exited with code ${code}]\x1b[0m`);
          }
        });
        if (disposed) {
          exitUnlisten();
          return;
        }
        unlistenExit = exitUnlisten;

        try {
          fit.fit();
        } catch {
          // Ignore transient fit errors
        }
        const initialSize = readGridSize();
        const result = await api.ensurePtyStarted(
          paneId,
          initialSize.cols,
          initialSize.rows
        );
        if (disposed) return;
        ptyReadyRef.current = true;

        if (typeof result === "object" && result !== null) {
          if (result.started && result.restored_b64) {
            term.write(base64ToBytes(result.restored_b64));
            term.write(RESTORE_RESET);
            term.write(RESTORE_DIVIDER);
          } else if (!result.started && result.backlog_b64) {
            term.write(base64ToBytes(result.backlog_b64));
            replayed = { session: result.backlog_session, end: result.backlog_end ?? 0 };
          }
        }
        const queued = startupQueue ?? [];
        startupQueue = null;
        queued.forEach(writeOutput);

        try {
          fit.fit();
        } catch {
          // Ignore transient fit errors
        }
        const settledSize = readGridSize();
        if (
          settledSize.cols !== initialSize.cols ||
          settledSize.rows !== initialSize.rows
        ) {
          void api
            .ptyResize(paneId, settledSize.cols, settledSize.rows)
            .catch(() => {});
        }
        if (focusedRef.current) term.focus();
      } catch (err) {
        if (!disposed) setPtyError(String(err));
      } finally {
        // Never leave the startup queue armed: if startup failed, later output must still
        // reach the terminal instead of piling up unseen.
        const pending = startupQueue;
        startupQueue = null;
        if (pending && !disposed) pending.forEach(writeOutput);
      }
    };
    void setup();

    let resizeFrame: number | null = null;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;

    const ro = new ResizeObserver(() => {
      if (disposed || resizeFrame !== null) return;
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = null;
        if (disposed || !fitRef.current || !termRef.current) return;
        try {
          fitRef.current.fit();
        } catch {
          // Ignore transient resize errors while unmounting
          return;
        }
        if (!ptyReadyRef.current) return;
        if (resizeTimer !== null) {
          clearTimeout(resizeTimer);
        }
        resizeTimer = setTimeout(() => {
          resizeTimer = null;
          if (disposed || !termRef.current) return;
          const { cols, rows } = readGridSize();
          void api.ptyResize(paneId, cols, rows).catch(() => {});
        }, 80);
      });
    });
    ro.observe(el);

    return () => {
      disposed = true;
      ro.disconnect();
      if (resizeFrame !== null) {
        cancelAnimationFrame(resizeFrame);
        resizeFrame = null;
      }
      if (resizeTimer !== null) {
        clearTimeout(resizeTimer);
        resizeTimer = null;
      }
      detachDragSelect();
      textarea?.removeEventListener("paste", onNativePaste, true);
      osc52Sub?.dispose();
      dataSub.dispose();
      unlistenOut?.();
      unlistenExit?.();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [paneId, platform, isAgent, copyText, pasteFromClipboard]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = xtermTheme(theme);
    }
  }, [theme]);

  useEffect(() => {
    if (focused) termRef.current?.focus();
    else termRef.current?.blur();
  }, [focused, focusRequestSeq]);

  const handleRestart = async () => {
    const term = termRef.current;
    const cols = Math.max(20, term?.cols || 80);
    const rows = Math.max(5, term?.rows || 24);
    setPtyError(null);
    setExitedCode(null);
    try {
      await api.ensurePtyStarted(paneId, cols, rows);
      ptyReadyRef.current = true;
      term?.focus();
    } catch (err) {
      setPtyError(String(err));
    }
  };

  const handleContextMenu = (ev: React.MouseEvent<HTMLDivElement>) => {
    ev.preventDefault();
    const term = termRef.current;
    if (!term) return;
    term.focus();
    setContextMenu({
      x: ev.clientX,
      y: ev.clientY,
      selection: term.getSelection(),
      mouseTrackingActive: tracksMouse(term),
    });
  };

  return (
    <div
      ref={rootRef}
      data-terminal-pane="true"
      className="relative flex h-full w-full flex-col overflow-hidden"
      style={{
        background: focused
          ? "var(--color-bg-surface)"
          : "var(--color-bg-surface-inactive)",
      }}
    >
      {ptyError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11.5px]"
          style={{
            background: "var(--color-bg-canvas)",
            borderBottom: "1px solid var(--color-status-danger)",
            color: "var(--color-status-danger)",
          }}
        >
          <span className="truncate">{ptyError}</span>
          <button
            type="button"
            onClick={() => void handleRestart()}
            className="min-h-[24px] rounded px-2 py-0.5 text-[11px] font-medium"
            style={{
              background: "var(--color-bg-hover)",
              color: "var(--color-text-primary)",
            }}
          >
            Retry
          </button>
        </div>
      )}
      {exitedCode !== null && !ptyError && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11.5px]"
          style={{
            background: "var(--color-bg-canvas)",
            borderBottom: "1px solid var(--color-border-subtle)",
            color: "var(--color-text-secondary)",
          }}
        >
          <span>Process exited with code {exitedCode}</span>
          <button
            type="button"
            onClick={() => void handleRestart()}
            className="flex min-h-[24px] items-center gap-1 rounded-[5px] px-2.5 py-0.5 text-[11px] font-medium hover:bg-[var(--color-bg-hover)]"
            style={{
              background: "var(--color-bg-surface)",
              border: "1px solid var(--color-border-strong)",
              color: "var(--color-text-primary)",
            }}
          >
            <RotateCcw size={11} aria-hidden="true" />
            <span>Restart</span>
          </button>
        </div>
      )}
      <div
        ref={containerRef}
        onMouseDown={() => termRef.current?.focus()}
        onContextMenu={handleContextMenu}
        className="min-h-0 flex-1 w-full overflow-hidden"
      />
      <Notice notice={notice} />
      {contextMenu && (
        <ContextMenu
          label="Terminal actions"
          at={contextMenu}
          bounds={rootRef.current}
          onClose={() => setContextMenu(null)}
          hint={
            contextMenu.mouseTrackingActive && !dragSelects
              ? "Hold Shift + drag to select text"
              : undefined
          }
          items={[
            {
              label: "Copy",
              icon: <Copy size={12} />,
              shortcut: shortcutLabels.copy,
              disabled: !contextMenu.selection,
              onSelect: () => void copyText(contextMenu.selection),
            },
            {
              label: "Paste",
              icon: <ClipboardPaste size={12} />,
              shortcut: shortcutLabels.paste,
              onSelect: () => void pasteFromClipboard(),
            },
            {
              label: "Select all",
              shortcut: shortcutLabels.selectAll,
              onSelect: () => termRef.current?.selectAll(),
            },
            // An agent draws its own screen, so clearing it would only break the display.
            ...(isAgent
              ? []
              : [
                  {
                    label: "Clear terminal",
                    icon: <Trash2 size={12} />,
                    separated: true,
                    onSelect: () => termRef.current?.clear(),
                  },
                ]),
            ...(contextMenu.mouseTrackingActive
              ? [
                  {
                    label: "Drag selects text",
                    checked: dragSelects,
                    separated: true,
                    onSelect: () => setDragSelects((on) => !on),
                  },
                ]
              : []),
          ]}
        />
      )}
    </div>
  );
}
