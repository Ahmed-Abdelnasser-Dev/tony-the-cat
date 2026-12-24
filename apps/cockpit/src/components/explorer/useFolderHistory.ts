import { useCallback, useEffect, useRef, useState } from "react";
import { recallFolder, rememberFolder } from "../../lib/explorerSettings";

const HISTORY_LIMIT = 50;

/** Where an explorer is and has been. A Pane starts in the folder it was in before. */
export function useFolderHistory(paneId: string | undefined, rootDir: string) {
  const start = () => {
    const dir = (paneId && recallFolder(paneId, rootDir)) || rootDir;
    // `unsaved`: the root stands in for a folder that would not open, which stays remembered.
    return { root: rootDir, stack: [dir], index: 0, restored: dir !== rootDir, unsaved: false };
  };
  const [history, setHistory] = useState(start);
  if (history.root !== rootDir) setHistory(start());
  const currentDir = history.root === rootDir ? history.stack[history.index] : rootDir;

  useEffect(() => {
    if (paneId && !history.unsaved) rememberFolder(paneId, rootDir, currentDir);
  }, [paneId, rootDir, currentDir, history.unsaved]);

  const navigate = useCallback((dir: string) => {
    setHistory((prev) => {
      if (prev.stack[prev.index] === dir) return prev;
      const stack = [...prev.stack.slice(0, prev.index + 1), dir].slice(-HISTORY_LIMIT);
      return { ...prev, stack, index: stack.length - 1, restored: false, unsaved: false };
    });
  }, []);
  /** Puts `dir` where the current folder is, for one that was removed. */
  const replace = useCallback((dir: string) => {
    setHistory((prev) => ({ ...prev, stack: prev.stack.map((at, i) => (i === prev.index ? dir : at)), restored: false, unsaved: false }));
  }, []);
  const go = useCallback((step: 1 | -1) => {
    setHistory((prev) => {
      const index = prev.index + step;
      return index < 0 || index >= prev.stack.length ? prev : { ...prev, index, restored: false, unsaved: false };
    });
  }, []);
  const restoredRef = useRef(history.restored);
  restoredRef.current = history.restored;
  /**
   * Hears how a listing went. The folder from before may be gone by now: if its first listing
   * fails, the project root is shown instead, and this returns true.
   */
  const settle = useCallback((listed: boolean) => {
    if (!restoredRef.current) return false;
    restoredRef.current = false;
    setHistory((prev) =>
      listed
        ? { ...prev, restored: false }
        : { root: prev.root, stack: [prev.root], index: 0, restored: false, unsaved: true }
    );
    return !listed;
  }, []);

  return {
    currentDir,
    canGoBack: history.index > 0,
    canGoForward: history.index < history.stack.length - 1,
    navigate,
    replace,
    go,
    settle,
  };
}
