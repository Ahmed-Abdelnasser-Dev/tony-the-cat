import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { strFromU8, unzipSync } from "fflate";
import { imageMime } from "../../lib/fileKind";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { pageKeys, ScrollArea } from "./ScrollArea";
import { UnsupportedFileView } from "./UnsupportedFileView";

/** The largest part unpacked from the file: a zip can hold far more than it weighs. */
const MAX_PART_BYTES = 25 * 1024 * 1024;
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

function extractSlideMediaPaths(relsXml: string): string[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(relsXml, "application/xml");
  return Array.from(doc.getElementsByTagName("Relationship"))
    .map((rel) => rel.getAttribute("Target") ?? "")
    // From the slide's folder, unless it starts at the root of the file.
    .map((target) => decodeURIComponent(new URL(target, "zip:/ppt/slides/").pathname.slice(1)))
    .filter((path) => path.startsWith("ppt/media/") && imageMime(path).startsWith("image/"));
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

export default function PptxViewer({ filePath }: { filePath: string }) {
  const [file, setFile] = useState<{ bytes: Uint8Array; slides: SlideData[] } | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pictures, setPictures] = useState<{ slide: SlideData; urls: string[]; tooLarge: number } | null>(null);
  const slides = file?.slides ?? null;
  const slide = slides?.[activeIdx] ?? null;

  useEffect(() => {
    let cancelled = false;
    setFile(null);
    setActiveIdx(0);
    setError(null);

    api
      .readBinaryFile(filePath)
      .then((bytes) => {
        if (cancelled) return;
        const archive = unzipSync(bytes, {
          filter: (part) => TEXT_PARTS.test(part.name) && part.originalSize <= MAX_PART_BYTES,
        });
        const parsed: SlideData[] = slideNames(archive).map((name, at) => {
          const rels = archive[name.replace(/([^/]+)$/, "_rels/$1.rels")];
          return {
            number: at + 1,
            paragraphs: extractSlideParagraphs(strFromU8(archive[name])),
            media: rels ? extractSlideMediaPaths(strFromU8(rels)) : [],
          };
        });
        // The file stays packed; pictures come out of it a slide at a time.
        setFile({ bytes, slides: parsed });
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });

    return () => {
      cancelled = true;
    };
  }, [filePath]);

  useEffect(() => {
    if (!file || !slide?.media.length) return;
    let tooLarge = 0;
    let parts: Record<string, Uint8Array> = {};
    try {
      parts = unzipSync(file.bytes, {
        filter: (part) => {
          if (!slide.media.includes(part.name)) return false;
          if (part.originalSize <= MAX_PART_BYTES) return true;
          tooLarge += 1;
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
    setPictures({ slide, urls, tooLarge });
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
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
              </>
            )}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
