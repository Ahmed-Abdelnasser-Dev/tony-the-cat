import type { TerminalPlatform } from "./terminalShortcuts";

/**
 * File paths as they should appear on a command line or in an agent's prompt: quoted only when
 * needed. Names with control characters are left out, because pasting them could press keys.
 */
export function formatPaths(paths: string[], platform: TerminalPlatform): string {
  return paths
    .filter((p) => !/\p{Cc}/u.test(p))
    .map((p) => {
      if (platform === "windows") return /^[\p{L}\p{N}_:\\/.~+-]+$/u.test(p) ? p : `"${p}"`;
      return /^[\p{L}\p{N}_@%+=:,./-]+$/u.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`;
    })
    .join(" ");
}

/** Escape characters could end a bracketed paste early and run the rest as typed keys. */
export function sanitizePastedText(text: string): string {
  return text.replace(/\x1b/g, "");
}
