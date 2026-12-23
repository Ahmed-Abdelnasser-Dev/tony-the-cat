import { AlertTriangle, Loader2, Plus, X } from "lucide-react";
import type { BrowserTabState } from "../../types";
import { IconButton } from "../ui";
import { PageIcon } from "./PageIcon";

export interface BrowserTabsProps {
  tabs: BrowserTabState[];
  activeId: string;
  loading: (tabId: string) => boolean;
  failed: (tabId: string) => boolean;
  asleep: ReadonlySet<string>;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onNew: () => void;
}

/** The tabs of a browser, in the header of its session. */
export function BrowserTabs({ tabs, activeId, loading, failed, asleep, onSelect, onClose, onNew }: BrowserTabsProps) {
  return (
    <div className="browser-tabs">
      <div role="tablist" aria-label="Browser tabs">
        {tabs.map((tab) => {
          const name = tab.title || "New Tab";
          const title = asleep.has(tab.id) ? `${name} (asleep)` : name;
          return (
            <div
              key={tab.id}
              className="browser-tab browser-tab-enter"
              data-active={tab.id === activeId || undefined}
              data-asleep={asleep.has(tab.id) || undefined}
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === activeId}
                title={title}
                onClick={() => onSelect(tab.id)}
                onMouseDown={(e) => {
                  if (e.button !== 1) return;
                  e.preventDefault();
                  onClose(tab.id);
                }}
              >
                {loading(tab.id) ? (
                  <Loader2 size={16} aria-hidden="true" className="shrink-0 animate-spin" />
                ) : failed(tab.id) ? (
                  <AlertTriangle size={16} aria-hidden="true" className="browser-tab-failed shrink-0" />
                ) : (
                  <PageIcon url={tab.favicon_url} search={tab.url === null} />
                )}
                <span className="truncate">{title}</span>
              </button>
              <button type="button" aria-label={`Close tab ${name}`} className="browser-tab-close" onClick={() => onClose(tab.id)}>
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
      <IconButton small label="New tab" shortcut="Ctrl+T" onClick={onNew}>
        <Plus size={16} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
