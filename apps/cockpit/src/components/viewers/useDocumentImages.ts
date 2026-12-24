import { useEffect, useState, type RefObject } from "react";
import { imageMime } from "../../lib/fileKind";
import { resolveLink } from "../../lib/paths";
import { api } from "../../types";

const MAX_LOCAL_IMAGES = 50;
const WEB = /^(https?:)?\/\//i;
// Windows takes any two leading separators for a network share.
const SHARE = /^[\\/]{2}/;
// Two letters or more before the colon: one is a Windows drive.
const SCHEME = /^[a-z][a-z\d+.-]+:/i;

/**
 * Loads the images that `SafeDocument` held back. Those on disk are read when they come near the
 * visible area; those on the web are loaded only when `web` says so.
 */
export function useDocumentImages(
  ref: RefObject<HTMLElement | null>,
  html: string,
  filePath: string,
  web: boolean
) {
  const [hasWeb, setHasWeb] = useState(false);

  useEffect(() => {
    const held = Array.from(ref.current?.querySelectorAll<HTMLImageElement>("img[data-doc-src]") ?? []);
    const fromWeb = held.filter((img) => WEB.test(img.dataset.docSrc!));
    setHasWeb(fromWeb.length > 0);
    if (!web) return;
    for (const img of fromWeb) img.src = img.dataset.docSrc!.replace(/^\/\//, "https://");
    return () => fromWeb.forEach((img) => img.removeAttribute("src"));
  }, [ref, html, filePath, web]);

  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    const paths = new Map<Element, string>();
    for (const img of ref.current?.querySelectorAll<HTMLImageElement>("img[data-doc-src]") ?? []) {
      const src = img.dataset.docSrc!;
      if (paths.size === MAX_LOCAL_IMAGES || WEB.test(src) || SCHEME.test(src)) continue;
      const path = resolveLink(filePath, src);
      // Reading from a network share would sign in to it, wherever the document says it is.
      if (SHARE.test(path) && !SHARE.test(filePath)) continue;
      paths.set(img, path);
    }
    if (paths.size === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          const path = paths.get(target);
          if (!isIntersecting || !path) continue;
          observer.unobserve(target);
          // A missing or oversized file leaves the image's description in place.
          void api.readBinaryFile(path).then((bytes) => {
            if (cancelled) return;
            const url = URL.createObjectURL(new Blob([bytes], { type: imageMime(path) }));
            urls.push(url);
            (target as HTMLImageElement).src = url;
          }, () => {});
        }
      },
      { root: ref.current!.closest(".viewer-scroll"), rootMargin: "600px 0px" }
    );
    for (const img of paths.keys()) observer.observe(img);

    return () => {
      cancelled = true;
      observer.disconnect();
      for (const img of paths.keys()) img.removeAttribute("src");
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [ref, html, filePath]);

  return hasWeb;
}
