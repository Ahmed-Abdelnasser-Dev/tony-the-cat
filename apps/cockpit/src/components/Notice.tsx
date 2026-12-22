import { useCallback, useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";

export interface NoticeState {
  text: string;
  isError: boolean;
}

/** A short message such as "Copied" that goes away by itself. */
export function useNotice(): [NoticeState | null, (text: string, isError?: boolean) => void] {
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = useCallback((text: string, isError = false) => {
    setNotice({ text, isError });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), isError ? 2400 : 1200);
  }, []);
  return [notice, show];
}

/** Shown in the top right corner of the nearest positioned parent. */
export function Notice({ notice }: { notice: NoticeState | null }) {
  if (!notice) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute right-3 top-2.5 z-30 flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[11px] font-medium shadow-md"
      style={{
        background: "var(--color-bg-shell)",
        border: `1px solid ${
          notice.isError ? "var(--color-status-danger)" : "var(--color-border-strong)"
        }`,
        color: notice.isError ? "var(--color-status-danger)" : "var(--color-text-primary)",
      }}
    >
      {!notice.isError && <Check size={11} aria-hidden="true" />}
      <span>{notice.text}</span>
    </div>
  );
}
