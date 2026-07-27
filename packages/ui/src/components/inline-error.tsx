import * as React from "react";

import { cn } from "../lib/utils";

function InlineError({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      role="alert"
      className={cn(
        "rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm leading-5 text-red-800",
        className
      )}
      {...props}
    />
  );
}

export { InlineError };
