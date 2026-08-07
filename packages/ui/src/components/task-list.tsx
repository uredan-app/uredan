import { type ElementType, type HTMLAttributes, type ReactNode } from "react";

import { cn } from "../lib/utils";

export type TaskListProps = Omit<HTMLAttributes<HTMLElement>, "children"> & {
  as?: "div" | "ol" | "ul";
  children?: ReactNode;
};

function TaskList({ as = "div", children, className, ...props }: TaskListProps) {
  const Component: ElementType = as;

  return (
    <Component data-slot="task-list" className={cn("grid min-w-0 gap-1.5", className)} {...props}>
      {children}
    </Component>
  );
}

export { TaskList };
