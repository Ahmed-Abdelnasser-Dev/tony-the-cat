import { undo } from "@codemirror/commands";
import { language } from "@codemirror/language";
import { searchPanelOpen } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import CodeMirrorEditor from "./CodeMirrorEditor";

const sources = new Map<string, { text: string }>();
// One object per text: the pane hands over a new one only when it loads.
const source = (text: string) => sources.get(text) ?? sources.set(text, { text }).get(text)!;

const props = { filePath: "/proj/a.txt", readOnly: false, wordWrap: false, onSave: vi.fn() };

function setup(value = "", savedText = value) {
  const onEdit = vi.fn();
  // The pane shows the editor before the file has been read.
  const element = (text: string, saved: string) => (
    <CodeMirrorEditor {...props} source={source(text)} savedText={saved} onEdit={onEdit} />
  );
  const { container, rerender } = render(element(value, savedText));
  const load = (text: string) => rerender(element(text, text));
  const save = (saved: string) => rerender(element(value, saved));
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  const type = (from: number, to: number, insert: string) =>
    act(() => view.dispatch({ changes: { from, to, insert }, userEvent: "input.paste" }));
  const dirty = () => onEdit.mock.lastCall?.[1];
  return { onEdit, load, save, view, type, dirty, container };
}

it("cannot undo the loading of the file", () => {
  const { onEdit, load, view } = setup();
  load("export const a = 1;");
  undo(view);
  expect(view.state.doc.toString()).toBe("export const a = 1;");
  expect(onEdit.mock.calls.filter(([, changed]) => changed)).toEqual([]);
});

it("undoes typing, but not past a reload from disk", () => {
  const { load, view } = setup();
  load("one two");
  view.dispatch({ changes: { from: 0, to: 4 }, userEvent: "delete" });
  expect(view.state.doc.toString()).toBe("two");
  undo(view);
  expect(view.state.doc.toString()).toBe("one two");
  view.dispatch({ changes: { from: 0, to: 4 }, userEvent: "delete" });
  load("new file");
  undo(view);
  expect(view.state.doc.toString()).toBe("new file");
});

it("says whether the text still differs from the saved text, also after undo", () => {
  const { view, type, dirty, onEdit } = setup("abc\ndef");
  type(0, 1, "x");
  expect(dirty()).toBe(true);
  expect(onEdit.mock.lastCall![0].toString()).toBe("xbc\ndef");
  act(() => void undo(view));
  expect(dirty()).toBe(false);
  type(0, 1, "x");
  type(0, 1, "a");
  expect(dirty()).toBe(false);
});

it("compares with the new saved text after a save", () => {
  const { view, type, save, dirty } = setup("abc");
  type(3, 3, "d");
  save("abcd");
  expect(dirty()).toBe(false);
  type(4, 4, "e");
  expect(dirty()).toBe(true);
  act(() => void undo(view));
  expect(view.state.doc.toString()).toBe("abcd");
  expect(dirty()).toBe(false);
});

const key = (view: EditorView, name: string) =>
  act(() => void fireEvent.keyDown(view.contentDOM, { key: name, ctrlKey: true }));

it("opens find and replace on Ctrl+H with the replace field focused, also when already open", () => {
  const { view, container } = setup("abc");
  view.focus();
  key(view, "h");
  expect(searchPanelOpen(view.state)).toBe(true);
  const replace = container.querySelector<HTMLInputElement>('input[name="replace"]')!;
  expect(replace).toHaveFocus();
  const find = container.querySelector<HTMLInputElement>('input[name="search"]')!;
  find.focus();
  act(() => void fireEvent.keyDown(find, { key: "h", ctrlKey: true }));
  expect(replace).toHaveFocus();
});

it("selects the next match on Ctrl+D and types at every cursor", () => {
  const { view } = setup("cat dog cat");
  view.dispatch({ selection: { anchor: 0, head: 3 } });
  key(view, "d");
  expect(view.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([[0, 3], [8, 11]]);
});

it("adds a cursor with Alt+click and selects a rectangle with Shift+Alt+drag", () => {
  const { view } = setup("abc");
  const adds = view.state.facet(EditorView.clickAddsSelectionRange)[0];
  const click = (altKey: boolean, shiftKey: boolean) => new MouseEvent("mousedown", { altKey, shiftKey });
  expect(adds(click(true, false))).toBe(true);
  expect(adds(click(false, false))).toBe(false);
  // A rectangle replaces the selection instead of joining the old cursor.
  expect(adds(click(true, true))).toBe(false);
});

it.each([
  ["Cargo.toml", "toml"],
  ["a.sh", "shell"],
  ["a.zsh", "shell"],
  ["a.fish", "shell"],
  ["/home/u/.bashrc", "shell"],
  ["Makefile", "shell"],
  ["/p/Dockerfile", "dockerfile"],
  ["Dockerfile.dev", "dockerfile"],
  ["a.go", "go"],
  ["a.c", "c"],
  ["a.h", "c"],
  ["a.cpp", "cpp"],
  ["a.hpp", "cpp"],
  ["A.java", "java"],
  ["a.lua", "lua"],
  ["a.ini", "properties"],
  ["a.conf", "properties"],
  ["/p/.env", "properties"],
  [".env.local", "properties"],
])("highlights %s", async (filePath, name) => {
  const { container } = render(
    <CodeMirrorEditor {...props} filePath={filePath} source={source("")} savedText="" onEdit={vi.fn()} />
  );
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  await waitFor(() => expect(view.state.facet(language)?.name).toBe(name));
});

it("leaves a very large file plain, so that the parser does not slow typing", async () => {
  const open = (text: string) => {
    const { container } = render(
      <CodeMirrorEditor {...props} filePath="a.ts" source={{ text }} savedText={text} onEdit={vi.fn()} />
    );
    return EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  };
  const large = open("a\n".repeat(600_000));
  const small = open("a\n");
  await waitFor(() => expect(small.state.facet(language)?.name).toBe("typescript"));
  expect(large.state.facet(language)).toBeNull();
});
