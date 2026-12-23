/** Where each audio or video file was, while the app runs. */
const MAX_FILES = 50;
const positions = new Map<string, number>();

export function recallPosition(filePath: string): number {
  return positions.get(filePath) ?? 0;
}

export function rememberPosition(filePath: string, seconds: number) {
  positions.delete(filePath); // the newest goes last
  if (seconds <= 0) return;
  positions.set(filePath, seconds);
  if (positions.size > MAX_FILES) positions.delete(positions.keys().next().value!);
}
