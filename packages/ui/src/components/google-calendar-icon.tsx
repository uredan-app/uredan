import type { ComponentProps } from "react";

import { cn } from "../lib/utils";

export type GoogleCalendarIconProps = Omit<ComponentProps<"img">, "alt" | "src">;

function GoogleCalendarIcon({ className, ...props }: GoogleCalendarIconProps) {
  return (
    <img
      src="/providers/google-calendar.svg"
      alt=""
      aria-hidden="true"
      className={cn("size-4 shrink-0", className)}
      {...props}
    />
  );
}

export { GoogleCalendarIcon };
