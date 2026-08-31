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
  GmailIcon,
  InlineError,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  buttonVariants
} from "@uredan/ui";
import {
  CheckCircle2Icon,
  CircleAlertIcon,
  Link2OffIcon,
  MailPlusIcon,
  PlusIcon,
  RefreshCwIcon
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

export type GmailCaptureStatus = "enabled" | "disabled" | "reconnect_required" | "unavailable";

export type GmailDraftPermissionStatus =
  "enabled" | "not_enabled" | "denied" | "revoked" | "disabled" | "unavailable";

export type GmailConnectionHealth = "healthy" | "degraded" | "reauthorization_required" | "revoked";

export type GmailConnectionState =
  | "connecting"
  | "syncing"
  | "stale"
  | "paused"
  | "needs_attention"
  | "permission_required"
  | "disconnected"
  | null;

export type GmailIntegrationAccount = {
  id: string;
  email: string;
  health: GmailConnectionHealth;
  state: GmailConnectionState;
  captureGranted: boolean;
  draftGranted: boolean;
  captureStatus: GmailCaptureStatus;
  draftPermissionStatus: GmailDraftPermissionStatus;
  lastConfirmedAt: string | null;
};

export type GmailConnectionsStatus = "loading" | "ready" | "error";

export type GmailPendingAction =
  | { kind: "connect" | "add-account" }
  | {
      kind: "reconnect" | "enable-drafts" | "disconnect";
      accountId: string;
    };

export type GmailFocusRequest = {
  id: string;
  target: "provider" | "connect" | "add-account" | "account" | "reconnect" | "enable-drafts";
  accountId?: string;
};

export type GmailIntegrationsSectionProps = {
  enabled: boolean;
  available: boolean;
  readOnly: boolean;
  disabled?: boolean;
  disabledReason?: string;
  timeZone: string;
  accounts: readonly GmailIntegrationAccount[];
  connectionsStatus: GmailConnectionsStatus;
  errorMessage?: string | null;
  pendingAction?: GmailPendingAction | null;
  focusRequest?: GmailFocusRequest | null;
  onConnect: () => void;
  onAddAccount: () => void;
  onReconnect: (account: GmailIntegrationAccount) => void;
  onEnableDrafts: (account: GmailIntegrationAccount) => void;
  onDisconnect: (account: GmailIntegrationAccount) => void;
  onRetryConnections?: () => void;
};

function formatLastConfirmed(value: string, timeZone: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return "Update time unavailable";
  try {
    return new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC"
    }).format(date);
  }
}

function capturePresentation(status: GmailCaptureStatus): {
  label: string;
  description: string;
  healthy: boolean;
} {
  if (status === "enabled") {
    return {
      label: "Connected",
      description: "The add-on can capture only the Gmail message you explicitly choose.",
      healthy: true
    };
  }
  if (status === "reconnect_required") {
    return {
      label: "Reconnect required",
      description:
        "Reconnect this exact Google account to restore its metadata authorization. The separate capture gate stays unchanged.",
      healthy: false
    };
  }
  if (status === "disabled") {
    return {
      label: "Disabled",
      description:
        "Current-message capture remains gated off. Connected metadata permission is shown above.",
      healthy: false
    };
  }
  return {
    label: "Unavailable",
    description: "Current-message capture is unavailable. Existing linked tasks stay unchanged.",
    healthy: false
  };
}

function draftPresentation(status: GmailDraftPermissionStatus): {
  label: string;
  description: string;
  healthy: boolean;
} {
  if (status === "enabled") {
    return {
      label: "Enabled",
      description: "Reviewed drafts can be created for this account. Uredan never sends them.",
      healthy: true
    };
  }
  if (status === "denied") {
    return {
      label: "Permission not granted",
      description:
        "Draft creation stays off. This does not change the separate current-message capture state.",
      healthy: false
    };
  }
  if (status === "revoked") {
    return {
      label: "Permission revoked",
      description:
        "Restore this account-specific permission to create drafts again. Capture remains separate.",
      healthy: false
    };
  }
  if (status === "disabled") {
    return {
      label: "Disabled",
      description: "Draft creation is disabled without changing current-message capture.",
      healthy: false
    };
  }
  if (status === "unavailable") {
    return {
      label: "Unavailable",
      description: "Draft creation is unavailable. Current-message capture has its own gate.",
      healthy: false
    };
  }
  return {
    label: "Not enabled",
    description: "Draft permission is not required for the separate current-message capability.",
    healthy: false
  };
}

