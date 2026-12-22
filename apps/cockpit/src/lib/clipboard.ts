import { api, type PasteContent } from "../types";

/**
 * Reads what the OS clipboard holds: copied files, text, or a picture. With `images`, a picture
 * is saved as a file whose path can be pasted. Always native: the webview's own clipboard asks
 * for permission or hangs when there is no text.
 */
export function readPaste(images: boolean): Promise<PasteContent> {
  return api.clipboardReadPaste(images);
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
