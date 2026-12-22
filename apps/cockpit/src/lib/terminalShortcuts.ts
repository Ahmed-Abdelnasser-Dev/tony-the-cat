export type TerminalPlatform = "linux" | "windows" | "macos";

export type TerminalShortcutAction =
  | "copy"
  | "copy-noop"
  | "paste"
  | "select-all"
  | "passthrough";

export interface ShortcutLabels {
  copy: string;
  paste: string;
  selectAll: string;
}

export const MAX_OSC52_BYTES = 2 * 1024 * 1024; // 2 MiB cap per memory guideline
export const PTY_WRITE_CHUNK_BYTES = 4096;

export function detectTerminalPlatform(): TerminalPlatform {
  if (typeof navigator === "undefined") return "linux";
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const raw = (nav.userAgentData?.platform || nav.platform || nav.userAgent || "").toLowerCase();
  if (raw.includes("win")) return "windows";
  if (raw.includes("mac")) return "macos";
  return "linux";
}

export function getShortcutLabels(platform: TerminalPlatform): ShortcutLabels {
  if (platform === "windows") {
    return { copy: "Ctrl+C", paste: "Ctrl+V", selectAll: "Ctrl+Shift+A" };
  }
  if (platform === "macos") {
    return { copy: "⌘C", paste: "⌘V", selectAll: "⌘A" };
  }
  return { copy: "Ctrl+Shift+C", paste: "Ctrl+Shift+V", selectAll: "Ctrl+Shift+A" };
}

export type KeyEventLike = Pick<
  KeyboardEvent,
  "type" | "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey"
> & { code?: string; getModifierState?: (key: string) => boolean };

/**
 * Classifies a terminal keyboard event into a clipboard/selection action or passthrough.
 *
 * Platform rules:
 * - Linux: Ctrl+C always passes through (SIGINT); Ctrl+Shift+C/V and Ctrl/Shift+Insert copy/paste.
 * - Windows: Ctrl+C copies when text is selected, otherwise passes through (SIGINT);
 *   Ctrl+V pastes; Ctrl+Shift+C/V and Ctrl/Shift+Insert also work.
 * - macOS: Cmd+C/V/A copy/paste/select-all; Ctrl+C always passes through (SIGINT).
 * - Everywhere: Ctrl+Shift+C with no selection returns "copy-noop" so it NEVER falls
 *   through and sends SIGINT to the running terminal or AI agent.
 */
export function classifyTerminalKeyEvent(
  ev: KeyEventLike,
  platform: TerminalPlatform,
  hasSelection: boolean,
  isAgent = false
): TerminalShortcutAction {
  const key = ev.key.toLowerCase();
  const isC = key === "c" || ev.code === "KeyC";
  const isV = key === "v" || ev.code === "KeyV";
  const isA = key === "a" || ev.code === "KeyA";
  const isInsert = key === "insert" || ev.code === "Insert";

  // Universal explicit terminal clipboard shortcuts
  if (ev.ctrlKey && ev.shiftKey && !ev.altKey && !ev.metaKey) {
    if (isC) return hasSelection ? "copy" : "copy-noop";
    if (isV) return "paste";
    if (isA) return "select-all";
  }

  // Universal X11 / Windows legacy terminal shortcuts
  if (ev.ctrlKey && !ev.shiftKey && !ev.altKey && !ev.metaKey && isInsert) {
    return hasSelection ? "copy" : "copy-noop";
  }
  if (!ev.ctrlKey && ev.shiftKey && !ev.altKey && !ev.metaKey && isInsert) {
    return "paste";
  }

  // Windows smart Ctrl+C (copy if selection, else SIGINT) and Ctrl+V (paste)
  if (platform === "windows" && ev.ctrlKey && !ev.shiftKey && !ev.altKey && !ev.metaKey) {
    if (isC) return hasSelection ? "copy" : "passthrough";
    if (isV) return "paste";
  }

  // Agents only use Ctrl+V to paste, and each reads the clipboard in its own way. Shells and
  // editors on Linux use it for other things, so there it stays theirs.
  if (isAgent && platform === "linux" && isV) {
    if (ev.ctrlKey && !ev.shiftKey && !ev.altKey && !ev.metaKey) return "paste";
  }

  // macOS Cmd+C / Cmd+V / Cmd+A
  if (platform === "macos" && ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey) {
    if (isC) return hasSelection ? "copy" : "copy-noop";
    if (isV) return "paste";
    if (isA) return "select-all";
  }

  return "passthrough";
}

/**
 * Decodes an OSC 52 payload (`<selection>;<base64>`).
 *
 * Returns null for clipboard read queries (`?`), invalid base64, empty payloads,
 * or payloads exceeding `maxBytes`.
 */
export function decodeOsc52Payload(
  data: string,
  maxBytes: number = MAX_OSC52_BYTES
): string | null {
  const sep = data.indexOf(";");
  if (sep < 0) return null;
  const payload = data.slice(sep + 1).trim();
  if (!payload || payload === "?") return null;

  // Quick upper-bound check before allocating decoded bytes
  const estimatedBytes = Math.ceil((payload.length * 3) / 4);
  if (estimatedBytes > maxBytes) return null;

  try {
    const binary = atob(payload);
    if (binary.length > maxBytes) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function chunkBytes(
  bytes: Uint8Array,
  chunkSize: number = PTY_WRITE_CHUNK_BYTES
): Uint8Array[] {
  if (bytes.length === 0) return [];
  if (bytes.length <= chunkSize) return [bytes];
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    out.push(bytes.subarray(i, Math.min(i + chunkSize, bytes.length)));
  }
  return out;
}
