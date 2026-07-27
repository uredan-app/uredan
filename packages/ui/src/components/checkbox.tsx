"use client";

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { CheckIcon } from "lucide-react";

import { cn } from "../lib/utils";

export type CheckboxProps = CheckboxPrimitive.Root.Props;

function Checkbox({ className, ...props }: CheckboxProps) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer group/checkbox grid size-11 shrink-0 place-content-center rounded-md text-primary-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 sm:size-4 sm:rounded-[4px]",
        className
      )}
      {...props}
    >
      <span className="pointer-events-none grid size-4 place-content-center rounded-[4px] border border-input bg-background transition-colors group-data-[checked]/checkbox:border-primary group-data-[checked]/checkbox:bg-primary">
        <CheckboxPrimitive.Indicator
          data-slot="checkbox-indicator"
          className="grid place-content-center"
        >
          <CheckIcon className="size-3" strokeWidth={2.5} />
        </CheckboxPrimitive.Indicator>
      </span>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
