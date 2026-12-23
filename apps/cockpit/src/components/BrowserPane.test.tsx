import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebpageView } from "./BrowserPane";
import { DEFAULT_BROWSER_HOME_URL } from "../lib/browserUrl";
import {
  api,
  type BrowserFindResultPayload,
  type BrowserLoadErrorPayload,
  type BrowserNavPayload,
  type BrowserNewTabPayload,
  type BrowserStateSnapshot,
  type BrowserTabMetaPayload,
  type BrowserTabRef,
} from "../types";

// Where the layers cannot be swapped, as on Windows, a covered page is hidden.
const layers = vi.hoisted(() => ({ swap: false }));
import { placePage } from "../lib/pageLayer";
vi.mock("../lib/pageLayer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/pageLayer")>()),
  pagesCanGoUnder: () => layers.swap,
}));

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      browserGetState: vi.fn(),
      browserSavePaneState: vi.fn().mockResolvedValue(undefined),
      browserRecordHistory: vi.fn().mockResolvedValue([]),
      browserUpdateHistoryMeta: vi.fn().mockResolvedValue([]),
      browserDeleteHistoryEntry: vi.fn().mockResolvedValue([]),
      browserClearWorkspaceHistory: vi.fn().mockResolvedValue(undefined),
      browserShow: vi.fn().mockResolvedValue(undefined),
      browserSetBounds: vi.fn().mockResolvedValue(undefined),
      browserHide: vi.fn().mockResolvedValue(undefined),
      browserCover: vi.fn().mockResolvedValue(undefined),
      browserHidePane: vi.fn().mockResolvedValue(undefined),
      browserNavigate: vi.fn().mockResolvedValue(undefined),
      browserReload: vi.fn().mockResolvedValue(undefined),
      browserStop: vi.fn().mockResolvedValue(undefined),
      browserGoBack: vi.fn().mockResolvedValue(undefined),
      browserGoForward: vi.fn().mockResolvedValue(undefined),
      browserSetZoom: vi.fn().mockResolvedValue(undefined),
      browserToggleDevtools: vi.fn().mockResolvedValue(true),
      browserFind: vi.fn().mockResolvedValue(undefined),
      browserClearFind: vi.fn().mockResolvedValue(undefined),
      browserProbeLocal: vi.fn().mockResolvedValue(false),
      browserCloseTab: vi.fn().mockResolvedValue(undefined),
      browserFocus: vi.fn().mockResolvedValue(undefined),
      focusCockpit: vi.fn().mockResolvedValue(undefined),
      onBrowserNavigated: vi.fn().mockResolvedValue(() => {}),
      onBrowserTabMeta: vi.fn().mockResolvedValue(() => {}),
      onBrowserLoadError: vi.fn().mockResolvedValue(() => {}),
      onBrowserNewTabRequested: vi.fn().mockResolvedValue(() => {}),
      onBrowserFindResult: vi.fn().mockResolvedValue(() => {}),
      onBrowserTabSlept: vi.fn().mockResolvedValue(() => {}),
      openExternalUrl: vi.fn().mockResolvedValue(undefined),
    },
  };
});

