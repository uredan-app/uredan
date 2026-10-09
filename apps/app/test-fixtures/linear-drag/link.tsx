import type { ComponentProps } from "react";

// Next's navigation wrapper is a test-only plain link in the isolated fixture.
export default function Link({ href, children, ...props }: ComponentProps<"a">) {
  return (
    <a href={href} {...props}>
      {children}
    </a>
  );
}
