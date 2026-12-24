import { marked } from "marked";

/** A `---` block at the very start. A blank line after the first `---` makes it a rule instead. */
const FRONT_MATTER = /^\uFEFF?---[ \t]*\r?\n(?![ \t]*\r?\n)(?:[\s\S]*?\r?\n)??(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

/** The name GitHub gives a heading, so that links written for it work here too. */
function slug(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /g, "-");
}

/** Markdown as HTML with named headings. Not safe to show: it goes through `SafeDocument`. */
export function markdownHtml(content: string): string {
  const html = marked.parse(content.replace(FRONT_MATTER, ""), { async: false });
  // A parsed document neither runs nor loads anything.
  const doc = new DOMParser().parseFromString(html, "text/html");
  const used = new Map<string, number>();
  for (const heading of doc.body.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const base = slug(heading.textContent ?? "");
    let id = base;
    while (used.has(id)) {
      const n = used.get(base)! + 1;
      used.set(base, n);
      id = `${base}-${n}`;
    }
    used.set(id, 0);
    if (id) heading.id = id;
  }
  return doc.body.innerHTML;
}
