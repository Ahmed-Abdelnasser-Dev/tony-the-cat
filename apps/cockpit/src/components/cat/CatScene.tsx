import type { ReactNode } from "react";
import { useCatInScene } from "../../lib/catPlace";
import { LiveCat, useActive } from "./LiveCat";
import type { Mood } from "./Tony";

/** The middle of an empty place: Tony, one sentence and what to do next. */
export function CatScene({
  mood,
  title,
  text,
  width = 140,
  children,
}: {
  mood: Mood;
  title: ReactNode;
  text?: ReactNode;
  width?: number;
  children?: ReactNode;
}) {
  const hasCat = useCatInScene();
  const active = useActive();
  return (
    <div data-cat-scene="true" className="cat-scene">
      <div className="cat-scene-top" style={{ height: Math.round((width * 70) / 135) }}>
        {hasCat && <LiveCat mood={mood} width={width} paws active={active} />}
      </div>
      <h2>{title}</h2>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}
