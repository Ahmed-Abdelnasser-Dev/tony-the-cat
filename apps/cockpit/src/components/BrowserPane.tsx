import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Globe } from "lucide-react";
import { hasRelevantMutation } from "../lib/relevantMutation";
import {
  DEFAULT_BROWSER_HOME_URL,
  classifyUrlTrust,
  isLocalDevUrl,
  isSearchUrl,
  parseBrowserInput,
} from "../lib/browserUrl";
import { writeClipboardText } from "../lib/clipboard";
import { OVERLAY_SELECTOR } from "../lib/keyboardOwner";
import { coverPages, forgetPage, pagesCanGoUnder, placePage } from "../lib/pageLayer";
import {
  api,
  type BrowserFindResultPayload,
  type BrowserHistoryEntry,
  type BrowserHistoryKind,
  type BrowserPaneState,
  type BrowserTabState,
} from "../types";
import { BrowserErrorCard, type BrowserErrorInfo } from "./BrowserErrorCard";
import { BrowserHistoryMenu, filterHistoryEntries } from "./BrowserHistoryMenu";
import { BrowserBar } from "./browser/BrowserBar";
import { BrowserFind } from "./browser/BrowserFind";
import { BrowserStart } from "./browser/BrowserStart";
import { BrowserTabs } from "./browser/BrowserTabs";
import { InHeader } from "./InHeader";

const LAYOUT_INTERACTING_SELECTOR = '[data-layout-interacting="true"]';

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.1;

interface TabRuntimeState {
  loading: boolean;
  progress: number;
  canGoBack: boolean;
  canGoForward: boolean;
  zoom: number;
  error: BrowserErrorInfo | null;
  hasCommittedFirstPaint: boolean;
}

const DEFAULT_RUNTIME: TabRuntimeState = {
  loading: false,
  progress: 0,
  canGoBack: false,
  canGoForward: false,
  zoom: 1,
  error: null,
  hasCommittedFirstPaint: false,
};

let nextTabCounter = 1;
function createTabId(): string {
  nextTabCounter += 1;
  return `tab-${nextTabCounter}-${Math.random().toString(36).slice(2, 7)}`;
}

function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value)) * 10) / 10;
}

function deriveFallbackTitle(url: string | null): string {
  if (!url) return "New Tab";
  try {
    const parsed = new URL(url);
    return parsed.host || url;
  } catch {
    return url;
  }
}

function normalizeUrlForCompare(url: string | null): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  try {
    return new URL(trimmed).href;
  } catch {
    return trimmed.toLowerCase();
  }
}

function updateLocalHistoryMeta(
  entries: BrowserHistoryEntry[],
  resolvedUrl: string,
  title: string | null,
  faviconUrl: string | null
): BrowserHistoryEntry[] {
  const targetKey = normalizeUrlForCompare(resolvedUrl);
  if (!targetKey) return entries;
  let changed = false;
  const next = entries.map((entry) => {
    if (normalizeUrlForCompare(entry.resolved_url) !== targetKey) return entry;
    const nextTitle = title && title.trim() ? title.trim() : entry.title;
    const nextFavicon = faviconUrl ?? entry.favicon_url;
    if (nextTitle === entry.title && nextFavicon === entry.favicon_url) return entry;
    changed = true;
    return { ...entry, title: nextTitle, favicon_url: nextFavicon };
  });
  return changed ? next : entries;
}

function upsertLocalHistoryUrl(
  entries: BrowserHistoryEntry[],
  kind: BrowserHistoryKind,
  queryOrUrl: string,
  resolvedUrl: string,
  title: string,
  faviconUrl: string | null
): BrowserHistoryEntry[] {
  const key =
    kind === "search"
      ? queryOrUrl.trim().replace(/\s+/g, " ").toLowerCase()
      : normalizeUrlForCompare(resolvedUrl);
  if (!key) return entries;
  const now = Date.now();
  const idx = entries.findIndex((e) => {
    if (e.kind !== kind) return false;
    const eKey =
      e.kind === "search"
        ? e.query_or_url.trim().replace(/\s+/g, " ").toLowerCase()
        : normalizeUrlForCompare(e.resolved_url);
    return eKey === key;
  });
  if (idx >= 0) {
    const existing = entries[idx];
    const updated: BrowserHistoryEntry = {
      ...existing,
      query_or_url: queryOrUrl,
      resolved_url: resolvedUrl,
      title: title.trim() || existing.title,
      favicon_url: faviconUrl ?? existing.favicon_url,
      last_visited_ms: now,
      visit_count: existing.visit_count + 1,
    };
    return [updated, ...entries.slice(0, idx), ...entries.slice(idx + 1)];
  }
  const created: BrowserHistoryEntry = {
    id: `local-${now}-${Math.random().toString(36).slice(2, 7)}`,
    kind,
    query_or_url: queryOrUrl,
    resolved_url: resolvedUrl,
    title: title.trim() || deriveFallbackTitle(resolvedUrl),
    favicon_url: faviconUrl,
    last_visited_ms: now,
    visit_count: 1,
  };
  return [created, ...entries];
}

function createInitialTab(initialUrl: string): BrowserTabState {
  const trimmed = initialUrl.trim();
  if (!trimmed || trimmed === DEFAULT_BROWSER_HOME_URL) {
    return {
      id: "tab-1",
      url: null,
      title: "New Tab",
      favicon_url: null,
    };
  }
  return {
    id: "tab-1",
    url: trimmed,
    title: deriveFallbackTitle(trimmed),
    favicon_url: null,
  };
}

function createNewTabState(url: string | null = null): BrowserTabState {
  return {
    id: createTabId(),
    url,
    title: deriveFallbackTitle(url),
    favicon_url: null,
  };
}

/**
 * Tabs whose page had failed when their project was left. The system keeps such a page as a blank
 * one, so it is loaded again when it is next shown.
 */
const failedWhenLeft = new Set<string>();
const MOST_FAILED = 100;

export interface WebpageViewProps {
  workspaceId?: string;
  paneId: string;
  initialUrl: string;
  focused?: boolean;
  focusRequestSeq?: number;
  onNavigate?: (url: string) => void;
}

