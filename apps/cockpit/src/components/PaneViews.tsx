import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Activity, WrapText } from "lucide-react";
import {
  api,
  type DesktopPane,
  type DraftLoad,
  type LineEnding,
  type TextFile,
} from "../types";
import { isGone, settle, useWatchedPath } from "../lib/fileWatch";
import { useTelemetry } from "../lib/telemetryStore";
import { PcStrip } from "./TonyUsage";
import { InHeader } from "./InHeader";
import { Button, IconButton } from "./ui";
import { UnsupportedFileView } from "./viewers/UnsupportedFileView";
export { FileExplorerView } from "./FileExplorerView";

type Doc = import("@codemirror/state").Text;

const CodeMirrorEditor = lazy(() => import("./editor/CodeMirrorEditor"));

const DRAFT_DEBOUNCE_MS = 500;
const RESTORED = "Restored unsaved changes";

/** Drafts the user explicitly discarded; the unmount flush must not resurrect them. */
const discardedDrafts = new Set<string>();
const draftKey = (workspaceId: string, filePath: string) => `${workspaceId}\u0000${filePath}`;

export function markDraftDiscarded(workspaceId: string, filePath: string, discarded: boolean) {
  const key = draftKey(workspaceId, filePath);
  if (discarded) discardedDrafts.add(key);
  else discardedDrafts.delete(key);
}

export interface TextEditorViewProps {
  workspaceId: string;
  filePath: string | null;
  focused?: boolean;
  focusRequestSeq?: number;
  onDirtyChange?: (dirty: boolean) => void;
  /** Optional button rendered in the header (e.g. Preview toggle for Markdown/SVG/CSV). */
  headerExtra?: React.ReactNode;
  /** Draws the text, unsaved changes included, instead of the editor. */
  preview?: (text: string) => React.ReactNode;
}

