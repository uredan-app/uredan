import type * as React from "react";

import { cn } from "../lib/utils";
import { Badge, type BadgeProps } from "./badge";

const ALPHA_NOTICE_STORAGE_KEY = "uredan.alphaNotice.dismissed.v1";

const alphaNoticeBootScript = `
(() => {
  try {
    if (window.localStorage.getItem(${JSON.stringify(ALPHA_NOTICE_STORAGE_KEY)}) === "true") {
      document.documentElement.dataset.alphaNoticeDismissed = "true";
    }
  } catch {}
})();
`;

export type AlphaFlagProps = Omit<BadgeProps, "children" | "variant">;

function AlphaFlag({
  className,
  "aria-label": ariaLabel,
  "aria-hidden": ariaHidden,
  ...props
}: AlphaFlagProps) {
  return (
    <Badge
      variant="outline"
      aria-label={ariaHidden ? undefined : (ariaLabel ?? "Alpha version")}
      aria-hidden={ariaHidden}
      data-slot="alpha-flag"
      className={cn("h-5 px-1.5 text-[0.625rem] font-semibold leading-4", className)}
      {...props}
    >
      Alpha
    </Badge>
  );
}

export type AlphaIdentityProps = React.ComponentProps<"span"> & {
  flagClassName?: string;
};

function AlphaIdentity({ children, className, flagClassName, ...props }: AlphaIdentityProps) {
  return (
    <span
      data-slot="alpha-identity"
      className={cn("relative inline-flex w-fit shrink-0 align-middle", className)}
      {...props}
    >
      {children}
      <AlphaFlag
        data-alpha-identity-flag
        className={cn(
          "pointer-events-none absolute top-0 right-0 z-10 h-4 min-w-0 translate-x-1/2 -translate-y-1/2 px-1 text-[0.5rem] leading-3 shadow-sm",
          flagClassName
        )}
      />
    </span>
  );
}

function AlphaNoticeBootScript() {
  return (
    <script
      id="uredan-alpha-notice-state"
      dangerouslySetInnerHTML={{ __html: alphaNoticeBootScript }}
    />
  );
}

export type AlphaBannerProps = Omit<React.ComponentProps<"aside">, "children"> & {
  dismissAction?: React.ReactNode;
};

function AlphaBanner({ className, dismissAction, ...props }: AlphaBannerProps) {
  return (
    <aside
      aria-label="Alpha notice"
      data-slot="alpha-banner"
      className={cn(
        "flex w-full items-start justify-center gap-2 border-y border-border bg-muted/70 py-2 pr-[max(0.5rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] text-xs leading-5 text-foreground sm:pr-[max(1rem,env(safe-area-inset-right))]",
        className
      )}
      {...props}
    >
      <div className="flex min-w-0 items-start gap-2">
        <AlphaFlag aria-hidden="true" />
        <p>
          <strong className="font-medium">Uredan is in alpha.</strong> Access is free with no time
          limit until subscriptions launch.
        </p>
      </div>
      {dismissAction ? <div className="-my-1 shrink-0">{dismissAction}</div> : null}
    </aside>
  );
}

export { ALPHA_NOTICE_STORAGE_KEY, AlphaBanner, AlphaFlag, AlphaIdentity, AlphaNoticeBootScript };
