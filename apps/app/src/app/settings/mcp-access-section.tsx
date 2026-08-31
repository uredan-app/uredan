"use client";

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineError,
  buttonVariants
} from "@uredan/ui";
import {
  CheckIcon,
  ClipboardCopyIcon,
  ExternalLinkIcon,
  Link2OffIcon,
  ShieldCheckIcon
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

export const mcpScopes = [
  "tasks:read",
  "tasks:write",
  "tasks:delete",
  "calendar:read",
  "calendar:write",
  "work-sources:read",
  "external-drafts:write",
  "preferences:read",
  "preferences:write"
] as const;

export type McpScope = (typeof mcpScopes)[number];

export type McpConnection = {
  id: string;
  clientLabel: string;
  scopes: McpScope[];
  connectedAt: string | null;
  lastUsedAt: string | null;
};

export type McpConnectionsStatus = "loading" | "ready" | "error";

export type McpClientDocumentationLink = {
  label: string;
  href: string;
};

export const defaultMcpClientDocumentationLinks: McpClientDocumentationLink[] = [
  {
    label: "ChatGPT setup",
    href: "https://developers.openai.com/plugins/deploy/connect-chatgpt"
  },
  {
    label: "Codex setup",
    href: "https://learn.chatgpt.com/docs/extend/mcp?surface=cli"
  },
  {
    label: "MCP OAuth guide",
    href: "https://modelcontextprotocol.io/docs/tutorials/security/authorization"
  }
];

const scopeLabels: Record<McpScope, string> = {
  "tasks:read": "Read tasks",
  "tasks:write": "Create and change tasks",
  "tasks:delete": "Permanently delete tasks",
  "calendar:read": "Read calendar events",
  "calendar:write": "Hide or restore events in Planner",
  "work-sources:read": "Read available external work",
  "external-drafts:write": "Create reviewed external drafts",
  "preferences:read": "Read planner preferences",
  "preferences:write": "Change planner preferences"
};

type CopyState = "idle" | "copied" | "error" | "error-selected";

export type McpAccessSectionProps = {
  enabled: boolean;
  unavailable: boolean;
  readOnly: boolean;
  endpoint: string;
  timeZone: string;
  connections: McpConnection[];
  connectionsStatus: McpConnectionsStatus;
  documentationLinks?: McpClientDocumentationLink[];
  onRetryConnections?: () => void;
  onDisconnect: (connection: McpConnection) => Promise<void>;
};

export function formatMcpConnectionDate(value: string, timeZone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "Date unavailable";

  try {
    return new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeZone
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeZone: "UTC"
    }).format(date);
  }
}

function selectEndpoint(element: HTMLElement | null): boolean {
  if (!element || typeof window === "undefined") return false;
  const selection = window.getSelection();
  if (!selection) return false;

  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}