export function TextEditorView({
  workspaceId,
  filePath,
  focused = false,
  focusRequestSeq = 0,
  onDirtyChange,
  headerExtra,
  preview,
}: TextEditorViewProps) {
  // The text as loaded. Edits live in `docRef`, so that typing copies nothing.
  const [source, setSource] = useState({ text: "" });
  const sourceRef = useRef(source);
  const docRef = useRef<Doc | null>(null);
  const [savedText, setSavedText] = useState("");
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [wordWrap, setWordWrap] = useState(false);
  const [plainForSize, setPlainForSize] = useState(false);
  const emptyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!focused || focusRequestSeq === 0) return;
    if (!filePath) {
      emptyRef.current?.focus();
    }
  }, [focused, focusRequestSeq, filePath]);
  // True once the file (and any draft) has been loaded; guards draft writes/clears before that.
  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);
  // A draft may exist on disk (restored, or editing started) and must be cleared when clean.
  const draftMayExistRef = useRef(false);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const openRef = useRef(false);
  // Version of the file this text was edited from; null for a draft from an older version.
  const baseVersionRef = useRef<string | null>(null);
  const [lineEnding, setLineEnding] = useState<LineEnding>("lf");
  const [mixedEndings, setMixedEndings] = useState(false);
  // The file on disk is not the one this text came from, so saving needs a decision.
  const [conflict, setConflict] = useState(false);
  const savingRef = useRef(false);
  /** The file was taken away: the text is only here, so it counts as unsaved. */
  const goneRef = useRef(false);
  /** A change on disk came during a save, to look at once that is done. */
  const lookAgainRef = useRef(false);
  /** The file would not open; a change on disk tries again. */
  const failedRef = useRef(false);
  const [attempt, setAttempt] = useState(0);

  const currentText = () => docRef.current?.toString() ?? sourceRef.current.text;

  const markDirty = (next: boolean) => {
    dirtyRef.current = next;
    setDirty(next);
  };

  // Writes the draft once typing pauses; clears it once the text matches the file again.
  const syncDraft = () => {
    clearTimeout(draftTimerRef.current);
    if (!filePath || !openRef.current || !loadedRef.current) return;
    if (dirtyRef.current) {
      draftMayExistRef.current = true;
      draftTimerRef.current = setTimeout(() => {
        void api.draftSave(workspaceId, filePath, currentText(), baseVersionRef.current).catch(() => {});
      }, DRAFT_DEBOUNCE_MS);
    } else if (draftMayExistRef.current) {
      draftMayExistRef.current = false;
      void api.draftClear(workspaceId, filePath).catch(() => {});
    }
  };

  /** The file on disk cannot be read: why, or null when it was moved or deleted. */
  const [lost, setLost] = useState<{ reason: string | null } | null>(null);

  const applyFile = useCallback((file: TextFile, draft: DraftLoad | null) => {
    const changed = draft?.file_changed ?? false;
    baseVersionRef.current = changed ? null : file.version;
    setLineEnding(file.line_ending);
    setMixedEndings(file.mixed_endings);
    sourceRef.current = { text: draft?.content ?? file.content };
    docRef.current = null;
    setSource(sourceRef.current);
    setSavedText(file.content);
    dirtyRef.current = sourceRef.current.text !== file.content;
    setDirty(dirtyRef.current);
    setConflict(changed);
    setError(null);
    setLost(null);
    goneRef.current = false;
    loadedRef.current = true;
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!filePath) return;
    let cancelled = false;
    loadedRef.current = false;
    failedRef.current = false;
    lookAgainRef.current = false;
    goneRef.current = false;
    setLoaded(false);
    setError(null);
    setLost(null);
    setConflict(false);
    docRef.current = null;
    markDirty(false);
    draftMayExistRef.current = false;
    api
      .readTextFile(filePath)
      .then(async (file) => {
        if (cancelled) return;
        let restored: DraftLoad | null = null;
        try {
          const draft = await api.draftLoad(workspaceId, filePath);
          if (draft && draft.content !== file.content) {
            restored = draft;
          } else if (draft) {
            void api.draftClear(workspaceId, filePath).catch(() => {});
          }
        } catch {
          // Draft problems never block editing.
        }
        if (cancelled) return;
        if (restored) {
          draftMayExistRef.current = true;
          setStatus(RESTORED);
        } else {
          setStatus(null);
        }
        applyFile(file, restored);
      })
      .catch(async (e) => {
        // The file may be deleted or unreadable, but unsaved text must stay reachable.
        const draft = await api.draftLoad(workspaceId, filePath).catch(() => null);
        if (cancelled) return;
        if (draft) {
          draftMayExistRef.current = true;
          setStatus(RESTORED);
          applyFile(
            { content: "", version: "", line_ending: "lf", mixed_endings: false },
            { ...draft, file_changed: true }
          );
          // The draft is the only copy of this text.
          goneRef.current = true;
          setLost({ reason: isGone(String(e)) ? null : String(e) });
        }
        failedRef.current = !draft;
        if (!draft) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, workspaceId, applyFile, attempt]);

  // Flush on unmount (e.g. Workspace switch) so unsaved text survives.
  useEffect(() => {
    if (!filePath) return;
    openRef.current = true;
    return () => {
      openRef.current = false;
      clearTimeout(draftTimerRef.current);
      const key = draftKey(workspaceId, filePath);
      if (discardedDrafts.delete(key)) return;
      if (loadedRef.current && dirtyRef.current) {
        void api
          .draftSave(workspaceId, filePath, currentText(), baseVersionRef.current)
          .catch(() => {});
      }
    };
  }, [filePath, workspaceId]);

  // A loaded draft, or a load that found none.
  useEffect(() => {
    syncDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, loaded]);

  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onDirtyChangeRef.current?.(dirty);
  }, [dirty]);

  useEffect(() => {
    return () => {
      onDirtyChangeRef.current?.(false);
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const save = async (overwrite = false) => {
    if (!filePath || !loaded || savingRef.current || ((conflict || lost) && !overwrite)) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    const doc = docRef.current;
    const text = currentText();
    try {
      const outcome = await api.writeTextFile(
        filePath,
        text,
        lineEnding,
        overwrite ? null : baseVersionRef.current
      );
      if (outcome.status === "conflict") {
        setConflict(true);
        return;
      }
      baseVersionRef.current = outcome.version;
      goneRef.current = false;
      setLost(null);
      setConflict(false);
      setMixedEndings(false);
      setSavedText(text);
      // Typing during the write may have been undone again, so compare the text, not the object.
      const now = docRef.current;
      markDirty(now !== null && now !== doc && (doc ? !now.eq(doc) : now.toString() !== text));
      syncDraft();
      setStatus("Changes saved");
      if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => setStatus(null), 1800);
    } catch (e) {
      setError(String(e));
    } finally {
      savingRef.current = false;
      setSaving(false);
      if (lookAgainRef.current) void lookAtDisk();
    }
  };

  // The file or its folder changed: by another program, or by the save just made. `settled`:
  // it was given a moment already, in case it was being written.
  const lookAtDisk = async (settled = false): Promise<void> => {
    lookAgainRef.current = savingRef.current;
    if (!filePath || savingRef.current) return;
    if (!loadedRef.current) {
      // Still loading: look once that is done.
      if (!failedRef.current) lookAgainRef.current = true;
      else if (await api.readTextFile(filePath).then(() => true, () => false)) setAttempt((n) => n + 1);
      return;
    }
    const base = baseVersionRef.current;
    let reason = "";
    const file = await api.readTextFile(filePath).catch((e) => {
      reason = String(e);
      return null;
    });
    // The Pane moved on, or a save started or ended meanwhile: the answer is about an older file.
    if (!openRef.current || !loadedRef.current) return;
    if (savingRef.current || base !== baseVersionRef.current) {
      lookAgainRef.current = true;
      if (!savingRef.current) return lookAtDisk();
      return;
    }
    // Gone, or much shorter with nothing typed: it may be half written.
    const shorter = file && !dirtyRef.current && file.content.length < currentText().length / 2;
    if (!settled && (!file || shorter)) {
      await settle();
      return lookAtDisk(true);
    }
    if (!file) {
      if (isGone(reason)) {
        // The text here is the only copy now.
        goneRef.current = true;
        setLost({ reason: null });
        setConflict(true);
        markDirty(true);
        syncDraft();
      } else {
        // There, but unreadable: a clean editor stays clean, and nothing is written.
        setLost({ reason });
        setConflict(false);
      }
      return;
    }
    setLost(null);
    const back = goneRef.current;
    goneRef.current = false;
    // What the screen says about the missing file is over.
    if (back) setError(null);
    const unsaved = back ? currentText() !== savedText : dirtyRef.current;
    if (file.version === base) {
      setConflict(false);
      markDirty(unsaved);
    } else if (unsaved && file.content !== currentText()) {
      setConflict(true);
      markDirty(true);
    } else {
      // In one step: a key pressed before the editor has the new text would be lost.
      flushSync(() => {
        applyFile(file, null);
        setStatus(null);
      });
    }
    syncDraft();
  };
  useWatchedPath(filePath, () => lookAtDisk(), { catchUp: true });

  // What was asked while the file was loading.
  useEffect(() => {
    if (lookAgainRef.current && (loadedRef.current || failedRef.current)) void lookAtDisk();
  }, [loaded, error]);

  /** What had the keyboard before the banner over a changed file was used. */
  const beforeBannerRef = useRef<Element | null>(null);
  const holdFocus = (from: EventTarget | null, banner: Element) => {
    if (from instanceof Element && !banner.contains(from)) beforeBannerRef.current = from;
  };

  // Replaces the text with the file on disk. The text stays if the file cannot be read.
  const reload = async () => {
    if (!filePath || savingRef.current) return;
    try {
      const file = await api.readTextFile(filePath);
      applyFile(file, null);
      setStatus(null);
      // Back to the editor, unless the keyboard went somewhere else meanwhile.
      const from = beforeBannerRef.current;
      const active = document.activeElement;
      if (from instanceof HTMLElement && from.closest(".cm-editor") && (active === document.body || active?.closest('[role="alert"]'))) {
        from.focus({ preventScroll: true });
      }
      beforeBannerRef.current = null;
      draftMayExistRef.current = false;
      void api.draftClear(workspaceId, filePath).catch(() => {});
    } catch (e) {
      setError(String(e));
    }
  };

  if (!filePath) {
    return (
      <div
        ref={emptyRef}
        tabIndex={-1}
        className="pane-empty outline-none"
      >
        Open a file from Files to edit it.
      </div>
    );
  }

  if (error && !loaded) return <UnsupportedFileView filePath={filePath} reason={error} />;

  const shownStatus = dirty ? (status === RESTORED ? status : "Unsaved") : status;

  return (
    <div
      className="flex h-full flex-col overflow-hidden"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          void save();
        }
      }}
    >
      <InHeader>
        {headerExtra}
        {!preview && (
          <IconButton
            small
            className="pane-wrap-toggle"
            label="Toggle word wrap"
            pressed={wordWrap}
            onClick={() => setWordWrap((v) => !v)}
          >
            <WrapText size={14} aria-hidden="true" />
          </IconButton>
        )}
        {plainForSize && !preview && (
          <span className="pane-faint pane-status" data-long="true" title="Large file: plain text">
            <span className="pane-status-text">Large file: plain text</span>
          </span>
        )}
        <span
          aria-live="polite"
          className="pane-faint pane-status"
          data-unsaved={dirty || undefined}
          data-long={status === RESTORED || undefined}
          title={shownStatus ?? undefined}
        >
          <span className="pane-status-text">{shownStatus}</span>
        </span>
        {dirty && (
            <Button
              kind="main"
              small
              data-tip="Save the file"
              data-tip-key="Ctrl+S"
              disabled={saving || !loaded || conflict || lost !== null}
              onClick={() => void save()}
            >
              Save
            </Button>
        )}
      </InHeader>
      {error && (
        <div role="alert" className="pane-strip" data-bad="true">
          {error}
        </div>
      )}
      {lost ? (
        <div
          role="alert"
          className="pane-strip"
          onPointerDownCapture={(e) => holdFocus(document.activeElement, e.currentTarget)}
          onFocus={(e) => holdFocus(e.relatedTarget, e.currentTarget)}
        >
          <span className="min-w-[180px] flex-1">
            {lost.reason === null
              ? "This file was moved or deleted."
              : `The file on disk can no longer be read: ${lost.reason}.${dirty ? " Saving replaces it with your text." : ""}`}
          </span>
          {(lost.reason === null || dirty) && (
            <Button small disabled={saving} data-tip="Writes your text to this path" onClick={() => void save(true)}>
              {lost.reason === null ? "Save it again" : "Replace it"}
            </Button>
          )}
        </div>
      ) : (
        conflict && (
        <div
          role="alert"
          className="pane-strip"
          onPointerDownCapture={(e) => holdFocus(document.activeElement, e.currentTarget)}
          onFocus={(e) => holdFocus(e.relatedTarget, e.currentTarget)}
        >
          <span className="min-w-[180px] flex-1">This file changed or was deleted on disk since you opened it.</span>
          <Button small disabled={saving} data-tip="Your changes here are lost" onClick={() => void reload()}>
            Load the new file
          </Button>
          <Button small kind="quiet" disabled={saving} data-tip="Saves your text over the file on disk" onClick={() => void save(true)}>
            Keep mine
          </Button>
        </div>
      )
      )}
      {mixedEndings && (
        <p className="pane-strip">
          Mixed line endings. Saving will use {lineEnding === "crlf" ? "CRLF" : "LF"} throughout.
        </p>
      )}
      {preview ? (
        <div className="min-h-0 flex-1">
          <Suspense fallback={<div className="pane-empty">Loading preview...</div>}>
            {loaded && preview(currentText())}
          </Suspense>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <Suspense fallback={<div className="pane-empty">Loading editor...</div>}>
            <CodeMirrorEditor
              source={source}
              resume={docRef.current}
              savedText={savedText}
              filePath={filePath}
              readOnly={!loaded}
              wordWrap={wordWrap}
              onEdit={(doc, changed) => {
                docRef.current = doc;
                markDirty(changed || goneRef.current);
                syncDraft();
              }}
              onSave={() => void save()}
              focusSeq={focused ? focusRequestSeq : 0}
              onPlainForSize={setPlainForSize}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}

export function SystemView({
  focused = false,
  focusRequestSeq = 0,
  onOpenUsage,
}: {
  workspaceId?: string;
  /** The sessions of the project, kept for call-site compatibility. */
  panes?: DesktopPane[];
  focused?: boolean;
  focusRequestSeq?: number;
  onOpenUsage: () => void;
}) {
  const telemetry = useTelemetry(true);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!focused || focusRequestSeq === 0) return;
    rootRef.current?.focus();
  }, [focused, focusRequestSeq]);

  return (
    <div ref={rootRef} tabIndex={-1} className="system-pane">
      <div className="system-pane-head">
        <span className="system-pane-title">
          <Activity size={15} aria-hidden="true" />
          <span>System</span>
        </span>
        <Button small onClick={onOpenUsage}>
          Full monitor
        </Button>
      </div>
      <PcStrip telemetry={telemetry} />
    </div>
  );
}

export { WebpageView, type WebpageViewProps } from "./BrowserPane";
