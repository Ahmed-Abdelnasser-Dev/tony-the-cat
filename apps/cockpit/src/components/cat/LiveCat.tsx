import { useCallback, useEffect, useLayoutEffect, useRef, useState, type SyntheticEvent } from "react";
import { meow, purr } from "../../lib/catSound";
import { useCat } from "../../lib/lookSettings";
import { useStill } from "../../lib/motion";
import { ContextMenu } from "../ContextMenu";
import { blend, gazeAt, openPupil } from "./catDrawing";
import { HEAD, INNER_EAR } from "./catPaths";
import { mirrored } from "./mirrored";
import { pet } from "./petting";
import { earsOf, Tony, type Ears, type Eyes, type Mood } from "./Tony";

const LOOK_AROUND_MS = 3200;
const BLINK_MS = 130;
const HOP_MS = 420;
const SLOW_BLINK_MS = 900;
const KNEAD_MS = 3200;
const KNEAD_EVERY_MS = 10_000;
const EARS_MS = 160;
const PETTED_MS = 900;
const CROSS_MS = 1400;
const FISH_MS = 520;
const EAT_MS = 1300;
const WORDS_MS = 1100;

/** Something he does for a moment. */
interface Act {
  name: "blink" | "hop" | "knead" | "petted" | "cross" | "reach" | "eat";
  eyes?: Eyes;
  ears?: Ears;
  /** The user started it: only a question cuts it short, and it plays when he is otherwise still. */
  asked?: boolean;
}

const PETTED: Act = { name: "petted", eyes: "slow", asked: true };
const CROSS: Act = { name: "cross", eyes: "open", ears: "flat", asked: true };
const REACH: Act = { name: "reach", eyes: "open", ears: "up", asked: true };
const EAT: Act = { name: "eat", eyes: "shut", ears: "up", asked: true };
/** His pupils while the fish falls. */
const UP = { x: 0, y: -1.5 };

interface EarPose {
  head: string;
  inner: string;
}

