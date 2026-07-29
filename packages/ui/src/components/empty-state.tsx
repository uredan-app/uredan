import type { ReactNode } from "react";

import { cn } from "../lib/utils";

export type EmptyStateProps = {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  headingLevel?: 2 | 3;
  compact?: boolean;
  className?: string;
};

function EmptyState({
  icon,
  title,
  description,
  action,
  headingLevel = 3,
  compact = false,
  className
}: EmptyStateProps) {
  const Title = headingLevel === 2 ? "h2" : "h3";

  return (
    <div
      data-slot="empty-state"
      className={cn(
        "flex w-full flex-col items-center justify-center text-center",
        compact ? "gap-2 px-4 py-8" : "gap-3 px-6 py-14",
        className
      )}
    >
      {icon ? (
        <span
          aria-hidden="true"
          className="grid size-9 place-content-center rounded-full bg-muted text-muted-foreground [&_svg]:size-4"
        >
          {icon}
        </span>
      ) : null}
      <div className="space-y-1">
        <Title className="text-sm font-medium text-foreground">{title}</Title>
        {description ? (
          <p className="mx-auto max-w-64 text-sm leading-5 text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  );
}

export { EmptyState };
