(() => {
  const postMsg = (obj) => {
    const payload = JSON.stringify(obj);
    try {
      if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === "function") {
        window.chrome.webview.postMessage(payload);
      } else if (
        window.webkit &&
        window.webkit.messageHandlers &&
        window.webkit.messageHandlers.tonyBrowser &&
        typeof window.webkit.messageHandlers.tonyBrowser.postMessage === "function"
      ) {
        window.webkit.messageHandlers.tonyBrowser.postMessage(payload);
      }
    } catch (_) {}
  };

  if (window.top !== window.self) return;

  // Tony asks this before it puts a hidden tab to sleep. Only the yes or no leaves the page.
  // When it is not clear, the answer is yes.
  const NOT_TEXT = /^(button|checkbox|color|image|radio|range|reset|submit)$/;
  const typedIn = new Set();
  const enteredFrames = new Set();
  // Code editors take the text out of a hidden field and empty it, so its value says nothing.
  const codeFields = new Set();
  const isCodeField = (el) =>
    !!el.closest(".CodeMirror, .monaco-editor, .ace_editor") ||
    (el instanceof HTMLTextAreaElement && getComputedStyle(el).opacity === "0");
  const holds = (el) => {
    if (!el.isConnected) return false;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value !== "";
    if (el.isContentEditable || el.hasAttribute("contenteditable")) return el.textContent.trim() !== "";
    return true; // something inside a closed shadow root
  };
  const noteTyping = (e) => {
    const el = e.composedPath()[0];
    if (!(el instanceof Element) || el instanceof HTMLSelectElement) return;
    if (el instanceof HTMLInputElement && NOT_TEXT.test(el.type)) return;
    for (const seen of [typedIn, codeFields]) {
      if (seen.size > 200) seen.forEach((old) => old.isConnected || seen.delete(old));
    }
    (isCodeField(el) ? codeFields : typedIn).add(el);
  };
  window.addEventListener("input", noteTyping, true);
  // Some editors cancel the browser's typing and draw the text themselves: then no "input" comes.
  window.addEventListener("beforeinput", noteTyping, true);
  // What happens inside an embedded page cannot be seen, only that the keyboard went there.
  const noteFrame = () => {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    if (el instanceof HTMLIFrameElement) enteredFrames.add(el);
  };
  window.addEventListener("blur", noteFrame, true);
  Object.defineProperty(window, "__tonyHoldsText", {
    value: () => {
      noteFrame();
      return (
        [...typedIn].some(holds) ||
        [...codeFields, ...enteredFrames].some((el) => el.isConnected)
      );
    },
  });

  let lastHref = null;
  const send = (href) => {
    if (!href || href === lastHref || href.length > 16384) return;
    if (!/^(https?:|data:image\/)/i.test(href)) return;
    lastHref = href;
    postMsg({ type: "favicon", href });
  };
  const readFavicon = () => {
    try {
      const icon = document.querySelector(
        'link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]'
      );
      if (icon && icon.href) {
        send(icon.href);
        return;
      }
      if (location.protocol === "http:" || location.protocol === "https:") {
        send(location.origin + "/favicon.ico");
      }
    } catch (_) {}
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", readFavicon, { once: true });
  } else {
    readFavicon();
  }
  const observeHead = () => {
    const target = document.head || document.documentElement;
    if (!target || typeof MutationObserver !== "function") return;
    const observer = new MutationObserver(() => readFavicon());
    observer.observe(target, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["href", "rel"],
    });
  };
  if (document.head) {
    observeHead();
  } else {
    document.addEventListener("DOMContentLoaded", observeHead, { once: true });
  }
  window.addEventListener("load", readFavicon, { once: true });
})();
