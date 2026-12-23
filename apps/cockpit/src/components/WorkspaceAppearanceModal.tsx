import { useMemo, useState, type CSSProperties } from "react";
import { Check, Search, X } from "lucide-react";
import type { DesktopWorkspace } from "../types";
import {
  getWorkspaceColorSwatch,
  getWorkspaceIconComponent,
  WORKSPACE_COLORS,
  WORKSPACE_ICON_CATEGORIES,
  WORKSPACE_ICONS,
} from "../lib/workspaceAppearance";
import { shortName } from "./frame/shortName";
import { Button, Dialog, Field } from "./ui";

export interface WorkspaceAppearanceModalProps {
  workspace: DesktopWorkspace | null;
  onSave: (workspaceId: string, icon: string | null, color: string | null) => Promise<void> | void;
  onClose: () => void;
  onFallbackFocus?: () => void;
}

export function WorkspaceAppearanceModal({ workspace, ...rest }: WorkspaceAppearanceModalProps) {
  return workspace ? <Look key={workspace.id} workspace={workspace} {...rest} /> : null;
}

function Look({
  workspace,
  onSave,
  onClose,
  onFallbackFocus,
}: WorkspaceAppearanceModalProps & { workspace: DesktopWorkspace }) {
  const [look, setLook] = useState({ icon: workspace.icon ?? null, color: workspace.color ?? null });
  const [query, setQuery] = useState("");

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return WORKSPACE_ICON_CATEGORIES.filter((c) => c.id !== "all")
      .map((category) => ({
        ...category,
        icons: WORKSPACE_ICONS.filter(
          (i) =>
            i.category === category.id &&
            [i.label, i.id, i.keywords, category.label].some((text) => text.toLowerCase().includes(q))
        ),
      }))
      .filter((c) => c.icons.length > 0);
  }, [query]);

  const change = (part: Partial<typeof look>) => {
    const next = { ...look, ...part };
    setLook(next);
    void onSave(workspace.id, next.icon, next.color);
  };

  const Icon = getWorkspaceIconComponent(look.icon);
  const swatch = getWorkspaceColorSwatch(look.color);
  return (
    <Dialog
      open
      title="Icon and color"
      width={480}
      onClose={onClose}
      onFallbackFocus={onFallbackFocus}
      footer={
        <>
          <Button kind="quiet" onClick={() => change({ icon: null, color: null })}>
            Use the default
          </Button>
          <Button kind="main" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="look">
        <div className="look-preview">
          <div
            aria-current
            className="rail-project"
            style={swatch ? ({ "--own-dark": swatch.darkFg, "--own-light": swatch.lightFg } as CSSProperties) : undefined}
          >
            <span className="rail-tile">
              <Icon size={20} aria-hidden="true" />
            </span>
            <span className="rail-name">
              {shortName(workspace.name).map((line) => (
                <span key={line}>{line}</span>
              ))}
            </span>
          </div>
        </div>
        <div role="group" aria-label="Color" className="look-colors">
          <button
            type="button"
            aria-label="No color"
            data-tip="No color"
            aria-pressed={look.color === null}
            className="look-none"
            onClick={() => change({ color: null })}
          >
            <X size={14} aria-hidden="true" />
          </button>
          {WORKSPACE_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-label={c.label}
              data-tip={c.label}
              aria-pressed={look.color === c.id}
              style={{ background: c.darkFg }}
              onClick={() => change({ color: c.id })}
            >
              {look.color === c.id && <Check size={14} color="var(--color-on-swatch)" strokeWidth={2.75} aria-hidden="true" />}
            </button>
          ))}
        </div>
        <Field
          type="search"
          icon={<Search size={16} aria-hidden="true" />}
          aria-label="Search icons"
          placeholder="Search icons"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="look-icons">
          {groups.length === 0 && <p className="ui-menu-heading">{`No icon called "${query.trim()}"`}</p>}
          {groups.map((group) => (
            <div key={group.id} role="group" aria-label={group.label}>
              <p aria-hidden="true" className="ui-menu-heading">
                {group.label}
              </p>
              <div>
                {group.icons.map(({ id, label, Icon: Choice }) => (
                  <button
                    key={id}
                    type="button"
                    aria-label={label}
                    data-tip={label}
                    aria-pressed={(look.icon ?? "folder") === id}
                    onClick={() => change({ icon: id })}
                  >
                    <Choice size={20} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
