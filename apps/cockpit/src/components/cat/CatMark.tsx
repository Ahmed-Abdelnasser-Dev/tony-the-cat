import { useId } from "react";
import { HEAD, MARK_EYE } from "./catPaths";
import { mirrored } from "./mirrored";

/** His head in one color, for small places. */
export function CatMark({ size }: { size: number }) {
  const mask = useId();
  return (
    <svg width={size} viewBox="10 3 115 64" aria-hidden="true">
      <mask id={mask}>
        <rect x="-10" y="-10" width="160" height="160" fill="#fff" />
        <g transform="translate(0 -3)">
          <path d={MARK_EYE} />
          <path d={mirrored(MARK_EYE)} />
        </g>
      </mask>
      <path fill="currentColor" mask={`url(#${mask})`} d={HEAD.up} />
    </svg>
  );
}
