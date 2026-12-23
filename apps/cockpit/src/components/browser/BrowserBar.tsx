import { useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import {
  AlertTriangle, ArrowLeft, ArrowRight, Check, Clock, Code2, Copy, ExternalLink, Minus, MoreHorizontal, Plus,
  RefreshCw, Search, X,
} from "lucide-react";
import { IconButton, Menu } from "../ui";

export interface BrowserBarProps {
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onStop: () => void;

  address: string;
  invalid: boolean;
  /** A page from the internet that anyone on the way can read. */
  unencrypted: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  boxRef: RefObject<HTMLDivElement | null>;
  onAddress: (text: string) => void;
  onAddressFocus: () => void;
  onAddressKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  /** The focus left the address and everything beside it. */
  onLeave: () => void;
  onClear: (() => void) | null;
  onSubmit: (e: FormEvent) => void;
  historyOpen: boolean;
  onHistory: () => void;
  /** The open history list. */
  history: ReactNode;
  copied: "copied" | "failed" | null;
  onCopy: () => void;

  zoom: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
  /** 1, -1 step, or 0 for 100%. */
  onZoom: (step: 1 | -1 | 0) => void;
  onFind: () => void;
  onDevtools: () => void;
  onExternal: () => void;
}

/** One row: where the page came from, its address, and the tools for it. */
export function BrowserBar(p: BrowserBarProps) {
  const [tools, setTools] = useState(false);
  const toolsRef = useRef<HTMLButtonElement | null>(null);
  const zoom = `${Math.round(p.zoom * 100)}%`;
  const copyLabel = p.copied === "copied" ? "Copied" : p.copied === "failed" ? "Copy failed" : "Copy address";

  return (
    <form onSubmit={p.onSubmit} className="browser-bar">
      <IconButton small label="Back" disabled={!p.canGoBack} onClick={p.onBack}>
        <ArrowLeft size={16} aria-hidden="true" />
      </IconButton>
      <IconButton small label="Forward" disabled={!p.canGoForward} onClick={p.onForward}>
        <ArrowRight size={16} aria-hidden="true" />
      </IconButton>
      {p.loading ? (
        <IconButton small label="Stop loading" onClick={p.onStop}>
          <X size={16} aria-hidden="true" />
        </IconButton>
      ) : (
        <IconButton small label="Reload page" onClick={p.onReload}>
          <RefreshCw size={16} aria-hidden="true" />
        </IconButton>
      )}

      <div
        ref={p.boxRef}
        className="browser-address"
        data-invalid={p.invalid || undefined}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) p.onLeave();
        }}
      >
        {p.unencrypted && (
          <span role="img" aria-label="This page is not encrypted" title="This page is not encrypted">
            <AlertTriangle size={16} aria-hidden="true" />
          </span>
        )}
        <input
          ref={p.inputRef}
          type="text"
          aria-label="Address"
          aria-invalid={p.invalid || undefined}
          aria-expanded={p.historyOpen}
          aria-haspopup="menu"
          placeholder="Search or type an address"
          value={p.address}
          onFocus={(e) => {
            e.currentTarget.select();
            p.onAddressFocus();
          }}
          onChange={(e) => p.onAddress(e.target.value)}
          onKeyDown={p.onAddressKeyDown}
        />
        {p.onClear && (
          <IconButton small label="Clear address" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={p.onClear}>
            <X size={14} aria-hidden="true" />
          </IconButton>
        )}
        <IconButton small label={copyLabel} onClick={p.onCopy}>
          {p.copied === "copied" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
        </IconButton>
        <span role="status" className="sr-only">
          {p.copied ? copyLabel : ""}
        </span>
        <IconButton
          small
          label="History of this project"
          aria-expanded={p.historyOpen}
          aria-haspopup="menu"
          onMouseDown={(e) => e.preventDefault()}
          onClick={p.onHistory}
        >
          <Clock size={15} aria-hidden="true" />
        </IconButton>
        {p.history}
      </div>

      {p.zoom !== 1 && (
        <button
          type="button"
          className="browser-zoom"
          aria-label={`Zoom ${zoom}, back to 100%`}
          data-tip="Back to 100%"
          data-tip-key="Ctrl+0"
          onClick={() => p.onZoom(0)}
        >
          {zoom}
        </button>
      )}
      <IconButton
        small
        ref={toolsRef}
        label="Page tools"
        aria-haspopup="menu"
        aria-expanded={tools}
        onClick={() => setTools((open) => !open)}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </IconButton>
      {tools && toolsRef.current && (
        <Menu
          label="Page tools"
          anchor={toolsRef.current}
          side="below-end"
          onClose={() => setTools(false)}
          items={[
            "line",
            { label: "Find in page", icon: <Search size={16} />, shortcut: "Ctrl+F", onSelect: p.onFind },
            { label: "Developer tools", icon: <Code2 size={16} />, onSelect: p.onDevtools },
            { label: "Open in your browser", icon: <ExternalLink size={16} />, onSelect: p.onExternal },
          ]}
        >
          <div className="browser-zoom-row">
            <span className="flex-1">Zoom</span>
            <IconButton small label="Zoom out" shortcut="Ctrl+-" disabled={!p.canZoomOut} onClick={() => p.onZoom(-1)}>
              <Minus size={15} aria-hidden="true" />
            </IconButton>
            <span aria-live="polite">{zoom}</span>
            <IconButton small label="Zoom in" shortcut="Ctrl++" disabled={!p.canZoomIn} onClick={() => p.onZoom(1)}>
              <Plus size={15} aria-hidden="true" />
            </IconButton>
          </div>
        </Menu>
      )}
    </form>
  );
}
