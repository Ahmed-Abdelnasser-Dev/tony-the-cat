import { useState } from "react";
import { AppWindow } from "lucide-react";
import type { IntegrationItem } from "../../types";
import { IconButton, Menu } from "../ui";

export interface AppsButtonProps {
  /** `null` without an open project. */
  projectName: string | null;
  apps: IntegrationItem[];
  onLaunch: (appId: string) => void;
}

/** Opens the project in another app on this computer. */
export function AppsButton({ projectName, apps, onLaunch }: AppsButtonProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <IconButton
        label="Open in another app"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={(e) => {
          const button = e.currentTarget;
          setAnchor((open) => (open ? null : button));
        }}
      >
        <AppWindow size={18} aria-hidden="true" />
      </IconButton>
      {anchor && (
        <Menu
          label="Open in another app"
          anchor={anchor}
          side="below-end"
          onClose={() => setAnchor(null)}
          items={[
            { heading: projectName ? `Open ${projectName} in` : "Open" },
            ...apps.map((app) => ({
              label: app.name,
              icon: <AppWindow size={16} />,
              note: app.available ? undefined : "not installed",
              disabled: !app.available,
              onSelect: () => onLaunch(app.id),
            })),
          ]}
        />
      )}
    </>
  );
}
