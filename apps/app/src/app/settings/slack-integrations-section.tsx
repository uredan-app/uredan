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
  SlackIcon,
  buttonVariants
} from "@uredan/ui";
import {
  CheckCircle2Icon,
  CircleAlertIcon,
  Link2OffIcon,
  PlusIcon,
  RefreshCwIcon,
  UserRoundPlusIcon
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

export type SlackWorkspaceHealth = "healthy" | "degraded" | "reauthorization_required" | "revoked";

export type SlackCapabilityId =
  "selected_message_capture" | "app_mention_observation" | "reviewed_post" | "list_projection";

export type SlackWorkspace = {
  id: string;
  workspaceLabel: string;
  organizationInstall: boolean;
  health: SlackWorkspaceHealth;
  state: "permission_required" | "stale" | "disconnected" | null;
  statusReason: string | null;
  linkState: "linked" | "revoked";
  grantedCapabilities: readonly SlackCapabilityId[];
  retainedUnusedScopes: readonly string[];
  lastSuccessfulAction: "linked" | "reconnected";
  lastSuccessfulActionAt: string;
};

export type SlackConnectionsStatus = "loading" | "ready" | "error";

export type SlackPendingAction =
  { kind: "install" | "link" } | { kind: "reconnect" | "disconnect"; workspaceId: string };

export type SlackFocusRequest = {
  id: string;
  target: "provider" | "install" | "workspace" | "reconnect";
  workspaceId?: string;
};

export type SlackIntegrationsSectionProps = {
  enabled: boolean;
  available: boolean;
  readOnly: boolean;
  timeZone: string;
  workspaces: readonly SlackWorkspace[];
  connectionsStatus: SlackConnectionsStatus;
  errorMessage?: string | null;
  pendingAction?: SlackPendingAction | null;
  focusRequest?: SlackFocusRequest | null;
  onInstall: () => void;
  onLink: () => void;
  onReconnect: (workspace: SlackWorkspace) => void;
  onDisconnect: (workspace: SlackWorkspace) => void;
  onRetryConnections?: () => void;
};

const capabilityLabels: Record<SlackCapabilityId, string> = {
  selected_message_capture: "Add to Uredan message shortcut",
  app_mention_observation: "App mentions",
  reviewed_post: "Reviewed posting",
  list_projection: "Slack Lists"
};

function formatTime(value: string, timeZone: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return "an unknown time";
  const options = { dateStyle: "medium", timeStyle: "short" } as const;
  try {
    return new Intl.DateTimeFormat("en", { ...options, timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" }).format(date);
  }
}

export function slackHealthPresentation(workspace: SlackWorkspace): {
  label: string;
  description: string;
  healthy: boolean;
} {
  if (workspace.health === "healthy") {
    return {
      label: "Healthy",
      description: "Slack accepts this workspace installation and your Slack account link.",
      healthy: true
    };
  }
  if (workspace.health === "degraded") {
    return {
      label: "Degraded",
      description:
        workspace.state === "permission_required"
          ? "Slack has not granted a permission this workspace needs. Reconnect to review it."
          : "Some Slack actions are limited right now. Your Uredan tasks are unaffected.",
      healthy: false
    };
  }
  if (workspace.health === "reauthorization_required") {
    return {
      label: "Reauthorization required",
      description: "Reconnect this workspace before Slack actions can resume.",
      healthy: false
    };
  }
  return {
    label: "Revoked",
    description:
      workspace.statusReason === "app_uninstalled"
        ? "Uredan was removed from this Slack workspace. Your tasks and their Slack links stay in Uredan."
        : "Slack no longer accepts this connection. Your tasks and their Slack links stay in Uredan.",
    healthy: false
  };
}

function HealthStatus({ healthy, label }: { healthy: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
      {healthy ? (
        <CheckCircle2Icon aria-hidden="true" className="size-4 text-success-foreground" />
      ) : (
        <CircleAlertIcon aria-hidden="true" className="size-4" />
      )}
      {label}
    </span>
  );
}

export function SlackIntegrationsSection({
  enabled,
  available,
  readOnly,
  timeZone,
  workspaces,
  connectionsStatus,
  errorMessage,
  pendingAction = null,
  focusRequest = null,
  onInstall,
  onLink,
  onReconnect,
  onDisconnect,
  onRetryConnections
}: SlackIntegrationsSectionProps) {
  const domIdPrefix = useId();
  const providerHeadingRef = useRef<HTMLHeadingElement>(null);
  const installRef = useRef<HTMLButtonElement>(null);
  const workspaceHeadingRefs = useRef(new Map<string, HTMLHeadingElement>());
  const reconnectRefs = useRef(new Map<string, HTMLButtonElement>());
  const disconnectInvokerRef = useRef<HTMLElement | null>(null);
  const handledFocusRequestRef = useRef<string | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<SlackWorkspace | null>(null);
  const [disconnectOpen, setDisconnectOpen] = useState(false);

  useEffect(() => {
    if (!focusRequest || handledFocusRequestRef.current === focusRequest.id) return;
    handledFocusRequestRef.current = focusRequest.id;
    requestAnimationFrame(() => {
      let target: HTMLElement | null = null;
      if (focusRequest.target === "install") target = installRef.current;
      else if (focusRequest.target === "workspace" && focusRequest.workspaceId) {
        target = workspaceHeadingRefs.current.get(focusRequest.workspaceId) ?? null;
      } else if (focusRequest.target === "reconnect" && focusRequest.workspaceId) {
        target = reconnectRefs.current.get(focusRequest.workspaceId) ?? null;
      }
      (target ?? providerHeadingRef.current)?.focus();
    });
  }, [focusRequest]);

  useEffect(() => {
    if (!disconnectTarget || workspaces.some(({ id }) => id === disconnectTarget.id)) return;
    setDisconnectOpen(false);
    setDisconnectTarget(null);
  }, [disconnectTarget, workspaces]);

  if (!enabled) return null;

  const actionsPending = pendingAction !== null;
  const connectionActionsDisabled = readOnly || !available || actionsPending;
  const disconnectPending =
    disconnectTarget !== null &&
    pendingAction?.kind === "disconnect" &&
    pendingAction.workspaceId === disconnectTarget.id;

  function register<T extends HTMLElement>(
    refs: React.RefObject<Map<string, T>>,
    id: string,
    node: T | null
  ) {
    if (node) refs.current.set(id, node);
    else refs.current.delete(id);
  }

  function handleDisconnectOpenChange(open: boolean) {
    if (!open && disconnectPending) return;
    setDisconnectOpen(open);
    if (!open) {
      setDisconnectTarget(null);
      requestAnimationFrame(() => disconnectInvokerRef.current?.focus());
    }
  }

  const connectActions = (
    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      <Button
        ref={installRef}
        type="button"
        variant="outline"
        className="min-h-11 w-full sm:w-auto"
        disabled={connectionActionsDisabled}
        onClick={onInstall}
      >
        <PlusIcon aria-hidden="true" />
        {pendingAction?.kind === "install"
          ? "Opening Slack…"
          : workspaces.length > 0
            ? "Add another workspace"
            : "Connect Slack"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        className="min-h-11 w-full sm:w-auto"
        disabled={connectionActionsDisabled}
        onClick={onLink}
      >
        <UserRoundPlusIcon aria-hidden="true" />
        {pendingAction?.kind === "link" ? "Opening Slack…" : "Link my Slack account"}
      </Button>
    </div>
  );

  return (
    <section className="rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
      <div className="flex items-start gap-3">
        <SlackIcon className="mt-0.5 size-9" />
        <div className="min-w-0">
          <h2
            ref={providerHeadingRef}
            tabIndex={-1}
            className="rounded-sm text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            Slack
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            Turn selected Slack messages into tasks. Uredan reads a message only when you choose Add
            to Uredan.
          </p>
        </div>
      </div>

      <div className="mt-5 border-t pt-5" aria-busy={connectionsStatus === "loading"}>
        {!available ? (
          <div className="rounded-lg border bg-muted/55 p-4 text-sm">
            <p className="font-medium">Slack is unavailable right now</p>
            <p className="mt-1 leading-6 text-muted-foreground">
              Existing workspace details stay visible. You can still disconnect a workspace.
            </p>
          </div>
        ) : null}

        {readOnly ? (
          <p className="mt-4 rounded-lg border bg-muted/55 p-3 text-sm leading-6">
            Connecting Slack is paused while your planner is read-only. Disconnect remains
            available.
          </p>
        ) : null}

        {connectionsStatus === "loading" ? (
          <p className="mt-4 text-sm text-muted-foreground" role="status">
            Loading connected Slack workspaces…
          </p>
        ) : null}

        {connectionsStatus === "error" ? (
          <div className="mt-4">
            <InlineError>
              {errorMessage ??
                "Connected Slack workspaces could not be refreshed. Existing Slack access was not changed."}
            </InlineError>
            {onRetryConnections ? (
              <Button
                type="button"
                variant="outline"
                className="mt-3 min-h-11"
                disabled={actionsPending}
                onClick={onRetryConnections}
              >
                Try again
              </Button>
            ) : null}
          </div>
        ) : null}

        <div className="mt-4 rounded-lg border bg-background/65 p-4">
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Connecting adds Uredan to a Slack workspace and links your own Slack account. Each
            coworker links their own Uredan account; nobody can see or change your tasks through the
            workspace installation. If Uredan is already in your workspace, link your Slack account
            instead.
          </p>
          {workspaces.length === 0 && connectionsStatus === "ready" ? (
            <p className="mt-3 text-sm font-medium">No Slack workspaces connected</p>
          ) : null}
          {connectActions}
        </div>

        {workspaces.length > 0 ? (
          <ul className="mt-4 grid gap-3" aria-label="Slack workspaces">
            {workspaces.map((workspace) => {
              const health = slackHealthPresentation(workspace);
              const headingId = `${domIdPrefix}-${workspace.id}-heading`;
              const reconnectPending =
                pendingAction?.kind === "reconnect" && pendingAction.workspaceId === workspace.id;
              const time = formatTime(workspace.lastSuccessfulActionAt, timeZone);
              return (
                <li key={workspace.id} className="min-w-0">
                  <section
                    aria-labelledby={headingId}
                    className="min-w-0 rounded-lg border bg-background/65 p-4"
                  >
                    <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <h3
                          id={headingId}
                          ref={(node) => register(workspaceHeadingRefs, workspace.id, node)}
                          tabIndex={-1}
                          className="break-words rounded-sm text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                        >
                          {workspace.workspaceLabel}
                        </h3>
                        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                          {workspace.organizationInstall
                            ? "Organization-wide installation"
                            : "Workspace installation"}
                        </p>
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        {workspace.health !== "healthy" ? (
                          <Button
                            ref={(node) => register(reconnectRefs, workspace.id, node)}
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-11 w-full sm:min-h-8 sm:w-auto"
                            disabled={connectionActionsDisabled}
                            onClick={() => onReconnect(workspace)}
                          >
                            <RefreshCwIcon aria-hidden="true" />
                            {reconnectPending ? "Opening Slack…" : "Reconnect"}
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11 w-full sm:min-h-8 sm:w-auto"
                          disabled={actionsPending}
                          onClick={(event) => {
                            disconnectInvokerRef.current = event.currentTarget;
                            setDisconnectTarget(workspace);
                            setDisconnectOpen(true);
                          }}
                        >
                          <Link2OffIcon aria-hidden="true" />
                          {workspace.linkState === "revoked" ? "Remove" : "Disconnect"}
                        </Button>
                      </div>
                    </div>

                    <dl className="mt-4 grid min-w-0 gap-3 rounded-lg border bg-muted/25 p-4 text-xs leading-5 lg:grid-cols-2">
                      <div className="min-w-0">
                        <dt className="flex flex-wrap items-center justify-between gap-2 font-medium text-muted-foreground">
                          Connection health
                          <HealthStatus healthy={health.healthy} label={health.label} />
                        </dt>
                        <dd className="mt-1 text-muted-foreground">{health.description}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="font-medium text-muted-foreground">Your Slack account</dt>
                        <dd className="mt-1">
                          {workspace.linkState === "linked"
                            ? "Linked to this Uredan account"
                            : "No longer linked. Reconnect to link it again."}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="font-medium text-muted-foreground">Granted capabilities</dt>
                        <dd className="mt-1">
                          {workspace.grantedCapabilities.length > 0
                            ? workspace.grantedCapabilities
                                .map((capability) => capabilityLabels[capability])
                                .join(", ")
                            : "None"}
                        </dd>
                        {workspace.retainedUnusedScopes.length > 0 ? (
                          <dd className="mt-1 text-muted-foreground">
                            Slack still lists {workspace.retainedUnusedScopes.join(", ")} for this
                            workspace although Uredan does not use it. Slack permissions are
                            additive, so a workspace admin must reinstall or revoke the app in Slack
                            to remove them.
                          </dd>
                        ) : null}
                      </div>
                      <div className="min-w-0">
                        <dt className="font-medium text-muted-foreground">
                          Last successful action
                        </dt>
                        <dd className="mt-1">
                          {workspace.lastSuccessfulAction === "linked" ? "Linked" : "Reconnected"}{" "}
                          <time dateTime={workspace.lastSuccessfulActionAt}>{time}</time>
                        </dd>
                      </div>
                    </dl>
                  </section>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      <Dialog
        open={disconnectOpen}
        onOpenChange={handleDisconnectOpenChange}
        dismissible={!disconnectPending}
      >
        <DialogContent closeButtonDisabled={disconnectPending}>
          <DialogHeader>
            <DialogTitle className="break-words">
              Disconnect {disconnectTarget?.workspaceLabel ?? "this Slack workspace"}?
            </DialogTitle>
            <DialogDescription>
              Uredan will unlink your Slack account in this workspace. Your tasks and their Slack
              links stay in Uredan, and Slack messages are not changed. Coworkers who linked their
              own Uredan accounts keep Uredan in the workspace; if nobody else uses it, Uredan also
              removes its workspace credential.
            </DialogDescription>
          </DialogHeader>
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
              onClick={() => disconnectTarget && onDisconnect(disconnectTarget)}
            >
              {disconnectPending ? "Disconnecting…" : "Disconnect workspace"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
