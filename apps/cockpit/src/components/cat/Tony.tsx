import { useId } from "react";
import { useCat, type Cat } from "../../lib/lookSettings";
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

export type Mood = "calm" | "needs-you" | "looking" | "asleep" | "done" | "wrong";

const SAYS: Record<Mood, string> = {
  calm: "",
  "needs-you": ", something needs you",
  looking: ", looking",
  asleep: ", asleep",
  done: ", pleased",
  wrong: ", something went wrong",
};

function Pair({ d, className }: { d: string; className: string }) {
  return (
    <>
      <path className={className} d={d} />
      <path className={className} d={mirrored(d)} />
    </>
  );
}

function face(cat: Cat, open: boolean): string {
  const whole = open ? FACE.open : FACE.shut;
  if (cat === "bw") return whole;
  const [up, down] = STRIPE[cat];
  return open ? whole.replace(STRIPE_DOWN, down) : whole.replace(STRIPE_UP, up);
}

function Eyes({ cat, mood }: { cat: Cat; mood: Mood }) {
  if (mood === "asleep" || mood === "done") {
    return <Pair d={mood === "asleep" ? EYE_ASLEEP : EYE_SLOW} className="cat-line" />;
  }
  const asks = mood === "needs-you";
  if (asks || cat === "gray") {
    const gaze = asks ? 0 : mood === "wrong" ? 4 : -2.5;
    return (
      <g data-eyes={asks ? "green" : "amber"}>
        <Pair d={WIDE.eye} className="cat-iris" />
        {cat === "gray" ? (
          [48.9, 86.1].map((x) => (
            <ellipse key={x} className="cat-dark" cx={x + gaze} cy={52.5} rx={6.6} ry={7.6} />
          ))
        ) : (
          <Pair d={WIDE.pup} className="cat-dark" />
        )}
        <Pair d={WIDE.lid} className="cat-dark" />
      </g>
    );
  }
  if (mood === "calm") return <Pair d={LID} className="cat-dark" />;
  const gaze = mood === "wrong" ? 3.8 : 0;
  return (
    <>
      <Pair d={LID_OPEN} className="cat-dark" />
      {[49.3 + gaze, 85.7 + gaze].map((x) => (
        <path
          key={x}
          className="cat-dark"
          d={`M${x - 6.4} 47.5C${x - 6.6} 54.5 ${x - 3.8} 58.2 ${x} 58.2C${x + 3.8} 58.2 ${x + 6.6} 54.5 ${x + 6.4} 47.5Z`}
        />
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
}: {
  mood: Mood;
  width: number;
  /** Holding the edge of what is below him. */
  paws?: boolean;
  cat?: Cat;
}) {
  const chosen = useCat();
  const cat = wanted ?? chosen;
  const clip = useId();
  const ears = mood === "wrong" ? "flat" : cat === "gray" ? "mid" : "up";
  const wide = mood === "needs-you" || cat === "gray";
  return (
    <svg
      role="img"
      aria-label={(cat === "gray" ? "Asteroid Destroyer" : "Tony") + SAYS[mood]}
      data-cat={cat}
      data-mood={mood}
      width={width}
      viewBox={`0 2 135 ${paws ? 70 : 65}`}
      className="cat"
    >
      <path className="cat-fur" d={HEAD[ears]} />
      <Pair d={INNER_EAR[ears]} className="cat-ear" />
      {cat !== "bw" && (
        <>
          <clipPath id={clip}>
            <path d={HEAD[ears]} />
          </clipPath>
          <g clipPath={`url(#${clip})`}>
            {COAT[cat].map((d) => (
              <path key={d} className="cat-stripe" d={d} />
            ))}
          </g>
        </>
      )}
      <path className="cat-white" d={face(cat, !wide && mood !== "asleep" && mood !== "done")} />
      <Eyes cat={cat} mood={mood} />
      {paws && <Pair d={PAW} className="cat-white cat-paw" />}
    </svg>
  );
}
