import { useEffect, useMemo, useState } from "react";
import { isLocalDevUrl } from "../../lib/browserUrl";
import { api, type BrowserHistoryEntry } from "../../types";

const USUAL = [5173, 3000, 8080, 1420].map((port) => `http://localhost:${port}`);
const MOST = 12;
const EVERY_MS = 3000;

export interface LocalServer {
  origin: string;
  host: string;
  /** The name of a page seen there before. */
  title: string | null;
}

/** Addresses on this computer that answer now: the usual ports, and those this project has used. */
export function useLocalServers(history: BrowserHistoryEntry[]): LocalServer[] {
  const titles = useMemo(() => {
    const found = new Map<string, string | null>(USUAL.map((origin) => [origin, null]));
    for (const entry of history) {
      if (!isLocalDevUrl(entry.resolved_url)) continue;
      const { origin } = new URL(entry.resolved_url);
      if (!found.get(origin)) found.set(origin, entry.title || null);
    }
    return found;
  }, [history]);
  const wanted = [...titles.keys()].slice(0, MOST).join(" ");
  const [running, setRunning] = useState<string[]>([]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const origins = wanted.split(" ");
      const answers = await Promise.all(origins.map((origin) => api.browserProbeLocal(origin).catch(() => false)));
      if (stopped) return;
      setRunning(origins.filter((_, i) => answers[i]));
      timer = setTimeout(() => void look(), EVERY_MS);
    };
    void look();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [wanted]);

  return running.map((origin) => ({ origin, host: new URL(origin).host, title: titles.get(origin) ?? null }));
}
