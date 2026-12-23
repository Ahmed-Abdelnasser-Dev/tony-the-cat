//! Keeps the main window on Tony: a link in a previewed document must never replace the app.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager as _, Runtime, Url};

/// True for the page Tony himself runs on. `dev` is the address of the development server.
#[must_use]
pub fn is_app_page(url: &Url, dev: Option<&Url>) -> bool {
    let bundled = match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        // Windows serves the bundled app like this.
        "http" | "https" => url.host_str() == Some("tauri.localhost"),
        _ => false,
    };
    let own = bundled || dev.is_some_and(|dev| dev.origin() == url.origin());
    own && matches!(url.path(), "" | "/" | "/index.html")
}

/// The web pages in browser Panes are other webviews and go where they like.
pub fn guard<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("navigation-guard")
        .on_navigation(|webview, url| {
            let dev = if tauri::is_dev() { webview.config().build.dev_url.clone() } else { None };
            webview.label() != "main" || is_app_page(url, dev.as_ref())
        })
        .build()
}
