import { afterEach, describe, expect, it } from "vitest";
import { ownerForPointer } from "./keyboardOwner";

function target(html: string): Element {
  document.body.innerHTML = html;
  return document.querySelector("[data-hit]")!;
}

describe("ownerForPointer", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it.each([
    ["inside a Pane", '<section data-pane-id="p1"><i data-hit></i></section>', "pane"],
    ["the Pane itself", '<section data-pane-id="p1" data-hit></section>', "pane"],
    ["the top bar", "<header data-hit></header>", "cockpit"],
    ["the gap around Panes", '<main><div data-cockpit-viewport="true" data-hit></div></main>', "cockpit"],
    ["a dialog", '<div aria-modal="true"><i data-hit></i></div>', null],
    ["a menu", '<div role="menu"><button data-hit></button></div>', null],
    ["a menu inside a Pane", '<section data-pane-id="p1"><div role="menu" data-hit></div></section>', null],
    ["an overlay", '<div data-cockpit-overlay="true"><i data-hit></i></div>', null],
    ["a divider", '<div role="separator"><i data-hit></i></div>', null],
    ["a window resize handle", '<div data-resize-direction="East" data-hit></div>', null],
  ])("%s", (_name, html, owner) => {
    expect(ownerForPointer(target(html))).toBe(owner);
  });

  it("petting the cat leaves the keyboard where it is", () => {
    const html = '<section data-pane-id="p1"><button data-cat-button><i data-hit></i></button></section>';
    expect(ownerForPointer(target(html))).toBeNull();
  });
});
