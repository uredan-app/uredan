import type * as React from "react";

import { cn } from "../lib/utils";

export type AlphaBannerProps = Omit<React.ComponentProps<"aside">, "children">;

function AlphaBanner({ className, ...props }: AlphaBannerProps) {
  return (
    <aside
      aria-label="Alpha notice"
      data-slot="alpha-banner"
      className={cn(
        "flex w-full items-start justify-center gap-2 border-y border-border bg-muted/70 py-2 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] text-xs leading-5 text-foreground",
        className
      )}
      {...props}
    >
      <span className="shrink-0 rounded-full border border-border bg-background px-2 py-0.5 text-[0.6875rem] leading-4 font-semibold">
        Alpha
      </span>
      <p>
        <strong className="font-medium">Uredan is in alpha.</strong> Access is free with no time
        limit until subscriptions launch.
      </p>
    </aside>
  );
}

export { AlphaBanner };
