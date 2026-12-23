import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Activity, WrapText } from "lucide-react";
import {
  api,
  type DesktopPane,
  type DraftLoad,
  type LineEnding,
  type TextFile,
} from "../types";
import { useTelemetry } from "../lib/telemetryStore";
import { PcStrip } from "./TonyUsage";
import { InHeader } from "./InHeader";
import { Button, IconButton } from "./ui";
import { UnsupportedFileView } from "./viewers/UnsupportedFileView";
export { FileExplorerView } from "./FileExplorerView";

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
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [wordWrap, setWordWrap] = useState(false);
  const emptyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!focused || focusRequestSeq === 0) return;
    if (!filePath) {
      emptyRef.current?.focus();
    }
  }, [focused, focusRequestSeq, filePath]);
  // True once the file (and any draft) has been loaded; guards draft writes/clears before that.
  const [loaded, setLoaded] = useState(false);
  // A draft may exist on disk (restored, or editing started) and must be cleared when clean.
  const draftMayExistRef = useRef(false);
  const latestRef = useRef({ content: "", dirty: false });
  // Version of the file this text was edited from; null for a draft from an older version.
  const baseVersionRef = useRef<string | null>(null);
  const [lineEnding, setLineEnding] = useState<LineEnding>("lf");
  const [mixedEndings, setMixedEndings] = useState(false);
  // The file on disk is not the one this text came from, so saving needs a decision.
  const [conflict, setConflict] = useState(false);
  const savingRef = useRef(false);

  const applyFile = useCallback((file: TextFile, draft: DraftLoad | null) => {
    const changed = draft?.file_changed ?? false;
    baseVersionRef.current = changed ? null : file.version;
    setLineEnding(file.line_ending);
    setMixedEndings(file.mixed_endings);
    setSavedContent(file.content);
    setContent(draft?.content ?? file.content);
    setConflict(changed);
    setError(null);
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!filePath) return;
    let cancelled = false;
    setLoaded(false);
    setError(null);
    setConflict(false);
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
        }
        setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, workspaceId, applyFile]);

  const dirty = Boolean(filePath) && content !== savedContent;
  latestRef.current = { content, dirty: dirty && loaded };

  // Debounced draft persistence while dirty; clear once content matches the file again.
  useEffect(() => {
    if (!filePath || !loaded) return;
    if (dirty) {
      draftMayExistRef.current = true;
      const timer = setTimeout(() => {
        void api.draftSave(workspaceId, filePath, content, baseVersionRef.current).catch(() => {});
      }, DRAFT_DEBOUNCE_MS);
      return () => clearTimeout(timer);
    }
    if (draftMayExistRef.current) {
      draftMayExistRef.current = false;
      void api.draftClear(workspaceId, filePath).catch(() => {});
    }
  }, [dirty, content, loaded, filePath, workspaceId]);

  // Flush on unmount (e.g. Workspace switch) so unsaved text survives.
  useEffect(() => {
    if (!filePath) return;
    return () => {
      const key = draftKey(workspaceId, filePath);
      if (discardedDrafts.delete(key)) return;
      const { content: latest, dirty: isDirty } = latestRef.current;
      if (isDirty) {
        void api
          .draftSave(workspaceId, filePath, latest, baseVersionRef.current)
          .catch(() => {});
      }
    };
  }, [filePath, workspaceId]);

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
    if (!filePath || !loaded || savingRef.current || (conflict && !overwrite)) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const outcome = await api.writeTextFile(
        filePath,
        content,
        lineEnding,
        overwrite ? null : baseVersionRef.current
      );
      if (outcome.status === "conflict") {
        setConflict(true);
        return;
      }
      baseVersionRef.current = outcome.version;
      setConflict(false);
      setMixedEndings(false);
      setSavedContent(content);
      setStatus("Changes saved");
      if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => setStatus(null), 1800);
    } catch (e) {
      setError(String(e));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // Replaces the text with the file on disk. The text stays if the file cannot be read.
  const reload = async () => {
    if (!filePath || savingRef.current) return;
    try {
      const file = await api.readTextFile(filePath);
      applyFile(file, null);
      setStatus(null);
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
            label="Toggle word wrap"
            pressed={wordWrap}
            onClick={() => setWordWrap((v) => !v)}
          >
            <WrapText size={14} aria-hidden="true" />
          </IconButton>
        )}
        <span aria-live="polite" className="pane-faint pane-status">
          {dirty ? (status === RESTORED ? status : "Unsaved") : status}
        </span>
        {dirty && (
            <Button
              kind="main"
              small
              data-tip="Save the file"
              data-tip-key="Ctrl+S"
              disabled={saving || !loaded || conflict}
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
      {conflict && (
        <div role="alert" className="pane-strip">
          <span className="min-w-[180px] flex-1">This file changed or was deleted on disk since you opened it.</span>
          <Button small disabled={saving} data-tip="Your changes here are lost" onClick={() => void reload()}>
            Load the new file
          </Button>
          <Button small kind="quiet" disabled={saving} data-tip="Saves your text over the file on disk" onClick={() => void save(true)}>
            Keep mine
          </Button>
        </div>
      )}
      {mixedEndings && (
        <p className="pane-strip">
          Mixed line endings. Saving will use {lineEnding === "crlf" ? "CRLF" : "LF"} throughout.
        </p>
      )}
      {preview ? (
        <div className="min-h-0 flex-1">
          <Suspense fallback={<div className="pane-empty">Loading preview...</div>}>
            {loaded && preview(content)}
          </Suspense>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <Suspense fallback={<div className="pane-empty">Loading editor...</div>}>
            <CodeMirrorEditor
              value={content}
              filePath={filePath}
              readOnly={!loaded}
              wordWrap={wordWrap}
              onChange={setContent}
              onSave={() => void save()}
              focusSeq={focused ? focusRequestSeq : 0}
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
