import { useCallback, useEffect, useState } from "react";
import { recallFolder, rememberFolder } from "../../lib/explorerSettings";

const HISTORY_LIMIT = 50;

/** Where an explorer is and has been. A Pane starts in the folder it was in before. */
export function useFolderHistory(paneId: string | undefined, rootDir: string) {
  const start = () => {
    const dir = (paneId && recallFolder(paneId, rootDir)) || rootDir;
    return { root: rootDir, stack: [dir], index: 0, restored: dir !== rootDir };
  };
  const [history, setHistory] = useState(start);
  if (history.root !== rootDir) setHistory(start());
  const currentDir = history.root === rootDir ? history.stack[history.index] : rootDir;

  useEffect(() => {
    if (paneId) rememberFolder(paneId, rootDir, currentDir);
  }, [paneId, rootDir, currentDir]);

  const navigate = useCallback((dir: string) => {
    setHistory((prev) => {
      if (prev.stack[prev.index] === dir) return prev;
      const stack = [...prev.stack.slice(0, prev.index + 1), dir].slice(-HISTORY_LIMIT);
      return { ...prev, stack, index: stack.length - 1, restored: false };
    });
  }, []);
  const go = useCallback((step: 1 | -1) => {
    setHistory((prev) => {
      const index = prev.index + step;
      return index < 0 || index >= prev.stack.length ? prev : { ...prev, index, restored: false };
    });
  }, []);
  /** For a folder from before that cannot be listed anymore. */
  const giveUp = useCallback(
    (dir: string) =>
      setHistory((prev) =>
        prev.restored && prev.stack[prev.index] === dir
          ? { root: prev.root, stack: [prev.root], index: 0, restored: false }
          : prev
      ),
    []
  );

  return {
    currentDir,
    canGoBack: history.index > 0,
    canGoForward: history.index < history.stack.length - 1,
    /** Whether this is the folder from before, which may be gone by now. */
    restored: history.restored,
    navigate,
    go,
    giveUp,
  };
}
