import { basename, joinPath, parentDir, relativePath } from "../../lib/paths";

function segmentsOf(rootDir: string, dir: string): { label: string; path: string }[] {
  const inside = relativePath(rootDir, dir);
  if (inside !== dir) {
    const segs: { label: string; path: string }[] = [{ label: basename(rootDir) || rootDir, path: rootDir }];
    if (inside !== ".") {
      let acc = rootDir;
      for (const part of inside.split(/[\\/]/).filter(Boolean)) {
        acc = joinPath(acc, part);
        segs.push({ label: part, path: acc });
      }
    }
    return segs;
  }

  // Outside rootDir: walk parents up to filesystem root.
  const chain: { label: string; path: string }[] = [];
  let cursor: string | null = dir;
  while (cursor !== null) {
    chain.push({ label: basename(cursor) || cursor, path: cursor });
    const up = parentDir(cursor);
    if (up === null || up === cursor) break;
    cursor = up;
  }
  return chain.reverse();
}

export function Breadcrumbs({
  rootDir,
  dir,
  onNavigate,
}: {
  rootDir: string;
  dir: string;
  onNavigate: (dir: string) => void;
}) {
  const segments = segmentsOf(rootDir, dir);
  return (
    <nav aria-label="Folder path" className="explorer-breadcrumbs" title={dir}>
      {segments.map((seg, i) => {
        const isLast = i === segments.length - 1;
        return (
          <span key={seg.path} className="explorer-crumb-wrap">
            {i > 0 && segments[i - 1].label !== "/" && (
              <span className="explorer-crumb-sep" aria-hidden="true">
                /
              </span>
            )}
            <button
              type="button"
              className="explorer-crumb"
              data-current={isLast || undefined}
              aria-current={isLast ? "location" : undefined}
              onClick={() => onNavigate(seg.path)}
            >
              {seg.label}
            </button>
          </span>
        );
      })}
    </nav>
  );
}
