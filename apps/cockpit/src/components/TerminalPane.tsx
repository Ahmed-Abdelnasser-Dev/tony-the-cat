import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ClipboardPaste, Copy, RotateCcw, Trash2 } from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import { api } from "../types";
import { readClipboardText, writeClipboardText } from "../lib/clipboard";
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

interface PtyOutputEvent {
  pane_id: string;
  data_b64: string;
}

interface PtyExitEvent {
  pane_id: string;
  code: number | null;
}

interface ContextMenuState {
  x: number;
  y: number;
  hasSelection: boolean;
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

export function TerminalPane({
  paneId,
  focused,
  focusRequestSeq = 0,
  theme,
}: {
  paneId: string;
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
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [exitedCode, setExitedCode] = useState<number | null>(null);
  const [ptyError, setPtyError] = useState<string | null>(null);
  const [clipboardNotice, setClipboardNotice] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const platform = useMemo(() => detectTerminalPlatform(), []);
  const shortcutLabels = useMemo(() => getShortcutLabels(platform), [platform]);

  const showClipboardNotice = useCallback((text: string, isError = false) => {
    setClipboardNotice({ text, isError });
    if (noticeTimerRef.current !== null) {
      clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = setTimeout(
      () => {
        noticeTimerRef.current = null;
        setClipboardNotice(null);
      },
      isError ? 2400 : 1200
    );
  }, []);

  const copySelection = useCallback(async (): Promise<boolean> => {
    const term = termRef.current;
    if (!term) return false;
    const selection = term.getSelection?.() ?? "";
    if (!selection) return false;
    try {
      await writeClipboardText(selection);
      showClipboardNotice("Copied");
      return true;
    } catch {
      showClipboardNotice("Copy failed", true);
      return false;
    }
  }, [showClipboardNotice]);

  const pasteFromClipboard = useCallback(async (): Promise<boolean> => {
    const term = termRef.current;
    if (!term) return false;
    try {
      const text = await readClipboardText();
      if (!text) return false;
      if (typeof term.paste === "function") {
        term.paste(text);
      } else {
        const encoder = new TextEncoder();
        for (const chunk of chunkBytes(encoder.encode(text))) {
          await api.ptyWrite(paneId, bytesToBase64(chunk));
        }
      }
      return true;
    } catch {
      showClipboardNotice("Paste failed", true);
      return false;
    }
  }, [paneId, showClipboardNotice]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        close();
        termRef.current?.focus();
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [contextMenu]);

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
      const action = classifyTerminalKeyEvent(ev, platform, hasSelection);
      if (action === "passthrough") return true;

      ev.preventDefault();
      if (ev.type === "keydown") {
        if (action === "copy") {
          if (!ev.repeat) void copySelection();
        } else if (action === "paste") {
          lastHandledPasteAt = Date.now();
          void pasteFromClipboard();
        } else if (action === "select-all") {
          if (!ev.repeat) term.selectAll?.();
        }
      }
      // Always consume keydown/keypress/keyup for intercepted shortcuts so
      // Ctrl+Shift+C (even with no selection) never falls through as SIGINT.
      return false;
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
        void writeClipboardText(decoded)
          .then(() => {
            if (!disposed) showClipboardNotice("Copied");
          })
          .catch(() => {
            if (!disposed) showClipboardNotice("Copy failed", true);
          });
      }
      return true;
    });

    let unlistenOut: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    let disposed = false;
    ptyReadyRef.current = false;
    // Output that arrives while ensurePtyStarted is pending is held back so it lands after
    // the restored history / backlog instead of before it.
    let startupQueue: Uint8Array[] | null = [];

    const readGridSize = () => ({
      cols: Math.max(20, term.cols || 80),
      rows: Math.max(5, term.rows || 24),
    });