function connectionHealthPresentation(health: GmailConnectionHealth): {
  label: string;
  description: string;
  healthy: boolean;
} {
  if (health === "healthy") {
    return {
      label: "Healthy",
      description: "The stored connector health does not require recovery.",
      healthy: true
    };
  }
  if (health === "degraded") {
    return {
      label: "Degraded",
      description:
        "Stored connector health indicates that some Gmail actions are limited. Local task work is unaffected.",
      healthy: false
    };
  }
  if (health === "reauthorization_required") {
    return {
      label: "Reauthorization required",
      description: "Reconnect this exact account before Gmail actions can resume.",
      healthy: false
    };
  }
  return {
    label: "Revoked",
    description:
      "Google no longer accepts this connection. Reconnect the exact account to recover.",
    healthy: false
  };
}

function connectionStateLabel(state: Exclude<GmailConnectionState, null>): string {
  return state.replaceAll("_", " ");
}

function CapabilityStatus({ healthy, label }: { healthy: boolean; label: string }) {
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

export function GmailIntegrationsSection({
  enabled,
  available,
  readOnly,
  disabled = false,
  disabledReason,
  timeZone,
  accounts,
  connectionsStatus,
  errorMessage,
  pendingAction = null,
  focusRequest = null,
  onConnect,
  onAddAccount,
  onReconnect,
  onEnableDrafts,
  onDisconnect,
  onRetryConnections
}: GmailIntegrationsSectionProps) {
  const domIdPrefix = useId();
  const providerHeadingRef = useRef<HTMLHeadingElement>(null);
  const connectRef = useRef<HTMLButtonElement>(null);
  const addAccountRef = useRef<HTMLButtonElement>(null);
  const accountHeadingRefs = useRef(new Map<string, HTMLHeadingElement>());
  const reconnectRefs = useRef(new Map<string, HTMLButtonElement>());
  const enableDraftRefs = useRef(new Map<string, HTMLButtonElement>());
  const disconnectInvokerRef = useRef<HTMLElement | null>(null);
  const handledFocusRequestRef = useRef<string | null>(null);
  const [activeAccountId, setActiveAccountId] = useState(accounts[0]?.id ?? null);
  const [disconnectTarget, setDisconnectTarget] = useState<GmailIntegrationAccount | null>(null);
  const [disconnectOpen, setDisconnectOpen] = useState(false);

  useEffect(() => {
    if (activeAccountId && accounts.some((account) => account.id === activeAccountId)) return;
    setActiveAccountId(accounts[0]?.id ?? null);
  }, [accounts, activeAccountId]);

  useEffect(() => {
    if (!focusRequest || handledFocusRequestRef.current === focusRequest.id) return;
    handledFocusRequestRef.current = focusRequest.id;
    if (focusRequest.accountId) setActiveAccountId(focusRequest.accountId);
    requestAnimationFrame(() => {
      let target: HTMLElement | null = null;
      if (focusRequest.target === "provider") target = providerHeadingRef.current;
      else if (focusRequest.target === "connect") target = connectRef.current;
      else if (focusRequest.target === "add-account") target = addAccountRef.current;
      else if (focusRequest.target === "account" && focusRequest.accountId) {
        target = accountHeadingRefs.current.get(focusRequest.accountId) ?? null;
      } else if (focusRequest.target === "reconnect" && focusRequest.accountId) {
        target = reconnectRefs.current.get(focusRequest.accountId) ?? null;
      } else if (focusRequest.target === "enable-drafts" && focusRequest.accountId) {
        target = enableDraftRefs.current.get(focusRequest.accountId) ?? null;
      }
      (target ?? providerHeadingRef.current)?.focus();
    });
  }, [focusRequest]);

  useEffect(() => {
    if (!disconnectTarget || accounts.some((account) => account.id === disconnectTarget.id)) return;
    setDisconnectOpen(false);
    setDisconnectTarget(null);
    requestAnimationFrame(() => {
      const nextAccount = accounts.find((account) => account.id === activeAccountId) ?? accounts[0];
      if (nextAccount) accountHeadingRefs.current.get(nextAccount.id)?.focus();
      else if (!readOnly && available && !disabled) connectRef.current?.focus();
      else providerHeadingRef.current?.focus();
    });
  }, [accounts, activeAccountId, available, disabled, disconnectTarget, readOnly]);

  if (!enabled) return null;

  const activeAccount = accounts.find((account) => account.id === activeAccountId) ?? accounts[0];
  const actionsPending = pendingAction !== null;
  const connectionActionsDisabled = readOnly || disabled || !available || actionsPending;
  const disconnectDisabled = disabled || actionsPending;

  function registerAccountHeading(id: string, node: HTMLHeadingElement | null) {
    if (node) accountHeadingRefs.current.set(id, node);
    else accountHeadingRefs.current.delete(id);
  }

  function registerReconnect(id: string, node: HTMLButtonElement | null) {
    if (node) reconnectRefs.current.set(id, node);
    else reconnectRefs.current.delete(id);
  }

  function registerEnableDrafts(id: string, node: HTMLButtonElement | null) {
    if (node) enableDraftRefs.current.set(id, node);
    else enableDraftRefs.current.delete(id);
  }

  function openDisconnect(account: GmailIntegrationAccount, invoker: HTMLElement) {
    disconnectInvokerRef.current = invoker;
    setDisconnectTarget(account);
    setDisconnectOpen(true);
  }

  function handleDisconnectOpenChange(open: boolean) {
    if (!open && pendingAction?.kind === "disconnect") return;
    setDisconnectOpen(open);
    if (!open) {
      setDisconnectTarget(null);
      requestAnimationFrame(() => disconnectInvokerRef.current?.focus());
    }
  }

  const capture = activeAccount ? capturePresentation(activeAccount.captureStatus) : null;
  const drafts = activeAccount ? draftPresentation(activeAccount.draftPermissionStatus) : null;
  const connectionHealth = activeAccount
    ? connectionHealthPresentation(activeAccount.health)
    : null;
  const reconnectPending =
    activeAccount &&
    pendingAction?.kind === "reconnect" &&
    pendingAction.accountId === activeAccount.id;
  const enableDraftsPending =
    activeAccount &&
    pendingAction?.kind === "enable-drafts" &&
    pendingAction.accountId === activeAccount.id;
  const disconnectPending =
    disconnectTarget &&
    pendingAction?.kind === "disconnect" &&
    pendingAction.accountId === disconnectTarget.id;

  return (
    <section className="rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
      <div className="flex items-start gap-3">
        <GmailIcon className="mt-0.5 size-9" />
        <div className="min-w-0">
          <h2
            ref={providerHeadingRef}
            tabIndex={-1}
            className="rounded-sm text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            Gmail
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            Current-message capture and reviewed Gmail drafts are independently gated. Uredan never
            scans your mailbox or sends email.
          </p>
        </div>
      </div>

      <div className="mt-5 border-t pt-5" aria-busy={connectionsStatus === "loading"}>
        {!available ? (
          <div className="rounded-lg border bg-muted/55 p-4 text-sm">
            <p className="font-medium">Gmail is unavailable right now</p>
            <p className="mt-1 leading-6 text-muted-foreground">
              Existing account details and linked-task provenance stay visible. You can still
              disconnect an account.
            </p>
          </div>
        ) : null}

        {readOnly ? (
          <p className="mt-4 rounded-lg border bg-muted/55 p-3 text-sm leading-6">
            Gmail connection and draft changes are paused while your planner is read-only.
            Disconnect remains available.
          </p>
        ) : null}

        {disabled ? (
          <p className="mt-4 rounded-lg border bg-muted/55 p-3 text-sm leading-6">
            {disabledReason ??
              "Gmail account actions are unavailable right now. Existing account details stay visible."}
          </p>
        ) : null}

        {connectionsStatus === "loading" ? (
          <p className="mt-4 text-sm text-muted-foreground" role="status">
            Loading connected Gmail accounts…
          </p>
        ) : null}

        {connectionsStatus === "error" ? (
          <div className="mt-4">
            <InlineError>
              {errorMessage ??
                "Connected Gmail accounts could not be refreshed. Existing provider access was not changed."}
            </InlineError>
            {onRetryConnections ? (
              <Button
                type="button"
                variant="outline"
                className="mt-3"
                disabled={disabled || actionsPending}
                onClick={onRetryConnections}
              >
                Try again
              </Button>
            ) : null}
          </div>
        ) : null}

        {accounts.length > 0 ? (
          <div className="mt-4 rounded-lg border bg-background/65 p-4">
            <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
              If current-message capture becomes available, the add-on may read only approved
              metadata from the message you explicitly open. It never scans your mailbox, reads
              message bodies, or sends email.
            </p>
            <Button
              ref={addAccountRef}
              type="button"
              variant="outline"
              className="mt-3 w-full sm:w-auto"
              disabled={connectionActionsDisabled}
              onClick={onAddAccount}
            >
              <PlusIcon aria-hidden="true" />
              {pendingAction?.kind === "add-account" ? "Opening Google…" : "Add another account"}
            </Button>
          </div>
        ) : null}

        {accounts.length > 0 && activeAccount && capture && drafts && connectionHealth ? (
          <section
            className="mt-4 overflow-hidden rounded-lg border bg-background/65"
            aria-labelledby={`${domIdPrefix}-accounts-heading`}
          >
            <div className="border-b px-4 py-3">
              <h3 id={`${domIdPrefix}-accounts-heading`} className="text-sm font-semibold">
                Gmail accounts
              </h3>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                Each Google account keeps independent capture and draft permissions.
              </p>
            </div>

            {accounts.length > 1 ? (
              <div className="border-b p-3 md:hidden">
                <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
                  Gmail account
                  <Select
                    value={String(accounts.indexOf(activeAccount))}
                    onValueChange={(value) => {
                      const account = accounts[Number(value)];
                      if (account) setActiveAccountId(account.id);
                    }}
                  >
                    <SelectTrigger className="min-h-11 w-full">
                      <SelectValue className="min-w-0 flex-1">
                        <span className="block truncate text-left">{activeAccount.email}</span>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {accounts.map((account, index) => (
                        <SelectItem key={account.id} value={String(index)}>
                          <span className="block max-w-[min(20rem,calc(100vw-5rem))] truncate">
                            {account.email}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
              </div>
            ) : null}

            <div
              className={
                accounts.length > 1 ? "md:grid md:grid-cols-[15rem_minmax(0,1fr)]" : undefined
              }
            >
              {accounts.length > 1 ? (
                <nav className="hidden border-r p-2 md:block" aria-label="Gmail accounts">
                  {accounts.map((account) => (
                    <button
                      key={account.id}
                      type="button"
                      aria-current={account.id === activeAccount.id ? "page" : undefined}
                      className="flex min-h-11 w-full min-w-0 items-center rounded-md px-3 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-accent aria-[current=page]:font-medium"
                      onClick={() => setActiveAccountId(account.id)}
                    >
                      <span className="min-w-0 truncate">{account.email}</span>
                    </button>
                  ))}
                </nav>
              ) : null}

              <div className="min-w-0 p-4">
                <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h4
                      ref={(node) => registerAccountHeading(activeAccount.id, node)}
                      tabIndex={-1}
                      className="break-words rounded-sm text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                    >
                      {activeAccount.email}
                    </h4>
                    <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                      Independent Gmail connection
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full sm:w-auto"
                    disabled={disconnectDisabled}
                    onClick={(event) => openDisconnect(activeAccount, event.currentTarget)}
                  >
                    <Link2OffIcon aria-hidden="true" />
                    Disconnect
                  </Button>
                </div>

                <div className="mt-4 grid min-w-0 gap-3 rounded-lg border bg-muted/25 p-4 lg:grid-cols-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-medium text-muted-foreground">Connection health</p>
                      <CapabilityStatus
                        healthy={connectionHealth.healthy}
                        label={connectionHealth.label}
                      />
                    </div>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      {connectionHealth.description}
                    </p>
                    {activeAccount.state ? (
                      <p className="mt-1 text-xs leading-5 text-muted-foreground">
                        Connector state: {connectionStateLabel(activeAccount.state)}.
                      </p>
                    ) : null}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">
                      Granted Gmail capabilities
                    </p>
                    <dl className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-xs leading-5">
                      <dt className="min-w-0 text-muted-foreground">Current-message metadata</dt>
                      <dd className="font-medium">
                        {activeAccount.captureGranted ? "Granted" : "Not granted"}
                      </dd>
                      <dt className="min-w-0 text-muted-foreground">Create reviewed drafts</dt>
                      <dd className="font-medium">
                        {activeAccount.draftGranted ? "Granted" : "Not granted"}
                      </dd>
                    </dl>
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">
                      {activeAccount.lastConfirmedAt ? (
                        <>
                          Last successful provider action:{" "}
                          <time dateTime={activeAccount.lastConfirmedAt}>
                            {formatLastConfirmed(activeAccount.lastConfirmedAt, timeZone)}
                          </time>
                          .
                        </>
                      ) : (
                        "No successful provider action is recorded yet."
                      )}
                    </p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      This records connector activity, not live mailbox sync.
                    </p>
                  </div>
                </div>

                <div className="mt-4 grid min-w-0 gap-3 lg:grid-cols-2">
                  <section
                    className="min-w-0 rounded-lg border p-4"
                    aria-labelledby={`${domIdPrefix}-capture-heading`}
                  >
                    <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <h5 id={`${domIdPrefix}-capture-heading`} className="text-sm font-semibold">
                        Current-message capture
                      </h5>
                      <CapabilityStatus healthy={capture.healthy} label={capture.label} />
                    </div>
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">
                      {capture.description}
                    </p>
                    {activeAccount.captureStatus === "reconnect_required" ||
                    activeAccount.captureStatus === "unavailable" ? (
                      <Button
                        ref={(node) => registerReconnect(activeAccount.id, node)}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-3 w-full sm:w-auto"
                        disabled={connectionActionsDisabled}
                        onClick={() => onReconnect(activeAccount)}
                      >
                        <RefreshCwIcon aria-hidden="true" />
                        {reconnectPending ? "Opening Google…" : "Reconnect"}
                      </Button>
                    ) : null}
                  </section>

                  <section
                    className="min-w-0 rounded-lg border p-4"
                    aria-labelledby={`${domIdPrefix}-drafts-heading`}
                  >
                    <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <h5 id={`${domIdPrefix}-drafts-heading`} className="text-sm font-semibold">
                        Gmail draft creation
                      </h5>
                      <CapabilityStatus healthy={drafts.healthy} label={drafts.label} />
                    </div>
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">
                      {drafts.description}
                    </p>
                    {activeAccount.draftPermissionStatus !== "enabled" ? (
                      <>
                        <p className="mt-2 text-xs leading-5 text-muted-foreground">
                          Google classifies this permission as able to manage drafts and send email.
                          Uredan uses it only to create a draft after your review; Gmail remains the
                          editing and sending surface.
                        </p>
                        <Button
                          ref={(node) => registerEnableDrafts(activeAccount.id, node)}
                          type="button"
                          variant="outline"
                          size="sm"
                          className="mt-3 w-full sm:w-auto"
                          disabled={
                            connectionActionsDisabled ||
                            activeAccount.captureStatus === "reconnect_required" ||
                            activeAccount.captureStatus === "unavailable" ||
                            activeAccount.draftPermissionStatus === "disabled" ||
                            activeAccount.draftPermissionStatus === "unavailable"
                          }
                          onClick={() => onEnableDrafts(activeAccount)}
                        >
                          <MailPlusIcon aria-hidden="true" />
                          {enableDraftsPending
                            ? "Opening Google…"
                            : activeAccount.draftPermissionStatus === "revoked"
                              ? "Restore draft creation"
                              : "Enable draft creation"}
                        </Button>
                      </>
                    ) : null}
                  </section>
                </div>
              </div>
            </div>
          </section>
        ) : connectionsStatus === "ready" ? (
          <div className="mt-4 rounded-lg border border-dashed px-4 py-5">
            <p className="text-sm font-medium">No Gmail accounts connected</p>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
              Connect one Google account for independently gated Gmail capabilities. Current-message
              capture remains unavailable until its provider and source-link gates pass. Draft
              permission is requested separately.
            </p>
            <Button
              ref={connectRef}
              type="button"
              variant="outline"
              className="mt-4 w-full sm:w-auto"
              disabled={connectionActionsDisabled}
              onClick={onConnect}
            >
              {pendingAction?.kind === "connect" ? "Opening Google…" : "Connect Gmail"}
            </Button>
          </div>
        ) : null}
      </div>

      <Dialog
        open={disconnectOpen}
        onOpenChange={handleDisconnectOpenChange}
        dismissible={!disconnectPending}
      >
        <DialogContent closeButtonDisabled={Boolean(disconnectPending)}>
          <DialogHeader>
            <DialogTitle className="break-words">
              Disconnect {disconnectTarget?.email ?? "this Gmail account"}?
            </DialogTitle>
            <DialogDescription>
              Uredan will remove only this account’s credentials and Gmail configuration. Existing
              linked tasks and retained provenance stay in Uredan, but their Gmail source action may
              become unavailable. Gmail messages and drafts stay unchanged. Other accounts are not
              affected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose
              disabled={Boolean(disconnectPending)}
              className={buttonVariants({ variant: "outline", className: "min-h-11" })}
            >
              Keep connected
            </DialogClose>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11"
              disabled={Boolean(disconnectPending)}
              onClick={() => disconnectTarget && onDisconnect(disconnectTarget)}
            >
              {disconnectPending ? "Disconnecting…" : "Disconnect account"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
