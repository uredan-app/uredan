import type { SVGProps } from "react";

import { cn } from "../lib/utils";

export type GmailIconProps = SVGProps<SVGSVGElement>;

function GmailIcon({ className, ...props }: GmailIconProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 120 96"
      className={cn("size-4 shrink-0", className)}
      {...props}
    >
      <path fill="#4285F4" d="M7.5 96H30V41.5L0 19v69.5C0 92.65 3.35 96 7.5 96Z" />
      <path fill="#34A853" d="M90 96h22.5c4.15 0 7.5-3.35 7.5-7.5V19L90 41.5V96Z" />
      <path fill="#FBBC04" d="M90 5.25V41.5L120 19V8.75C120-.53 109.4-5.82 102 0L90 5.25Z" />
      <path fill="#EA4335" d="M30 41.5V5.25L60 27.75 90 5.25V41.5L60 64 30 41.5Z" />
      <path fill="#C5221F" d="M0 8.75V19l30 22.5V5.25L18 0C10.6-5.82 0-.53 0 8.75Z" />
    </svg>
  );
}

export { GmailIcon };
