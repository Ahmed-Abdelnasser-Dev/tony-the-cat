import type { ReactNode } from "react";

const ARC_RADIUS = 38;
const ARC_LENGTH = Math.PI * ARC_RADIUS;
const ARC_PATH = "M 12 52 A 38 38 0 0 1 88 52";

export interface SemiCircleGaugeProps {
  label: string;
  value: number | null;
  displayValue: string;
  sublabel?: string;
  icon?: ReactNode;
  unavailable?: boolean;
}

export function SemiCircleGauge({
  label,
  value,
  displayValue,
  sublabel,
  icon,
  unavailable = false,
}: SemiCircleGaugeProps) {
  const clamped = unavailable || value === null ? 0 : Math.min(100, Math.max(0, value));
  const rounded = Math.round(clamped);
  const high = !unavailable && value !== null && clamped >= 90;
  const dashOffset = ARC_LENGTH * (1 - clamped / 100);

  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={unavailable ? undefined : rounded}
      aria-valuetext={unavailable ? "Not available" : undefined}
      data-high={high ? "true" : undefined}
      data-unavailable={unavailable ? "true" : undefined}
      className="ui-gauge"
    >
      <div className="ui-gauge-arc">
        <svg viewBox="0 0 100 60" className="ui-gauge-svg" aria-hidden="true">
          <path d={ARC_PATH} className="ui-gauge-track" />
          <path
            d={ARC_PATH}
            className="ui-gauge-fill"
            strokeDasharray={ARC_LENGTH}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <span className="ui-gauge-value">{unavailable ? "N/A" : displayValue}</span>
      </div>
      <div className="ui-gauge-meta">
        <span className="ui-gauge-label">
          {icon && (
            <span className="ui-gauge-icon" aria-hidden="true">
              {icon}
            </span>
          )}
          <span className="ui-gauge-name">{label}</span>
        </span>
        {sublabel && (
          <span className="ui-gauge-sub" title={sublabel}>
            {sublabel}
          </span>
        )}
      </div>
    </div>
  );
}
