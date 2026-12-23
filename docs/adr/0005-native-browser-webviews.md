# 0005. Native Browser Webviews for Webpage Panes

Status: accepted

The Webpage **Pane** shows a real native child webview (WebView2 on Windows, WebKitGTK on Linux) per **Pane**, added to the main window with Tauri's multiwebview API (`Window::add_child`, `tauri` feature `unstable`). The React `WebpageView` renders the toolbar and an empty placeholder box. Each animation frame it measures the box and tells Rust (`browser.rs`) where to place, show or hide the native webview.

This replaces the previous `<iframe>` routed through a local `curl` proxy (`web_proxy.rs`). That design could not work properly: it had no WebSocket upgrades (dev-server HMR), one shared `127.0.0.1` origin for every site (cross-site rules broke JS requests and root-relative asset paths), buffered responses, and stripped secure cookies, and login pages refuse to run in frames.

## Consequences

- Any http(s) site loads as in a normal browser, including localhost dev servers with HMR, cookies and logins.
- Native webviews draw above HTML. While an `[aria-modal="true"]` dialog, a `[role="menu"]` or a `[data-cockpit-overlay="true"]` element is in the DOM, Linux raises the main webview above the browser webviews and cuts holes where the pages show; elsewhere the pages are hidden (`lib/pageLayer.ts`). New overlays must use one of these to stay visible over a Webpage Pane. While the interface is raised a page gets no mouse or wheel, so nothing may stay over pages unasked.
- On Linux, Tauri packs child webviews into the window's vertical `GtkBox`, which stacks them. `browser.rs` moves the main webview and every browser webview into a `GtkOverlay` and positions children with `get_child_position` (avoiding `set_size_request` minimum-size locks and RTL margin flipping).
- Browser webviews get no IPC: the `default` capability is scoped to the `main` webview label.
- `target=_blank` and `window.open` emit `browser-new-tab-requested` to `main` so the **Pane** opens a new tab in the same **Pane** (keyed by `(pane_id, tab_id)`) instead of opening native popups.
- A focused browser webview gets the keys before the Cockpit does. `browser_keys.rs` holds the current shortcuts, and native handlers (`AcceleratorKeyPressed` on Windows, `key-press-event` on Linux) catch them before the page sees them, send `browser-shortcut` to `main`, then move the keyboard to the main webview. Every other key stays with the page.
- GTK's own Ctrl+Tab binding (`move-focus`) is turned off for the window. It moved the keyboard to a visible page while the main UI was handling the same key.
- A browser webview lives as long as its Pane: it is hidden when the Pane unmounts (Workspace switch) and closed when the Pane or Workspace is removed. (Superseded by ADR 0006: hidden tabs are frozen and later put to sleep by the memory policy.)
