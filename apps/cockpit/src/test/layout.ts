/**
 * jsdom has no layout, so a virtual list would draw no rows. Elements marked
 * `data-virtual-scroll` get the size of a usual Pane, which all other elements keep at zero.
 */
export const LIST_HEIGHT = 600;
const LIST_WIDTH = 600;

// On Element, so a test that sets its own size for everything still wins.
for (const [property, size] of [
  ["clientHeight", LIST_HEIGHT],
  ["clientWidth", LIST_WIDTH],
] as const) {
  const original = Object.getOwnPropertyDescriptor(Element.prototype, property)!;
  Object.defineProperty(Element.prototype, property, {
    configurable: true,
    get(this: Element) {
      return this.hasAttribute("data-virtual-scroll") ? size : original.get!.call(this);
    },
  });
}
