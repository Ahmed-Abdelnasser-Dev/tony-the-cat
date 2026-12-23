/**
 * Where each file was, while the app runs: the position of audio and video, and the page and zoom
 * of a document in a Pane. The 50 used last are kept.
 */
const MAX_FILES = 50;
const places = new Map<string, unknown>();

function keep(key: string, place: unknown) {
  places.delete(key); // the newest goes last
  places.set(key, place);
  if (places.size > MAX_FILES) places.delete(places.keys().next().value!);
}

export function recallPosition(filePath: string): number {
  return (places.get(filePath) as number | undefined) ?? 0;
}

export function rememberPosition(filePath: string, seconds: number) {
  if (seconds > 0) keep(filePath, seconds);
  else places.delete(filePath);
}

const viewKey = (paneId: string, filePath: string) => `${paneId}\n${filePath}`;

export function recallView<T>(paneId: string | undefined, filePath: string): T | undefined {
  return paneId ? (places.get(viewKey(paneId, filePath)) as T | undefined) : undefined;
}

export function rememberView<T>(paneId: string | undefined, filePath: string, view: T) {
  if (paneId) keep(viewKey(paneId, filePath), view);
}
