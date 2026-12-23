import { useEffect, useRef, useState } from "react";
import { Compartment, EditorState, type Extension, type Text } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import {
  HighlightStyle,
  StreamLanguage,
  type StreamParser,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { tags } from "@lezer/highlight";
import { fileExtension } from "../../lib/fileKind";

export interface CodeMirrorEditorProps {
  /** The text the pane loaded. A new object replaces what is in the editor. */
  source: { text: string };
  /** The editor's own document from before it was last closed, edits included. */
  resume?: Text | null;
  /** The text on disk, to tell whether the document has unsaved changes. */
  savedText: string;
  filePath: string;
  readOnly: boolean;
  wordWrap: boolean;
  /** Gets the document itself, so that typing in a large file copies nothing. */
  onEdit: (doc: Text, dirty: boolean) => void;
  onSave: () => void;
  focusSeq?: number;
  /** Told when highlighting is left out because of the document's size, and when it is back. */
  onPlainForSize?: (plain: boolean) => void;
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
      // Strong enough to see on the active line, also at several cursors.
      backgroundColor: "color-mix(in srgb, var(--color-accent) 30%, transparent)",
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

/** Above this the parser takes more than a frame per key until it has caught up. */
const HIGHLIGHT_LIMIT = 1_000_000;

const stream = <State,>(parser: StreamParser<State>) => StreamLanguage.define(parser);

/** The extension, or a stand-in for names that say what they are without one. */
function languageKey(filePath: string): string {
  const name = filePath.slice(Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\")) + 1).toLowerCase();
  if (/^(dockerfile|containerfile)(\..+)?$|\.dockerfile$/.test(name)) return "dockerfile";
  // There is no Makefile mode; the shell one marks its comments, strings and variables.
  if (/^(gnu)?makefile$|\.mk$|^\.(bashrc|bash_profile|bash_aliases|bash_logout|profile|zshrc|zshenv|zprofile)$/.test(name)) return "sh";
  if (/^\.env(\..+)?$/.test(name)) return "env";
  return fileExtension(filePath);
}

async function loadLanguageExtension(filePath: string): Promise<Extension | null> {
  switch (languageKey(filePath)) {
    case "toml":
      return stream((await import("@codemirror/legacy-modes/mode/toml")).toml);
    case "sh":
    case "bash":
    case "zsh":
    case "fish":
      return stream((await import("@codemirror/legacy-modes/mode/shell")).shell);
    case "dockerfile": {
      const { dockerFile } = await import("@codemirror/legacy-modes/mode/dockerfile");
      return stream({ ...dockerFile, name: "dockerfile" });
    }
    case "go":
      return stream((await import("@codemirror/legacy-modes/mode/go")).go);
    case "c":
    case "h":
      return stream((await import("@codemirror/legacy-modes/mode/clike")).c);
    case "cpp":
    case "cc":
    case "cxx":
    case "hpp":
    case "hh":
      return stream((await import("@codemirror/legacy-modes/mode/clike")).cpp);
    case "java":
      return stream((await import("@codemirror/legacy-modes/mode/clike")).java);
    case "lua":
      return stream((await import("@codemirror/legacy-modes/mode/lua")).lua);
    case "ini":
    case "conf":
    case "cfg":
    case "env": {
      const { properties } = await import("@codemirror/legacy-modes/mode/properties");
      // Its names for keys and values have no color of their own here.
      const colored: Record<string, string> = { def: "keyword", quote: "string" };
      return stream({
        ...properties,
        token: (s, state) => {
          const style = properties.token(s, state);
          return style && (colored[style] ?? style);
        },
      });
    }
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

function openReplace(view: EditorView): boolean {
  openSearchPanel(view);
  // A read-only file has no replace field; the find field stays focused.
  view.dom.querySelector<HTMLInputElement>('.cm-search input[name="replace"]')?.focus();
  return true;
}

/** The saved text as a document, sharing the editor's own when they are equal so comparing is fast. */
function savedDocument(state: EditorState, savedText: string): Text {
  return state.doc.toString() === savedText ? state.doc : state.toText(savedText);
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
  source,
  resume,
  savedText,
  filePath,
  readOnly,
  wordWrap,
  onEdit,
  onSave,
  focusSeq = 0,
  onPlainForSize,
}: CodeMirrorEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onEditRef = useRef(onEdit);
  onEditRef.current = onEdit;
  const savedDocRef = useRef<Text | null>(null);
  // What the editor already holds, so that only a change from outside is applied.
  const sourceRef = useRef(source);
  const savedTextRef = useRef(savedText);
  const onPlainForSizeRef = useRef(onPlainForSize);
  onPlainForSizeRef.current = onPlainForSize;
  const [large, setLarge] = useState(() => (resume?.length ?? source.text.length) > HIGHLIGHT_LIMIT);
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

    sourceRef.current = source;
    savedTextRef.current = savedText;
    const state = EditorState.create({
      doc: resume ?? source.text,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        EditorState.allowMultipleSelections.of(true),
        // Alt+click adds a cursor (Ctrl+click too); Shift+Alt+drag selects a rectangle.
        EditorView.clickAddsSelectionRange.of((e) => (e.altKey && !e.shiftKey) || e.ctrlKey || e.metaKey),
        rectangularSelection({ eventFilter: (e) => e.altKey && e.shiftKey && e.button === 0 }),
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
          { key: "Mod-h", run: openReplace, scope: "editor search-panel", preventDefault: true },
          indentWithTab,
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          ...foldKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) setLarge(update.state.doc.length > HIGHLIGHT_LIMIT);
          if (update.docChanged && !syncingRef.current) {
            const { doc } = update.state;
            onEditRef.current(doc, !doc.eq(savedDocRef.current!));
          }
        }),
        langCompRef.current.of([]),
        wrapCompRef.current.of(wordWrap ? EditorView.lineWrapping : []),
        readOnlyCompRef.current.of(readOnlyExtension(readOnly)),
      ],
    });

    savedDocRef.current = savedDocument(state, savedText);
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
    if (!view || sourceRef.current === source) return;
    sourceRef.current = source;
    const current = view.state.doc.toString();
    if (current === source.text) return;
    syncingRef.current = true;
    try {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: source.text },
        // Another text from outside, such as the file just read: Undo must not go back before it.
        effects: historyCompRef.current.reconfigure([]),
      });
      view.dispatch({ effects: historyCompRef.current.reconfigure(history()) });
    } finally {
      syncingRef.current = false;
    }
  }, [source]);

  // After a save or a load. Declared after the one above, so it compares the new document.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || savedTextRef.current === savedText) return;
    savedTextRef.current = savedText;
    const saved = savedDocument(view.state, savedText);
    savedDocRef.current = saved;
    onEditRef.current(view.state.doc, !view.state.doc.eq(saved));
  }, [savedText]);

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
    // Loaded even when the document is too large, to know whether there was anything to leave out.
    void loadLanguageExtension(filePath)
      .then((ext) => {
        if (cancelled) return;
        viewRef.current?.dispatch({
          effects: langCompRef.current.reconfigure((!large && ext) || []),
        });
        onPlainForSizeRef.current?.(large && ext !== null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [filePath, large]);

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
