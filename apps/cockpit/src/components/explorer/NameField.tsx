import { useLayoutEffect, useRef } from "react";

/** The field for the name of a new or renamed file. Takes the keyboard when it appears. */
export function NameField({
  label,
  placeholder,
  value,
  error,
  selectTo,
  onChange,
  onCommit,
  onEscape,
  onBlur,
}: {
  label: string;
  placeholder?: string;
  value: string;
  error: string | null;
  /** How much of the name is selected at first. */
  selectTo?: number;
  onChange: (value: string) => void;
  onCommit: () => void;
  onEscape: () => void;
  onBlur: () => void;
}) {
  const ref = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    ref.current?.focus();
    if (selectTo !== undefined) ref.current?.setSelectionRange(0, selectTo);
    // Only when it appears: later renders must not move the caret.
  }, []);

  return (
    <>
      <input
        ref={ref}
        type="text"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onCommit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onEscape();
          }
        }}
        onBlur={onBlur}
        className="explorer-inline-input"
      />
      {error && (
        <span role="alert" className="explorer-inline-err">
          {error}
        </span>
      )}
    </>
  );
}
