import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { strFromU8, unzipSync } from "fflate";
import { imageMime } from "../../lib/fileKind";
import { readingAgain } from "../../lib/fileWatch";
import { recallView, rememberView } from "../../lib/mediaPositions";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { pageKeys, ScrollArea } from "./ScrollArea";
import { UnsupportedFileView } from "./UnsupportedFileView";

/** The largest part unpacked from the file: a zip can hold far more than it weighs. */
const MAX_PART_BYTES = 25 * 1024 * 1024;
/** The most unpacked at once: all the text, or the pictures of one slide. */
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
/** What the text and the order of the slides are read from. */
const TEXT_PARTS = /^ppt\/(presentation\.xml|_rels\/presentation\.xml\.rels|slides\/(_rels\/)?[^/]+\.(xml|rels))$/i;

interface SlideData {
  number: number;
  paragraphs: string[];
  /** Where its pictures are in the file. */
  media: string[];
}

function extractSlideParagraphs(xml: string): string[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, "application/xml");
  const paragraphs: string[] = [];
  const pNodes = doc.getElementsByTagName("a:p");
  if (pNodes.length > 0) {
    for (const p of Array.from(pNodes)) {
      const runs = Array.from(p.getElementsByTagName("a:t"))
        .map((n) => n.textContent ?? "")
        .join("");
      if (runs.trim()) paragraphs.push(runs.trim());
    }
  } else {
    const tNodes = doc.getElementsByTagName("a:t");
    for (const t of Array.from(tNodes)) {
      const text = (t.textContent ?? "").trim();
      if (text) paragraphs.push(text);
    }
  }
  return paragraphs;
}

/** A relation's target as a path in the file: from the slide's folder, unless it starts at the root. */
function partPath(target: string): string | null {
  try {
    return decodeURIComponent(new URL(target, "zip:/ppt/slides/").pathname.slice(1));
  } catch {
    // Not a path, such as a lone "%": the rest of the deck is still readable.
    return null;
  }
}

function extractSlideMediaPaths(relsXml: string): string[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(relsXml, "application/xml");
  return Array.from(doc.getElementsByTagName("Relationship"))
    // An external target is a link, not a part of this file.
    .filter((rel) => rel.getAttribute("TargetMode") !== "External")
    .map((rel) => partPath(rel.getAttribute("Target") ?? ""))
    .filter((path): path is string => !!path?.startsWith("ppt/media/") && imageMime(path).startsWith("image/"));
}

/** The slides in the order of the presentation; file names only say in which order they were made. */
function slideNames(archive: Record<string, Uint8Array>): string[] {
  const xml = (name: string) =>
    new DOMParser().parseFromString(archive[name] ? strFromU8(archive[name]) : "<none/>", "application/xml");
  const targets = new Map(
    Array.from(xml("ppt/_rels/presentation.xml.rels").getElementsByTagName("Relationship")).map((rel) => [
      rel.getAttribute("Id"),
      (rel.getAttribute("Target") ?? "").replace(/^\/?(ppt\/)?/, "ppt/"),
    ])
  );
  const ordered = Array.from(xml("ppt/presentation.xml").getElementsByTagName("p:sldId"))
    .map((slide) => targets.get(slide.getAttribute("r:id")) ?? "")
    .filter((name) => archive[name]);
  if (ordered.length > 0) return ordered;
  const number = (name: string) => Number(/(\d+)\.xml$/.exec(name)?.[1]);
  return Object.keys(archive)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => number(a) - number(b));
}

