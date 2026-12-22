import { useEffect, useState } from "react";
import { readPaste, writeClipboardText } from "../lib/clipboard";
import { isTextField } from "../lib/keyboardOwner";
import { detectTerminalPlatform } from "../lib/terminalShortcuts";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { Notice, useNotice } from "./Notice";

type Field = HTMLInputElement | HTMLTextAreaElement;

interface MenuState {
  x: number;
  y: number;
  field: Field | null;
  start: number;
  end: number;
  text: string;
  bounds: Element | null;
}

const TEXT_INPUT_TYPES = ["text", "search", "url", "tel", "password", "email", "number"];

function editableField(target: Element): Field | null {
  if (!isTextField(target)) return null;
  if (target instanceof HTMLTextAreaElement) return target;
  return target instanceof HTMLInputElement && TEXT_INPUT_TYPES.includes(target.type)
    ? target
    : null;
}

/** Replaces the selection like typing does, so undo and React's change events keep working. */
function insertText(field: Field, start: number, end: number, text: string) {
  field.focus();
  if (field.selectionStart !== null) field.setSelectionRange(start, end);
  const done = text
    ? document.execCommand?.("insertText", false, text)
    : document.execCommand?.("delete");
  if (done || field.selectionStart === null) return;
  field.setRangeText(text, start, end, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * The right-click menu for text fields and selected text anywhere in the main UI. Places with
 * their own menu handle the event first. The webview's own menu, with Reload in it, never shows.
 */
export function EditMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [notice, showNotice] = useNotice();

  useEffect(() => {
    const onContextMenu = (ev: MouseEvent) => {
      if (ev.defaultPrevented) return;
      ev.preventDefault();
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;
      const field = editableField(target);
      const start = field?.selectionStart ?? 0;
      const end = field?.selectionEnd ?? 0;
      const text = field
        ? field.value.slice(start, end)
        : (window.getSelection()?.toString() ?? "");
      if (!field && !text) return setMenu(null);
      const bounds = target.closest("[data-pane-id]");
      setMenu({ x: ev.clientX, y: ev.clientY, field, start, end, text, bounds });
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, []);

  const items: MenuItem[] = [];
  if (menu) {
    const { field, start, end, text } = menu;
    const mod = detectTerminalPlatform() === "macos" ? "Cmd+" : "Ctrl+";
    const secret = field?.type === "password";
    const locked = !field || field.readOnly || field.disabled;
    const copy = async () => {
      try {
        await writeClipboardText(text);
        return true;
      } catch {
        showNotice("Copy failed", true);
        return false;
      }
    };
    const copyItem: MenuItem = {
      label: "Copy",
      shortcut: `${mod}C`,
      disabled: !text || secret,
      onSelect: () => void copy(),
    };
    if (!field) items.push(copyItem);
    else {
      items.push(
        {
          label: "Cut",
          shortcut: `${mod}X`,
          disabled: !text || secret || locked,
          onSelect: () => void copy().then((ok) => ok && insertText(field, start, end, "")),
        },
        copyItem,
        {
          label: "Paste",
          shortcut: `${mod}V`,
          disabled: locked,
          onSelect: () =>
            void readPaste(false).then(
              (content) => {
                const pasted =
                  content.kind === "text"
                    ? content.text
                    : content.kind === "files"
                      ? content.paths.join(field instanceof HTMLTextAreaElement ? "\n" : " ")
                      : "";
                if (pasted) insertText(field, start, end, pasted);
                else showNotice("No text to paste", true);
              },
              () => showNotice("Paste failed", true)
            ),
        },
        {
          label: "Select all",
          shortcut: `${mod}A`,
          disabled: !field.value,
          onSelect: () => {
            field.focus();
            field.select();
          },
        }
      );
    }
  }

  return (
    <>
      {menu && (
        <ContextMenu
          label="Edit actions"
          at={menu}
          bounds={menu.bounds}
          items={items}
          onClose={() => setMenu(null)}
        />
      )}
      {notice && (
        <div className="fixed right-0 top-10 z-50">
          <Notice notice={notice} />
        </div>
      )}
    </>
  );
}
