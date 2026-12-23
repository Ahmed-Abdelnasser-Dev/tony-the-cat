import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { strFromU8, unzipSync } from "fflate";
import { base64ToUint8Array } from "../../lib/base64";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { UnsupportedFileView } from "./UnsupportedFileView";

interface SlideData {
  number: number;
  paragraphs: string[];
  images: string[];
}

function mimeForMedia(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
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
  const targets: string[] = [];
  for (const rel of Array.from(doc.getElementsByTagName("Relationship"))) {
    const target = rel.getAttribute("Target") ?? "";
    if (target.includes("media/")) {
      const normalized = target.replace(/^(\.\.\/)+/, "ppt/");
      targets.push(normalized.startsWith("ppt/") ? normalized : `ppt/${normalized}`);
    }
  }
  return targets;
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
  const [slides, setSlides] = useState<SlideData[] | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const createdUrls: string[] = [];
    setSlides(null);
    setActiveIdx(0);
    setError(null);

    api
      .readBinaryFile(filePath)
      .then((res) => {
        if (cancelled) return;
        const archive = unzipSync(base64ToUint8Array(res.data_b64));
        const parsed: SlideData[] = slideNames(archive).map((name, at) => {
          const xml = strFromU8(archive[name]);
          const paragraphs = extractSlideParagraphs(xml);
          const relsKey = name.replace(/([^/]+)$/, "_rels/$1.rels");
          const images: string[] = [];
          if (archive[relsKey]) {
            const mediaPaths = extractSlideMediaPaths(strFromU8(archive[relsKey]));
            for (const mediaPath of mediaPaths) {
              const bytes = archive[mediaPath];
              if (!bytes) continue;
              const copy = new Uint8Array(bytes.byteLength);
              copy.set(bytes);
              const url = URL.createObjectURL(new Blob([copy], { type: mimeForMedia(mediaPath) }));
              createdUrls.push(url);
              images.push(url);
            }
          }
          return { number: at + 1, paragraphs, images };
        });

        setSlides(parsed);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });

    return () => {
      cancelled = true;
      for (const url of createdUrls) URL.revokeObjectURL(url);
    };
  }, [filePath]);

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  const slide = slides?.[activeIdx] ?? null;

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
      <div className="viewer-doc-wrap">
        {!slides ? (
          <p className="pane-empty">Loading presentation...</p>
        ) : !slide ? (
          <p className="pane-empty">This presentation has no readable slides.</p>
        ) : (
          <div className="viewer-slide-card">
            <div className="viewer-slide-num">Slide {slide.number}</div>
            {slide.paragraphs.length === 0 && slide.images.length === 0 ? (
              <p className="pane-faint">No text content on this slide.</p>
            ) : (
              <>
                {slide.paragraphs.map((text, idx) => (
                  <p key={idx} className={idx === 0 ? "viewer-slide-heading" : "viewer-slide-text"}>
                    {text}
                  </p>
                ))}
                {slide.images.length > 0 && (
                  <div className="viewer-slide-images">
                    {slide.images.map((src, idx) => (
                      <img key={idx} src={src} alt={`Slide ${slide.number} image ${idx + 1}`} />
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
