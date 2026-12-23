import { useId, type Ref } from "react";
import { useCat, type Cat } from "../../lib/lookSettings";
import { openPupil } from "./catDrawing";
import {
  COAT,
  EYE_ASLEEP,
  EYE_SLOW,
  FACE,
  HEAD,
  INNER_EAR,
  LID,
  LID_OPEN,
  PAW,
  STRIPE,
  STRIPE_DOWN,
  STRIPE_UP,
  WIDE,
} from "./catPaths";
import { mirrored } from "./mirrored";

export type Mood = "calm" | "working" | "needs-you" | "looking" | "asleep" | "done" | "wrong";

/** Eyes that show for a moment, instead of those of his mood. */
export type Eyes = "open" | "slow" | "shut";
export type Ears = keyof typeof HEAD;

export function earsOf(mood: Mood, cat: Cat): Ears {
  if (mood === "wrong") return "flat";
  return cat === "gray" ? "mid" : "up";
}

const SAYS: Record<Mood, string> = {
  calm: "",
  working: ", awake",
  "needs-you": ", something needs you",
  looking: ", looking",
  asleep: ", asleep",
  done: ", pleased",
  wrong: ", something went wrong",
};

/** Spoken mood suffix for the cat's accessible name. */
export function moodLabel(mood: Mood): string {
  return SAYS[mood];
}

function Pair({ d, className, part }: { d: string; className: string; part?: string }) {
  return (
    <>
      <path className={className} data-part={part} d={d} />
      <path className={className} data-part={part} d={mirrored(d)} />
    </>
  );
}

function face(cat: Cat, open: boolean): string {
  const whole = open ? FACE.open : FACE.shut;
  if (cat === "bw") return whole;
  const [up, down] = STRIPE[cat];
  return open ? whole.replace(STRIPE_DOWN, down) : whole.replace(STRIPE_UP, up);
}

function Eyes({ cat, mood, show }: { cat: Cat; mood: Mood; show: Eyes | undefined }) {
  if (show === "shut" || show === "slow") {
    return <Pair d={show === "shut" ? EYE_ASLEEP : EYE_SLOW} className="cat-line" />;
  }
  const asks = mood === "needs-you";
  if (asks || cat === "gray") {
    const gaze = asks ? 0 : mood === "wrong" ? 4 : -2.5;
    return (
      <g data-eyes={asks ? "green" : "amber"}>
        <Pair d={WIDE.eye} className="cat-iris" />
        {/* The mouse moves this group; the resting look is in the drawing. */}
        <g data-part="gaze">
          {cat === "gray" ? (
            [48.9, 86.1].map((x) => (
              <ellipse key={x} className="cat-dark" cx={x + gaze} cy={52.5} rx={6.6} ry={7.6} />
            ))
          ) : (
            <Pair d={WIDE.pup} className="cat-dark" />
          )}
        </g>
        <Pair d={WIDE.lid} className="cat-dark" />
      </g>
    );
  }
  if (mood === "calm" && show !== "open") return <Pair d={LID} className="cat-dark" />;
  const gaze = mood === "wrong" ? 3.8 : 0;
  return (
    <>
      <Pair d={LID_OPEN} className="cat-dark" />
      {[49.3, 85.7].map((x) => (
        <path key={x} className="cat-dark" data-part="pupil" data-x={x} data-rest={x + gaze} d={openPupil(x + gaze, 0)} />
      ))}
    </>
  );
}

/** The cat: Tony, his brother, or a plain one. */
export function Tony({
  mood,
  width,
  paws = false,
  cat: wanted,
  eyes,
  ears: held,
  svgRef,
  hidden,
}: {
  mood: Mood;
  width: number;
  /** Holding the edge of what is below him. */
  paws?: boolean;
  cat?: Cat;
  eyes?: Eyes;
  /** Ears that show for a moment, instead of those of his mood. */
  ears?: Ears;
  /** Not read aloud: what holds him says it. */
  hidden?: boolean;
  svgRef?: Ref<SVGSVGElement>;
}) {
  const chosen = useCat();
  const cat = wanted ?? chosen;
  const clip = useId();
  const ears = held ?? earsOf(mood, cat);
  const show = eyes ?? (mood === "asleep" ? "shut" : mood === "done" ? "slow" : undefined);
  const wide = mood === "needs-you" || cat === "gray";
  return (
    <svg
      ref={svgRef}
      role="img"
      aria-hidden={hidden || undefined}
      aria-label={(cat === "gray" ? "Asteroid Destroyer" : "Tony") + SAYS[mood]}
      data-cat={cat}
      data-mood={mood}
      width={width}
      viewBox={`0 2 135 ${paws ? 70 : 65}`}
      className="cat"
    >
      <path className="cat-fur" data-part="head" d={HEAD[ears]} />
      <Pair d={INNER_EAR[ears]} className="cat-ear" part="ear" />
      {cat !== "bw" && (
        <>
          <clipPath id={clip}>
            <path data-part="head" d={HEAD[ears]} />
          </clipPath>
          <g clipPath={`url(#${clip})`}>
            {COAT[cat].map((d) => (
              <path key={d} className="cat-stripe" d={d} />
            ))}
          </g>
        </>
      )}
      <path className="cat-white" d={face(cat, !wide && show !== "shut" && show !== "slow")} />
      <Eyes cat={cat} mood={mood} show={show} />
      {paws && <Pair d={PAW} className="cat-white cat-paw" />}
    </svg>
  );
}