export function WebpageView({
  workspaceId = "default",
  paneId,
  initialUrl,
  focused = false,
  focusRequestSeq = 0,
  onNavigate,
}: WebpageViewProps) {
  const initialTab = useMemo(() => createInitialTab(initialUrl), [initialUrl]);

  const [tabs, setTabs] = useState<BrowserTabState[]>(() => [initialTab]);
  const [activeTabId, setActiveTabId] = useState<string>(() => initialTab.id);
  const [runtimes, setRuntimes] = useState<Record<string, TabRuntimeState>>({});
  const [historyEntries, setHistoryEntries] = useState<BrowserHistoryEntry[]>([]);

  const [urlInput, setUrlInput] = useState<string>(initialTab.url ?? "");
  const [addressFocused, setAddressFocused] = useState(false);
  const [coveringKind, setCoveringKind] = useState<"layout" | "overlay" | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);

  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findResult, setFindResult] = useState<BrowserFindResultPayload | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyFilterActive, setHistoryFilterActive] = useState(false);
  const [historySelectedIndex, setHistorySelectedIndex] = useState(-1);

  const [autoRetryByTab, setAutoRetryByTab] = useState<Record<string, boolean>>({});
  const [retryingTabId, setRetryingTabId] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const addressBoxRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);

  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const seenFocusRequestRef = useRef(0);
  /** Set until the page, or the address bar when there is no page, has the keyboard. */
  const wantsKeyboardRef = useRef(false);

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;

  const [hydrated, setHydrated] = useState<boolean>(
    () => typeof api.browserGetState !== "function"
  );
  const mutatedTabsRef = useRef(false);
  const createdTabsRef = useRef<Set<string>>(new Set());
  const [asleepTabs, setAsleepTabs] = useState<ReadonlySet<string>>(new Set());
  const closedTabsRef = useRef<Set<string>>(new Set());
  const erroredTabsRef = useRef<Set<string>>(new Set());
  const lastRecordedUrlByTabRef = useRef<Map<string, string>>(
    initialTab.url ? new Map([[initialTab.id, normalizeUrlForCompare(initialTab.url)]]) : new Map()
  );
  const nativeQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const mountedRef = useRef(true);
  const syncRef = useRef<(() => void) | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const enqueueNative = useCallback(
    (
      fn: () => Promise<unknown> | undefined,
      onError?: (err: unknown) => void
    ): Promise<void> => {
      const next = nativeQueueRef.current
        .then(() => fn() ?? Promise.resolve())
        .then(() => undefined)
        .catch((err) => {
          onError?.(err);
        });
      nativeQueueRef.current = next;
      return next;
    },
    []
  );

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? initialTab,
    [tabs, activeTabId, initialTab]
  );
  const activeRuntime = runtimes[activeTab.id] ?? DEFAULT_RUNTIME;
  const activeError = activeRuntime.error;
  const activeAutoRetry = Boolean(autoRetryByTab[activeTab.id]);

  const activeUrlRef = useRef<string | null>(activeTab.url);
  activeUrlRef.current = activeTab.url;
  const activeErrorRef = useRef<BrowserErrorInfo | null>(activeError);
  activeErrorRef.current = activeError;

  const persistPaneState = useCallback(
    (nextTabs: BrowserTabState[], nextActiveId: string) => {
      const payload: BrowserPaneState = {
        // Tabs are always shown now; older versions still read this.
        tabs_visible: true,
        active_tab_id: nextActiveId,
        tabs: nextTabs,
      };
      void api.browserSavePaneState?.(paneId, payload)?.catch(() => {});
    },
    [paneId]
  );

  // Hydrate persisted pane tabs and History of this project safely on mount.
  useEffect(() => {
    let cancelled = false;
    mutatedTabsRef.current = false;
    const getState = api.browserGetState;
    if (typeof getState !== "function") {
      setHydrated(true);
      return;
    }
    setHydrated(false);

    let pending: ReturnType<typeof getState> | undefined;
    try {
      pending = getState();
    } catch {
      setHydrated(true);
      return;
    }

    void Promise.resolve(pending)
      .then((snapshot) => {
        if (cancelled) return;
        if (snapshot) {
          const wsHistory = snapshot.history_by_workspace?.[workspaceId];
          setHistoryEntries(Array.isArray(wsHistory) ? wsHistory : []);
          const savedPane = snapshot.panes?.[paneId];
          if (!mutatedTabsRef.current && savedPane && savedPane.tabs.length > 0) {
            const nextIds = new Set(savedPane.tabs.map((t) => t.id));
            for (const oldTab of tabsRef.current) {
              if (!nextIds.has(oldTab.id) && createdTabsRef.current.has(oldTab.id)) {
                closedTabsRef.current.add(oldTab.id);
                createdTabsRef.current.delete(oldTab.id);
                forgetPage(paneId, oldTab.id);
                void enqueueNative(() => api.browserHide?.(paneId, oldTab.id, false));
                void enqueueNative(() => api.browserCloseTab?.(paneId, oldTab.id));
              }
            }
            const validActive = savedPane.tabs.some((t) => t.id === savedPane.active_tab_id)
              ? savedPane.active_tab_id
              : savedPane.tabs[0].id;
            erroredTabsRef.current.clear();
            lastRecordedUrlByTabRef.current.clear();
            for (const savedTab of savedPane.tabs) {
              if (savedTab.url) {
                lastRecordedUrlByTabRef.current.set(
                  savedTab.id,
                  normalizeUrlForCompare(savedTab.url)
                );
              }
            }
            tabsRef.current = savedPane.tabs;
            setTabs(savedPane.tabs);
            setActiveTabId(validActive);
            const hydratedActive =
              savedPane.tabs.find((t) => t.id === validActive) ?? savedPane.tabs[0];
            if (document.activeElement !== inputRef.current) {
              setUrlInput(hydratedActive?.url ?? "");
            }
          }
        }
        setHydrated(true);
      })
      .catch(() => {
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, [paneId, workspaceId]);

  useEffect(
    () => () => {
      if (failedWhenLeft.size > MOST_FAILED) failedWhenLeft.clear();
      for (const tabId of erroredTabsRef.current) failedWhenLeft.add(`${paneId} ${tabId}`);
    },
    [paneId]
  );

  // Keep address bar input aligned with the active tab when switching tabs.
  useEffect(() => {
    setUrlError(null);
    setCommandError(null);
    setFindResult(null);
    if (document.activeElement !== inputRef.current) {
      setUrlInput(activeTab.url ?? "");
    }
    // The field of another tab may go away without losing the focus first.
    setAddressFocused(false);
    setHistoryOpen(false);
  }, [activeTab.id]);

  // Subscribe to native browser events with strict pane_id & tab_id scoping.
  useEffect(() => {
    let cancelled = false;
    const unlisteners: Array<() => void> = [];

    const register = (promise: Promise<() => void> | undefined) => {
      if (!promise) return;
      void promise
        .then((fn) => {
          if (cancelled) fn();
          else unlisteners.push(fn);
        })
        .catch(() => {});
    };

    register(
      api.onBrowserNavigated?.((payload) => {
        if (payload.pane_id !== paneId) return;
        const knownTab = tabsRef.current.some((t) => t.id === payload.tab_id);
        if (!knownTab) return;

        if (payload.loading) {
          erroredTabsRef.current.delete(payload.tab_id);
        }
        const isErrored = !payload.loading && erroredTabsRef.current.has(payload.tab_id);

        setRuntimes((prev) => {
          const cur = prev[payload.tab_id] ?? DEFAULT_RUNTIME;
          return {
            ...prev,
            [payload.tab_id]: {
              ...cur,
              loading: payload.loading,
              progress: payload.progress,
              canGoBack: payload.can_go_back,
              canGoForward: payload.can_go_forward,
              error: payload.loading ? null : cur.error,
              hasCommittedFirstPaint:
                cur.hasCommittedFirstPaint ||
                (!payload.loading && cur.error === null) ||
                payload.progress >= 0.9,
            },
          };
        });

        const nextUrl = payload.url && payload.url.trim().length > 0 ? payload.url : null;
        if (nextUrl && !isErrored) {
          let changed = false;
          let updatedTab: BrowserTabState | undefined;
          const nextTabs = tabsRef.current.map((t) => {
            if (t.id !== payload.tab_id) return t;
            const prevNorm = normalizeUrlForCompare(t.url);
            const nextNorm = normalizeUrlForCompare(nextUrl);
            const urlChanged = t.url !== nextUrl;
            const navigatedToNewPage = t.url !== null && prevNorm !== nextNorm;
            if (!urlChanged) {
              updatedTab = t;
              return t;
            }
            changed = true;
            const nextTitle =
              payload.loading && navigatedToNewPage
                ? deriveFallbackTitle(nextUrl)
                : t.title === "New Tab"
                  ? deriveFallbackTitle(nextUrl)
                  : t.title;
            const nextFavicon = payload.loading && navigatedToNewPage ? null : t.favicon_url;
            updatedTab = {
              ...t,
              url: nextUrl,
              title: nextTitle,
              favicon_url: nextFavicon,
            };
            return updatedTab;
          });
          if (changed) {
            tabsRef.current = nextTabs;
            setTabs(nextTabs);
            persistPaneState(nextTabs, activeTabIdRef.current);
          }

          if (
            payload.tab_id === activeTabIdRef.current &&
            document.activeElement !== inputRef.current
          ) {
            setUrlInput(nextUrl);
          }

          if (!payload.loading && !isSearchUrl(nextUrl)) {
            const normalizedNext = normalizeUrlForCompare(nextUrl);
            if (lastRecordedUrlByTabRef.current.get(payload.tab_id) !== normalizedNext) {
              lastRecordedUrlByTabRef.current.set(payload.tab_id, normalizedNext);
              const recordedTitle = updatedTab?.title || deriveFallbackTitle(nextUrl);
              const recordedFavicon = updatedTab?.favicon_url ?? null;
              setHistoryEntries((prev) =>
                upsertLocalHistoryUrl(
                  prev,
                  "url",
                  nextUrl,
                  nextUrl,
                  recordedTitle,
                  recordedFavicon
                )
              );
              void api
                .browserRecordHistory?.(
                  workspaceId,
                  "url",
                  nextUrl,
                  nextUrl,
                  recordedTitle,
                  recordedFavicon
                )
                ?.then((entries) => {
                  if (Array.isArray(entries) && entries.length > 0) {
                    setHistoryEntries(entries);
                  }
                })
                .catch(() => {});
            }
          }
        }
      })
    );

    register(
      api.onBrowserTabMeta?.((payload) => {
        if (payload.pane_id !== paneId) return;
        const currentTab = tabsRef.current.find((t) => t.id === payload.tab_id);
        if (!currentTab) return;

        const cleanTitle =
          payload.title && payload.title.trim().length > 0 ? payload.title.trim() : null;
        const cleanFavicon =
          payload.favicon_url !== undefined ? payload.favicon_url : undefined;

        let changed = false;
        const nextTabs = tabsRef.current.map((t) => {
          if (t.id !== payload.tab_id) return t;
          const nextTitle = cleanTitle ?? t.title;
          const nextFavicon = cleanFavicon !== undefined ? cleanFavicon : t.favicon_url;
          if (nextTitle === t.title && nextFavicon === t.favicon_url) return t;
          changed = true;
          return { ...t, title: nextTitle, favicon_url: nextFavicon };
        });
        if (changed) {
          tabsRef.current = nextTabs;
          setTabs(nextTabs);
          persistPaneState(nextTabs, activeTabIdRef.current);
        }

        if (
          currentTab.url &&
          !isSearchUrl(currentTab.url) &&
          (cleanTitle !== null || (cleanFavicon !== undefined && cleanFavicon !== null))
        ) {
          const targetUrl = currentTab.url;
          const metaFavicon = cleanFavicon ?? null;
          setHistoryEntries((prev) =>
            updateLocalHistoryMeta(prev, targetUrl, cleanTitle, metaFavicon)
          );
          void api
            .browserUpdateHistoryMeta?.(workspaceId, targetUrl, cleanTitle, metaFavicon)
            ?.then((entries) => {
              if (Array.isArray(entries) && entries.length > 0) {
                setHistoryEntries(entries);
              }
            })
            .catch(() => {});
        }
      })
    );

    register(
      api.onBrowserLoadError?.((payload) => {
        if (payload.pane_id !== paneId) return;
        const knownTab = tabsRef.current.some((t) => t.id === payload.tab_id);
        if (!knownTab) return;

        erroredTabsRef.current.add(payload.tab_id);
        setRetryingTabId((cur) => (cur === payload.tab_id ? null : cur));
        setRuntimes((prev) => {
          const cur = prev[payload.tab_id] ?? DEFAULT_RUNTIME;
          return {
            ...prev,
            [payload.tab_id]: {
              ...cur,
              loading: false,
              progress: 0,
              error: {
                url: payload.url,
                category: payload.category,
                code: payload.code,
                message: payload.message,
              },
            },
          };
        });
      })
    );

    register(
      api.onBrowserNewTabRequested?.((payload) => {
        if (payload.pane_id !== paneId) return;
        mutatedTabsRef.current = true;
        setHydrated(true);
        const created = createNewTabState(payload.url);
        const currentTabs = tabsRef.current;
        const sourceIdx = currentTabs.findIndex((t) => t.id === payload.source_tab_id);
        const nextTabs =
          sourceIdx >= 0
            ? [
                ...currentTabs.slice(0, sourceIdx + 1),
                created,
                ...currentTabs.slice(sourceIdx + 1),
              ]
            : [...currentTabs, created];

        tabsRef.current = nextTabs;
        setTabs(nextTabs);
        setActiveTabId(created.id);
        setRuntimes((prev) => ({
          ...prev,
          [created.id]: { ...DEFAULT_RUNTIME, loading: true, progress: 0.1 },
        }));
        if (document.activeElement !== inputRef.current) {
          setUrlInput(payload.url);
        }
        persistPaneState(nextTabs, created.id);
      })
    );

    register(
      api.onBrowserFindResult?.((payload) => {
        if (payload.pane_id !== paneId) return;
        if (payload.tab_id !== activeTabIdRef.current) return;
        setFindResult(payload);
      })
    );

    // The native side destroyed a hidden tab's webview to free memory; forget it
    // so the next show recreates it from the saved URL.
    register(
      api.onBrowserTabSlept?.((payload) => {
        if (payload.pane_id !== paneId) return;
        createdTabsRef.current.delete(payload.tab_id);
        // The keyboard must not stay with a page that no longer exists.
        if (focusedRef.current && payload.tab_id === activeTabIdRef.current) {
          void api.focusCockpit().catch(() => {});
        }
        setAsleepTabs((prev) => new Set(prev).add(payload.tab_id));
        setRuntimes((prev) => {
          if (!(payload.tab_id in prev)) return prev;
          return { ...prev, [payload.tab_id]: { ...DEFAULT_RUNTIME } };
        });
      })
    );

    return () => {
      cancelled = true;
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  }, [paneId, persistPaneState, workspaceId]);

  // Glue the active tab's native webview to hostRef bounds, hiding it when
  // showing Quick-Jump New Tab, BrowserErrorCard, or any covering overlay.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const tabId = activeTabId;
    let frame = 0;
    let disposed = false;
    let shown = false;
    let coveredOnly = false;
    let lastKey = "";
    let lastCoveringKind: "layout" | "overlay" | null = null;

    const handleVisibilityError = (err: unknown) => {
      shown = false;
      lastKey = "";
      if (!disposed) setCommandError(String(err));
    };

    const viewport = host.closest<HTMLElement>('[data-cockpit-viewport="true"]');
    const layered = pagesCanGoUnder();

    const syncVisibility = () => {
      if (disposed || !hydrated || closedTabsRef.current.has(tabId)) return;
      const r = host.getBoundingClientRect();
      // Clip to the visible canvas viewport so scrolled browser panes never paint over
      // WindowBar, TopBar, Sidebar, or StatusBar on Linux/WebKitGTK.
      let left = r.left;
      let top = r.top;
      let right = r.right;
      let bottom = r.bottom;
      if (viewport) {
        const vr = viewport.getBoundingClientRect();
        if (vr.width > 0 && vr.height > 0) {
          left = Math.max(left, vr.left);
          top = Math.max(top, vr.top);
          right = Math.min(right, vr.right);
          bottom = Math.min(bottom, vr.bottom);
        }
      }
      const clippedWidth = Math.max(0, right - left);
      const clippedHeight = Math.max(0, bottom - top);
      const layoutInteracting = document.querySelector(LAYOUT_INTERACTING_SELECTOR) !== null;
      const overlayCovered = Array.from(document.querySelectorAll(OVERLAY_SELECTOR)).some(
        (overlay) => {
          // A right-click menu in another Pane leaves this page visible.
          if (layered || !overlay.matches("[data-context-menu]")) return true;
          const r = overlay.getBoundingClientRect();
          return r.left < right && r.right > left && r.top < bottom && r.bottom > top;
        }
      );
      const nextCoveringKind: "layout" | "overlay" | null = layoutInteracting
        ? "layout"
        : overlayCovered
          ? "overlay"
          : null;
      if (!layered && nextCoveringKind !== lastCoveringKind) {
        lastCoveringKind = nextCoveringKind;
        setCoveringKind(nextCoveringKind);
      }
      const covered = nextCoveringKind !== null;
      const targetUrl = activeUrlRef.current;
      const hasErr = activeErrorRef.current !== null;
      const inView =
        targetUrl !== null && !hasErr && clippedWidth >= 2 && clippedHeight >= 2;
      const visible = inView && (layered || !covered);
      if (layered) {
        placePage(paneId, inView ? { x: left, y: top, width: clippedWidth, height: clippedHeight } : null, tabId);
        coverPages(covered);
      }

      if (!visible) {
        // Told twice when a covered page then goes away for real: only that starts its hidden time.
        if (shown || (coveredOnly && !inView)) {
          const stillInUse = inView;
          shown = false;
          coveredOnly = stillInUse;
          lastKey = "";
          void enqueueNative(
            () => {
              if (disposed || closedTabsRef.current.has(tabId)) return;
              return api.browserHide(paneId, tabId, stillInUse);
            },
            handleVisibilityError
          );
        }
      } else {
        const bounds = { x: left, y: top, width: clippedWidth, height: clippedHeight };
        const key = `${bounds.x}:${bounds.y}:${bounds.width}:${bounds.height}`;
        if (!shown) {
          shown = true;
          coveredOnly = false;
          lastKey = key;
          void enqueueNative(
            () => {
              if (disposed || closedTabsRef.current.has(tabId)) return;
              createdTabsRef.current.add(tabId);
              setAsleepTabs((prev) => {
                if (!prev.has(tabId)) return prev;
                const next = new Set(prev);
                next.delete(tabId);
                return next;
              });
              const showing = api.browserShow(paneId, tabId, targetUrl, bounds);
              if (!failedWhenLeft.delete(`${paneId} ${tabId}`)) return showing;
              return showing.then(() => api.browserNavigate(paneId, tabId, targetUrl));
            },
            handleVisibilityError
          );
        } else if (key !== lastKey) {
          lastKey = key;
          void enqueueNative(
            () => {
              if (disposed || closedTabsRef.current.has(tabId)) return;
              return api.browserSetBounds(paneId, tabId, bounds);
            },
            handleVisibilityError
          );
        }
      }

      if (!wantsKeyboardRef.current || covered) return;
      if (visible) {
        wantsKeyboardRef.current = false;
        void enqueueNative(() => {
          if (disposed || !focusedRef.current) return;
          return api.browserFocus(paneId, tabId);
        });
      } else if (targetUrl === null || hasErr) {
        wantsKeyboardRef.current = false;
        inputRef.current?.focus();
      }
    };

    const scheduleSync = () => {
      if (disposed || frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        syncVisibility();
      });
    };

    syncRef.current = syncVisibility;
    syncVisibility();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      try {
        ro = new ResizeObserver(scheduleSync);
        ro.observe(host);
        if (viewport) ro.observe(viewport);
      } catch {
        ro = null;
      }
    }

    const mo =
      typeof MutationObserver === "function"
        ? new MutationObserver((records) => {
            if (hasRelevantMutation(records)) scheduleSync();
          })
        : null;
    if (mo && document.body) {
      mo.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-modal", "role", "data-layout-interacting", "data-cockpit-overlay", "style", "class"],
      });
    }

    const onScrollOrResize = () => scheduleSync();
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("transitionend", onScrollOrResize, true);
    viewport?.addEventListener("scroll", onScrollOrResize, { passive: true });

    return () => {
      disposed = true;
      syncRef.current = null;
      if (frame !== 0) cancelAnimationFrame(frame);
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("transitionend", onScrollOrResize, true);
      viewport?.removeEventListener("scroll", onScrollOrResize);
      placePage(paneId, null);
      if (createdTabsRef.current.has(tabId) && !closedTabsRef.current.has(tabId)) {
        void enqueueNative(() => {
          if (closedTabsRef.current.has(tabId)) return;
          return api.browserHide(paneId, tabId, false);
        });
      }
    };
  }, [paneId, activeTabId, hydrated, enqueueNative]);

  useEffect(() => {
    syncRef.current?.();
  }, [activeTab.url, activeError, historyOpen]);

  // After the effect above it, so a page that just became visible is shown first.
  useEffect(() => {
    if (!focused) wantsKeyboardRef.current = false;
    if (focusRequestSeq !== seenFocusRequestRef.current) {
      seenFocusRequestRef.current = focusRequestSeq;
      wantsKeyboardRef.current = focused;
    }
    if (wantsKeyboardRef.current) syncRef.current?.();
  }, [focused, focusRequestSeq, hydrated]);

  useEffect(() => {
    if (!historyOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!addressBoxRef.current?.contains(e.target as Node)) {
        setHistoryOpen(false);
        setHistorySelectedIndex(-1);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [historyOpen]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const retryTabNavigation = useCallback(
    (tabId: string, targetUrl: string, onDone?: () => void) => {
      erroredTabsRef.current.delete(tabId);
      setRuntimes((prev) => {
        const cur = prev[tabId] ?? DEFAULT_RUNTIME;
        return {
          ...prev,
          [tabId]: { ...cur, error: null, loading: true, progress: 0.1 },
        };
      });
      let changed = false;
      const nextTabs = tabsRef.current.map((t) => {
        if (t.id !== tabId || t.url === targetUrl) return t;
        changed = true;
        return {
          ...t,
          url: targetUrl,
          title: t.title === "New Tab" ? deriveFallbackTitle(targetUrl) : t.title,
        };
      });
      if (changed) {
        tabsRef.current = nextTabs;
        setTabs(nextTabs);
        persistPaneState(nextTabs, activeTabIdRef.current);
      }
      if (tabId === activeTabIdRef.current && document.activeElement !== inputRef.current) {
        setUrlInput(targetUrl);
      }
      const queued = enqueueNative(
        () => {
          if (closedTabsRef.current.has(tabId) || !createdTabsRef.current.has(tabId)) {
            return;
          }
          return api.browserNavigate(paneId, tabId, targetUrl);
        },
        (err) => {
          if (mountedRef.current) setCommandError(String(err));
        }
      );
      if (onDone) {
        void queued.finally(onDone);
      }
    },
    [enqueueNative, paneId, persistPaneState]
  );

  // Localhost TCP auto-retry polling when enabled on an error screen.
  useEffect(() => {
    if (!activeError || !activeAutoRetry || !isLocalDevUrl(activeError.url)) {
      return;
    }
    let cancelled = false;
    const tabId = activeTab.id;
    const errorUrl = activeError.url;

    const timer = setInterval(() => {
      void api
        .browserProbeLocal(errorUrl)
        .then((reachable) => {
          if (cancelled || !reachable) return;
          setAutoRetryByTab((prev) => ({ ...prev, [tabId]: false }));
          retryTabNavigation(tabId, errorUrl);
        })
        .catch(() => {});
    }, 2000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeError, activeAutoRetry, activeTab.id, retryTabNavigation]);

  const navigateTabTo = useCallback(
    (
      url: string,
      historyKind: BrowserHistoryKind = "url",
      queryOrUrl: string = url,
      presetMeta?: { title?: string | null; faviconUrl?: string | null }
    ) => {
      mutatedTabsRef.current = true;
      setHydrated(true);
      const targetTab = tabsRef.current.find((t) => t.id === activeTabIdRef.current) ?? activeTab;
      const prevUrl = targetTab.url;
      const fallbackTitle =
        presetMeta?.title?.trim() ||
        (historyKind === "search" ? queryOrUrl : deriveFallbackTitle(url));
      const initialFavicon =
        presetMeta?.faviconUrl !== undefined
          ? presetMeta.faviconUrl
          : prevUrl === url
            ? targetTab.favicon_url
            : null;

      erroredTabsRef.current.delete(targetTab.id);
      lastRecordedUrlByTabRef.current.set(targetTab.id, normalizeUrlForCompare(url));
      setUrlError(null);
      setCommandError(null);
      setUrlInput(url);

      const nextTabs = tabsRef.current.map((t) =>
        t.id === targetTab.id
          ? { ...t, url, title: fallbackTitle, favicon_url: initialFavicon }
          : t
      );
      tabsRef.current = nextTabs;
      setTabs(nextTabs);
      setRuntimes((prev) => ({
        ...prev,
        [targetTab.id]: {
          ...(prev[targetTab.id] ?? DEFAULT_RUNTIME),
          error: null,
          loading: true,
          progress: 0.1,
        },
      }));
      persistPaneState(nextTabs, targetTab.id);

      if (prevUrl !== null) {
        void enqueueNative(
          () => {
            if (
              closedTabsRef.current.has(targetTab.id) ||
              !createdTabsRef.current.has(targetTab.id)
            ) {
              return;
            }
            return api.browserNavigate(paneId, targetTab.id, url);
          },
          (err) => {
            if (mountedRef.current) setCommandError(String(err));
          }
        );
      }

      setHistoryEntries((prev) =>
        upsertLocalHistoryUrl(
          prev,
          historyKind,
          queryOrUrl,
          url,
          fallbackTitle,
          initialFavicon
        )
      );
      void api
        .browserRecordHistory?.(
          workspaceId,
          historyKind,
          queryOrUrl,
          url,
          fallbackTitle,
          initialFavicon
        )
        ?.then((entries) => {
          if (Array.isArray(entries) && entries.length > 0) {
            setHistoryEntries(entries);
          }
        })
        .catch(() => {});

      onNavigate?.(url);
    },
    [activeTab, enqueueNative, onNavigate, paneId, persistPaneState, workspaceId]
  );

  const handleSubmitUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseBrowserInput(urlInput);
    if (!parsed.ok) {
      setUrlError(parsed.error);
      return;
    }
    setHistoryOpen(false);
    setHistorySelectedIndex(-1);
    inputRef.current?.blur();
    navigateTabTo(parsed.url, parsed.kind, parsed.displayInput);
  };

  const historyQuery = historyFilterActive ? urlInput : "";
  const filteredHistory = useMemo(
    () => filterHistoryEntries(historyEntries, historyQuery),
    [historyEntries, historyQuery]
  );

  const handleSelectHistoryEntry = useCallback(
    (entry: BrowserHistoryEntry) => {
      setHistoryOpen(false);
      setHistorySelectedIndex(-1);
      inputRef.current?.blur();
      navigateTabTo(entry.resolved_url, entry.kind, entry.query_or_url, {
        title: entry.title || deriveFallbackTitle(entry.resolved_url),
        faviconUrl: entry.favicon_url,
      });
    },
    [navigateTabTo]
  );

  const handleDeleteHistoryEntry = useCallback(
    (entryId: string) => {
      void api
        .browserDeleteHistoryEntry?.(workspaceId, entryId)
        ?.then((entries) => {
          if (Array.isArray(entries)) {
            setHistoryEntries(entries);
          } else {
            setHistoryEntries((prev) => prev.filter((e) => e.id !== entryId));
          }
          setHistorySelectedIndex(-1);
        })
        .catch((err) => {
          setCommandError(String(err));
        });
    },
    [workspaceId]
  );

  const handleClearWorkspaceHistory = useCallback(() => {
    void api
      .browserClearWorkspaceHistory?.(workspaceId)
      ?.then(() => {
        setHistoryEntries([]);
        setHistorySelectedIndex(-1);
      })
      .catch((err) => {
        setCommandError(String(err));
      });
  }, [workspaceId]);

  const openBlankTab = useCallback(() => {
    mutatedTabsRef.current = true;
    setHydrated(true);
    const created = createNewTabState();
    const nextTabs = [...tabsRef.current, created];
    tabsRef.current = nextTabs;
    setTabs(nextTabs);
    setActiveTabId(created.id);
    setFindOpen(false);
    setFindQuery("");
    setFindResult(null);
    setUrlInput("");
    setUrlError(null);
    wantsKeyboardRef.current = true;
    persistPaneState(nextTabs, created.id);
  }, [persistPaneState]);

  const closeTab = useCallback(
    (tabId: string) => {
      mutatedTabsRef.current = true;
      setHydrated(true);
      const currentTabs = tabsRef.current;
      const idx = currentTabs.findIndex((t) => t.id === tabId);
      if (idx < 0) return;
      if (focusedRef.current && tabId === activeTabIdRef.current) {
        void enqueueNative(() => api.focusCockpit());
      }

      closedTabsRef.current.add(tabId);
      forgetPage(paneId, tabId);
      erroredTabsRef.current.delete(tabId);
      lastRecordedUrlByTabRef.current.delete(tabId);
      setAsleepTabs((prev) => {
        if (!prev.has(tabId)) return prev;
        const next = new Set(prev);
        next.delete(tabId);
        return next;
      });
      if (createdTabsRef.current.has(tabId)) {
        createdTabsRef.current.delete(tabId);
      }

      if (currentTabs.length === 1) {
        const hadFocus =
          focusedRef.current ||
          (inputRef.current !== null &&
            document.activeElement?.closest("[data-pane-id]") === inputRef.current.closest("[data-pane-id]"));
        // The session stays open, on the start page.
        void enqueueNative(() => api.browserHide?.(paneId, tabId, false));
        void enqueueNative(() => api.browserCloseTab?.(paneId, tabId));
        const resetTab = createNewTabState();
        const nextTabs = [resetTab];
        tabsRef.current = nextTabs;
        setTabs(nextTabs);
        setActiveTabId(resetTab.id);
        setRuntimes({});
        setAutoRetryByTab({});
        setFindOpen(false);
        setFindQuery("");
        setFindResult(null);
        setUrlInput("");
        persistPaneState(nextTabs, resetTab.id);
        if (hadFocus) wantsKeyboardRef.current = true;
        return;
      }

      void enqueueNative(() => api.browserCloseTab?.(paneId, tabId));
      const nextTabs = currentTabs.filter((t) => t.id !== tabId);
      let nextActiveId = activeTabIdRef.current;
      if (tabId === activeTabIdRef.current) {
        const adjacent = nextTabs[Math.min(idx, nextTabs.length - 1)] ?? nextTabs[0];
        nextActiveId = adjacent.id;
      }
      tabsRef.current = nextTabs;
      setTabs(nextTabs);
      setActiveTabId(nextActiveId);
      setRuntimes((prev) => {
        const copy = { ...prev };
        delete copy[tabId];
        return copy;
      });
      setAutoRetryByTab((prev) => {
        const copy = { ...prev };
        delete copy[tabId];
        return copy;
      });
      persistPaneState(nextTabs, nextActiveId);
    },
    [enqueueNative, paneId, persistPaneState]
  );

  const applyZoom = useCallback(
    (nextZoom: number) => {
      const clamped = clampZoom(nextZoom);
      const tabId = activeTabIdRef.current;
      setRuntimes((prev) => ({
        ...prev,
        [tabId]: { ...(prev[tabId] ?? DEFAULT_RUNTIME), zoom: clamped },
      }));
      void api.browserSetZoom?.(paneId, tabId, clamped)?.catch((err) => {
        setCommandError(String(err));
      });
    },
    [paneId]
  );

  const closeFindBar = useCallback(() => {
    setFindOpen(false);
    setFindQuery("");
    setFindResult(null);
    void api.browserClearFind?.(paneId, activeTabIdRef.current)?.catch(() => {});
  }, [paneId]);

  const openFindBar = useCallback(() => {
    setFindOpen(true);
    setTimeout(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    }, 0);
  }, []);

  const handleCopyUrl = useCallback(() => {
    if (!activeTab.url) return;
    const show = (result: "copied" | "failed") => {
      if (!mountedRef.current) return;
      setCopied(result);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(null), 1500);
    };
    void writeClipboardText(activeTab.url).then(
      () => show("copied"),
      () => show("failed")
    );
  }, [activeTab.url]);

  const handleRetryError = useCallback(() => {
    const tabId = activeTab.id;
    const errorUrl = activeError?.url ?? activeTab.url;
    if (!errorUrl) {
      setRetryingTabId(null);
      return;
    }
    setRetryingTabId(tabId);
    retryTabNavigation(tabId, errorUrl, () => {
      if (mountedRef.current) {
        setRetryingTabId((cur) => (cur === tabId ? null : cur));
      }
    });
  }, [activeError?.url, activeTab.id, activeTab.url, retryTabNavigation]);

  const handlePaneKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === "l") {
      e.preventDefault();
      focusAddress();
    } else if (key === "f") {
      e.preventDefault();
      openFindBar();
    } else if (key === "t") {
      e.preventDefault();
      openBlankTab();
    } else if (key === "w") {
      e.preventDefault();
      closeTab(activeTab.id);
    } else if (key === "=" || key === "+") {
      e.preventDefault();
      applyZoom(activeRuntime.zoom + ZOOM_STEP);
    } else if (key === "-") {
      e.preventDefault();
      applyZoom(activeRuntime.zoom - ZOOM_STEP);
    } else if (key === "0") {
      e.preventDefault();
      applyZoom(1);
    }
  };

  const openPage = activeTab.url;
  const leaveError = (tabId: string, over: Partial<TabRuntimeState> = {}) => {
    erroredTabsRef.current.delete(tabId);
    setRuntimes((prev) => ({
      ...prev,
      [tabId]: { ...(prev[tabId] ?? DEFAULT_RUNTIME), error: null, ...over },
    }));
  };
  const command = (run: () => Promise<unknown>) =>
    void enqueueNative(run, (err) => setCommandError(String(err)));
  const closeHistory = () => {
    setHistoryOpen(false);
    setHistorySelectedIndex(-1);
  };
  const openHistory = (filter: boolean, selected = -1) => {
    setHistoryFilterActive(filter);
    setHistorySelectedIndex(selected);
    setHistoryOpen(true);
  };
  const focusAddress = () => {
    inputRef.current?.focus();
    inputRef.current?.select();
  };
  const openExternal = (url: string) =>
    void api.openExternalUrl(url).catch((err) => setCommandError(String(err)));
  const find = (text: string, forward: boolean, again: boolean) =>
    void api.browserFind?.(paneId, activeTab.id, text, forward, again)?.catch(() => {});

  const handleAddressKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const count = filteredHistory.length;
    if (e.key === "Escape" && historyOpen) {
      e.preventDefault();
      e.stopPropagation();
      closeHistory();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!historyOpen) openHistory(historyFilterActive, count > 0 ? 0 : -1);
      else if (count > 0) setHistorySelectedIndex((idx) => (idx + 1) % count);
    } else if (e.key === "ArrowUp" && historyOpen && count > 0) {
      e.preventDefault();
      setHistorySelectedIndex((idx) => (idx <= 0 ? count - 1 : idx - 1));
    } else if (e.key === "Enter" && historyOpen && filteredHistory[historySelectedIndex]) {
      e.preventDefault();
      handleSelectHistoryEntry(filteredHistory[historySelectedIndex]);
    }
  };

  return (
    <div ref={containerRef} onKeyDown={handlePaneKeyDown} className="browser">
      <InHeader>
        <BrowserTabs
          tabs={tabs}
          activeId={activeTab.id}
          loading={(id) => runtimes[id]?.loading ?? false}
          failed={(id) => Boolean(runtimes[id]?.error)}
          asleep={asleepTabs}
          onSelect={(id) => {
            activeTabIdRef.current = id;
            setActiveTabId(id);
            persistPaneState(tabsRef.current, id);
          }}
          onClose={closeTab}
          onNew={openBlankTab}
        />
      </InHeader>

      {openPage !== null && (
        <BrowserBar
          canGoBack={activeRuntime.canGoBack}
          canGoForward={activeRuntime.canGoForward}
          loading={activeRuntime.loading}
          onBack={() => {
            leaveError(activeTab.id);
            command(() => api.browserGoBack(paneId, activeTab.id));
          }}
          onForward={() => {
            leaveError(activeTab.id);
            command(() => api.browserGoForward(paneId, activeTab.id));
          }}
          onReload={() => {
            leaveError(activeTab.id, { loading: true, progress: 0.1 });
            command(() => api.browserReload(paneId, activeTab.id));
          }}
          onStop={() => command(() => api.browserStop(paneId, activeTab.id))}
          address={urlInput}
          invalid={urlError !== null}
          unencrypted={classifyUrlTrust(openPage) === "http"}
          inputRef={inputRef}
          boxRef={addressBoxRef}
          onAddress={(text) => {
            setUrlInput(text);
            setUrlError(null);
            openHistory(true);
          }}
          onAddressFocus={() => {
            setAddressFocused(true);
            openHistory(false);
          }}
          onAddressKeyDown={handleAddressKeyDown}
          onLeave={() => {
            setAddressFocused(false);
            closeHistory();
          }}
          onClear={
            addressFocused && urlInput
              ? () => {
                  setUrlInput("");
                  setUrlError(null);
                  openHistory(false);
                  inputRef.current?.focus();
                }
              : null
          }
          onSubmit={handleSubmitUrl}
          historyOpen={historyOpen}
          onHistory={() => {
            if (historyOpen) return closeHistory();
            inputRef.current?.focus();
            openHistory(false);
          }}
          history={
            <BrowserHistoryMenu
              entries={historyEntries}
              query={historyQuery}
              open={historyOpen}
              selectedIndex={historySelectedIndex}
              onSelect={handleSelectHistoryEntry}
              onDeleteEntry={handleDeleteHistoryEntry}
              onClearAll={handleClearWorkspaceHistory}
              onClose={closeHistory}
            />
          }
          copied={copied}
          onCopy={handleCopyUrl}
          zoom={activeRuntime.zoom}
          canZoomIn={activeRuntime.zoom < MAX_ZOOM}
          canZoomOut={activeRuntime.zoom > MIN_ZOOM}
          onZoom={(step) => applyZoom(step === 0 ? 1 : activeRuntime.zoom + step * ZOOM_STEP)}
          onFind={openFindBar}
          onDevtools={() =>
            void api
              .browserToggleDevtools?.(paneId, activeTab.id)
              ?.catch((err) => setCommandError(String(err)))
          }
          onExternal={() => openExternal(openPage)}
        />
      )}

      {openPage !== null && findOpen && (
        <BrowserFind
          query={findQuery}
          result={findResult}
          inputRef={findInputRef}
          onQuery={(text) => {
            setFindQuery(text);
            if (text.trim()) return find(text, true, false);
            setFindResult(null);
            void api.browserClearFind?.(paneId, activeTab.id)?.catch(() => {});
          }}
          onStep={(forward) => find(findQuery, forward, true)}
          onClose={closeFindBar}
        />
      )}

      {(urlError ?? commandError) && (
        <div role="alert" className="pane-strip" data-bad="true">
          {urlError ?? commandError}
        </div>
      )}

      <div aria-hidden="true" className="browser-progress">
        {activeRuntime.loading &&
          (activeRuntime.progress > 0 && activeRuntime.progress < 1 ? (
            <div style={{ width: `${Math.max(8, Math.round(activeRuntime.progress * 100))}%` }} />
          ) : (
            <div className="browser-progress-indeterminate" />
          ))}
      </div>

      <div
        ref={hostRef}
        data-browser-page="true"
        data-testid="browser-host"
        className="browser-page"
        data-inset={(openPage !== null && activeError === null) || undefined}
      >
        {openPage === null ? (
          <BrowserStart
            address={urlInput}
            invalid={urlError !== null}
            inputRef={inputRef}
            history={historyEntries}
            entries={filterHistoryEntries(historyEntries, urlInput)}
            onAddress={(text) => {
              setUrlInput(text);
              setUrlError(null);
            }}
            onSubmit={handleSubmitUrl}
            onOpen={(url) => navigateTabTo(url, "url", url)}
            onEntry={handleSelectHistoryEntry}
          />
        ) : activeError !== null ? (
          <BrowserErrorCard
            error={activeError}
            autoRetry={activeAutoRetry}
            retrying={retryingTabId === activeTab.id}
            onToggleAutoRetry={() =>
              setAutoRetryByTab((prev) => ({ ...prev, [activeTab.id]: !prev[activeTab.id] }))
            }
            onRetry={handleRetryError}
            onFocusUrl={focusAddress}
            onOpenExternal={() => openExternal(activeError.url)}
          />
        ) : coveringKind !== null ? (
          <div className="browser-wait">
            <Globe size={20} aria-hidden="true" />
            <span className="max-w-full truncate">{openPage}</span>
            {coveringKind === "layout" && <small>Adjusting layout...</small>}
          </div>
        ) : (
          activeRuntime.loading &&
          !activeRuntime.hasCommittedFirstPaint && (
            <div className="browser-wait">
              <small>Connecting to {deriveFallbackTitle(openPage)}...</small>
            </div>
          )
        )}
      </div>
    </div>
  );
}
