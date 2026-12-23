import { useMemo, type MouseEvent, type Ref } from "react";
import DOMPurify from "dompurify";
import { tell } from "../../lib/news";
import { resolveLink } from "../../lib/paths";
import { api } from "../../types";

/**
 * Keeps scripts and styles out, and every image that is not inside the file waits in `data-doc-src`
 * for the viewer to load it. Nothing else may load by itself.
 */
function sanitize(html: string): string {
  const body = DOMPurify.sanitize(html, {
    // No SVG or MathML: they have their own ways to load from the web.
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "form", "video", "audio", "source", "track"],
    // Tony's own classes would let a document cover the app.
    FORBID_ATTR: ["style", "class", "srcset", "poster", "background"],
    SANITIZE_NAMED_PROPS: true,
    // The parts of a detached document: nothing in them loads while they are changed.
    RETURN_DOM: true,
  }) as HTMLElement;
  for (const el of body.querySelectorAll("[src], [data-doc-src]")) {
    const src = el.getAttribute("src") ?? el.getAttribute("data-doc-src") ?? "";
    el.removeAttribute("src");
    el.removeAttribute("data-doc-src");
    if (el.tagName !== "IMG" || !src) continue;
    el.setAttribute(/^data:/i.test(src) ? "src" : "data-doc-src", src);
  }
  return body.innerHTML;
}

/** HTML from a file on disk: it cannot run scripts, change how Tony looks, or take over his window. */
export function SafeDocument({
  html,
  filePath,
  onOpenFile,
  ref,
}: {
  html: string;
  filePath: string;
  onOpenFile?: (path: string) => void;
  ref?: Ref<HTMLElement>;
}) {
  // The same object while the file is the same: React would otherwise write the HTML again on every
  // render and drop the images already loaded.
  const inner = useMemo(() => ({ __html: sanitize(html) }), [html]);

  const onLink = (e: MouseEvent<HTMLElement>) => {
    const link = (e.target as Element).closest("a, area");
    if (!link) return;
    e.preventDefault();
    const href = link.getAttribute("href") ?? "";
    if (/^(https?:)?\/\//i.test(href)) {
      const url = href.startsWith("//") ? `https:${href}` : href;
      void api.openExternalUrl(url).catch((err) => tell("bad", String(err)));
    } else if (href.startsWith("#")) {
      let name = href.slice(1);
      try {
        name = decodeURIComponent(name);
      } catch {
        // A lone "%" is part of the name.
      }
      const id = CSS.escape(`user-content-${name}`);
      const target = e.currentTarget.querySelector(`[id="${id}"], a[name="${id}"]`);
      // Not `scrollIntoView`: that also scrolls the app's boxes that hide what does not fit.
      const area = e.currentTarget.closest(".viewer-scroll");
      if (target && area) area.scrollTop += target.getBoundingClientRect().top - area.getBoundingClientRect().top;
    } else if (/^[a-z][a-z\d+.-]*:/i.test(href)) {
      tell("bad", "Tony cannot open this kind of link");
    } else if (href) {
      onOpenFile?.(resolveLink(filePath, href));
    }
  };

  return (
    <article
      ref={ref}
      className="viewer-prose"
      onClick={onLink}
      onAuxClick={onLink}
      dangerouslySetInnerHTML={inner}
    />
  );
}
