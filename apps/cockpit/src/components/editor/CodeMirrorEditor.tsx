import { useEffect, useRef } from "react";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import {
  HighlightStyle,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { tags } from "@lezer/highlight";
import { fileExtension } from "../../lib/fileKind";

export interface CodeMirrorEditorProps {
  value: string;
  filePath: string;
  readOnly: boolean;
  wordWrap: boolean;
  onChange: (next: string) => void;
  onSave: () => void;
  focusSeq?: number;
}

const tonyEditorTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "transparent",
    color: "var(--color-ink)",
    fontSize: "12.5px",
  },
  ".cm-scroller": {
    overflow: "auto",
    fontFamily: "var(--font-mono)",
    lineHeight: "1.55",
  },
  ".cm-content": {
    caretColor: "var(--color-accent)",
    padding: "10px 0",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--color-accent)",
  },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    {
      backgroundColor: "var(--color-selected)",
    },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, var(--color-selected) 55%, transparent)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "color-mix(in srgb, var(--color-selected) 55%, transparent)",
    color: "var(--color-ink)",
  },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--color-faint)",
    borderRight: "1px solid var(--color-line)",
    paddingRight: "4px",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    padding: "0 8px 0 10px",
    fontVariantNumeric: "tabular-nums",
  },
  ".cm-foldGutter .cm-gutterElement": {
    padding: "0 4px",
    color: "var(--color-faint)",
  },
  ".cm-matchingBracket, .cm-nonmatchingBracket": {
    backgroundColor: "var(--color-selected)",
    outline: "1px solid var(--color-accent)",
  },
  ".cm-panels": {
    backgroundColor: "var(--color-pop)",
    color: "var(--color-ink)",
    borderColor: "var(--color-line)",
  },
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in srgb, var(--color-accent) 26%, transparent)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "color-mix(in srgb, var(--color-accent) 45%, transparent)",
  },
  ".cm-textfield": {
    backgroundColor: "var(--color-input)",
    color: "var(--color-ink)",
    border: "1px solid var(--color-line)",
    borderRadius: "6px",
  },
  ".cm-button": {
    backgroundImage: "none",
    backgroundColor: "var(--color-selected)",
    color: "var(--color-ink)",
    border: "1px solid var(--color-line)",
    borderRadius: "6px",
  },
});

const tonyHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.controlKeyword, tags.moduleKeyword], color: "var(--color-syn-keyword)" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: "var(--color-syn-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "var(--color-syn-number)" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.tagName], color: "var(--color-syn-type)" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: "var(--color-syn-comment)", fontStyle: "italic" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.attributeName], color: "var(--color-syn-func)" },
  { tag: [tags.heading], color: "var(--color-syn-keyword)", fontWeight: "600" },
  { tag: [tags.link, tags.url], color: "var(--color-accent)", textDecoration: "underline" },
]);

async function loadLanguageExtension(filePath: string): Promise<Extension | null> {
  const ext = fileExtension(filePath);
  switch (ext) {
    case "js":
    case "mjs":
    case "cjs": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript();
    }
    case "jsx": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({ jsx: true });
    }
    case "ts":
    case "mts":
    case "cts": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({ typescript: true });
    }
    case "tsx": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({ typescript: true, jsx: true });
    }
    case "rs": {
      const { rust } = await import("@codemirror/lang-rust");
      return rust();
    }
    case "py":
    case "pyw": {
      const { python } = await import("@codemirror/lang-python");
      return python();
    }
    case "json":
    case "jsonc": {
      const { json } = await import("@codemirror/lang-json");
      return json();
    }
    case "html":
    case "htm":
    case "vue":
    case "svelte": {
      const { html } = await import("@codemirror/lang-html");
      return html();
    }
    case "css":
    case "scss":
    case "less": {
      const { css } = await import("@codemirror/lang-css");
      return css();
    }
    case "md":
    case "markdown": {
      const { markdown } = await import("@codemirror/lang-markdown");
      return markdown();
    }
    case "yaml":
    case "yml": {
      const { yaml } = await import("@codemirror/lang-yaml");
      return yaml();
    }
    case "xml":
    case "svg": {
      const { xml } = await import("@codemirror/lang-xml");
      return xml();
    }
    case "sql": {
      const { sql } = await import("@codemirror/lang-sql");
      return sql();
    }
    default:
      return null;
  }
}

function readOnlyExtension(readOnly: boolean): Extension {
  return [
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    EditorView.contentAttributes.of(
      readOnly
        ? { "aria-label": "File editor", "aria-readonly": "true" }
        : { "aria-label": "File editor" }
    ),
  ];
}

export default function CodeMirrorEditor({
  value,
  filePath,
  readOnly,
  wordWrap,
  onChange,
  onSave,
  focusSeq = 0,
}: CodeMirrorEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const syncingRef = useRef(false);

  const langCompRef = useRef(new Compartment());
  const wrapCompRef = useRef(new Compartment());
  const readOnlyCompRef = useRef(new Compartment());
  const historyCompRef = useRef(new Compartment());

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        historyCompRef.current.of(history()),
        foldGutter(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        search(),
        highlightSelectionMatches(),
        tonyEditorTheme,
        syntaxHighlighting(tonyHighlightStyle),
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              onSaveRef.current();
              return true;
            },
          },
          indentWithTab,
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          ...foldKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !syncingRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
        langCompRef.current.of([]),
        wrapCompRef.current.of(wordWrap ? EditorView.lineWrapping : []),
        readOnlyCompRef.current.of(readOnlyExtension(readOnly)),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Intentionally mount once per component instance so theme/profile changes never remount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    syncingRef.current = true;
    try {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        // Another text from outside, such as the file just read: Undo must not go back before it.
        effects: historyCompRef.current.reconfigure([]),
      });
      view.dispatch({ effects: historyCompRef.current.reconfigure(history()) });
    } finally {
      syncingRef.current = false;
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: wrapCompRef.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
    });
  }, [wordWrap]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompRef.current.reconfigure(readOnlyExtension(readOnly)),
    });
  }, [readOnly]);

  useEffect(() => {
    let cancelled = false;
    void loadLanguageExtension(filePath)
      .then((ext) => {
        if (cancelled) return;
        viewRef.current?.dispatch({
          effects: langCompRef.current.reconfigure(ext ?? []),
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  useEffect(() => {
    if (focusSeq > 0) {
      viewRef.current?.focus();
    }
  }, [focusSeq]);

  return (
    <div
      ref={hostRef}
      data-testid="cm-editor-host"
      data-word-wrap={wordWrap ? "true" : "false"}
      className="cm-editor-host"
    />
  );
}
