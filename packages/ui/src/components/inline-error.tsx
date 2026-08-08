import type * as React from "react";

import { cn } from "../lib/utils";

function InlineError({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      role="alert"
      className={cn(
        "rounded-md border border-error-border bg-error-surface px-3 py-2 text-sm leading-5 text-error-foreground",
        className
      )}
      {...props}
    />
  );
}

export { InlineError };
