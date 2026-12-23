/** Finding text in a PDF, in the strings pdf.js reads and in the text layer it draws. */

/** Upper and lower case alike, and a line break is a space. The length stays the same. */
function fold(text: string): string {
  // "İ" is the one letter that grows in lower case.
  return text.replace(/\s/g, " ").replace(/İ/g, "i").toLowerCase();
}

/** Where `query` starts in `text`. */
export function occurrences(text: string, query: string): number[] {
  const [hay, needle] = [fold(text), fold(query)];
  const found: number[] = [];
  if (!needle) return found;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
    found.push(at);
  }
  return found;
}

/** One range for each occurrence of `query` in a text layer, where a `<br>` ends a line. */
export function rangesIn(layer: Element, query: string): Range[] {
  const nodes: { node: Node; start: number }[] = [];
  let text = "";
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      nodes.push({ node, start: text.length });
      text += node.nodeValue;
    } else if (node.nodeName === "BR") {
      text += "\n";
    }
  }
  /** The text node that holds the character at `at`, and the place in it. */
  const place = (at: number): [Node, number] => {
    let i = nodes.length - 1;
    while (nodes[i].start > at) i -= 1;
    return [nodes[i].node, Math.min(at - nodes[i].start, nodes[i].node.nodeValue!.length)];
  };
  return occurrences(text, query).map((at) => {
    const range = document.createRange();
    range.setStart(...place(at));
    const [end, offset] = place(at + query.length - 1);
    range.setEnd(end, Math.min(offset + 1, end.nodeValue!.length));
    return range;
  });
}

/**
 * Paints ranges with the CSS highlight `name`, which all PDF Panes share. Returns what takes them
 * away again.
 */
export function paint(name: string, ranges: Range[]): () => void {
  if (typeof Highlight === "undefined" || !CSS.highlights) return () => {};
  let highlight = CSS.highlights.get(name);
  if (!highlight) CSS.highlights.set(name, (highlight = new Highlight()));
  for (const range of ranges) highlight.add(range);
  return () => ranges.forEach((range) => highlight.delete(range));
}