export default function PptxViewer({
  paneId,
  filePath,
  version = 0,
  onRead,
}: {
  /** The Pane whose slide is remembered. */
  paneId?: string;
  filePath: string;
  version?: number;
  /** Told once this version is shown, or cannot be. */
  onRead?: (version: number) => void;
}) {
  const [file, setFile] = useState<{ bytes: Uint8Array; slides: SlideData[] } | null>(null);
  const [activeIdx, setActiveIdx] = useState(() => recallView<number>(paneId, filePath) ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [pictures, setPictures] = useState<{
    slide: SlideData;
    urls: string[];
    tooLarge: number;
    overTotal: number;
  } | null>(null);
  const slides = file?.slides ?? null;
  const slide = slides?.[activeIdx] ?? null;

  useEffect(() => {
    let cancelled = false;

    const read = async () => {
      const bytes = await api.readBinaryFile(filePath);
      let total = 0;
      const archive = unzipSync(bytes, {
        filter: (part) => {
          if (!TEXT_PARTS.test(part.name) || part.originalSize > MAX_PART_BYTES) return false;
          total += part.originalSize;
          return total <= MAX_TOTAL_BYTES;
        },
      });
      if (total > MAX_TOTAL_BYTES) throw new Error("Presentation text exceeds 100 MB limit");
      const parsed: SlideData[] = slideNames(archive).map((name, at) => {
        const rels = archive[name.replace(/([^/]+)$/, "_rels/$1.rels")];
        return {
          number: at + 1,
          paragraphs: extractSlideParagraphs(strFromU8(archive[name])),
          media: rels ? extractSlideMediaPaths(strFromU8(rels)) : [],
        };
      });
      return { bytes, slides: parsed };
    };
    readingAgain(version > 0, read)
      .then((next) => {
        if (cancelled) return;
        // The file stays packed; pictures come out of it a slide at a time.
        setFile(next);
        setActiveIdx((i) => Math.max(0, Math.min(i, next.slides.length - 1)));
        setError(null);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) onRead?.(version);
      });

    return () => {
      cancelled = true;
    };
  }, [filePath, version]);

  useEffect(() => rememberView(paneId, filePath, activeIdx), [paneId, filePath, activeIdx]);

  useEffect(() => {
    if (!file || !slide?.media.length) return;
    let tooLarge = 0;
    let overTotal = 0;
    let total = 0;
    let parts: Record<string, Uint8Array> = {};
    try {
      parts = unzipSync(file.bytes, {
        filter: (part) => {
          if (!slide.media.includes(part.name)) return false;
          if (part.originalSize > MAX_PART_BYTES) tooLarge += 1;
          else if (total + part.originalSize > MAX_TOTAL_BYTES) overTotal += 1;
          else {
            total += part.originalSize;
            return true;
          }
          return false;
        },
      });
    } catch (e) {
      setError(String(e));
    }
    const urls = slide.media
      .filter((path) => parts[path])
      .map((path) =>
        URL.createObjectURL(new Blob([parts[path] as Uint8Array<ArrayBuffer>], { type: imageMime(path) }))
      );
    setPictures({ slide, urls, tooLarge, overTotal });
    return () => {
      // Or coming back to this slide would draw them once more before new ones are made.
      setPictures(null);
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [file, slide]);

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  const shown = pictures?.slide === slide ? pictures : null;

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        <IconButton
          small
          label="Previous slide"
          disabled={!slides || activeIdx <= 0}
          onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
        >
          <ChevronLeft size={15} aria-hidden="true" />
        </IconButton>
        <span className="pane-faint">
          {slides && slides.length > 0
            ? `Slide ${activeIdx + 1} of ${slides.length}`
            : slides
              ? "No slides found"
              : "Loading..."}
        </span>
        <IconButton
          small
          label="Next slide"
          disabled={!slides || activeIdx >= slides.length - 1}
          onClick={() => setActiveIdx((i) => Math.min((slides?.length ?? 1) - 1, i + 1))}
        >
          <ChevronRight size={15} aria-hidden="true" />
        </IconButton>
        <span className="viewer-meta" />
        <Button
          small
          kind="main"
          onClick={() =>
            void api.openPathDefault(filePath).catch((e) => tell("bad", String(e)))
          }
        >
          <ExternalLink size={14} aria-hidden="true" />
          Open in default app
        </Button>
      </div>
      <ScrollArea className="viewer-doc-wrap"
        onKeyDown={pageKeys((step) =>
          setActiveIdx((i) => Math.max(0, Math.min((slides?.length ?? 1) - 1, i + step)))
        )}
      >
        {!slides ? (
          <p className="pane-empty">Loading presentation...</p>
        ) : !slide ? (
          <p className="pane-empty">This presentation has no readable slides.</p>
        ) : (
          <div className="viewer-slide-card">
            <div className="viewer-slide-num">Slide {slide.number}</div>
            {slide.paragraphs.length === 0 && slide.media.length === 0 ? (
              <p className="pane-faint">No text content on this slide.</p>
            ) : (
              <>
                {slide.paragraphs.map((text, idx) => (
                  <p key={idx} className={idx === 0 ? "viewer-slide-heading" : "viewer-slide-text"}>
                    {text}
                  </p>
                ))}
                {shown && shown.urls.length > 0 && (
                  <div className="viewer-slide-images">
                    {shown.urls.map((src, idx) => (
                      <img key={idx} src={src} alt={`Slide ${slide.number} image ${idx + 1}`} />
                    ))}
                  </div>
                )}
                {shown && shown.tooLarge > 0 && (
                  <p className="pane-faint">
                    {shown.tooLarge === 1 ? "1 picture over 25 MB is" : `${shown.tooLarge} pictures over 25 MB are`} not shown.
                  </p>
                )}
                {shown && shown.overTotal > 0 && (
                  <p className="pane-faint">
                    {shown.overTotal === 1 ? "1 picture" : `${shown.overTotal} pictures`} past the 100 MB limit of a
                    slide {shown.overTotal === 1 ? "is" : "are"} not shown.
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
