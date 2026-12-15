import { api } from "../types";

/**
 * Reads plain text from the OS clipboard.
 *
 * Uses Tauri's native Rust clipboard plugin first so Linux (WebKitGTK / Wayland)
 * and Windows (WebView2) work without webview permission blocks, falling back to
 * the browser Clipboard API in non-Tauri environments (tests / web preview).
 */
export async function readClipboardText(): Promise<string> {
  if (typeof api.clipboardReadText === "function") {
    try {
      return await api.clipboardReadText();
    } catch {
      // Fall through to Web Clipboard API when not running inside Tauri or if IPC fails.
    }
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
    return navigator.clipboard.readText();
  }
  throw new Error("Clipboard read is unavailable in this environment");
}

/**
 * Writes plain text to the OS clipboard using Tauri's native Rust backend first,
 * with a Web Clipboard API fallback.
 */
export async function writeClipboardText(text: string): Promise<void> {
  if (typeof api.clipboardWriteText === "function") {
    try {
      await api.clipboardWriteText(text);
      return;
    } catch {
      // Fall through to Web Clipboard API when not running inside Tauri or if IPC fails.
    }
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  throw new Error("Clipboard write is unavailable in this environment");
}
