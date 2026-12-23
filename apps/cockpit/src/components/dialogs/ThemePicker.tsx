import type { KeyboardEvent, ReactElement } from "react";
import { COLOR_PROFILES, type ColorProfile } from "../../lib/colorProfiles";
import type { Theme } from "./Settings";

export function ThemePicker({
  mode,
  value,
  onChange,
}: {
  mode: Theme;
  value: ColorProfile;
  onChange: (next: ColorProfile) => void;
}): ReactElement {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 4, ArrowUp: -4 }[e.key];
    if (!delta) return;
    e.preventDefault();
    const at = COLOR_PROFILES.findIndex((p) => p.id === value);
    const next = (at + delta + COLOR_PROFILES.length) % COLOR_PROFILES.length;
    onChange(COLOR_PROFILES[next].id);
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label="Color profile"
      className="theme-grid"
      onKeyDown={onKeyDown}
    >
      {COLOR_PROFILES.map((profile) => {
        const s = profile[mode];
        const selected = profile.id === value;
        return (
          <button
            key={profile.id}
            type="button"
            role="radio"
            aria-label={profile.name}
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            className="theme-card"
            onClick={() => onChange(profile.id)}
          >
            <div
              aria-hidden="true"
              className="theme-skeleton"
              style={{ background: s.win, borderColor: s.line }}
            >
              <div className="theme-skeleton-top" style={{ borderBottomColor: s.line }}>
                <span className="theme-skeleton-pill" style={{ background: s.faint, width: 12 }} />
                <span className="theme-skeleton-pill" style={{ background: s.accent, width: 10 }} />
              </div>
              <div className="theme-skeleton-body">
                <div className="theme-skeleton-rail" style={{ borderRightColor: s.line }}>
                  <span className="theme-skeleton-dot" style={{ background: s.accent }} />
                  <span className="theme-skeleton-dot" style={{ background: s.faint }} />
                  <span className="theme-skeleton-dot" style={{ background: s.faint }} />
                </div>
                <div
                  className="theme-skeleton-list"
                  style={{ background: s.list, borderRightColor: s.line }}
                >
                  <span className="theme-skeleton-bar" style={{ background: s.sel, width: "100%" }} />
                  <span className="theme-skeleton-bar" style={{ background: s.faint, width: "78%" }} />
                  <span className="theme-skeleton-bar" style={{ background: s.faint, width: "62%" }} />
                </div>
                <div className="theme-skeleton-panes">
                  <div
                    className="theme-skeleton-pane"
                    style={{ background: s.active, borderColor: s.accent }}
                  >
                    <span className="theme-skeleton-pill" style={{ background: s.accent }} />
                    <span className="theme-skeleton-bar" style={{ background: s.ink, width: "86%" }} />
                    <span className="theme-skeleton-bar" style={{ background: s.soft, width: "64%" }} />
                  </div>
                  <div
                    className="theme-skeleton-pane"
                    style={{ background: s.pane, borderColor: s.line }}
                  >
                    <span className="theme-skeleton-bar" style={{ background: s.soft, width: "76%" }} />
                    <span className="theme-skeleton-bar" style={{ background: s.faint, width: "54%" }} />
                  </div>
                </div>
              </div>
            </div>
            <span className="theme-card-foot">
              <span
                aria-hidden="true"
                className="theme-dot"
                style={{ background: s.accent }}
              />
              <span className="theme-card-name">{profile.name}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
