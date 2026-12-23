import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import CodeMirrorEditor from "./CodeMirrorEditor";

const props = { filePath: "/proj/a.txt", readOnly: false, wordWrap: false, onSave: vi.fn() };

function setup() {
  const onChange = vi.fn();
  // The pane shows the editor before the file has been read.
  const { container, rerender } = render(<CodeMirrorEditor {...props} value="" onChange={onChange} />);
  const load = (value: string) => rerender(<CodeMirrorEditor {...props} value={value} onChange={onChange} />);
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  return { onChange, load, view };
}

it("cannot undo the loading of the file", () => {
  const { onChange, load, view } = setup();
  load("export const a = 1;");
  undo(view);
  expect(view.state.doc.toString()).toBe("export const a = 1;");
  expect(onChange).not.toHaveBeenCalled();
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
