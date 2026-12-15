import { useRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useDialogFocus } from "./dialogFocus";

function TestDialog({
  open,
  onClose,
  onFallbackFocus,
}: {
  open: boolean;
  onClose: () => void;
  onFallbackFocus?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(open, onClose, { containerRef, onFallbackFocus });
  if (!open) return null;
  return (
    <div ref={containerRef} role="alertdialog" aria-modal="true">
      <div data-dialog-actions="true">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" autoFocus onClick={onClose}>
          Confirm
        </button>
      </div>
    </div>
  );
}

describe("useDialogFocus", () => {
  it("traps Tab and Shift+Tab inside the dialog and supports Left/Right arrows", () => {
    const onClose = vi.fn();
    render(
      <div>
        <button type="button">Outside</button>
        <TestDialog open={true} onClose={onClose} />
      </div>
    );

    const cancel = screen.getByRole("button", { name: "Cancel" });
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(document.activeElement).toBe(confirm);

    // Tab from last wraps to first
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(cancel);

    // Shift+Tab from first wraps to last
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(confirm);

    // ArrowLeft moves from Confirm to Cancel
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(cancel);

    // ArrowRight moves back to Confirm
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(document.activeElement).toBe(confirm);

    // Escape closes
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onFallbackFocus when the opener element was removed from the DOM", () => {
    const onFallback = vi.fn();
    const { rerender } = render(
      <div>
        <button type="button">Delete target</button>
        <TestDialog open={false} onClose={vi.fn()} onFallbackFocus={onFallback} />
      </div>
    );

    const opener = screen.getByRole("button", { name: "Delete target" });
    opener.focus();

    // Open dialog while opener is focused
    rerender(
      <div>
        <button type="button">Delete target</button>
        <TestDialog open={true} onClose={vi.fn()} onFallbackFocus={onFallback} />
      </div>
    );

    // Close dialog AND remove opener (simulating confirmed delete)
    rerender(
      <div>
        <TestDialog open={false} onClose={vi.fn()} onFallbackFocus={onFallback} />
      </div>
    );

    expect(onFallback).toHaveBeenCalledTimes(1);
  });

  it("calls onFallbackFocus when the opener was document.body", () => {
    const onFallback = vi.fn();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const { rerender } = render(
      <div>
        <TestDialog open={false} onClose={vi.fn()} onFallbackFocus={onFallback} />
      </div>
    );

    rerender(
      <div>
        <TestDialog open={true} onClose={vi.fn()} onFallbackFocus={onFallback} />
      </div>
    );

    rerender(
      <div>
        <TestDialog open={false} onClose={vi.fn()} onFallbackFocus={onFallback} />
      </div>
    );

    expect(onFallback).toHaveBeenCalledTimes(1);
  });
});
