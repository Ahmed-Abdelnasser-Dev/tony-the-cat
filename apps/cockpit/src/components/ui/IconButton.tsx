import type { ComponentProps } from "react";

export interface IconButtonProps extends Omit<ComponentProps<"button">, "title" | "aria-label"> {
  /** The spoken name, also shown as the tooltip. */
  label: string;
  shortcut?: string | null;
  small?: boolean;
  /** For buttons that stay on, such as "show the list". */
  pressed?: boolean;
}

export function IconButton({
  label,
  shortcut,
  small,
  pressed,
  className = "",
  ...rest
}: IconButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      aria-label={label}
      aria-pressed={pressed}
      data-tip={label}
      data-tip-key={shortcut ?? undefined}
      data-small={small || undefined}
      className={`ui-icon-button ${className}`}
    />
  );
}
