/** The same path on the other side of the face. */
export function mirrored(path: string): string {
  return path.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${+(135 - x).toFixed(2)} ${y}`);
}
