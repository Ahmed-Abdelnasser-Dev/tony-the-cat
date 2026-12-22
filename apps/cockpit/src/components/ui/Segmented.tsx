import type { KeyboardEvent, ReactNode } from "react";

/** A few choices side by side, one of them chosen. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className = "",
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; picture?: ReactNode }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!delta) return;
    e.preventDefault();
    const at = options.findIndex((o) => o.value === value);
    const next = (at + delta + options.length) % options.length;
    onChange(options[next].value);
    e.currentTarget.querySelectorAll("button")[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={`ui-segmented ${className}`} onKeyDown={onKeyDown}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-label={o.label}
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onChange(o.value)}
        >
          {o.picture}
          {o.label}
        </button>
      ))}
    </div>
  );
}
