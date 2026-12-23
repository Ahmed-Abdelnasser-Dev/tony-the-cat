import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { occurrences } from "./pdfFind";

export interface Match {
  page: number;
  /** Which of the page's matches, counted from 0. */
  nth: number;
}

/** The text of every page. A page that cannot be read is empty, and `complete` is false. */
async function readPages(doc: PDFDocumentProxy): Promise<{ pages: string[]; complete: boolean }> {
  const pages: string[] = [];
  let complete = true;
  for (let number = 1; number <= doc.numPages; number++) {
    try {
      const content = await (await doc.getPage(number)).getTextContent();
      // As the text layer has it: the items in a row, and a break where a line ends.
      pages.push(content.items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join(""));
    } catch {
      pages.push("");
      complete = false;
    }
  }
  return { pages, complete };
}

/** The matches of `query` in the document; `show` is called for the one to look at. */
export function usePdfFind(
  doc: PDFDocumentProxy | null,
  query: string,
  currentPage: number,
  show: (match: Match) => void
) {
  const [result, setResult] = useState<{ matches: Match[]; at: number } | null>(null);
  const text = useRef<{ doc: PDFDocumentProxy; read: ReturnType<typeof readPages> } | null>(null);
  const latest = useRef({ currentPage, show });
  latest.current = { currentPage, show };
  /** The search already gone to: the same one in a document read again does not move the view. */
  const shownQuery = useRef("");

  useEffect(() => {
    setResult(null);
    if (!query) shownQuery.current = "";
    if (!doc || !query) return;
    let cancelled = false;
    if (text.current?.doc !== doc) text.current = { doc, read: readPages(doc) };
    void text.current.read.then(({ pages, complete }) => {
      // Read again at the next search, when the page may be readable.
      if (!complete) text.current = null;
      if (cancelled) return;
      const matches = pages.flatMap((page, i) =>
        occurrences(page, query).map((_, nth) => ({ page: i + 1, nth }))
      );
      // The first one from the page being read, or else the first of all.
      const at = Math.max(0, matches.findIndex((m) => m.page >= latest.current.currentPage));
      if (matches[at] && shownQuery.current !== query) latest.current.show(matches[at]);
      shownQuery.current = query;
      setResult({ matches, at });
    });
    return () => {
      cancelled = true;
    };
  }, [doc, query]);

  const step = (by: 1 | -1) => {
    if (!result?.matches.length) return;
    const at = (result.at + by + result.matches.length) % result.matches.length;
    show(result.matches[at]);
    setResult({ ...result, at });
  };

  // A new object after every step, even to the same match, so that it is scrolled to again.
  const current = useMemo(() => {
    const match = result?.matches[result.at];
    return match ? { ...match } : null;
  }, [result]);
  const status = !query
    ? ""
    : !result
      ? "Searching..."
      : current
        ? `${result.at + 1} of ${result.matches.length}`
        : "No results";

  return { current, status, step };
}
