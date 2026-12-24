// Pure string helpers for filesystem paths. They accept POSIX paths, Windows
// drive paths (`C:\x`) and UNC paths (`\\server\share\x`) and never touch the
// filesystem, so they behave the same on every host.

const SEP = /[\\/]/;
const UNC_ROOT = /^\\\\[^\\/]+[\\/][^\\/]+/;
const DRIVE_ROOT = /^[A-Za-z]:/;

/** Length of the root prefix of `path` (0 when the path is relative). */
function rootLength(path: string): number {
  const unc = UNC_ROOT.exec(path);
  if (unc) return unc[0].length;
  if (DRIVE_ROOT.test(path)) return SEP.test(path[2] ?? "") ? 3 : 2;
  return path.startsWith("/") ? 1 : 0;
}

/** Strips trailing separators without eating into the root. */
function trimTrailing(path: string): string {
  const min = rootLength(path);
  let end = path.length;
  while (end > min && SEP.test(path[end - 1])) end -= 1;
  return path.slice(0, end);
}

export function isRoot(path: string): boolean {
  const root = rootLength(path);
  return root > 0 && trimTrailing(path).length === root;
}

/** Parent directory, or null when `path` is a root (or has no parent). */
export function parentDir(path: string): string | null {
  if (isRoot(path)) return null;
  const trimmed = trimTrailing(path);
  const root = rootLength(trimmed);
  let idx = trimmed.length - 1;
  while (idx >= 0 && !SEP.test(trimmed[idx])) idx -= 1;
  if (idx < 0) return null;
  if (idx < root) return trimmed.slice(0, root);
  return trimmed.slice(0, idx);
}

export function joinPath(dir: string, name: string): string {
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  return SEP.test(dir[dir.length - 1] ?? "") ? `${dir}${name}` : `${dir}${sep}${name}`;
}

/** `path` as seen from `dir`, or the full path when it is somewhere else. */
export function relativePath(dir: string, path: string): string {
  const base = trimTrailing(dir);
  if (path === base) return ".";
  if (!path.startsWith(base)) return path;
  const rest = path.slice(base.length);
  if (SEP.test(base[base.length - 1])) return rest;
  return SEP.test(rest[0]) ? rest.slice(1) : path;
}

export function basename(path: string): string {
  return path.split(SEP).filter(Boolean).pop() ?? "";
}

/** The file a relative link in the document `from` points at, without its `#part` or `?query`. */
export function resolveLink(from: string, href: string): string {
  let link = href.replace(/[?#].*$/, "");
  try {
    link = decodeURIComponent(link);
  } catch {
    // A lone "%" is part of the name.
  }
  if (rootLength(link) > 0) return link;
  let at = parentDir(from) ?? from;
  for (const part of link.split(SEP)) {
    if (part === "..") at = parentDir(at) ?? at;
    else if (part && part !== ".") at = joinPath(at, part);
  }
  return at;
}
