import type { FormEvent, KeyboardEvent, RefObject } from "react";
import { Clock, Plug, Search } from "lucide-react";
import type { BrowserHistoryEntry } from "../../types";
import { Field } from "../ui";
import { useLocalServers } from "./useLocalServers";

const RECENT = 8;

/** Up and down move between the address and the rows. */
function moveFocus(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const stops = [...e.currentTarget.querySelectorAll<HTMLElement>("input, button")];
  const next = stops[stops.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1)];
  if (!next) return;
  e.preventDefault();
  next.focus();
}

/** A new tab: one address field, what runs on this computer, and where this project was before. */
export function BrowserStart({
  address,
  invalid,
  inputRef,
  history,
  entries,
  onAddress,
  onSubmit,
  onOpen,
  onEntry,
}: {
  address: string;
  invalid: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  history: BrowserHistoryEntry[];
  /** The part of the history that fits what is typed. */
  entries: BrowserHistoryEntry[];
  onAddress: (text: string) => void;
  onSubmit: (e: FormEvent) => void;
  onOpen: (url: string) => void;
  onEntry: (entry: BrowserHistoryEntry) => void;
}) {
  const typed = address.trim().toLowerCase();
  const servers = useLocalServers(history).filter(
    ({ host, title }) => host.includes(typed) || title?.toLowerCase().includes(typed)
  );
  const recent = entries.slice(0, RECENT);
  return (
    <div className="browser-start" onKeyDown={moveFocus}>
      <form onSubmit={onSubmit}>
        <Field
          ref={inputRef}
          className="browser-start-field"
          icon={<Search size={18} aria-hidden="true" />}
          aria-label="Address"
          placeholder="Search or type an address"
          invalid={invalid}
          value={address}
          onChange={(e) => onAddress(e.target.value)}
        />
      </form>
      {servers.length > 0 && (
        <div role="group" aria-label="Running on this computer">
          <p className="pane-heading">Running on this computer</p>
          {servers.map(({ origin, host, title }) => (
            <button key={origin} type="button" className="pane-row" onClick={() => onOpen(origin)}>
              <Plug size={16} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{title ?? host}</span>
              {title && <span className="pane-faint">{host}</span>}
            </button>
          ))}
        </div>
      )}
      {recent.length > 0 && (
        <div role="group" aria-label="Recent in this project">
          <p className="pane-heading">Recent in this project</p>
          {recent.map((entry) => {
            const search = entry.kind === "search";
            const Icon = search ? Search : Clock;
            return (
              <button key={entry.id} type="button" className="pane-row" onClick={() => onEntry(entry)}>
                <Icon size={16} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{search ? entry.query_or_url : entry.title || entry.query_or_url}</span>
                {!search && <span className="pane-faint max-w-[45%] truncate">{entry.resolved_url.replace(/^https?:\/\//, "")}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
