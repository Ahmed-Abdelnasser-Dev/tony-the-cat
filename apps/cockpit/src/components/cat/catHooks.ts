import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { meow, purr } from "../../lib/catSound";
import type { Cat } from "../../lib/lookSettings";
import { blend, gazeAt, openPupil } from "./catDrawing";
import { HEAD, INNER_EAR } from "./catPaths";
import { mirrored } from "./mirrored";
import { pet } from "./petting";
import type { Ears, Eyes, Mood } from "./Tony";

const EARS_MS = 160;
const PETTED_MS = 900;
const CROSS_MS = 1400;
const FISH_MS = 520;
const EAT_MS = 1300;
const WORDS_MS = 1100;

/** Something he does for a moment. */
export interface Act {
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

/** Animates ear paths directly on the SVG without re-rendering per frame. */
export function useCatEars(svg: RefObject<SVGSVGElement | null>, ears: Ears, cat: Cat, live: boolean) {
  const drawn = useRef<EarPose>(null);
  const earFrame = useRef(0);
  const flickTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const drawEars = useCallback(
    (pose: EarPose) => {
      drawn.current = pose;
      svg.current!.querySelectorAll("[data-part=head]").forEach((el) => el.setAttribute("d", pose.head));
      svg.current!
        .querySelectorAll("[data-part=ear]")
        .forEach((el, i) => el.setAttribute("d", i ? mirrored(pose.inner) : pose.inner));
    },
    [svg]
  );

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

  const flick = useCallback(
    (current: Ears) => {
      const rest = poseOf(current);
      earsTo(between(rest, poseOf("flat"), 0.35), 90);
      flickTimer.current = setTimeout(() => earsTo(rest, 140), 110);
    },
    [earsTo]
  );

  useLayoutEffect(() => {
    const to = poseOf(ears);
    stopEars();
    if (!live || !drawn.current) return drawEars(to);
    // The new pose has just been rendered: put the old one back and move from there.
    drawEars(drawn.current);
    earsTo(to, EARS_MS);
  }, [ears, cat, live, drawEars, earsTo, stopEars]);

  useEffect(() => stopEars, [stopEars]);

  return { flick };
}

/** Tracks a nearby pointer once per animation frame and aims the cat's pupils. */
export function useCatGaze(
  svg: RefObject<SVGSVGElement | null>,
  watching: boolean,
  playing: RefObject<Act | null>,
  mood: Mood
) {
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
  }, [svg, playing]);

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
  }, [watching, aim, svg]);

  // A render may have drawn new eyes.
  useLayoutEffect(aim);

  const openEyes = near && mood !== "needs-you" && mood !== "asleep";
  return { gaze, openEyes };
}

/** Handles petting clicks, treats, sound playback, and the cat's short word puff. */
export function useCatPetting(
  playing: RefObject<Act | null>,
  play: (next: Act, ms: number, then?: () => void) => void,
  onWake?: () => void
) {
  const [words, setWords] = useState<{ text: string; n: number } | null>(null);
  const wordsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const clicks = useRef<number[]>([]);

  const say = useCallback((text: string) => {
    clearTimeout(wordsTimer.current);
    setWords((before) => ({ text, n: (before?.n ?? 0) + 1 }));
    wordsTimer.current = setTimeout(() => setWords(null), WORDS_MS);
  }, []);

  useEffect(() => () => clearTimeout(wordsTimer.current), []);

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

  return { words, petHim, feed };
}