const poseOf = (ears: Ears): EarPose => ({ head: HEAD[ears], inner: INNER_EAR[ears] });
const between = (from: EarPose, to: EarPose, t: number): EarPose => ({
  head: blend(from.head, to.head, t),
  inner: blend(from.inner, to.inner, t),
});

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

  // Ears are moved on the drawing itself, so a move is not a render per frame.
  const drawn = useRef<EarPose>(null);
  const earFrame = useRef(0);
  const flickTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const drawEars = useCallback((pose: EarPose) => {
    drawn.current = pose;
    svg.current!.querySelectorAll("[data-part=head]").forEach((el) => el.setAttribute("d", pose.head));
    svg.current!
      .querySelectorAll("[data-part=ear]")
      .forEach((el, i) => el.setAttribute("d", i ? mirrored(pose.inner) : pose.inner));
  }, []);
  const stopEars = useCallback(() => {
    clearTimeout(flickTimer.current);
    cancelAnimationFrame(earFrame.current);
  }, []);
  const earsTo = useCallback(
    (to: EarPose, ms: number) => {
      cancelAnimationFrame(earFrame.current);
      const from = drawn.current!;
      if (from.head === to.head) return drawEars(to);
      let start: number | undefined;
      const step = (now: number) => {
        start ??= now;
        const k = Math.min(1, (now - start) / ms);
        drawEars(k < 1 ? between(from, to, 1 - (1 - k) ** 3) : to);
        if (k < 1) earFrame.current = requestAnimationFrame(step);
      };
      earFrame.current = requestAnimationFrame(step);
    },
    [drawEars]
  );
  const ears = act?.ears ?? earsOf(mood, cat);
  useLayoutEffect(() => {
    const to = poseOf(ears);
    stopEars();
    if (!live || !drawn.current) return drawEars(to);
    // The new pose has just been rendered: put the old one back and move from there.
    drawEars(drawn.current);
    earsTo(to, EARS_MS);
  }, [ears, cat, live, drawEars, earsTo, stopEars]);
  useEffect(() => stopEars, [stopEars]);

  // The eyes follow a mouse that is near, read once per frame.
  const gaze = useRef<ReturnType<typeof gazeAt>>(null);
  const [near, setNear] = useState(false);
  const aim = useCallback(() => {
    const at = playing.current?.name === "reach" ? UP : gaze.current;
    svg.current!.querySelectorAll<SVGElement>("[data-part=gaze]").forEach((el) => {
      el.style.transform = at ? `translate(${+(at.x * 0.6).toFixed(2)}px)` : "";
    });
    svg.current!.querySelectorAll<SVGElement>("[data-part=pupil]").forEach((el) => {
      const x = at ? Number(el.dataset.x) + at.x : Number(el.dataset.rest);
      el.setAttribute("d", openPupil(x, at ? at.y : 0));
    });
  }, []);
  const watching = live && mood !== "asleep";
  useEffect(() => {
    if (!watching) return;
    let frame = 0;
    let mouse = { x: 0, y: 0 };
    const look = () => {
      frame = 0;
      const box = svg.current!.getBoundingClientRect();
      const next = gazeAt(mouse.x - box.x - box.width / 2, mouse.y - box.y - box.height / 2);
      if (next?.x === gaze.current?.x && next?.y === gaze.current?.y) return;
      gaze.current = next;
      setNear(next !== null);
      aim();
    };
    const onMove = (e: PointerEvent) => {
      mouse = { x: e.clientX, y: e.clientY };
      frame ||= requestAnimationFrame(look);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
      gaze.current = null;
      setNear(false);
    };
  }, [watching, aim]);
  // A render may have drawn new eyes.
  useLayoutEffect(aim);

  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => {
      if (playing.current) return;
      const chance = Math.random();
      if (mood === "working" && chance < 0.35 && !gaze.current && knead()) return;
      if (chance < 0.62) play({ name: "blink", eyes: "slow" }, BLINK_MS);
      else if (chance < 0.75 && ears !== "flat") {
        const rest = poseOf(ears);
        earsTo(between(rest, poseOf("flat"), 0.35), 90);
        flickTimer.current = setTimeout(() => earsTo(rest, 140), 110);
      }
    }, LOOK_AROUND_MS);
    return () => clearInterval(timer);
  }, [watching, mood, ears, play, knead, earsTo]);

  const [words, setWords] = useState<{ text: string; n: number } | null>(null);
  const wordsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const say = (text: string) => {
    clearTimeout(wordsTimer.current);
    setWords((before) => ({ text, n: (before?.n ?? 0) + 1 }));
    wordsTimer.current = setTimeout(() => setWords(null), WORDS_MS);
  };
  useEffect(() => () => clearTimeout(wordsTimer.current), []);

  const clicks = useRef<number[]>([]);
  const eating = () => playing.current?.name === "reach" || playing.current?.name === "eat";
  const petHim = () => {
    if (eating() || playing.current?.name === "cross") return;
    const next = pet(clicks.current, Date.now());
    clicks.current = next.clicks;
    onWake?.();
    if (next.answer === "Enough.") play(CROSS, CROSS_MS);
    else {
      play(PETTED, PETTED_MS);
      if (next.answer === "Meow") meow();
      else purr();
    }
    say(next.answer);
  };
  const feed = () => {
    if (eating()) return;
    onWake?.();
    clearTimeout(wordsTimer.current);
    setWords(null);
    play(REACH, FISH_MS, () =>
      play(EAT, EAT_MS, () => {
        play(PETTED, PETTED_MS);
        say("Purr…");
        purr();
      })
    );
  };

  // His own element, so the menu opens clear of him.
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const openMenu = (e: SyntheticEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu(e.currentTarget);
  };
  const name = cat === "gray" ? "Asteroid Destroyer" : "Tony";

  return (
    <>
      <button
        type="button"
        className="cat-live"
        data-cat-button
        data-act={act?.name}
        data-paws={paws || undefined}
        aria-label={`Pet ${name}`}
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
          eyes={act?.eyes ?? (near && mood !== "needs-you" && mood !== "asleep" ? "open" : undefined)}
        />
        {act?.name === "reach" && <Fish />}
        {words && (
          <span key={words.n} className="cat-puff" aria-hidden="true">
            {words.text}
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
