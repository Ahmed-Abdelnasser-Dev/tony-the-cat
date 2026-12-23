import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useCat } from "../../lib/lookSettings";
import { useStill } from "../../lib/motion";
import { blend, gazeAt, openPupil } from "./catDrawing";
import { HEAD, INNER_EAR } from "./catPaths";
import { mirrored } from "./mirrored";
import { earsOf, Tony, type Ears, type Eyes, type Mood } from "./Tony";

const LOOK_AROUND_MS = 3200;
const BLINK_MS = 130;
const HOP_MS = 420;
const SLOW_BLINK_MS = 900;
const KNEAD_MS = 3200;
const KNEAD_EVERY_MS = 10_000;
const EARS_MS = 160;

/** Something he does for a moment. */
interface Act {
  name: "blink" | "hop" | "knead";
  eyes?: Eyes;
}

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

/** The cat, alive: the drawing follows the mood, and moves only while someone can see it. */
export function LiveCat({
  mood,
  width,
  paws = false,
  active,
}: {
  mood: Mood;
  width: number;
  paws?: boolean;
  active: boolean;
}) {
  const cat = useCat();
  const still = useStill();
  const live = active && !still;
  const svg = useRef<SVGSVGElement>(null);

  const [act, setAct] = useState<Act | null>(null);
  const actTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const busy = useRef(false);
  /** Back to the mood of this moment. */
  const settle = useCallback(() => {
    clearTimeout(actTimer.current);
    busy.current = false;
    setAct(null);
  }, []);
  const play = useCallback(
    (name: Act["name"], ms: number, eyes?: Eyes) => {
      clearTimeout(actTimer.current);
      busy.current = true;
      setAct({ name, eyes });
      actTimer.current = setTimeout(settle, ms);
    },
    [settle]
  );

  const kneaded = useRef(-Infinity);
  const knead = useCallback(() => {
    if (Date.now() - kneaded.current < KNEAD_EVERY_MS) return false;
    kneaded.current = Date.now();
    play("knead", KNEAD_MS);
    return true;
  }, [play]);

  const was = useRef(mood);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = mood;
    const changed = before !== mood;
    // In a window that is only behind, a question or news still gets its one hop.
    const calls = changed && (mood === "needs-you" || mood === "done") && !still && !document.hidden;
    if (!live && !calls) return settle();
    if (!changed) return;
    settle();
    if (mood === "needs-you") play("hop", HOP_MS);
    else if (mood === "done") play("hop", SLOW_BLINK_MS, "slow");
    else if (before === "asleep" && (mood === "calm" || mood === "working")) play("hop", HOP_MS, "slow");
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
  const ears = earsOf(mood, cat);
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
    const at = gaze.current;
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
      if (!next && !gaze.current) return;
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
      if (busy.current) return;
      const chance = Math.random();
      if (mood === "working" && chance < 0.35 && !gaze.current && knead()) return;
      if (chance < 0.62) play("blink", BLINK_MS, "slow");
      else if (chance < 0.75 && ears !== "flat") {
        const rest = poseOf(ears);
        earsTo(between(rest, poseOf("flat"), 0.35), 90);
        flickTimer.current = setTimeout(() => earsTo(rest, 140), 110);
      }
    }, LOOK_AROUND_MS);
    return () => clearInterval(timer);
  }, [watching, mood, ears, play, knead, earsTo]);

  return (
    <span className="cat-live" data-act={act?.name} data-paws={paws || undefined}>
      <Tony
        svgRef={svg}
        mood={mood}
        width={width}
        paws
        eyes={act?.eyes ?? (near && mood !== "needs-you" && mood !== "asleep" ? "open" : undefined)}
      />
    </span>
  );
}
