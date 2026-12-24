import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { occurrences } from "./pdfFind";

export interface Match {
  page: number;
  /** Which of the page's matches, counted from 0. */
  nth: number;
}

/** The text of every page. What is read is kept; a page that cannot be read is empty. */
async function readPages(doc: PDFDocumentProxy, kept: Map<number, string>): Promise<string[]> {
  const pages: string[] = [];
  for (let number = 1; number <= doc.numPages; number++) {
    let text = kept.get(number);
    if (text === undefined) {
      try {
        const content = await (await doc.getPage(number)).getTextContent();
        // As the text layer has it: the items in a row, and a break where a line ends.
        text = content.items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join("");
        kept.set(number, text);
      } catch {
        text = "";
      }
    }
    pages.push(text);
  }
  return pages;
}

/** The matches of `query` in the document; `show` is called for the one to look at. */
export function usePdfFind(
  doc: PDFDocumentProxy | null,
  query: string,
  currentPage: number,
  show: (match: Match) => void
) {
  const [result, setResult] = useState<{ matches: Match[]; at: number } | null>(null);
  const text = useRef<{
    doc: PDFDocumentProxy;
    kept: Map<number, string>;
    read: Promise<string[]> | null;
  } | null>(null);
  const latest = useRef({ currentPage, show });
  latest.current = { currentPage, show };
  /** The search already gone to: the same one in a document read again does not move the view. */
  const shownQuery = useRef("");

  useEffect(() => {
    setResult(null);
    if (!query) shownQuery.current = "";
    if (!doc || !query) return;
    let cancelled = false;
    if (text.current?.doc !== doc) text.current = { doc, kept: new Map(), read: null };
    const cache = text.current;
    cache.read ??= readPages(doc, cache.kept);
    void cache.read.then((pages) => {
      // A page that could not be read is tried again at the next search.
      if (cache.kept.size < doc.numPages) cache.read = null;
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