export function McpAccessSection({
  enabled,
  unavailable,
  readOnly,
  endpoint,
  timeZone,
  connections,
  connectionsStatus,
  documentationLinks = defaultMcpClientDocumentationLinks,
  onRetryConnections,
  onDisconnect
}: McpAccessSectionProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const endpointRef = useRef<HTMLElement>(null);
  const disconnectInvokerRef = useRef<HTMLButtonElement | null>(null);
  const disconnectPendingRef = useRef(false);
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const [disconnectTarget, setDisconnectTarget] = useState<McpConnection | null>(null);
  const [disconnectDialogOpen, setDisconnectDialogOpen] = useState(false);
  const [disconnectPending, setDisconnectPending] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const [disconnectMessage, setDisconnectMessage] = useState<string | null>(null);

  useEffect(() => {
    if (copyState !== "copied") return;
    const timeout = window.setTimeout(() => setCopyState("idle"), 2_000);
    return () => window.clearTimeout(timeout);
  }, [copyState]);

  if (!enabled) return null;

  async function copyEndpoint() {
    setCopyState("idle");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(endpoint);
      setCopyState("copied");
    } catch {
      setCopyState(selectEndpoint(endpointRef.current) ? "error-selected" : "error");
    }
  }

  function restoreDisconnectFocus(preferHeading = false) {
    window.requestAnimationFrame(() => {
      const invoker = disconnectInvokerRef.current;
      if (!preferHeading && invoker?.isConnected) {
        invoker.focus();
        return;
      }
      headingRef.current?.focus();
    });
  }

  function openDisconnectDialog(connection: McpConnection, invoker: HTMLButtonElement) {
    disconnectInvokerRef.current = invoker;
    setDisconnectTarget(connection);
    setDisconnectError(null);
    setDisconnectMessage(null);
    setDisconnectDialogOpen(true);
  }

  function handleDisconnectDialogOpenChange(nextOpen: boolean) {
    if (!nextOpen && disconnectPending) return;
    setDisconnectDialogOpen(nextOpen);
    if (!nextOpen) {
      setDisconnectTarget(null);
      setDisconnectError(null);
      restoreDisconnectFocus();
    }
  }

  async function disconnectClient() {
    if (!disconnectTarget || disconnectPendingRef.current) return;
    disconnectPendingRef.current = true;
    setDisconnectPending(true);
    setDisconnectError(null);
    try {
      await onDisconnect(disconnectTarget);
      setDisconnectMessage(`${disconnectTarget.clientLabel} disconnected.`);
      setDisconnectDialogOpen(false);
      setDisconnectTarget(null);
      restoreDisconnectFocus(true);
    } catch {
      setDisconnectError(
        `${disconnectTarget.clientLabel} is still connected. Check your connection and try again.`
      );
    } finally {
      disconnectPendingRef.current = false;
      setDisconnectPending(false);
    }
  }

  return (
    <section className="mt-6 rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
      <div className="flex items-start gap-3">
        <span
          className="mt-0.5 grid size-9 shrink-0 place-content-center rounded-lg border bg-background/80 text-muted-foreground"
          aria-hidden="true"
        >
          <ShieldCheckIcon className="size-4" />
        </span>
        <div className="min-w-0">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="rounded-sm text-base font-semibold outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background"
          >
            AI access
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            Connect an AI client to Uredan through your account. OAuth keeps your password and
            access tokens out of Settings.
          </p>
        </div>
      </div>

      {unavailable ? (
        <div className="mt-5 rounded-lg border bg-muted/55 p-4 text-sm">
          <p className="font-medium">AI access is unavailable right now</p>
          <p className="mt-1 leading-6 text-muted-foreground">
            Uredan could not safely start or manage a connection. Try again later.
          </p>
        </div>
      ) : (
        <>
          <div className="mt-5">
            <p className="text-sm font-medium">MCP endpoint</p>
            <p id="mcp-endpoint-description" className="mt-1 text-sm text-muted-foreground">
              Add this Streamable HTTP address in your client. Authorization opens Uredan sign-in.
            </p>
            <div className="mt-3 flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start">
              <code
                ref={endpointRef}
                tabIndex={0}
                aria-label="Canonical Uredan MCP endpoint"
                aria-describedby="mcp-endpoint-description"
                className="min-h-11 min-w-0 flex-1 select-all break-all rounded-md border bg-muted/70 px-3 py-2.5 font-mono text-sm leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                {endpoint}
              </code>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-full sm:w-auto"
                onClick={() => void copyEndpoint()}
              >
                {copyState === "copied" ? <CheckIcon /> : <ClipboardCopyIcon />}
                {copyState === "copied" ? "Copied" : "Copy endpoint"}
              </Button>
            </div>
            <p
              className={
                copyState === "error" || copyState === "error-selected"
                  ? "mt-2 min-h-5 text-sm text-error-foreground"
                  : "mt-2 min-h-5 text-sm text-muted-foreground"
              }
              role={copyState === "error" || copyState === "error-selected" ? "alert" : "status"}
              aria-live="polite"
              aria-atomic="true"
            >
              {copyState === "copied"
                ? "Endpoint copied."
                : copyState === "error-selected"
                  ? "The endpoint could not be copied. It has been selected so you can copy it manually."
                  : copyState === "error"
                    ? "The endpoint could not be copied. Select it and copy it manually."
                    : null}
            </p>
          </div>

          <div className="mt-5 border-t pt-5">
            <h3 className="text-sm font-medium">Permissions for this validation</h3>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
              WorkOS assigns these Uredan permissions from your account role. Dynamic clients ask
              only for standard sign-in and offline-access scopes and cannot currently select a
              smaller Uredan subset.
            </p>
            <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              {mcpScopes.map((scope) => (
                <li
                  key={scope}
                  className="flex min-w-0 items-start gap-2 rounded-lg border bg-background/70 px-3 py-2.5"
                >
                  <CheckIcon
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span>
                    <span className="font-medium">{scopeLabels[scope]}</span>
                    <code className="mt-0.5 block break-all text-xs text-muted-foreground">
                      {scope}
                    </code>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 rounded-lg border bg-muted/55 p-3 text-sm leading-6">
              <strong className="font-medium">Protected validation only.</strong> Connect the
              approved ChatGPT or Codex account with model improvement disabled. Other hosts and
              public setup remain unavailable until their data-use controls are verified.
            </p>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">
              <strong className="font-medium text-foreground">Permanent delete is separate.</strong>{" "}
              A client needs <code className="font-mono text-xs">tasks:delete</code> to permanently
              remove a task. Disconnecting a client does not delete tasks or sign you out.
            </p>
            {readOnly ? (
              <p className="mt-3 rounded-lg border bg-muted/55 p-3 text-sm leading-6">
                Your planner is currently read-only. Clients can still read tasks and read or change
                your time zone and appearance, but Uredan rejects task changes until planner access
                is restored.
              </p>
            ) : (
              <p className="mt-3 text-sm leading-6 text-muted-foreground">
                Alpha access stays writable until subscriptions launch. If later trial or
                subscription access expires, clients can still read your planner, but Uredan rejects
                task changes.
              </p>
            )}
          </div>

          <div className="mt-5 border-t pt-5">
            <h3 className="text-sm font-medium">Client setup guides</h3>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
              {documentationLinks.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-md text-sm font-medium underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  {link.label}
                  <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              ))}
            </div>
          </div>

          <div
            className="mt-5 border-t pt-5"
            aria-busy={connectionsStatus === "loading"}
            aria-labelledby="mcp-connections-heading"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 id="mcp-connections-heading" className="text-sm font-medium">
                  Connected clients
                </h3>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  Disconnecting revokes this client’s Uredan access immediately.
                </p>
              </div>
              {connectionsStatus === "loading" ? (
                <p className="text-sm text-muted-foreground" role="status">
                  Loading connections…
                </p>
              ) : null}
            </div>

            {connectionsStatus === "error" ? (
              <div className="mt-3 rounded-lg border border-error-border bg-error-surface p-3 text-sm text-error-foreground">
                <p role="alert">
                  Connected clients could not be refreshed. Check your connection and try again.
                </p>
                {onRetryConnections ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="mt-3 min-h-11"
                    onClick={onRetryConnections}
                  >
                    Try again
                  </Button>
                ) : null}
              </div>
            ) : null}

            <p
              className="mt-3 min-h-5 text-sm text-muted-foreground"
              role="status"
              aria-live="polite"
              aria-atomic="true"
            >
              {disconnectMessage}
            </p>

            {connections.length > 0 ? (
              <ul className="mt-1 grid gap-3">
                {connections.map((connection) => (
                  <li
                    key={connection.id}
                    className="flex min-w-0 flex-col gap-3 rounded-lg border bg-background/70 p-4 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium">{connection.clientLabel}</p>
                      <ul
                        className="mt-2 flex flex-wrap gap-1.5"
                        aria-label={`${connection.clientLabel} permissions`}
                      >
                        {connection.scopes.map((scope) => (
                          <li
                            key={scope}
                            className="rounded-full border bg-muted/55 px-2 py-1 text-xs text-muted-foreground"
                            aria-label={`${scopeLabels[scope]} (${scope})`}
                          >
                            <code className="font-mono">{scope}</code>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2 text-xs leading-5 text-muted-foreground">
                        {connection.connectedAt ? (
                          <>
                            Connected{" "}
                            <time dateTime={connection.connectedAt}>
                              {formatMcpConnectionDate(connection.connectedAt, timeZone)}
                            </time>
                          </>
                        ) : (
                          "Connection date unavailable"
                        )}
                        {connection.lastUsedAt ? (
                          <>
                            {" · Last used "}
                            <time dateTime={connection.lastUsedAt}>
                              {formatMcpConnectionDate(connection.lastUsedAt, timeZone)}
                            </time>
                          </>
                        ) : (
                          " · Not used yet"
                        )}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 w-full sm:w-auto"
                      aria-label={`Disconnect ${connection.clientLabel}`}
                      onClick={(event) => openDisconnectDialog(connection, event.currentTarget)}
                    >
                      <Link2OffIcon />
                      Disconnect
                    </Button>
                  </li>
                ))}
              </ul>
            ) : connectionsStatus === "ready" ? (
              <p className="mt-3 rounded-lg border border-dashed px-4 py-5 text-sm text-muted-foreground">
                No AI clients are connected.
              </p>
            ) : null}
          </div>
        </>
      )}

      <Dialog
        open={disconnectDialogOpen}
        onOpenChange={handleDisconnectDialogOpenChange}
        dismissible={!disconnectPending}
      >
        <DialogContent closeButtonDisabled={disconnectPending}>
          <DialogHeader>
            <DialogTitle className="break-words">
              Disconnect {disconnectTarget?.clientLabel ?? "this client"}?
            </DialogTitle>
            <DialogDescription>
              Its Uredan access will stop immediately. This does not delete tasks, disconnect other
              clients, or sign you out.
            </DialogDescription>
          </DialogHeader>
          {disconnectError ? (
            <InlineError className="break-words">{disconnectError}</InlineError>
          ) : null}
          <DialogFooter>
            <DialogClose
              disabled={disconnectPending}
              className={buttonVariants({ variant: "outline", className: "min-h-11" })}
            >
              Keep connected
            </DialogClose>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11"
              disabled={disconnectPending}
              onClick={() => void disconnectClient()}
            >
              {disconnectPending
                ? "Disconnecting…"
                : disconnectError
                  ? "Try disconnecting again"
                  : "Disconnect client"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
