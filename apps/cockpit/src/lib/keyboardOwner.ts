/**
 * Who gets the keys: the focused Pane, or the Cockpit after a click outside the Panes.
 * While the Cockpit owns the keyboard no Pane is highlighted and every shortcut is ours.
 */
export type KeyboardOwner = "pane" | "cockpit";

/**
 * Menus and dialogs: they borrow the keyboard and give it back when they close.
 * Native webviews draw above all HTML. While one is open, Linux raises the interface above the
 * web pages, with a hole where each shows; elsewhere the pages are hidden (lib/pageLayer.ts).
 */
export const OVERLAY_SELECTOR =
  '[aria-modal="true"], [role="menu"], [data-cockpit-overlay="true"]';

/**
 * Cards that float over the Panes while they are used. They lie over web pages like an overlay,
 * but take no keyboard (lib/pageLayer.ts).
 */
export const PAGE_CARD_SELECTOR = "[data-page-card]";

const NEUTRAL_SELECTOR = `${OVERLAY_SELECTOR}, ${PAGE_CARD_SELECTOR}, [role="separator"], [data-resize-direction], [data-cat-button]`;
const TEXT_FIELD_SELECTOR = 'input, textarea, select, [contenteditable="true"]';

/** Who a mouse press on `target` gives the keyboard to, or null when it changes nothing. */
export function ownerForPointer(target: Element): KeyboardOwner | null {
  if (target.closest(NEUTRAL_SELECTOR)) return null;
  return target.closest("[data-pane-id]") ? "pane" : "cockpit";
}

export function isOverlayOpen(): boolean {
  return document.querySelector(OVERLAY_SELECTOR) !== null;
}

export function isTextField(el: Element | null): boolean {
  return el?.matches(TEXT_FIELD_SELECTOR) ?? false;
}
