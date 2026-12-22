import { useId, useState, type FormEvent } from "react";
import { Folder } from "lucide-react";
import { basename } from "../../lib/paths";
import type { FolderSuggestion } from "../../types";
import { Button, Dialog, Field } from "../ui";

export interface NewProjectProps {
  open: boolean;
  suggestions: FolderSuggestion[];
  onClose: () => void;
  onFallbackFocus?: () => void;
  onBrowseFolder?: () => Promise<string | null>;
  onCreate: (rootDir: string, name: string | null) => Promise<void>;
}

const MOST_FOUND = 12;

export function NewProject(props: NewProjectProps) {
  // Mounted only while open, so it starts fresh each time.
  return props.open ? <OpenNewProject {...props} /> : null;
}

function OpenNewProject({ suggestions, onClose, onFallbackFocus, onBrowseFolder, onCreate }: NewProjectProps) {
  const [path, setPath] = useState(suggestions[0]?.path ?? "");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"browsing" | "opening" | null>(null);
  const errorId = useId();

  const choose = (next: string) => {
    setPath(next);
    setError(null);
  };

  const browse = async () => {
    if (!onBrowseFolder) return;
    setBusy("browsing");
    try {
      const picked = await onBrowseFolder();
      if (picked) {
        choose(picked);
        setName((typed) => typed || basename(picked));
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!path.trim()) {
      setError("Choose a folder first.");
      return;
    }
    setBusy("opening");
    setError(null);
    try {
      await onCreate(path.trim(), name.trim() || null);
      onClose();
    } catch (e) {
      setError(String(e));
      setBusy(null);
    }
  };

  return (
    <Dialog
      open
      title="New project"
      onClose={onClose}
      onFallbackFocus={onFallbackFocus}
    >
      <form noValidate onSubmit={submit} className="new-project">
        <p className="dialog-label">Folder</p>
        <div className="flex gap-2">
          <Field
            className="flex-1"
            aria-label="Folder"
            aria-describedby={error ? errorId : undefined}
            invalid={error !== null}
            spellCheck={false}
            placeholder="~/Programming/my-project"
            value={path}
            onChange={(e) => choose(e.target.value)}
          />
          {onBrowseFolder && (
            <Button disabled={busy !== null} onClick={() => void browse()}>
              Browse
            </Button>
          )}
        </div>
        {error && (
          <p id={errorId} role="alert" className="dialog-error">
            {error}
          </p>
        )}
        {suggestions.length > 0 && (
          <div role="group" aria-label="Folders we found">
            <p aria-hidden="true" className="ui-menu-heading">
              Folders we found
            </p>
            <div className="new-project-found">
              {suggestions.slice(0, MOST_FOUND).map((s) => (
                <button
                  key={s.path}
                  type="button"
                  aria-pressed={path === s.path}
                  className="dialog-row"
                  onClick={() => choose(s.path)}
                >
                  <Folder size={16} aria-hidden="true" />
                  <span className="truncate">{s.path}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="dialog-label">
          Name <span>optional</span>
        </p>
        <Field
          aria-label="Name, optional"
          placeholder="Same as the folder"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="ui-dialog-actions" data-dialog-actions="true">
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="main" type="submit" disabled={busy !== null}>
            {busy === "opening" ? "Opening..." : "Open project"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
