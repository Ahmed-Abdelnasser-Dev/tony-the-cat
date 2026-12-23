import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useDialogFocus } from "../../lib/dialogFocus";
import { IconButton } from "./IconButton";
import { useLeaveCopy } from "./useLeaveCopy";

export interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  /** Takes the focus when what opened the dialog is gone. */
  onFallbackFocus?: () => void;
  /** A question that must be answered: no close button, and it is read out at once. */
  alert?: boolean;
  width?: number;
  /** Near the top instead of in the middle, for windows that grow while typing. */
  top?: boolean;
  /** Draws no title row; `title` is still the spoken name. */
  bare?: boolean;
  children?: ReactNode;
  footer?: ReactNode;
}

export function Dialog(props: DialogProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  useDialogFocus(props.open, props.onClose, {
    containerRef: ref,
    onFallbackFocus: props.onFallbackFocus,
  });
  return props.open ? <OpenDialog {...props} panel={ref} /> : null;
}

function OpenDialog({
  title,
  onClose,
  alert,
  width = 440,
  top,
  bare,
  children,
  footer,
  panel,
}: DialogProps & { panel: React.RefObject<HTMLDivElement | null> }) {
  const titleId = useId();
  const veil = useRef<HTMLDivElement | null>(null);
  useLeaveCopy(veil);

  useEffect(() => {
    const el = panel.current;
    if (!el || el.contains(document.activeElement)) return;
    // The safe answer comes first in every footer.
    (
      el.querySelector<HTMLElement>("[data-autofocus]") ??
      el.querySelector<HTMLElement>(".ui-dialog-body input:not(:disabled)") ??
      el.querySelector<HTMLElement>('[data-dialog-actions="true"] button:not(:disabled)') ??
      el
    ).focus();
  }, [panel]);

  return (
    <div
      ref={veil}
      className="ui-veil"
      data-top={top || undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div
        ref={panel}
        role={alert ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={bare ? undefined : titleId}
        aria-label={bare ? title : undefined}
        aria-describedby={alert ? `${titleId}-text` : undefined}
        tabIndex={-1}
        className="ui-dialog modal-enter"
        data-bare={bare || undefined}
        style={{ width }}
      >
        {!bare && (
          <div className="ui-dialog-title">
            <h2 id={titleId}>{title}</h2>
            {!alert && (
              <IconButton small label="Close" shortcut="Esc" onClick={onClose}>
                <X size={16} aria-hidden="true" />
              </IconButton>
            )}
          </div>
        )}
        <div id={`${titleId}-text`} className="ui-dialog-body">{children}</div>
        {footer && (
          <div className="ui-dialog-actions" data-dialog-actions="true">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
