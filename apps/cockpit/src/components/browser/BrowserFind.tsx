import type { RefObject } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import type { BrowserFindResultPayload } from "../../types";
import { IconButton } from "../ui";

/** Finding text in the page. It takes a row of its own: nothing can lie over a page. */
export function BrowserFind({
  query,
  result,
  inputRef,
  onQuery,
  onStep,
  onClose,
}: {
  query: string;
  result: BrowserFindResultPayload | null;
  inputRef: RefObject<HTMLInputElement | null>;
  onQuery: (text: string) => void;
  onStep: (forward: boolean) => void;
  onClose: () => void;
}) {
  const empty = !query.trim();
  return (
    <div className="pane-strip browser-find">
      <Search size={16} aria-hidden="true" className="shrink-0" />
      <input
        ref={inputRef}
        type="text"
        aria-label="Find in page"
        placeholder="Find in page"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "Enter" && !empty) {
            e.preventDefault();
            onStep(!e.shiftKey);
          }
        }}
      />
      {result && !empty && (
        <span aria-live="polite" className="pane-faint">
          {result.total_matches === 0 ? "Not found" : `${result.active_match} of ${result.total_matches}`}
        </span>
      )}
      <IconButton small label="Previous match" disabled={empty} onClick={() => onStep(false)}>
        <ChevronUp size={16} aria-hidden="true" />
      </IconButton>
      <IconButton small label="Next match" disabled={empty} onClick={() => onStep(true)}>
        <ChevronDown size={16} aria-hidden="true" />
      </IconButton>
      <IconButton small label="Close find" onClick={onClose}>
        <X size={16} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
