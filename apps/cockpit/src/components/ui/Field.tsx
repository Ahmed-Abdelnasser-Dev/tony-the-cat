import type { ComponentProps, ReactNode } from "react";

export interface FieldProps extends ComponentProps<"input"> {
  icon?: ReactNode;
  /** Shown after the text, such as a clear button. */
  end?: ReactNode;
  invalid?: boolean;
}

/** A one-line text field. */
export function Field({ icon, end, invalid, className = "", ...rest }: FieldProps) {
  return (
    <label className={`ui-field ${className}`} data-invalid={invalid || undefined}>
      {icon}
      <input {...rest} aria-invalid={invalid || undefined} />
      {end}
    </label>
  );
}
