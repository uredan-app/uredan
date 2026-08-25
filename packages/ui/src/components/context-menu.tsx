"use client";

import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { CheckIcon, ChevronRightIcon, MinusIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "../lib/utils";
import { KeyboardShortcut, type KeyboardShortcutProps } from "./keyboard-shortcut";

type ContextMenuRootProps = ContextMenuPrimitive.Root.Props;

function ContextMenu(props: ContextMenuRootProps) {
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />;
}

function ContextMenuPortal(props: ContextMenuPrimitive.Portal.Props) {
  return <ContextMenuPrimitive.Portal data-slot="context-menu-portal" {...props} />;
}

function ContextMenuTrigger(props: ContextMenuPrimitive.Trigger.Props) {
  return <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />;
}

function ContextMenuSub(props: ContextMenuPrimitive.SubmenuRoot.Props) {
  return <ContextMenuPrimitive.SubmenuRoot data-slot="context-menu-sub" {...props} />;
}

type ContextMenuContentProps = ContextMenuPrimitive.Popup.Props &
  Pick<ContextMenuPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset">;

function ContextMenuContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 2,
  className,
  ...props
}: ContextMenuContentProps) {
  return (
    <ContextMenuPortal>
      <ContextMenuPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-50 outline-none"
      >
        <ContextMenuPrimitive.Popup
          data-slot="context-menu-content"
          className={cn(
            "z-50 min-w-48 origin-[var(--transform-origin)] rounded-lg border border-border bg-popover p-1 text-sm text-popover-foreground shadow-lg outline-none transition-[opacity,transform] data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 motion-reduce:transition-none",
            className
          )}
          {...props}
        />
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPortal>
  );
}

function ContextMenuLabel({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="context-menu-label"
      className={cn("px-2 py-1.5 text-xs font-medium text-muted-foreground md:py-1", className)}
      {...props}
    />
  );
}

type ContextMenuItemProps = ContextMenuPrimitive.Item.Props & {
  icon: React.ReactNode;
  variant?: "default" | "destructive";
};

function ContextMenuItem({
  children,
  className,
  icon,
  variant = "default",
  ...props
}: ContextMenuItemProps) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      data-variant={variant}
      className={cn(
        "relative flex min-h-11 cursor-default select-none items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[variant=destructive]:text-error-foreground data-[variant=destructive]:data-[highlighted]:bg-error-surface md:min-h-8 md:py-1 [&_[data-slot=context-menu-item-icon]_svg]:size-4 [&_[data-slot=context-menu-item-icon]_svg]:shrink-0",
        className
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        data-slot="context-menu-item-icon"
        className="grid size-4 shrink-0 place-items-center"
      >
        {icon}
      </span>
      {children}
    </ContextMenuPrimitive.Item>
  );
}

type ContextMenuCheckboxItemProps = Omit<ContextMenuPrimitive.CheckboxItem.Props, "checked"> & {
  checked?: boolean | "mixed";
  icon: React.ReactNode;
};

function ContextMenuCheckboxItem({
  children,
  checked,
  className,
  icon,
  ...props
}: ContextMenuCheckboxItemProps) {
  const mixed = checked === "mixed";
  return (
    <ContextMenuPrimitive.CheckboxItem
      data-slot="context-menu-checkbox-item"
      data-mixed={mixed || undefined}
      checked={mixed ? false : checked}
      aria-checked={mixed ? "mixed" : checked}
      className={cn(
        "relative flex min-h-11 cursor-default select-none items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 md:min-h-8 md:py-1 [&_[data-slot=context-menu-item-icon]_svg]:size-4 [&_[data-slot=context-menu-item-icon]_svg]:shrink-0",
        className
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        data-slot="context-menu-item-icon"
        className="grid size-4 shrink-0 place-items-center"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <ContextMenuPrimitive.CheckboxItemIndicator
        keepMounted
        className={cn(
          "grid size-4 shrink-0 place-items-center opacity-0 data-[checked]:opacity-100",
          mixed && "opacity-100"
        )}
      >
        {mixed ? (
          <MinusIcon aria-hidden="true" className="size-4" />
        ) : (
          <CheckIcon aria-hidden="true" className="size-4" />
        )}
      </ContextMenuPrimitive.CheckboxItemIndicator>
    </ContextMenuPrimitive.CheckboxItem>
  );
}

type ContextMenuSubTriggerProps = ContextMenuPrimitive.SubmenuTrigger.Props & {
  icon: React.ReactNode;
};

function ContextMenuSubTrigger({
  children,
  className,
  icon,
  ...props
}: ContextMenuSubTriggerProps) {
  return (
    <ContextMenuPrimitive.SubmenuTrigger
      data-slot="context-menu-sub-trigger"
      className={cn(
        "relative flex min-h-11 cursor-default select-none items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 md:min-h-8 md:py-1 [&_[data-slot=context-menu-item-icon]_svg]:size-4 [&_[data-slot=context-menu-item-icon]_svg]:shrink-0",
        className
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        data-slot="context-menu-item-icon"
        className="grid size-4 shrink-0 place-items-center"
      >
        {icon}
      </span>
      {children}
      <ChevronRightIcon aria-hidden="true" className="ml-auto size-4 text-muted-foreground" />
    </ContextMenuPrimitive.SubmenuTrigger>
  );
}

function ContextMenuSubContent(props: ContextMenuContentProps) {
  return (
    <ContextMenuContent
      data-slot="context-menu-sub-content"
      align="start"
      alignOffset={-4}
      side="right"
      sideOffset={-4}
      {...props}
    />
  );
}

function ContextMenuSeparator({ className, ...props }: ContextMenuPrimitive.Separator.Props) {
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  );
}

function ContextMenuShortcut({ className, ...props }: KeyboardShortcutProps) {
  return (
    <KeyboardShortcut
      data-slot="context-menu-shortcut"
      className={cn("ml-auto text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuPortal,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
};
export type {
  ContextMenuCheckboxItemProps,
  ContextMenuContentProps,
  ContextMenuItemProps,
  ContextMenuRootProps,
  ContextMenuSubTriggerProps
};
