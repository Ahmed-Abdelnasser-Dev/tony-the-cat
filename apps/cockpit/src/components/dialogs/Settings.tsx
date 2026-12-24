import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { Info, Keyboard, Palette, SlidersHorizontal } from "lucide-react";
import pkg from "../../../package.json";
import { setCopyOnSelect, useCopyOnSelect } from "../../lib/clipboardSettings";
import { setColorProfile, useColorProfile } from "../../lib/colorProfiles";
import {
  CATS,
  setAnimations,
  setCat,
  setCatSounds,
  useAnimations,
  useCat,
  useCatSounds,
  type Cat,
} from "../../lib/lookSettings";
import { api, type GraphicsState } from "../../types";
import { Tony } from "../cat/Tony";
import { ShortcutSettings } from "../ShortcutSettings";
import { Dialog, Segmented, Switch } from "../ui";
import { ThemePicker } from "./ThemePicker";

export type Theme = "dark" | "light";

export interface SettingsProps {
  open: boolean;
  theme: Theme;
  onTheme: (theme: Theme) => void;
  onClose: () => void;
  onFallbackFocus?: () => void;
}

type Section = "appearance" | "behavior" | "shortcuts" | "about";

const SECTIONS: readonly { id: Section; label: string; icon: typeof Palette }[] = [
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "behavior", label: "Behavior", icon: SlidersHorizontal },
  { id: "shortcuts", label: "Shortcuts", icon: Keyboard },
  { id: "about", label: "About", icon: Info },
];

const CAT_NAMES: Record<Cat, string> = { brown: "Tony", gray: "Asteroid Destroyer", bw: "Black and white" };

function Row({ name, note, children }: { name: string; note?: string; children: ReactNode }) {
  return (
    <div className="setting">
      <div>
        {name}
        {note && <p>{note}</p>}
      </div>
      {children}
    </div>
  );
}

function CopySetting() {
  const label = "Copy terminal text when you select it";
  return (
    <Row name={label}>
      <Switch label={label} checked={useCopyOnSelect()} onChange={setCopyOnSelect} />
    </Row>
  );
}

function AnimationsSetting() {
  return (
    <Row name="Animations">
      <Switch label="Animations" checked={useAnimations()} onChange={setAnimations} />
    </Row>
  );
}

function CatSoundsSetting() {
  return (
    <Row name="Cat sounds">
      <Switch label="Cat sounds" checked={useCatSounds()} onChange={setCatSounds} />
    </Row>
  );
}

/** Shown only on computers where Tony decides whether to use the graphics card. */
function GraphicsSetting() {
  const [state, setState] = useState<GraphicsState | null>(null);

  useEffect(() => {
    let active = true;
    void api
      .getGraphics()
      .then((s) => {
        if (active) setState(s);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!state?.available) return null;
  const change = (on: boolean) => {
    const before = state;
    setState({ ...state, on, failed: false });
    void api.setGraphics(on).catch(() => setState(before));
  };
  return (
    <Row
      name="Use the graphics card"
      note={
        state.failed
          ? "Turned off because Tony did not start properly last time."
          : "Changes apply the next time Tony starts."
      }
    >
      <Switch label="Use the graphics card" checked={state.on} onChange={change} />
    </Row>
  );
}

function Version() {
  const [version, setVersion] = useState<string>(pkg.version);
  useEffect(() => {
    let active = true;
    void getVersion()
      .then((v) => {
        if (active && v) setVersion(v);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  return (
    <p className="settings-foot">
      Tony The Cat {version}
      <br />
      Your projects are kept in workspaces.toml, in the tony-the-cat settings folder.
    </p>
  );
}

function CatSetting() {
  return (
    <>
      <p className="settings-label">Cat</p>
      <Segmented
        label="Cat"
        className="cat-choice"
        value={useCat()}
        options={CATS.map((cat) => ({
          value: cat,
          label: CAT_NAMES[cat],
          picture: <Tony mood="calm" width={64} cat={cat} />,
        }))}
        onChange={setCat}
      />
    </>
  );
}

function SettingsContent({ theme, onTheme }: { theme: Theme; onTheme: (theme: Theme) => void }) {
  const [section, setSection] = useState<Section>("appearance");
  const profile = useColorProfile();
  const baseId = useId();

  const onTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!delta) return;
    e.preventDefault();
    const at = SECTIONS.findIndex((s) => s.id === section);
    const next = (at + delta + SECTIONS.length) % SECTIONS.length;
    setSection(SECTIONS[next].id);
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div className="settings-shell">
      <div
        role="tablist"
        aria-label="Settings sections"
        aria-orientation="vertical"
        className="settings-nav"
        onKeyDown={onTabKeyDown}
      >
        {SECTIONS.map(({ id, label, icon: Icon }) => {
          const active = section === id;
          return (
            <button
              key={id}
              id={`${baseId}-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`${baseId}-panel-${id}`}
              tabIndex={active ? 0 : -1}
              className="settings-tab"
              onClick={() => setSection(id)}
            >
              <Icon size={15} aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      <div
        id={`${baseId}-panel-${section}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${section}`}
        className="settings-panel"
      >
        {section === "appearance" && (
          <>
            <Row name="Mode">
              <Segmented
                label="Appearance"
                value={theme}
                options={[
                  { value: "dark", label: "Dark" },
                  { value: "light", label: "Light" },
                ]}
                onChange={onTheme}
              />
            </Row>
            <p className="settings-label">Color profile</p>
            <ThemePicker mode={theme} value={profile} onChange={setColorProfile} />
            <CatSetting />
          </>
        )}

        {section === "behavior" && (
          <>
            <AnimationsSetting />
            <CatSoundsSetting />
            <CopySetting />
            <GraphicsSetting />
          </>
        )}

        {section === "shortcuts" && <ShortcutSettings />}

        {section === "about" && <Version />}
      </div>
    </div>
  );
}

export function Settings({ open, theme, onTheme, onClose, onFallbackFocus }: SettingsProps) {
  return (
    <Dialog open={open} title="Settings" width={620} onClose={onClose} onFallbackFocus={onFallbackFocus}>
      <SettingsContent theme={theme} onTheme={onTheme} />
    </Dialog>
  );
}
