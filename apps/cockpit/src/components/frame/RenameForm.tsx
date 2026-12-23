import { useEffect, useRef, useState } from "react";
import { Field } from "../ui";

/** Enter saves, Escape or leaving an unchanged field cancels. */
export function RenameForm({
  name,
  onRename,
  onDone,
}: {
  name: string;
  onRename: (name: string) => Promise<void>;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const save = async () => {
    const next = draft.trim();
    if (!next) {
      setError("The name cannot be empty");
      return;
    }
    if (next === name) return onDone();
    setSaving(true);
    try {
      await onRename(next);
      onDone();
    } catch (err) {
      setError(String(err));
      setSaving(false);
    }
  };

  return (
    <form
      className="grid gap-1.5 p-1"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field
        ref={input}
        aria-label="Project name"
        value={draft}
        invalid={error !== null}
        readOnly={saving}
        onChange={(e) => {
          setDraft(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          onDone();
        }}
        onBlur={() => {
          if (!saving && draft.trim() === name) onDone();
        }}
      />
      {error && (
        <p role="alert" className="text-[13px]" style={{ color: "var(--color-bad)" }}>
          {error}
        </p>
      )}
    </form>
  );
}
