import { useEffect, useRef, type RefObject } from "react";
import { isShortcutRecording } from "./shortcutStore";

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  'input:not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(", ");

export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

export interface UseDialogFocusOptions {
  containerRef?: RefObject<HTMLElement | null>;
  onFallbackFocus?: () => void;
}

/**
 * Unified modal dialog keyboard lifecycle:
 * - Closes on Escape (without leaking to background listeners).
 * - Traps Tab / Shift+Tab inside `containerRef`.
 * - Supports ArrowLeft / ArrowRight between buttons inside `[data-dialog-actions="true"]`.
 * - Restores focus to the opener if still connected in the DOM; otherwise invokes
 *   `onFallbackFocus` so focus returns to the active pane instead of `document.body`.
 */
export function useDialogFocus(
  open: boolean,
  onClose: () => void,
  options?: UseDialogFocusOptions
) {
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onFallbackRef = useRef(options?.onFallbackFocus);
  onFallbackRef.current = options?.onFallbackFocus;
  const containerRef = options?.containerRef;

  if (open && !wasOpenRef.current && typeof document !== "undefined") {
    openerRef.current = document.activeElement as HTMLElement | null;
  }

  useEffect(() => {
    wasOpenRef.current = open;
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      // Settings is waiting for a new key, which may be Tab or an arrow; Esc cancels only that.
      if (isShortcutRecording()) return;
      if (e.key === "Escape") {
        // A menu opened over the dialog closes first.
        if (document.querySelector('[role="menu"]')) return;
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      const container = containerRef?.current ?? null;
      if (!container) return;

      if (e.key === "Tab") {
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !container.contains(active)) {
          e.preventDefault();
          first.focus();
        }
        return;
      }

      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const active = document.activeElement as HTMLElement | null;
        if (!active || active.tagName !== "BUTTON") return;
        const actionRow = active.closest<HTMLElement>('[data-dialog-actions="true"]');
        if (!actionRow || !container.contains(actionRow)) return;
        const buttons = Array.from(
          actionRow.querySelectorAll<HTMLButtonElement>("button:not([disabled])")
        );
        if (buttons.length <= 1) return;
        const idx = buttons.indexOf(active as HTMLButtonElement);
        if (idx < 0) return;
        e.preventDefault();
        const delta = e.key === "ArrowRight" ? 1 : -1;
        buttons[(idx + delta + buttons.length) % buttons.length].focus();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      wasOpenRef.current = false;
      const opener = openerRef.current;
      openerRef.current = null;
      if (
        opener &&
        opener !== document.body &&
        opener !== document.documentElement &&
        opener.isConnected &&
        typeof opener.focus === "function"
      ) {
        opener.focus();
      } else {
        onFallbackRef.current?.();
      }
    };
  }, [open, containerRef]);
}
