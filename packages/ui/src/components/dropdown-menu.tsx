"use client";

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { CheckIcon, ChevronRightIcon, MinusIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "../lib/utils";

function DropdownMenu(props: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}

function DropdownMenuPortal(props: MenuPrimitive.Portal.Props) {
  return <MenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />;
}

function DropdownMenuTrigger({ title, ...props }: MenuPrimitive.Trigger.Props) {
  const ariaLabel = props["aria-label"];
  return (
    <MenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      title={title ?? (typeof ariaLabel === "string" ? ariaLabel : undefined)}
      {...props}
    />
  );
}

type DropdownMenuContentProps = MenuPrimitive.Popup.Props &
  Pick<MenuPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset">;

function DropdownMenuContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 6,
  className,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  ...props
}: DropdownMenuContentProps) {
  return (
    <DropdownMenuPortal>
      <MenuPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-50"
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabel ? "" : ariaLabelledBy}
          className={cn(
            "z-50 min-w-44 origin-[var(--transform-origin)] rounded-lg border border-border bg-popover p-1 text-sm text-popover-foreground shadow-lg outline-none transition-[opacity,transform] data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 motion-reduce:transition-none",
            className
          )}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </DropdownMenuPortal>
  );
}

function DropdownMenuGroup(props: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}

function DropdownMenuRadioGroup(props: MenuPrimitive.RadioGroup.Props) {
  return <MenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />;
}

function DropdownMenuSub(props: MenuPrimitive.SubmenuRoot.Props) {
  return <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />;
}

function DropdownMenuLabel({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dropdown-menu-label"
      className={cn("px-2 py-1.5 text-xs font-medium text-muted-foreground md:py-1", className)}
      {...props}
    />
  );
}

type DropdownMenuItemProps = MenuPrimitive.Item.Props & {
  icon?: React.ReactNode;
  variant?: "default" | "destructive";
};

function DropdownMenuItem({
  children,
  className,
  icon,
  variant = "default",
  ...props
}: DropdownMenuItemProps) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-variant={variant}
      className={cn(
        "relative flex min-h-11 cursor-default select-none items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[variant=destructive]:text-error-foreground data-[variant=destructive]:data-[highlighted]:bg-error-surface md:min-h-8 md:py-1 [&_[data-slot=dropdown-menu-item-icon]_svg]:size-4 [&_[data-slot=dropdown-menu-item-icon]_svg]:shrink-0",
        className
      )}
      {...props}
    >
      {icon ? (
        <span
          aria-hidden="true"
          data-slot="dropdown-menu-item-icon"
          className="grid size-4 shrink-0 place-items-center"
        >
          {icon}
        </span>
      ) : null}
      {children}
    </MenuPrimitive.Item>
  );
}

type DropdownMenuCheckboxItemProps = Omit<MenuPrimitive.CheckboxItem.Props, "checked"> & {
  checked?: boolean | "mixed";
  icon: React.ReactNode;
};

function DropdownMenuCheckboxItem({
  children,
  checked,
  className,
  icon,
  ...props
}: DropdownMenuCheckboxItemProps) {
  const mixed = checked === "mixed";
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      data-mixed={mixed || undefined}
      checked={mixed ? false : checked}
      aria-checked={mixed ? "mixed" : checked}
      className={cn(
        "relative flex min-h-11 cursor-default select-none items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 md:min-h-8 md:py-1 [&_[data-slot=dropdown-menu-item-icon]_svg]:size-4 [&_[data-slot=dropdown-menu-item-icon]_svg]:shrink-0",
        className
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        data-slot="dropdown-menu-item-icon"
        className="grid size-4 shrink-0 place-items-center"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <MenuPrimitive.CheckboxItemIndicator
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
      </MenuPrimitive.CheckboxItemIndicator>
    </MenuPrimitive.CheckboxItem>
  );
}

type DropdownMenuRadioItemProps = MenuPrimitive.RadioItem.Props & {
  icon?: React.ReactNode;
};

function DropdownMenuRadioItem({
  children,
  className,
  icon,
  ...props
}: DropdownMenuRadioItemProps) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(
        "relative flex min-h-11 cursor-default select-none items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 md:min-h-8 md:py-1 [&_[data-slot=dropdown-menu-item-icon]_svg]:size-4 [&_[data-slot=dropdown-menu-item-icon]_svg]:shrink-0",
        className
      )}
      {...props}
    >
      {icon ? (
        <span
          aria-hidden="true"
          data-slot="dropdown-menu-item-icon"
          className="grid size-4 shrink-0 place-items-center"
        >
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <MenuPrimitive.RadioItemIndicator
        keepMounted
        className="grid size-4 shrink-0 place-items-center opacity-0 data-[checked]:opacity-100"
      >
        <CheckIcon aria-hidden="true" className="size-4" />
      </MenuPrimitive.RadioItemIndicator>
    </MenuPrimitive.RadioItem>
  );
}

type DropdownMenuSubTriggerProps = MenuPrimitive.SubmenuTrigger.Props & {
  icon: React.ReactNode;
};

function DropdownMenuSubTrigger({
  children,
  className,
  icon,
  ...props
}: DropdownMenuSubTriggerProps) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="dropdown-menu-sub-trigger"
      className={cn(
        "relative flex min-h-11 cursor-default select-none items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 md:min-h-8 md:py-1 [&_[data-slot=dropdown-menu-item-icon]_svg]:size-4 [&_[data-slot=dropdown-menu-item-icon]_svg]:shrink-0",
        className
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        data-slot="dropdown-menu-item-icon"
        className="grid size-4 shrink-0 place-items-center"
      >
        {icon}
      </span>
      {children}
      <ChevronRightIcon aria-hidden="true" className="ml-auto size-4 text-muted-foreground" />
    </MenuPrimitive.SubmenuTrigger>
  );
}

function DropdownMenuSubContent(props: DropdownMenuContentProps) {
  return (
    <DropdownMenuContent
      data-slot="dropdown-menu-sub-content"
      align="start"
      alignOffset={-4}
      side="right"
      sideOffset={-4}
      {...props}
    />
  );
}

function DropdownMenuSeparator({ className, ...props }: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  );
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn("ml-auto text-[0.6875rem] tracking-widest text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
};
export type {
  DropdownMenuCheckboxItemProps,
  DropdownMenuContentProps,
  DropdownMenuItemProps,
  DropdownMenuRadioItemProps,
  DropdownMenuSubTriggerProps
};
