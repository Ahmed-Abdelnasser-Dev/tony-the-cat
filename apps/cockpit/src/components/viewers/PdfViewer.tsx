import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { getDocument, GlobalWorkerOptions, PasswordResponses, type PDFDocumentProxy } from "pdfjs-dist";
import { readingAgain } from "../../lib/fileWatch";
import { recallView, rememberView } from "../../lib/mediaPositions";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { Button, Field, IconButton } from "../ui";
import { PdfPage, type PageSize } from "./PdfPage";
import { pageKeys, ScrollArea } from "./ScrollArea";
import { UnsupportedFileView } from "./UnsupportedFileView";
import { usePdfFind, type Match } from "./usePdfFind";

GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

/** Files pdf.js asks for by name, copied into the app by `vite.config.ts`. */
const assets = (dir: string) => new URL(`pdfjs/${dir}/`, document.baseURI).href;

/** CSS pixels in a PDF point, so that 100% is the size on paper. */
const PX_PER_POINT = 96 / 72;
const GAP = 12;
const EDGE = 16;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.25;
const clampZoom = (zoom: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));

/** Where a Pane was in a PDF. */
interface Place {
  page: number;
  zoom: "fit" | number;
  /** The page at the top and how far into it. */
  anchor: { number: number; part: number };
}

