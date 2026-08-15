import { ExternalLinkIcon } from "lucide-react";
import type { ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { cn } from "../lib/utils";

export type MarkdownContentProps = {
  children: string;
  variant?: "title" | "excerpt" | "notes";
  className?: string;
};

const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);

function safeMarkdownUrl(url: string): string {
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  try {
    const parsed = new URL(url);
    return SAFE_PROTOCOLS.has(parsed.protocol) ? parsed.toString() : "";
  } catch {
    return "";
  }
}

function reactNodeText(value: ReactNode): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(reactNodeText).join("");
  return "";
}

export function compactMarkdownLinkLabel(href: string): string {
  try {
    const url = new URL(href);
    if (url.protocol === "mailto:") return url.pathname;
    if (url.protocol === "tel:") return url.pathname;
    const pathParts = url.pathname.split("/").filter(Boolean);
    const firstPath = pathParts[0] ? `/${pathParts[0]}` : "";
    const suffix = pathParts.length > 1 || url.search || url.hash ? "…" : "";
    return `${url.hostname}${firstPath}${suffix}`;
  } catch {
    return href;
  }
}

function MarkdownLink({ href = "", children }: { href?: string; children?: ReactNode }) {
  const safeHref = safeMarkdownUrl(href);
  if (!safeHref) return <span>{children}</span>;

  const childText = reactNodeText(children).trim();
  const isBareUrl =
    childText === href || childText === safeHref || `https://${childText}` === safeHref;
  const label = isBareUrl ? compactMarkdownLinkLabel(safeHref) : children;
  const external = /^https?:/i.test(safeHref);

  return (
    <a
      href={safeHref}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      referrerPolicy={external ? "no-referrer" : undefined}
      title={safeHref}
      aria-label={isBareUrl ? `${compactMarkdownLinkLabel(safeHref)} — ${safeHref}` : undefined}
      data-markdown-link
      className="pointer-events-auto relative z-10 inline-flex max-w-full items-baseline gap-0.5 rounded-sm font-medium text-[color:color-mix(in_oklab,var(--primary)_82%,var(--foreground))] underline decoration-current/45 underline-offset-2 outline-none hover:decoration-current focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="min-w-0 break-all">{label}</span>
      {external ? (
        <ExternalLinkIcon aria-hidden="true" className="!size-[0.75em] shrink-0 self-center" />
      ) : null}
    </a>
  );
}

const titleComponents: Components = {
  p: ({ children }) => <span className="block">{children}</span>,
  a: ({ href, children }) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  code: ({ children }) => (
    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em] font-medium">
      {children}
    </code>
  ),
  br: () => <span aria-hidden="true"> </span>
};

const notesComponents: Components = {
  a: ({ href, children }) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  h1: ({ children }) => <h1 className="mt-5 text-xl font-semibold first:mt-0">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-5 text-lg font-semibold first:mt-0">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-4 text-base font-semibold first:mt-0">{children}</h3>,
  h4: ({ children }) => <h4 className="mt-4 text-sm font-semibold first:mt-0">{children}</h4>,
  p: ({ children }) => <p className="my-2 break-words first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
  li: ({ children, className }) => (
    <li className={cn("pl-0.5", className?.includes("task-list-item") && "list-none")}>
      {children}
    </li>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 border-border-strong pl-3 text-muted-foreground">
      {children}
    </blockquote>
  ),
  code: ({ className, children }) =>
    className ? (
      <code className={cn("font-mono text-xs", className)}>{children}</code>
    ) : (
      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">{children}</code>
    ),
  pre: ({ children }) => (
    <pre className="my-3 max-w-full overflow-x-auto rounded-lg border border-border bg-muted/60 p-3 text-xs leading-5">
      {children}
    </pre>
  ),
  hr: () => <hr className="my-4 border-border" />,
  table: ({ children }) => (
    <div className="my-3 max-w-full overflow-x-auto rounded-md border border-border">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-border bg-muted px-2 py-1.5 font-semibold">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border-t border-border px-2 py-1.5 align-top">{children}</td>
  ),
  img: ({ src, alt }) => {
    const safeSrc = typeof src === "string" ? safeMarkdownUrl(src) : "";
    return safeSrc ? (
      <img
        src={safeSrc}
        alt={alt ?? ""}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="my-3 max-h-80 max-w-full rounded-lg border border-border object-contain"
      />
    ) : (
      <span>{alt}</span>
    );
  },
  input: ({ checked, node: _node, ...props }) => (
    <input
      {...props}
      type="checkbox"
      checked={checked}
      aria-label={checked ? "Completed checklist item" : "Incomplete checklist item"}
      readOnly
      tabIndex={-1}
      className="mr-1.5 size-4 translate-y-0.5 accent-primary"
    />
  )
};

export function MarkdownContent({ children, variant = "notes", className }: MarkdownContentProps) {
  const compact = variant !== "notes";
  const Root = compact ? "span" : "div";

  return (
    <Root
      data-slot="markdown-content"
      data-variant={variant}
      className={cn(
        compact
          ? "block min-w-0 max-w-full break-words"
          : "block text-sm leading-6 text-foreground",
        className
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={safeMarkdownUrl}
        allowedElements={compact ? ["p", "strong", "em", "del", "code", "a", "br"] : undefined}
        unwrapDisallowed={compact}
        components={compact ? titleComponents : notesComponents}
      >
        {children}
      </ReactMarkdown>
    </Root>
  );
}

export { safeMarkdownUrl };