describe("BrowserPane", () => {
  const rect = {
    x: 40,
    y: 80,
    left: 40,
    top: 80,
    width: 600,
    height: 400,
    right: 640,
    bottom: 480,
  };

  let navHandler: ((p: BrowserNavPayload) => void) | undefined;
  let metaHandler: ((p: BrowserTabMetaPayload) => void) | undefined;
  let errHandler: ((p: BrowserLoadErrorPayload) => void) | undefined;
  let newTabHandler: ((p: BrowserNewTabPayload) => void) | undefined;
  let findHandler: ((p: BrowserFindResultPayload) => void) | undefined;
  let sleptHandler: ((p: BrowserTabRef) => void) | undefined;
  // The page layer listens once for the whole app, so every listener hears, not only the last.
  const navListeners = new Set<(p: BrowserNavPayload) => void>();
  const sleptListeners = new Set<(p: BrowserTabRef) => void>();

  const emptySnapshot: BrowserStateSnapshot = {
    panes: {},
    history_by_workspace: {},
  };

  beforeEach(() => {
    navHandler = undefined;
    metaHandler = undefined;
    errHandler = undefined;
    newTabHandler = undefined;
    findHandler = undefined;
    sleptHandler = undefined;

    vi.mocked(api.browserGetState).mockResolvedValue(emptySnapshot);
    vi.mocked(api.onBrowserNavigated).mockImplementation(async (fn) => {
      navListeners.add(fn);
      navHandler = (p) => navListeners.forEach((hear) => hear(p));
      return () => void navListeners.delete(fn);
    });
    vi.mocked(api.onBrowserTabMeta).mockImplementation(async (fn) => {
      metaHandler = fn;
      return () => {};
    });
    vi.mocked(api.onBrowserLoadError).mockImplementation(async (fn) => {
      errHandler = fn;
      return () => {};
    });
    vi.mocked(api.onBrowserNewTabRequested).mockImplementation(async (fn) => {
      newTabHandler = fn;
      return () => {};
    });
    vi.mocked(api.onBrowserFindResult).mockImplementation(async (fn) => {
      findHandler = fn;
      return () => {};
    });
    vi.mocked(api.onBrowserTabSlept).mockImplementation(async (fn) => {
      sleptListeners.add(fn);
      sleptHandler = (p) => sleptListeners.forEach((hear) => hear(p));
      return () => void sleptListeners.delete(fn);
    });

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      ...rect,
      toJSON: () => rect,
    } as DOMRect);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockRestore();
    vi.clearAllMocks();
    cleanup();
  });

  it("opens, switches and closes tabs; a new tab and the last closed one show the start page", async () => {
    const user = userEvent.setup();
    vi.mocked(api.browserGetState).mockResolvedValueOnce({
      panes: {},
      history_by_workspace: {
        "ws-1": [
          {
            id: "h-1",
            kind: "search",
            query_or_url: "react hooks",
            resolved_url: "https://duckduckgo.com/?q=react+hooks",
            title: "react hooks",
            favicon_url: null,
            last_visited_ms: 200,
            visit_count: 1,
          },
          {
            id: "h-2",
            kind: "url",
            query_or_url: "https://vitejs.dev",
            resolved_url: "https://vitejs.dev",
            title: "Vite",
            favicon_url: "https://vitejs.dev/logo.svg",
            last_visited_ms: 100,
            visit_count: 2,
          },
        ],
      },
    });

    render(
      <WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />
    );

    await waitFor(() =>
      expect(api.browserShow).toHaveBeenCalledWith(
        "pane-1",
        expect.any(String),
        "http://localhost:5173",
        { x: 40, y: 80, width: 600, height: 400 }
      )
    );
    const firstTabId = vi.mocked(api.browserShow).mock.calls[0][1];

    expect(screen.getAllByRole("tab")).toHaveLength(1);

    // Open second tab via "+"
    await user.click(screen.getByRole("button", { name: "New tab" }));
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue("");
    expect(screen.getByRole("textbox", { name: "Address" })).toHaveFocus();
    expect(screen.getByRole("button", { name: /Vite/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /react hooks/ })).toBeInTheDocument();
    expect(api.browserShow).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(api.browserHide).toHaveBeenCalledWith("pane-1", firstTabId, false));

    // Switch back to first tab
    const tabs = screen.getAllByRole("tab");
    await user.click(tabs[0]);
    await waitFor(() =>
      expect(api.browserShow).toHaveBeenLastCalledWith(
        "pane-1",
        firstTabId,
        "http://localhost:5173",
        expect.any(Object)
      )
    );

    // Close second tab
    const closeButtons = screen.getAllByRole("button", { name: /^Close tab /i });
    expect(closeButtons).toHaveLength(2);
    await user.click(closeButtons[1]);
    expect(api.browserCloseTab).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole("tab")).toHaveLength(1);

    // Close the last remaining tab -> resets to the start page and hides the page
    vi.mocked(api.browserHide).mockClear();
    await user.click(screen.getByRole("button", { name: /^Close tab /i }));
    expect(api.browserCloseTab).toHaveBeenCalledWith("pane-1", firstTabId);
    await waitFor(() => expect(api.browserHide).toHaveBeenCalledWith("pane-1", firstTabId, false));
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue("");
  });

  it("opens and activates a new tab when browser-new-tab-requested fires for this pane", async () => {
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await waitFor(() => expect(newTabHandler).toBeDefined());
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const firstTabId = vi.mocked(api.browserShow).mock.calls[0][1];

    // Event for another pane is ignored
    act(() => {
      newTabHandler!({
        pane_id: "other-pane",
        source_tab_id: "tab-x",
        url: "https://ignored.example",
      });
    });
    expect(screen.getAllByRole("tab")).toHaveLength(1);

    act(() => {
      newTabHandler!({
        pane_id: "pane-1",
        source_tab_id: firstTabId,
        url: "https://tauri.app/docs",
      });
    });

    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    await waitFor(() =>
      expect(api.browserShow).toHaveBeenLastCalledWith(
        "pane-1",
        expect.not.stringMatching(new RegExp(`^${firstTabId}$`)),
        "https://tauri.app/docs",
        expect.any(Object)
      )
    );
    expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue("https://tauri.app/docs");
  });

  it("morphs Reload/Stop and drives Back/Forward disabled states from navigation events", async () => {
    const user = userEvent.setup();
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await waitFor(() => expect(navHandler).toBeDefined());
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

    const backBtn = screen.getByRole("button", { name: "Back" });
    const forwardBtn = screen.getByRole("button", { name: "Forward" });
    expect(backBtn).toBeDisabled();
    expect(forwardBtn).toBeDisabled();

    act(() => {
      navHandler!({
        pane_id: "pane-1",
        tab_id: tabId,
        url: "http://localhost:5173/dashboard",
        loading: true,
        can_go_back: false,
        can_go_forward: false,
        progress: 0.45,
      });
    });

    const stopBtn = screen.getByRole("button", { name: "Stop loading" });
    await user.click(stopBtn);
    expect(api.browserStop).toHaveBeenCalledWith("pane-1", tabId);
    expect(backBtn).toBeDisabled();

    act(() => {
      navHandler!({
        pane_id: "pane-1",
        tab_id: tabId,
        url: "http://localhost:5173/dashboard",
        loading: false,
        can_go_back: true,
        can_go_forward: false,
        progress: 1,
      });
    });

    expect(screen.getByRole("button", { name: "Reload page" })).toBeInTheDocument();
    expect(backBtn).toBeEnabled();
    expect(forwardBtn).toBeDisabled();
    await user.click(backBtn);
    expect(api.browserGoBack).toHaveBeenCalledWith("pane-1", tabId);
  });

  it("copies active URL with feedback and clamps Zoom controls", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="https://example.com" />);
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

    await user.click(screen.getByRole("button", { name: "Copy address" }));
    expect(writeText).toHaveBeenCalledWith("https://example.com");
    expect(await screen.findByText("Copied")).toBeInTheDocument();
    writeText.mockRejectedValueOnce(new Error("busy"));
    await user.click(screen.getByRole("button", { name: "Copied" }));
    expect(await screen.findByText("Copy failed")).toBeInTheDocument();
    expect(screen.queryByText("Copied")).not.toBeInTheDocument();

    const tools = screen.getByRole("button", { name: "Page tools" });
    expect(screen.queryByRole("button", { name: /^Zoom/ })).not.toBeInTheDocument();
    await user.click(tools);
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(api.browserSetZoom).toHaveBeenLastCalledWith("pane-1", tabId, 1.1);
    expect(screen.getByRole("menu", { name: "Page tools" })).toHaveTextContent("110%");
    await user.keyboard("{Escape}");

    // While the page is not at its own size, the bar says so.
    await user.click(screen.getByRole("button", { name: "Zoom 110%, back to 100%" }));
    expect(api.browserSetZoom).toHaveBeenLastCalledWith("pane-1", tabId, 1);
    expect(screen.queryByRole("button", { name: /^Zoom/ })).not.toBeInTheDocument();

    await user.click(tools);
    for (let i = 0; i < 5; i += 1) await user.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(api.browserSetZoom).toHaveBeenLastCalledWith("pane-1", tabId, 0.5);
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeDisabled();
  });

  it("the start page lists what is running on this computer", async () => {
    const user = userEvent.setup();
    vi.mocked(api.browserProbeLocal).mockImplementation(async (url) => url.includes(":3000") || url.includes(":4321"));
    vi.mocked(api.browserGetState).mockResolvedValue({
      panes: {},
      history_by_workspace: {
        "ws-1": [
          { id: "h", kind: "url", query_or_url: "http://localhost:4321/cart", resolved_url: "http://localhost:4321/cart",
            title: "Corner Shop", favicon_url: null, last_visited_ms: 1, visit_count: 1 },
        ],
      },
    });
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl={DEFAULT_BROWSER_HOME_URL} />);
    const running = await screen.findByRole("group", { name: "Running on this computer" });
    await waitFor(() => expect(within(running).getAllByRole("button")).toHaveLength(2));
    expect(running).not.toHaveTextContent("5173");
    expect(within(running).getByRole("button", { name: /Corner Shop.*localhost:4321/ })).toBeInTheDocument();
    await user.click(within(running).getByRole("button", { name: /localhost:3000/ }));
    await waitFor(() =>
      expect(api.browserShow).toHaveBeenCalledWith("pane-1", "tab-1", "http://localhost:3000", expect.any(Object))
    );
    vi.mocked(api.browserProbeLocal).mockResolvedValue(false);
  });

  it("Ctrl+T while typing an address leaves nothing of it behind", async () => {
    const user = userEvent.setup();
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await user.click(screen.getByRole("textbox", { name: "Address" }));
    await user.keyboard("{Control>}t{/Control}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await user.click(screen.getAllByRole("tab")[0]);
    expect(screen.queryByRole("button", { name: "Clear address" })).not.toBeInTheDocument();
  });

  it("typing on the start page and Enter goes there", async () => {
    const user = userEvent.setup();
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="" />);
    await user.type(screen.getByRole("textbox", { name: "Address" }), "localhost:5173{Enter}");
    await waitFor(() =>
      expect(api.browserShow).toHaveBeenCalledWith("pane-1", "tab-1", "http://localhost:5173", expect.any(Object))
    );
  });

  it("opens Find-in-Page strip, displays match count, and closes on Escape", async () => {
    const user = userEvent.setup();
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="https://example.com" />);
    await waitFor(() => expect(findHandler).toBeDefined());
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

    await user.click(screen.getByRole("button", { name: "Page tools" }));
    await user.click(screen.getByRole("menuitem", { name: /Find in page/ }));
    const findInput = screen.getByRole("textbox", { name: "Find in page" });
    await user.type(findInput, "hello");
    expect(api.browserFind).toHaveBeenLastCalledWith("pane-1", tabId, "hello", true, false);

    act(() => {
      findHandler!({
        pane_id: "pane-1",
        tab_id: tabId,
        active_match: 2,
        total_matches: 5,
      });
    });
    expect(screen.getByText("2 of 5")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(api.browserClearFind).toHaveBeenCalledWith("pane-1", tabId);
    expect(screen.queryByRole("textbox", { name: "Find in page" })).not.toBeInTheDocument();
  });

  it("hides webview on load error, shows BrowserErrorCard, and polls localhost auto-retry", async () => {
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await waitFor(() => expect(errHandler).toBeDefined());
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

    vi.mocked(api.browserHide).mockClear();
    act(() => {
      errHandler!({
        pane_id: "pane-1",
        tab_id: tabId,
        url: "http://localhost:5173",
        category: "connection_refused",
        code: "ERR_CONNECTION_REFUSED",
        message: "Connection refused",
      });
    });

    await waitFor(() => expect(api.browserHide).toHaveBeenCalledWith("pane-1", tabId, false));
    expect(screen.getByText(/Nothing is running at localhost:5173/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pet Tony" }).querySelector("svg")).toHaveAttribute("aria-label", "Tony, something went wrong");
    fireEvent.click(screen.getByRole("button", { name: "Open in your browser" }));
    expect(api.openExternalUrl).toHaveBeenCalledWith("http://localhost:5173");

    vi.useFakeTimers({ shouldAdvanceTime: true });
    const autoRetryBtn = screen.getByRole("switch", { name: /Keep trying/i });
    fireEvent.click(autoRetryBtn);
    expect(autoRetryBtn).toHaveAttribute("aria-checked", "true");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(api.browserProbeLocal).toHaveBeenCalledWith("http://localhost:5173");

    // When server comes back online, auto-retry clears error and navigates to error.url
    vi.mocked(api.browserProbeLocal).mockResolvedValueOnce(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    await waitFor(() =>
      expect(screen.queryByText(/Nothing is running at/i)).not.toBeInTheDocument()
    );
    expect(api.browserNavigate).toHaveBeenCalledWith("pane-1", tabId, "http://localhost:5173");
    expect(api.browserReload).not.toHaveBeenCalled();
  });

  it("tries a failed page again when its project comes back, instead of showing it blank", async () => {
    const view = <WebpageView workspaceId="ws-1" paneId="pane-back" initialUrl="http://localhost:5173" />;
    const first = render(view);
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    act(() =>
      errHandler!({ pane_id: "pane-back", tab_id: "tab-1", url: "http://localhost:5173", category: "connection_refused", code: "", message: "" })
    );
    expect(api.browserNavigate).not.toHaveBeenCalled();
    first.unmount();

    const second = render(view);
    await waitFor(() => expect(api.browserNavigate).toHaveBeenCalledWith("pane-back", "tab-1", "http://localhost:5173"));
    second.unmount();
    vi.mocked(api.browserNavigate).mockClear();
    vi.mocked(api.browserShow).mockClear();

    // It loaded this time, so the next return leaves it as it is.
    render(view);
    await waitFor(() => expect(api.browserShow).toHaveBeenCalled());
    await act(async () => {});
    expect(api.browserNavigate).not.toHaveBeenCalled();
  });

  it("ignores empty payload.url in browser-navigated and preserves existing tab URL and input value", async () => {
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="https://example.com/start" />);
    await waitFor(() => expect(navHandler).toBeDefined());
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

    act(() => {
      navHandler!({
        pane_id: "pane-1",
        tab_id: tabId,
        url: "",
        loading: true,
        can_go_back: false,
        can_go_forward: false,
        progress: 0.2,
      });
    });

    expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue(
      "https://example.com/start"
    );
    expect(screen.getByRole("tab")).toHaveTextContent("example.com");
    expect(screen.getByRole("button", { name: "Stop loading" })).toBeInTheDocument();
  });

  it("invokes api.browserNavigate with error.url (not browserReload) when clicking Retry on BrowserErrorCard", async () => {
    const user = userEvent.setup();
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await waitFor(() => expect(errHandler).toBeDefined());
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

    act(() => {
      errHandler!({
        pane_id: "pane-1",
        tab_id: tabId,
        url: "http://localhost:5173/app",
        category: "connection_refused",
        code: "ERR_CONNECTION_REFUSED",
        message: "Connection refused",
      });
    });

    const retryBtn = await screen.findByRole("button", { name: "Try again" });
    await user.click(retryBtn);

    expect(api.browserNavigate).toHaveBeenCalledWith(
      "pane-1",
      tabId,
      "http://localhost:5173/app"
    );
    expect(api.browserReload).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue(
      "http://localhost:5173/app"
    );
    await waitFor(() =>
      expect(api.browserShow).toHaveBeenLastCalledWith(
        "pane-1",
        tabId,
        "http://localhost:5173/app",
        expect.any(Object)
      )
    );
  });

  it("queues closeTab browserCloseTab behind an in-flight browserShow promise", async () => {
    const user = userEvent.setup();
    let resolveShow!: () => void;
    vi.mocked(api.browserShow).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveShow = resolve;
        })
    );

    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

    // Close the tab while browserShow is still pending
    await user.click(screen.getByRole("button", { name: /^Close tab /i }));

    expect(api.browserCloseTab).not.toHaveBeenCalled();
    expect(api.browserHide).not.toHaveBeenCalled();

    await act(async () => {
      resolveShow();
    });

    await waitFor(() => expect(api.browserCloseTab).toHaveBeenCalledWith("pane-1", tabId));
    expect(api.browserHide).toHaveBeenCalledWith("pane-1", tabId, false);
  });

  it("defers browserShow until hydration completes so persisted savedPane does not spawn phantom tab-1", async () => {
    let resolveState!: (snapshot: BrowserStateSnapshot) => void;
    vi.mocked(api.browserGetState).mockReturnValueOnce(
      new Promise<BrowserStateSnapshot>((resolve) => {
        resolveState = resolve;
      })
    );

    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);

    // Before hydration settles, browserShow must not spawn phantom "tab-1"
    expect(api.browserShow).not.toHaveBeenCalled();

    await act(async () => {
      resolveState({
        panes: {
          "pane-1": {
            tabs_visible: true,
            active_tab_id: "tab-persisted",
            tabs: [
              {
                id: "tab-persisted",
                url: "https://tauri.app",
                title: "Tauri",
                favicon_url: null,
              },
            ],
          },
        },
        history_by_workspace: {},
      });
    });

    await waitFor(() =>
      expect(api.browserShow).toHaveBeenCalledWith(
        "pane-1",
        "tab-persisted",
        "https://tauri.app",
        { x: 40, y: 80, width: 600, height: 400 }
      )
    );
    expect(api.browserShow).not.toHaveBeenCalledWith(
      "pane-1",
      "tab-1",
      expect.anything(),
      expect.anything()
    );
    expect(api.browserHide).not.toHaveBeenCalledWith("pane-1", "tab-1", expect.anything());
    expect(screen.getByRole("tab")).toHaveTextContent("Tauri");
    expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue("https://tauri.app");
  });

  it("tab slept event forgets the created tab so the next show recreates it", async () => {
    const user = userEvent.setup();
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await waitFor(() => expect(sleptHandler).toBeDefined());
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

    act(() => {
      sleptHandler!({ pane_id: "pane-1", tab_id: tabId });
    });

    // The native webview is gone: navigating must not target the missing webview.
    const urlInput = screen.getByRole("textbox", { name: "Address" });
    await user.clear(urlInput);
    await user.type(urlInput, "https://example.com{Enter}");
    expect(api.browserNavigate).not.toHaveBeenCalled();
  });

  it("asleep tab is dimmed until shown again", async () => {
    const user = userEvent.setup();
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await waitFor(() => expect(newTabHandler).toBeDefined());
    await waitFor(() => expect(sleptHandler).toBeDefined());
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tab1Id = vi.mocked(api.browserShow).mock.calls[0][1];
    act(() => {
      newTabHandler!({ pane_id: "pane-1", source_tab_id: tab1Id, url: "https://example.com" });
    });
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));

    act(() => {
      sleptHandler!({ pane_id: "pane-1", tab_id: tab1Id });
    });
    const asleepTab = await screen.findByRole("tab", { name: /\(asleep\)/ });
    expect(asleepTab).toHaveAttribute("title", expect.stringContaining("(asleep)"));
    expect(asleepTab.parentElement).toHaveAttribute("data-asleep", "true");

    await user.click(asleepTab);
    await waitFor(() => expect(screen.queryByRole("tab", { name: /\(asleep\)/ })).toBeNull());
  });

  it("guards active tab state against stale events for background tabs", async () => {
    render(
      <WebpageView
        workspaceId="ws-1"
        paneId="pane-1"
        initialUrl="http://localhost:5173"
      />
    );
    await waitFor(() => expect(newTabHandler).toBeDefined());
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tab1Id = vi.mocked(api.browserShow).mock.calls[0][1];

    // Create tab 2 via new-tab event (switches active to tab 2)
    act(() => {
      newTabHandler!({
        pane_id: "pane-1",
        source_tab_id: tab1Id,
        url: "https://example.com",
      });
    });
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    const tabs = screen.getAllByRole("tab");
    const tab2Id = vi.mocked(api.browserShow).mock.calls.at(-1)![1];

    // Switch back to tab 1 so tab 2 is now in background
    fireEvent.click(tabs[0]);
    expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue("http://localhost:5173");

    // Stale events arrive for background tab 2
    act(() => {
      navHandler!({
        pane_id: "pane-1",
        tab_id: tab2Id,
        url: "https://example.com/redirected",
        loading: false,
        can_go_back: true,
        can_go_forward: false,
        progress: 1,
      });
      metaHandler!({
        pane_id: "pane-1",
        tab_id: tab2Id,
        title: "Background Title",
        favicon_url: "https://example.com/favicon.ico",
      });
      errHandler!({
        pane_id: "pane-1",
        tab_id: tab2Id,
        url: "https://example.com/redirected",
        category: "offline",
        code: "ERR_INTERNET_DISCONNECTED",
        message: "Offline",
      });
      findHandler!({
        pane_id: "pane-1",
        tab_id: tab2Id,
        active_match: 1,
        total_matches: 9,
      });
    });

    // Background tab pill updated, but active tab URL, meta, and error surface are untouched
    expect(screen.getAllByRole("tab")[1]).toHaveTextContent("Background Title");
    expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue("http://localhost:5173");
    expect(screen.queryByText("You are offline")).not.toBeInTheDocument();
    expect(screen.getAllByRole("tab")[0]).not.toHaveTextContent("Background Title");
  });

  it("opens workspace-scoped history menu on address bar focus/typing with favicons and fallback icons", async () => {
    const user = userEvent.setup();
    vi.mocked(api.browserGetState).mockResolvedValueOnce({
      panes: {},
      history_by_workspace: {
        "ws-1": [
          {
            id: "h-search",
            kind: "search",
            query_or_url: "tauri webview bounds",
            resolved_url: "https://duckduckgo.com/?q=tauri+webview+bounds",
            title: "tauri webview bounds",
            favicon_url: null,
            last_visited_ms: 300,
            visit_count: 1,
          },
          {
            id: "h-url",
            kind: "url",
            query_or_url: "https://vitejs.dev",
            resolved_url: "https://vitejs.dev",
            title: "Vite Docs",
            favicon_url: "https://vitejs.dev/logo.svg",
            last_visited_ms: 200,
            visit_count: 2,
          },
        ],
        "ws-2": [
          {
            id: "h-other-ws",
            kind: "url",
            query_or_url: "https://secret-other-workspace.example",
            resolved_url: "https://secret-other-workspace.example",
            title: "Other Workspace Secret",
            favicon_url: null,
            last_visited_ms: 400,
            visit_count: 1,
          },
        ],
      },
    });

    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));

    const urlInput = screen.getByRole("textbox", { name: "Address" });
    await user.click(urlInput);

    const menu = await screen.findByRole("menu", { name: /history/i });
    expect(menu).toBeInTheDocument();

    // Only ws-1 entries are shown; ws-2 entries must never appear
    expect(menu).toHaveTextContent("tauri webview bounds");
    expect(menu).toHaveTextContent("Vite Docs");
    expect(menu).not.toHaveTextContent("Other Workspace Secret");

    // Favicon <img> renders for Vite Docs and falls back cleanly on error
    const faviconImg = menu.querySelector('img[src="https://vitejs.dev/logo.svg"]');
    expect(faviconImg).not.toBeNull();
    fireEvent.error(faviconImg!);
    expect(menu.querySelector('img[src="https://vitejs.dev/logo.svg"]')).toBeNull();

    // Typing filters the active workspace's entries
    await user.clear(urlInput);
    await user.type(urlInput, "tauri");
    expect(menu).toHaveTextContent("tauri webview bounds");
    expect(menu).not.toHaveTextContent("Vite Docs");

    // Escape closes the menu
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu", { name: /history/i })).not.toBeInTheDocument();
  });

  it("hides native webview while history menu is open, supports ArrowDown+Enter, delete entry, and Clear history", async () => {
    const user = userEvent.setup();
    const initialHistory = [
      {
        id: "h-1",
        kind: "search" as const,
        query_or_url: "react hooks",
        resolved_url: "https://duckduckgo.com/?q=react+hooks",
        title: "react hooks",
        favicon_url: null,
        last_visited_ms: 300,
        visit_count: 1,
      },
      {
        id: "h-2",
        kind: "url" as const,
        query_or_url: "https://tauri.app",
        resolved_url: "https://tauri.app",
        title: "Tauri",
        favicon_url: "https://tauri.app/favicon.ico",
        last_visited_ms: 200,
        visit_count: 3,
      },
    ];
    vi.mocked(api.browserGetState).mockResolvedValueOnce({
      panes: {},
      history_by_workspace: { "ws-1": initialHistory },
    });
    vi.mocked(api.browserDeleteHistoryEntry).mockResolvedValueOnce([initialHistory[1]]);
    vi.mocked(api.browserRecordHistory).mockResolvedValueOnce([initialHistory[1]]);

    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

    vi.mocked(api.browserHide).mockClear();
    const urlInput = screen.getByRole("textbox", { name: "Address" });
    await user.click(urlInput);

    expect(await screen.findByRole("menu", { name: /history/i })).toBeInTheDocument();
    await waitFor(() => expect(api.browserHide).toHaveBeenCalledWith("pane-1", tabId, true));

    // Delete first entry via × button
    await user.click(screen.getByRole("button", { name: /Delete history entry react hooks/i }));
    expect(api.browserDeleteHistoryEntry).toHaveBeenCalledWith("ws-1", "h-1");
    await waitFor(() =>
      expect(screen.getByRole("menu", { name: /history/i })).not.toHaveTextContent("react hooks")
    );
    expect(screen.getByRole("menu", { name: /history/i })).toHaveTextContent("Tauri");

    // ArrowDown highlights remaining entry and Enter navigates + closes menu
    urlInput.focus();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(screen.queryByRole("menu", { name: /history/i })).not.toBeInTheDocument();
    expect(api.browserNavigate).toHaveBeenCalledWith("pane-1", tabId, "https://tauri.app");

    // Re-open via history chevron button and clear workspace history
    await user.click(screen.getByRole("button", { name: /History of this project/i }));
    expect(await screen.findByRole("menu", { name: /history/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear history" }));
    expect(api.browserClearWorkspaceHistory).toHaveBeenCalledWith("ws-1");
    await waitFor(() =>
      expect(screen.getByRole("menu", { name: /history/i })).not.toHaveTextContent("Tauri")
    );
  });

  it("keeps BrowserErrorCard visible and does not re-show webview when trailing browser-navigated (loading: false) arrives after load error", async () => {
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await waitFor(() => expect(errHandler).toBeDefined());
    await waitFor(() => expect(navHandler).toBeDefined());
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

    vi.mocked(api.browserShow).mockClear();
    vi.mocked(api.browserHide).mockClear();

    act(() => {
      errHandler!({
        pane_id: "pane-1",
        tab_id: tabId,
        url: "http://localhost:5173",
        category: "connection_refused",
        code: "ERR_CONNECTION_REFUSED",
        message: "Connection refused",
      });
      navHandler!({
        pane_id: "pane-1",
        tab_id: tabId,
        url: "http://localhost:5173/",
        loading: false,
        can_go_back: false,
        can_go_forward: false,
        progress: 1,
      });
    });

    await waitFor(() => expect(api.browserHide).toHaveBeenCalledWith("pane-1", tabId, false));
    expect(screen.getByText(/Nothing is running at localhost:5173/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(api.browserShow).not.toHaveBeenCalled();
    expect(api.browserRecordHistory).not.toHaveBeenCalled();
  });

  it("updates history metadata on browser-tab-meta, records in-page link visits, and preserves stored title on history selection", async () => {
    const user = userEvent.setup();
    vi.mocked(api.browserGetState).mockResolvedValueOnce({
      panes: {},
      history_by_workspace: {
        "ws-1": [
          {
            id: "h-vite",
            kind: "url",
            query_or_url: "https://vitejs.dev",
            resolved_url: "https://vitejs.dev/",
            title: "vitejs.dev",
            favicon_url: null,
            last_visited_ms: 200,
            visit_count: 1,
          },
        ],
      },
    });

    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="https://vitejs.dev/" />);
    await waitFor(() => expect(navHandler).toBeDefined());
    await waitFor(() => expect(metaHandler).toBeDefined());
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
    const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

    // Live title & favicon arrive -> updates browser history meta and menu display
    act(() => {
      metaHandler!({
        pane_id: "pane-1",
        tab_id: tabId,
        title: "Vite Docs",
        favicon_url: "https://vitejs.dev/logo.svg",
      });
    });

    expect(api.browserUpdateHistoryMeta).toHaveBeenCalledWith(
      "ws-1",
      "https://vitejs.dev/",
      "Vite Docs",
      "https://vitejs.dev/logo.svg"
    );

    // In-page link navigation commits a new URL -> records URL visit
    act(() => {
      navHandler!({
        pane_id: "pane-1",
        tab_id: tabId,
        url: "https://vitejs.dev/guide/",
        loading: true,
        can_go_back: true,
        can_go_forward: false,
        progress: 0.25,
      });
    });
    act(() => {
      metaHandler!({
        pane_id: "pane-1",
        tab_id: tabId,
        title: "Getting Started | Vite",
        favicon_url: "https://vitejs.dev/logo.svg",
      });
    });
    act(() => {
      navHandler!({
        pane_id: "pane-1",
        tab_id: tabId,
        url: "https://vitejs.dev/guide/",
        loading: false,
        can_go_back: true,
        can_go_forward: false,
        progress: 1,
      });
    });

    expect(api.browserRecordHistory).toHaveBeenCalledWith(
      "ws-1",
      "url",
      "https://vitejs.dev/guide/",
      "https://vitejs.dev/guide/",
      "Getting Started | Vite",
      "https://vitejs.dev/logo.svg"
    );

    // Open history menu: "Vite Docs" and its favicon are visible; clicking it does not clobber "Vite Docs"
    vi.mocked(api.browserRecordHistory).mockClear();
    await user.click(screen.getByRole("button", { name: /History of this project/i }));
    const menu = await screen.findByRole("menu", { name: /history/i });
    expect(menu).toHaveTextContent("Vite Docs");
    expect(menu.querySelector('img[src="https://vitejs.dev/logo.svg"]')).not.toBeNull();

    await user.click(screen.getByRole("menuitem", { name: /Vite Docs/i }));
    expect(api.browserRecordHistory).toHaveBeenCalledWith(
      "ws-1",
      "url",
      "https://vitejs.dev",
      "https://vitejs.dev/",
      "Vite Docs",
      "https://vitejs.dev/logo.svg"
    );
    expect(screen.getByRole("tab")).toHaveTextContent("Vite Docs");
  });

  it("closes BrowserHistoryMenu when Tabbing past all controls inside addressBoxRef", async () => {
    const user = userEvent.setup();
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));

    const urlInput = screen.getByRole("textbox", { name: "Address" });
    await user.click(urlInput);
    expect(await screen.findByRole("menu", { name: /history/i })).toBeInTheDocument();

    // First Tab moves to "Copy address", inside addressBoxRef -> stays open
    await user.tab();
    expect(screen.getByRole("button", { name: "Copy address" })).toHaveFocus();
    expect(screen.getByRole("menu", { name: /history/i })).toBeInTheDocument();

    // Second Tab moves to "History of this project", inside addressBoxRef -> stays open
    await user.tab();
    expect(screen.getByRole("button", { name: /History of this project/i })).toHaveFocus();
    expect(screen.getByRole("menu", { name: /history/i })).toBeInTheDocument();

    // Third Tab leaves addressBoxRef (moves to the page tools) -> menu closes
    await user.tab();
    expect(screen.getByRole("button", { name: "Page tools" })).toHaveFocus();
    expect(screen.queryByRole("menu", { name: /history/i })).not.toBeInTheDocument();
  });

  it("hides native browser and displays Adjusting layout placeholder when data-layout-interacting is active", async () => {
    const wrapper = document.createElement("div");
    wrapper.setAttribute("data-layout-interacting", "true");
    document.body.appendChild(wrapper);
    try {
      render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
      await waitFor(() => expect(screen.getByText("Adjusting layout...")).toBeInTheDocument());
      expect(api.browserShow).not.toHaveBeenCalled();
    } finally {
      wrapper.remove();
    }
  });

  it("where layers can be swapped, a covered page stays, below the interface", async () => {
    layers.swap = true;
    const frame = Object.assign(document.createElement("div"), { className: "frame" });
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.append(frame);
    try {
      const view = render(<WebpageView workspaceId="ws-1" paneId="pane-swap" initialUrl="http://localhost:5173" />);
      await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
      expect(api.browserCover).not.toHaveBeenCalled();
      // Nothing is cut out for a page that has drawn nothing yet; a Pane of its own, so none has.
      expect(frame.style.clipPath).toBe("");
      const tabId = vi.mocked(api.browserShow).mock.calls[0][1];
      act(() =>
        navHandler!({
          pane_id: "pane-swap",
          tab_id: tabId,
          url: "http://localhost:5173/",
          loading: false,
          can_go_back: false,
          can_go_forward: false,
          progress: 1,
        })
      );
      expect(frame.style.clipPath).not.toBe("");
      document.body.append(menu);
      await waitFor(() => expect(api.browserCover).toHaveBeenLastCalledWith(true));
      menu.remove();
      await waitFor(() => expect(api.browserCover).toHaveBeenLastCalledWith(false));
      expect(api.browserHide).not.toHaveBeenCalled();
      expect(frame.style.clipPath).not.toBe("");
      // A closed tab has drawn nothing, should its id be used again.
      fireEvent.click(screen.getByRole("button", { name: /^Close tab /i }));
      view.unmount();
      placePage("pane-swap", { x: 0, y: 0, width: 9, height: 9 }, tabId);
      expect(frame.style.clipPath).toBe("");
      placePage("pane-swap", null);
    } finally {
      layers.swap = false;
      frame.remove();
      menu.remove();
    }
  });

  it("clears the address bar when clicking Clear URL while editing", async () => {
    const user = userEvent.setup();
    render(<WebpageView workspaceId="ws-1" paneId="pane-1" initialUrl="http://localhost:5173" />);
    await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));

    const urlInput = screen.getByRole("textbox", { name: "Address" });
    await user.click(urlInput);
    const clearBtn = await screen.findByRole("button", { name: "Clear address" });
    await user.click(clearBtn);
    expect(urlInput).toHaveValue("");
  });

  describe("keyboard", () => {
    const view = (url: string, focused: boolean, seq: number) => (
      <WebpageView
        workspaceId="ws-1"
        paneId="pane-1"
        initialUrl={url}
        focused={focused}
        focusRequestSeq={seq}
      />
    );
    const tabId = () => vi.mocked(api.browserShow).mock.lastCall![1];
    const address = () => screen.getByRole("textbox", { name: "Address" });

    it("goes to the page once it is showing, on each request", async () => {
      const { rerender } = render(view("https://example.com", true, 1));
      await waitFor(() => expect(api.browserFocus).toHaveBeenCalledWith("pane-1", tabId()));
      expect(vi.mocked(api.browserShow).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(api.browserFocus).mock.invocationCallOrder[0]
      );
      rerender(view("https://example.com", true, 2));
      await waitFor(() => expect(api.browserFocus).toHaveBeenCalledTimes(2));
      expect(address()).not.toHaveFocus();
    });

    it("ignores requests made for another Pane", async () => {
      const { rerender } = render(view("https://example.com", false, 1));
      await waitFor(() => expect(api.browserShow).toHaveBeenCalled());
      rerender(view("https://example.com", true, 1));
      await act(async () => {});
      expect(api.browserFocus).not.toHaveBeenCalled();
    });

    it("goes to the address bar on a failed tab", async () => {
      const { rerender } = render(view("https://example.com", true, 0));
      await waitFor(() => expect(api.browserShow).toHaveBeenCalled());
      act(() =>
        errHandler?.({
          pane_id: "pane-1",
          tab_id: tabId(),
          url: "https://example.com",
          category: "connection_refused",
          code: "test",
          message: "failed",
        } as BrowserLoadErrorPayload)
      );
      expect(address()).not.toHaveFocus();
      rerender(view("https://example.com", true, 1));
      await waitFor(() => expect(address()).toHaveFocus());
      expect(api.browserFocus).not.toHaveBeenCalled();
    });

    it("goes to the address bar on an empty tab", async () => {
      vi.mocked(api.browserGetState).mockResolvedValue({
        panes: {
          "pane-1": {
            tabs_visible: true,
            active_tab_id: "blank",
            tabs: [{ id: "blank", title: "New Tab", url: null, favicon_url: null }],
          },
        },
        history_by_workspace: {},
      } as unknown as BrowserStateSnapshot);
      render(view("https://example.com", true, 1));
      await waitFor(() => expect(address()).toHaveFocus());
      expect(api.browserFocus).not.toHaveBeenCalled();
    });

    it("returns to the Cockpit when the focused page sleeps or closes", async () => {
      const user = userEvent.setup();
      render(view("https://example.com", true, 1));
      await waitFor(() => expect(api.browserFocus).toHaveBeenCalled());
      act(() => sleptHandler?.({ pane_id: "pane-1", tab_id: "other" }));
      expect(api.focusCockpit).not.toHaveBeenCalled();
      act(() => sleptHandler?.({ pane_id: "pane-1", tab_id: tabId() }));
      expect(api.focusCockpit).toHaveBeenCalledTimes(1);
      await user.click(screen.getAllByRole("button", { name: /close tab/i })[0]);
      await waitFor(() => expect(api.focusCockpit).toHaveBeenCalledTimes(2));
      expect(address()).toHaveFocus();
    });
  });
});
