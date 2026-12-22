# Tony The Cat

A Wave-inspired developer **Cockpit** named **Tony The Cat**, built with Tauri, React, and Rust for Linux (CachyOS / KDE Plasma / Wayland).

## Language

**Tony The Cat**:
The user-facing **Cockpit** application and launcher identity.
_Avoid_: kpm, kitty-pro-max

**Cockpit**:
The full managed desktop application, its surrounding UI chrome, and its Rust state/PTY backend.
_Avoid_: app, shell, dashboard

**Workspace**:
A named project context in the vertical rail, owning a root directory and a set of **Panes**.
_Avoid_: tab, project tab
_On screen_: **project**. Code, files and docs keep Workspace.

**Pane**:
Any content slot inside a **Workspace**, such as a terminal, AI CLI, webpage preview, file explorer, text editor, or system view.
_Avoid_: terminal, window, widget, surface
_On screen_: **session**. Code, files and docs keep Pane.

**Keyboard owner**:
Who receives the keys: the focused **Pane**, or the **Cockpit** after a click outside the **Panes**.
_Avoid_: defocus, active element

**Resource**:
Anything that holds meaningful memory on behalf of the user, such as an agent or shell process tree, a browser tab webview, an editor buffer, or a telemetry poller.
_Avoid_: process, object

**Awake / Frozen / Asleep**:
The lifecycle states of a **Resource**: running normally; kept in memory but paused (browser tabs only); torn down with enough saved to wake it.
_Avoid_: suspended, hibernated, idle (for the states)

**Loss class**:
What sleeping a **Resource** would cost the user (Free, Cheap, Resumable, Never-auto); it sets how eagerly the Resource may sleep.
_Avoid_: priority, importance

**Adapter**:
A swappable backend behind a capability seam, such as GPU telemetry, Docker status, editor, browser, or external launcher.
_Avoid_: plugin, driver, integration
