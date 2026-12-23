import { useMemo, type MouseEvent } from "react";
import DOMPurify from "dompurify";
import { tell } from "../../lib/news";
import { resolveLink } from "../../lib/paths";
import { api } from "../../types";

/** HTML from a file on disk: it cannot run scripts, change how Tony looks, or take over his window. */
export function SafeDocument({
  html,
  filePath,
  onOpenFile,
}: {
  html: string;
  filePath: string;
  onOpenFile?: (path: string) => void;
}) {
  const safe = useMemo(
    () =>
      DOMPurify.sanitize(html, {
        FORBID_TAGS: ["style", "form"],
        // Tony's own classes would let a document cover the app.
        FORBID_ATTR: ["style", "class"],
        SANITIZE_NAMED_PROPS: true,
      }),
    [html]
  );

  const onLink = (e: MouseEvent<HTMLElement>) => {
    const link = (e.target as Element).closest("a, area");
    if (!link) return;
    e.preventDefault();
    const href = link.getAttribute("href") ?? link.getAttribute("xlink:href") ?? "";
    if (/^(https?:)?\/\//i.test(href)) {
      const url = href.startsWith("//") ? `https:${href}` : href;
      void api.openExternalUrl(url).catch((err) => tell("bad", String(err)));
    } else if (href.startsWith("#")) {
      const id = `user-content-${href.slice(1)}`;
      e.currentTarget.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView();
    } else if (/^[a-z][a-z\d+.-]*:/i.test(href)) {
      tell("bad", "Tony cannot open this kind of link");
    } else if (href) {
      onOpenFile?.(resolveLink(filePath, href));
    }
  };

  return (
    <article
      className="viewer-prose"
      onClick={onLink}
      onAuxClick={onLink}
      dangerouslySetInnerHTML={{ __html: safe }}
    />
  );
}