    const setup = async () => {
      try {
        const outUnlisten = await listen<PtyOutputEvent>("pty-output", (event) => {
          if (!disposed && event.payload.pane_id === paneId) {
            const bytes = base64ToBytes(event.payload.data_b64);
            if (startupQueue) startupQueue.push(bytes);
            else term.write(bytes);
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

        let replayedBacklog = false;
        if (typeof result === "object" && result !== null) {
          if (result.started && result.restored_b64) {
            term.write(base64ToBytes(result.restored_b64));
            term.write(RESTORE_RESET);
            term.write(RESTORE_DIVIDER);
          } else if (!result.started && result.backlog_b64) {
            // backlog_b64 already contains output emitted while ensurePtyStarted was in flight.
            term.write(base64ToBytes(result.backlog_b64));
            replayedBacklog = true;
          }
        }
        const queued = startupQueue ?? [];
        startupQueue = null;
        if (!replayedBacklog) {
          for (const chunk of queued) term.write(chunk);
        }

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
        if (pending && !disposed) for (const chunk of pending) term.write(chunk);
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
      textarea?.removeEventListener("paste", onNativePaste, true);
      osc52Sub?.dispose();
      dataSub.dispose();
      unlistenOut?.();
      unlistenExit?.();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [paneId, platform, copySelection, pasteFromClipboard, showClipboardNotice]);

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
    const root = rootRef.current;
    if (!term || !root) return;
    term.focus();
    const rect = root.getBoundingClientRect();
    const menuWidth = 216;
    const menuHeight = 168;
    const relX = ev.clientX - rect.left;
    const relY = ev.clientY - rect.top;
    const x = Math.max(8, Math.min(relX, Math.max(8, rect.width - menuWidth - 8)));
    const y = Math.max(8, Math.min(relY, Math.max(8, rect.height - menuHeight - 8)));
    const mouseMode = term.modes?.mouseTrackingMode;
    setContextMenu({
      x,
      y,
      hasSelection: Boolean(term.getSelection?.()),
      mouseTrackingActive: Boolean(mouseMode && mouseMode !== "none"),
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
        onMouseDown={() => {
          setContextMenu(null);
          termRef.current?.focus();
        }}
        onContextMenu={handleContextMenu}
        className="min-h-0 flex-1 w-full overflow-hidden"
      />
      {clipboardNotice && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute right-3 top-2.5 z-30 flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[11px] font-medium shadow-md"
          style={{
            background: "var(--color-bg-shell)",
            border: `1px solid ${
              clipboardNotice.isError
                ? "var(--color-status-danger)"
                : "var(--color-border-strong)"
            }`,
            color: clipboardNotice.isError
              ? "var(--color-status-danger)"
              : "var(--color-text-primary)",
          }}
        >
          {!clipboardNotice.isError && <Check size={11} aria-hidden="true" />}
          <span>{clipboardNotice.text}</span>
        </div>
      )}
      {contextMenu && (
        <div
          role="menu"
          aria-label="Terminal actions"
          onMouseDown={(ev) => ev.stopPropagation()}
          className="menu-enter absolute z-40 w-[216px] rounded-[8px] py-1 shadow-xl"
          style={{
            left: contextMenu.x,
            top: contextMenu.y,
            background: "var(--color-bg-shell)",
            border: "1px solid var(--color-border-strong)",
            color: "var(--color-text-primary)",
          }}
        >
          <button
            type="button"
            role="menuitem"
            disabled={!contextMenu.hasSelection}
            onClick={() => {
              setContextMenu(null);
              void copySelection();
              termRef.current?.focus();
            }}
            className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--color-bg-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="flex items-center gap-2">
              <Copy size={12} aria-hidden="true" />
              <span>Copy</span>
            </span>
            <span className="text-[10.5px]" style={{ color: "var(--color-text-muted)" }}>
              {shortcutLabels.copy}
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              void pasteFromClipboard();
              termRef.current?.focus();
            }}
            className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--color-bg-hover)]"
          >
            <span className="flex items-center gap-2">
              <ClipboardPaste size={12} aria-hidden="true" />
              <span>Paste</span>
            </span>
            <span className="text-[10.5px]" style={{ color: "var(--color-text-muted)" }}>
              {shortcutLabels.paste}
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              termRef.current?.selectAll?.();
              termRef.current?.focus();
            }}
            className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--color-bg-hover)]"
          >
            <span>Select all</span>
            <span className="text-[10.5px]" style={{ color: "var(--color-text-muted)" }}>
              {shortcutLabels.selectAll}
            </span>
          </button>
          <div
            className="my-1 h-px w-full"
            style={{ background: "var(--color-border-subtle)" }}
          />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              termRef.current?.clear?.();
              termRef.current?.focus();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--color-bg-hover)]"
          >
            <Trash2 size={12} aria-hidden="true" />
            <span>Clear terminal</span>
          </button>
          {contextMenu.mouseTrackingActive && (
            <div
              className="mt-1 border-t px-3 py-1.5 text-[10.5px]"
              style={{
                borderColor: "var(--color-border-subtle)",
                color: "var(--color-text-muted)",
              }}
            >
              Hold Shift + drag to select text
            </div>
          )}
        </div>
      )}
    </div>
  );
}
