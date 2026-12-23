import type { ComponentProps } from "react";

export interface ButtonProps extends ComponentProps<"button"> {
  /** `main` is the one green button of a screen. */
  kind?: "plain" | "main" | "danger" | "quiet";
  small?: boolean;
}

export function Button({ kind = "plain", small, className = "", ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      data-kind={kind}
      data-small={small || undefined}
      className={`ui-button ${className}`}
    />
  );
}
