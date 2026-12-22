import { isLocalDevUrl } from "../lib/browserUrl";
import type { BrowserErrorCategory } from "../types";
import { CatScene } from "./cat/CatScene";
import { Button, Switch } from "./ui";

export interface BrowserErrorInfo {
  url: string;
  category: BrowserErrorCategory;
  code: string;
  message: string;
}

export interface BrowserErrorCardProps {
  error: BrowserErrorInfo;
  autoRetry: boolean;
  retrying?: boolean;
  onToggleAutoRetry: () => void;
  onRetry: () => void;
  onFocusUrl: () => void;
  onOpenExternal: () => void;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

function describe({ category, url }: BrowserErrorInfo, autoRetry: boolean): [title: string, text: string] {
  const host = hostOf(url);
  switch (category) {
    case "connection_refused":
      return isLocalDevUrl(url)
        ? [
            `Nothing is running at ${host}`,
            autoRetry
              ? "Start your dev server. The page will load by itself when it answers."
              : "Start your dev server, then try again.",
          ]
        : [`${host} does not answer`, "The site may be down. Try again in a moment."];
    case "offline":
      return ["You are offline", "Check your internet connection, then try again."];
    case "dns":
      return [`There is no site at ${host}`, "Check the spelling of the address."];
    case "timeout":
      return [`${host} took too long to answer`, "The site may be busy. Try again in a moment."];
    case "tls":
      return [`The connection to ${host} is not safe`, "Its certificate could not be checked, so the page was not loaded."];
    default:
      return [`${host} did not load`, "Try again, or open it in your browser."];
  }
}

/** Shown in place of a page that did not load. */
export function BrowserErrorCard({
  error,
  autoRetry,
  retrying = false,
  onToggleAutoRetry,
  onRetry,
  onFocusUrl,
  onOpenExternal,
}: BrowserErrorCardProps) {
  const [title, text] = describe(error, autoRetry);
  const details = error.message || error.code;
  return (
    <div role="alert" className="browser-error">
      <CatScene mood="wrong" width={136} title={title} text={text}>
        <div className="browser-error-actions">
          <Button kind="main" disabled={retrying} onClick={onRetry}>
            Try again
          </Button>
          <Button onClick={onFocusUrl}>Change address</Button>
          <Button kind="quiet" onClick={onOpenExternal}>
            Open in your browser
          </Button>
        </div>
        {isLocalDevUrl(error.url) && (
          <div className="browser-error-switch">
            <Switch label="Keep trying every 2 seconds" checked={autoRetry} onChange={onToggleAutoRetry} />
            <span aria-hidden="true">Keep trying every 2 seconds</span>
          </div>
        )}
        {details && <small className="pane-faint select-text">{details}</small>}
      </CatScene>
    </div>
  );
}
