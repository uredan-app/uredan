"use client";

import { LoaderCircleIcon, SparklesIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip";

export type AiSuggestionButtonProps = {
  label: string;
  loadingLabel: string;
  loading?: boolean;
  disabled?: boolean;
  className?: string;
  onClick: () => void;
};

function AiSuggestionButton({
  label,
  loadingLabel,
  loading = false,
  disabled = false,
  className,
  onClick
}: AiSuggestionButtonProps) {
  const accessibleLabel = loading ? loadingLabel : label;
  const isDisabled = disabled || loading;

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          disabled={isDisabled}
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={accessibleLabel}
              aria-busy={loading || undefined}
              disabled={isDisabled}
              data-ai-suggestion-button
              className={cn("text-muted-foreground", className)}
              onClick={onClick}
            />
          }
        >
          {loading ? (
            <LoaderCircleIcon
              className="animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : (
            <SparklesIcon aria-hidden="true" />
          )}
        </TooltipTrigger>
        <TooltipContent>{accessibleLabel}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export { AiSuggestionButton };
