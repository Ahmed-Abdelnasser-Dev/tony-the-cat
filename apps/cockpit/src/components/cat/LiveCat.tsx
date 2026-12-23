import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type SyntheticEvent } from "react";
import { useCat } from "../../lib/lookSettings";
import { useStill } from "../../lib/motion";
import { ContextMenu } from "../ContextMenu";
import { useCatEars, useCatGaze, useCatPetting, type Act } from "./catHooks";
import { earsOf, moodLabel, Tony, type Mood } from "./Tony";

const LOOK_AROUND_MS = 3200;
const BLINK_MS = 130;
const HOP_MS = 420;
const SLOW_BLINK_MS = 900;
const KNEAD_MS = 3200;
const KNEAD_EVERY_MS = 20_000;

/**
 * Whether anyone can see him: the page is visible and the window in front.
 * Without `windowFocused` the page itself is asked.
 */
export function useActive(windowFocused?: boolean): boolean {
  const [page, setPage] = useState(() => ({ visible: !document.hidden, focused: document.hasFocus() }));
  useEffect(() => {
    const visibility = () => setPage((p) => ({ ...p, visible: !document.hidden }));
    const focus = () => setPage((p) => ({ ...p, focused: true }));
    const blur = () => setPage((p) => ({ ...p, focused: false }));
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
    };
  }, []);
  return page.visible && (windowFocused ?? page.focused);
}

function Fish() {
  return (
    <svg className="cat-fish" viewBox="0 0 26 14" aria-hidden="true">
      <path fill="#9db8c9" d="M1 1l6 5C11 1 19 0 25 7 19 14 11 13 7 8l-6 5c2-4 2-8 0-12z" />
      <circle cx="20" cy="6" r="1.2" fill="#141414" />
    </svg>
  );
}

/**
 * The cat, alive: the drawing follows the mood, and moves only while someone can see it.
 * He is a button: he can be petted and given a treat.
 */
export function LiveCat({
  mood,
  width,
  paws = false,
  active,
  onWake,
}: {
  mood: Mood;
  width: number;
  paws?: boolean;
  active: boolean;
  /** The user petted or fed him. */
  onWake?: () => void;
}) {
  const cat = useCat();
  const still = useStill();
  const live = active && !still;
  const svg = useRef<SVGSVGElement>(null);

  const [act, setAct] = useState<Act | null>(null);
  const actTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const playing = useRef<Act | null>(null);
  /** Back to the mood of this moment. */
  const settle = useCallback(() => {
    clearTimeout(actTimer.current);
    playing.current = null;
    setAct(null);
  }, []);
  const play = useCallback(
    (next: Act, ms: number, then: () => void = settle) => {
      clearTimeout(actTimer.current);
      playing.current = next;
      setAct(next);
      actTimer.current = setTimeout(then, ms);
    },
    [settle]
  );

  const kneaded = useRef(-Infinity);
  const knead = useCallback(() => {
    if (Date.now() - kneaded.current < KNEAD_EVERY_MS) return false;
    kneaded.current = Date.now();
    play({ name: "knead" }, KNEAD_MS);
    return true;
  }, [play]);

  const was = useRef(mood);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = mood;
    const changed = before !== mood;
    // In a window that is only behind, a question or news still gets its one hop.
    const calls = changed && (mood === "needs-you" || mood === "done") && !still && !document.hidden;
    // What the user started wins over his mood, except a new question.
    if (playing.current?.asked && !(changed && mood === "needs-you")) return;
    if (!live && !calls) return settle();
    if (!changed) return;
    settle();
    if (mood === "needs-you") play({ name: "hop" }, HOP_MS);
    else if (mood === "done") play({ name: "hop", eyes: "slow" }, SLOW_BLINK_MS);
    else if (before === "asleep" && (mood === "calm" || mood === "working")) play({ name: "hop", eyes: "slow" }, HOP_MS);
    else if (mood === "working") knead();
  }, [mood, live, still, play, settle, knead]);
  useEffect(() => () => clearTimeout(actTimer.current), []);

  const ears = act?.ears ?? earsOf(mood, cat);
  const { flick } = useCatEars(svg, ears, cat, live);
  const watching = live && mood !== "asleep";
  const { gaze, openEyes } = useCatGaze(svg, watching, playing, mood);
  const { words, petHim, feed } = useCatPetting(playing, play, onWake);

  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => {
      if (playing.current) return;
      const chance = Math.random();
      if (mood === "working" && chance < 0.17 && !gaze.current && knead()) return;
      if (chance < 0.62) play({ name: "blink", eyes: "slow" }, BLINK_MS);
      else if (chance < 0.75 && ears !== "flat") flick(ears);
    }, LOOK_AROUND_MS);
    return () => clearInterval(timer);
  }, [watching, mood, ears, play, knead, flick, gaze]);

  // His own element, so the menu opens clear of him.
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const openMenu = (e: SyntheticEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu(e.currentTarget);
  };
  const name = cat === "gray" ? "Asteroid Destroyer" : "Tony";
  const moodDescId = useId();
  const moodText = moodLabel(mood).replace(/^,\s*/, "");

  return (
    <>
      <button
        type="button"
        className="cat-live"
        data-cat-button
        data-act={act?.name}
        data-paws={paws || undefined}
        aria-label={`Pet ${name}`}
        aria-describedby={moodText ? moodDescId : undefined}
        // The keyboard stays in the terminal he was petted from.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          // The menu leaves its own button to close it.
          setMenu(null);
          petHim();
        }}
        onContextMenu={openMenu}
        onKeyDown={(e) => {
          if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) openMenu(e);
        }}
      >
        <Tony
          svgRef={svg}
          mood={mood}
          width={width}
          paws
          hidden
          ears={act?.ears}
          eyes={act?.eyes ?? (openEyes ? "open" : undefined)}
        />
        {act?.name === "reach" && <Fish />}
        {words && (
          <span key={words.n} className="cat-puff" aria-hidden="true">
            {words.text}
          </span>
        )}
        {moodText && (
          <span id={moodDescId} className="sr-only">
            {name}, {moodText}
          </span>
        )}
      </button>
      {menu && (
        <ContextMenu
          label={name}
          at={menu}
          side="above"
          items={[
            { label: "Give a treat", onSelect: feed },
            { label: "Pet him", onSelect: petHim },
          ]}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