export default function PdfViewer({
  paneId,
  filePath,
  version = 0,
  onRead,
}: {
  /** The Pane whose page and zoom are remembered. */
  paneId?: string;
  filePath: string;
  version?: number;
  /** Told once this version is shown, or cannot be. */
  onRead?: (version: number) => void;
}) {
  const [was] = useState(() => recallView<Place>(paneId, filePath));
  const [opened, setOpened] = useState<{ doc: PDFDocumentProxy; task: ReturnType<typeof getDocument> } | null>(null);
  const doc = opened?.doc ?? null;
  /** The password that opened it, for when it is read again. */
  const knownPassword = useRef<string | null>(null);
  /** The size of page 1, taken for every page not seen yet. */
  const [first, setFirst] = useState<PageSize>({ width: 0, height: 0 });
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState<{ wrong: boolean; give: (value: string) => void } | null>(null);
  const [zoom, setZoom] = useState<"fit" | number>(was?.zoom ?? "fit");
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(was?.page ?? 1);
  /** What is being typed in the page field. */
  const [typed, setTyped] = useState<string | null>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [, setSized] = useState(0);
  const areaRef = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const sizes = useRef(new Map<number, PageSize>());
  /** The page at the top and how far into it the view is, which zooming keeps. */
  const anchor = useRef(was?.anchor ?? { number: 1, part: 0 });
  /** Where "go to page" went: there the page stays, though an earlier one may be in view too. */
  const jumped = useRef<number | null>(null);
  const reveal = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let task: ReturnType<typeof getDocument> | null = null;
    /** Whether the document is on screen, which then owns it. */
    let shown = false;

    const open = async () => {
      const data = await api.readBinaryFile(filePath);
      if (cancelled) return null;
      // A document from a try before this one, which failed.
      void task?.destroy();
      task = getDocument({
        data,
        cMapUrl: assets("cmaps"),
        cMapPacked: true,
        standardFontDataUrl: assets("standard_fonts"),
        wasmUrl: assets("wasm"),
      });
      task.onPassword = (give: (value: string) => void, reason: number) => {
        if (reason === PasswordResponses.NEED_PASSWORD && knownPassword.current !== null) {
          give(knownPassword.current);
          return;
        }
        setPassword({
          wrong: reason === PasswordResponses.INCORRECT_PASSWORD,
          give: (value) => {
            knownPassword.current = value;
            give(value);
          },
        });
      };
      const next = await task.promise;
      const size = (await next.getPage(1)).getViewport({ scale: 1 });
      return { next, size };
    };
    readingAgain(version > 0, open)
      .then((read) => {
        if (cancelled || !read) return;
        const { next, size } = read;
        shown = true;
        // It may have fewer pages than before.
        for (const number of sizes.current.keys()) if (number > next.numPages) sizes.current.delete(number);
        if (anchor.current.number > next.numPages) anchor.current = { number: next.numPages, part: 0 };
        setPage((p) => Math.min(p, next.numPages));
        setPassword(null);
        setError(null);
        setFirst({ width: size.width, height: size.height });
        setOpened({ doc: next, task: task! });
        onRead?.(version);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(String(e));
        onRead?.(version);
      });

    return () => {
      cancelled = true;
      // Also stops the worker and frees what it read.
      if (task && !shown) void task.destroy();
    };
  }, [filePath, version]);

  // The one on screen stays until the next one is ready.
  useEffect(() => {
    if (opened) return () => void opened.task.destroy();
  }, [opened]);

  useEffect(() => {
    const area = areaRef.current;
    if (!area || !doc) return;
    let timer = 0;
    const measure = () => {
      // A hidden Pane has no width; it keeps the last one.
      if (area.clientWidth > 0) setWidth(area.clientWidth - 2 * EDGE);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // Not on every frame of a resize: each new width draws the pages again.
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 100);
    });
    observer.observe(area);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [doc]);

  const numPages = doc?.numPages ?? 0;
  const shownZoom =
    zoom !== "fit" ? zoom : width > 0 && first.width > 0 ? clampZoom(width / (first.width * PX_PER_POINT)) : 1;
  const scale = shownZoom * PX_PER_POINT;
  const sizeOf = (number: number) => sizes.current.get(number) ?? first;
  const heightOf = (number: number) => Math.floor(sizeOf(number).height * scale);
  // Pages sit in the middle of the pane; only those wider than it make the column wider.
  const columnWidth = Math.max(
    width,
    ...Array.from(sizes.current.values(), (s) => Math.floor(s.width * scale))
  );

  const virtualizer = useVirtualizer({
    count: numPages,
    getScrollElement: () => areaRef.current,
    estimateSize: (i) => heightOf(i + 1),
    // A new scale makes new keys, so no height measured at the old one is kept.
    getItemKey: (i) => `${scale}:${i}`,
    gap: GAP,
    paddingStart: EDGE,
    paddingEnd: EDGE,
    overscan: 1,
  });

  /** How far down the column the page starts. */
  const offsetOf = (number: number) => {
    let top = EDGE;
    for (let n = 1; n < number; n++) top += heightOf(n) + GAP;
    return top;
  };

  const goTo = (number: number) => {
    const area = areaRef.current;
    if (!area || !numPages || !Number.isFinite(number)) return;
    const to = Math.max(1, Math.min(numPages, Math.round(number)));
    area.scrollTop = offsetOf(to) - EDGE;
    jumped.current = area.scrollTop;
    anchor.current = { number: to, part: 0 };
    setPage(to);
  };

  const onScroll = () => {
    const area = areaRef.current!;
    const top = area.scrollTop;
    if (jumped.current !== null && Math.abs(top - jumped.current) <= 1) return;
    jumped.current = null;
    let number = 1;
    let start = EDGE;
    while (number < numPages && start + heightOf(number) + GAP - EDGE <= top) {
      start += heightOf(number) + GAP;
      number += 1;
    }
    anchor.current = { number, part: (top - (start - EDGE)) / (heightOf(number) + GAP) };
    save();
    // The page to read is the next one once only a strip of this one is left.
    const strip = Math.min(area.clientHeight / 3, 200);
    const atEnd = top > 0 && top + area.clientHeight >= area.scrollHeight - 1 && area.scrollHeight > 0;
    setPage(atEnd ? numPages : start + heightOf(number) > top + strip ? number : Math.min(numPages, number + 1));
  };

  // A column just put on screen starts where the Pane was.
  const placedRef = useRef(false);
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (error) placedRef.current = false;
    if (placedRef.current || !area || !doc || width <= 0 || password) return;
    placedRef.current = true;
    const { number, part } = anchor.current;
    if (number === 1 && part === 0) return;
    area.scrollTop = offsetOf(number) - EDGE + part * (heightOf(number) + GAP);
    jumped.current = area.scrollTop;
  });

  const save = () => rememberView<Place>(paneId, filePath, { page, zoom, anchor: anchor.current });
  useEffect(save, [paneId, filePath, page, zoom]);

  const lastScale = useRef(scale);
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (lastScale.current === scale) return;
    lastScale.current = scale;
    if (!area || !doc) return;
    const { number, part } = anchor.current;
    area.scrollTop = offsetOf(number) - EDGE + part * (heightOf(number) + GAP);
    jumped.current = area.scrollTop;
  });

  const onSize = (number: number, { width, height }: PageSize) => {
    const known = sizeOf(number);
    if (known.width === width && known.height === height) return;
    sizes.current.set(number, { width, height });
    virtualizer.resizeItem(number - 1, heightOf(number));
    setSized((n) => n + 1);
  };

  const show = (match: Match) => {
    reveal.current = true;
    if (!virtualizer.getVirtualItems().some((item) => item.index === match.page - 1)) goTo(match.page);
  };
  const find = usePdfFind(doc, query ?? "", page, show);

  const openFind = () => {
    setQuery((q) => q ?? "");
    findRef.current?.select();
  };
  const closeFind = () => {
    setQuery(null);
    areaRef.current?.focus({ preventScroll: true });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "f") return;
    e.preventDefault();
    e.stopPropagation();
    openFind();
  };
  const onFindKey = (e: KeyboardEvent) => {
    if (e.key === "Enter") find.step(e.shiftKey ? -1 : 1);
    else if (e.key === "Escape") closeFind();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const givePassword = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    password?.give(String(new FormData(e.currentTarget).get("password")));
  };

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  return (
    <div className="viewer-shell" onKeyDown={onKeyDown}>
      <div className="viewer-bar viewer-bar-wrap">
        <IconButton small label="Previous page" disabled={page <= 1} onClick={() => goTo(page - 1)}>
          <ChevronLeft size={15} aria-hidden="true" />
        </IconButton>
        {doc ? (
          <span className="pane-faint viewer-page">
            Page
            <input
              aria-label="Page"
              inputMode="numeric"
              value={typed ?? String(page)}
              size={String(numPages).length}
              onFocus={(e) => e.currentTarget.select()}
              // Or the click that focused it would undo the selection.
              onMouseUp={(e) => e.preventDefault()}
              onChange={(e) => setTyped(e.target.value)}
              onBlur={() => setTyped(null)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                if (typed?.trim()) goTo(Number(typed));
                setTyped(null);
              }}
            />
            <span>of {numPages}</span>
          </span>
        ) : (
          <span className="pane-faint">Loading...</span>
        )}
        <IconButton small label="Next page" disabled={page >= numPages} onClick={() => goTo(page + 1)}>
          <ChevronRight size={15} aria-hidden="true" />
        </IconButton>
        <IconButton small label="Zoom out" onClick={() => setZoom(clampZoom(shownZoom / ZOOM_STEP))}>
          <ZoomOut size={15} aria-hidden="true" />
        </IconButton>
        <span className="pane-faint">{Math.round(shownZoom * 100)}%</span>
        <IconButton small label="Zoom in" onClick={() => setZoom(clampZoom(shownZoom * ZOOM_STEP))}>
          <ZoomIn size={15} aria-hidden="true" />
        </IconButton>
        <Button small aria-pressed={zoom === "fit"} onClick={() => setZoom("fit")}>
          Fit width
        </Button>
        <span className="viewer-meta" />
        <IconButton small label="Find" shortcut="Ctrl+F" pressed={query !== null} onClick={openFind}>
          <Search size={15} aria-hidden="true" />
        </IconButton>
        <IconButton
          small
          label="Open in default app"
          onClick={() => void api.openPathDefault(filePath).catch((e) => tell("bad", String(e)))}
        >
          <ExternalLink size={15} aria-hidden="true" />
        </IconButton>
      </div>
      {query !== null && (
        <div className="viewer-bar viewer-bar-wrap">
          <Field
            ref={findRef}
            autoFocus
            aria-label="Find in PDF"
            placeholder="Find in PDF"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onFindKey}
          />
          <span className="pane-faint" role="status">
            {find.status}
          </span>
          <IconButton small label="Previous match" disabled={!find.current} onClick={() => find.step(-1)}>
            <ChevronUp size={15} aria-hidden="true" />
          </IconButton>
          <IconButton small label="Next match" disabled={!find.current} onClick={() => find.step(1)}>
            <ChevronDown size={15} aria-hidden="true" />
          </IconButton>
          <span className="viewer-meta" />
          <IconButton small label="Close find" onClick={closeFind}>
            <X size={15} aria-hidden="true" />
          </IconButton>
        </div>
      )}
      <ScrollArea
        ref={areaRef}
        className="viewer-stage viewer-pdf"
        onScroll={onScroll}
        onKeyDown={pageKeys((step) => goTo(page + step))}
      >
        {/* No page is drawn before the width is known, or "fit" would draw them all twice. */}
        {doc && width > 0 && !password ? (
          <div className="viewer-pdf-column" style={{ width: columnWidth, height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const number = item.index + 1;
              const pageWidth = Math.floor(sizeOf(number).width * scale);
              return (
                <div
                  key={number}
                  data-page={number}
                  className="viewer-pdf-page"
                  style={{
                    top: item.start,
                    left: Math.max(0, (width - pageWidth) / 2),
                    width: pageWidth,
                    height: heightOf(number),
                  }}
                >
                  <PdfPage
                    doc={doc}
                    number={number}
                    scale={scale}
                    query={query ?? ""}
                    current={find.current?.page === number ? find.current : null}
                    reveal={reveal}
                    onSize={onSize}
                  />
                </div>
              );
            })}
          </div>
        ) : password ? (
          <form className="viewer-password" onSubmit={givePassword}>
            <p>This PDF is password protected.</p>
            <Field name="password" type="password" aria-label="Password" autoFocus invalid={password.wrong} />
            {password.wrong && <p className="pane-faint">Wrong password.</p>}
            <Button kind="main" type="submit">
              Open
            </Button>
          </form>
        ) : (
          <span className="pane-faint">Loading PDF...</span>
        )}
      </ScrollArea>
    </div>
  );
}
