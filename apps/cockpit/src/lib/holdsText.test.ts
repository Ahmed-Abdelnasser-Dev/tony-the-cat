import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import pageScript from "../../src-tauri/src/browser_page.js?raw";

const holdsText = () => (window as unknown as { __tonyHoldsText: () => boolean }).__tonyHoldsText();

function type(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  field.value = text;
  field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

describe("the script in every web page: does it hold typed text?", () => {
  beforeAll(() => {
    // The way the webview runs it: in the page, before anything else.
    new Function(pageScript)();
  });
  beforeEach(() => document.body.replaceChildren());

  const add = <T extends Element>(html: string) => {
    document.body.innerHTML = html;
    return document.body.firstElementChild as T;
  };

  it("not in a fresh page or in fields that came filled in", () => {
    expect(holdsText()).toBe(false);
    add(`<input value="from the page">`);
    expect(holdsText()).toBe(false);
  });

  it.each(["<input>", "<input type='email'>", "<textarea></textarea>"])("typed into %s", (html) => {
    const field = add<HTMLInputElement>(html);
    type(field, "hello");
    expect(holdsText()).toBe(true);
    type(field, "");
    expect(holdsText()).toBe(false);
  });

  it("typed into a field whose value attribute the page keeps in step", () => {
    const field = add<HTMLInputElement>("<input>");
    type(field, "hello");
    field.setAttribute("value", "hello");
    expect(holdsText()).toBe(true);
  });

  it("not after the page empties or removes the field, such as when a message is sent", () => {
    const field = add<HTMLTextAreaElement>("<textarea></textarea>");
    type(field, "hello");
    field.value = "";
    expect(holdsText()).toBe(false);
    type(field, "again");
    field.remove();
    expect(holdsText()).toBe(false);
  });

  it("typed into an editable element", () => {
    const box = add<HTMLElement>(`<div contenteditable="true"><p></p></div>`);
    box.firstElementChild!.textContent = "hello";
    box.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    expect(holdsText()).toBe(true);
    box.textContent = "\n";
    expect(holdsText()).toBe(false);
  });

  it.each(["open", "closed"] as const)("typed inside an %s shadow root", (mode) => {
    const host = add<HTMLElement>("<div></div>");
    const field = document.createElement("input");
    host.attachShadow({ mode }).append(field);
    type(field, "hello");
    expect(holdsText()).toBe(true);
  });

  it("typed into an editor that cancels the browser's own typing", () => {
    const box = add<HTMLElement>(`<div contenteditable="true"></div>`);
    box.dispatchEvent(new Event("beforeinput", { bubbles: true, composed: true }));
    box.textContent = "drawn by the editor";
    expect(holdsText()).toBe(true);
  });

  it.each(["CodeMirror", "monaco-editor", "ace_editor", "other"])("typed into a code editor (%s)", (name) => {
    // The editor moves the text out of a hidden field and empties it.
    const editor = add<HTMLElement>(`<div class="${name}"><textarea style="opacity: 0"></textarea></div>`);
    const field = editor.querySelector("textarea")!;
    if (name !== "other") field.removeAttribute("style");
    type(field, "x");
    field.value = "";
    expect(holdsText()).toBe(true);
    editor.remove();
    expect(holdsText()).toBe(false);
  });

  it("not for ticking a box, moving a slider or choosing from a list", () => {
    for (const html of ["<input type='checkbox'>", "<input type='range'>", "<select><option>a</option></select>"]) {
      add(html).dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      expect(holdsText()).toBe(false);
    }
  });

  it("maybe, once the keyboard has been in an embedded page", () => {
    const frame = add<HTMLIFrameElement>("<iframe></iframe>");
    window.dispatchEvent(new Event("blur"));
    expect(holdsText()).toBe(false);
    frame.focus();
    window.dispatchEvent(new Event("blur"));
    (document.activeElement as HTMLElement).blur();
    expect(holdsText()).toBe(true);
    frame.remove();
    expect(holdsText()).toBe(false);
  });

  it("cannot be changed by the page", () => {
    expect(() => Object.assign(window, { __tonyHoldsText: () => false })).toThrow();
  });
});
