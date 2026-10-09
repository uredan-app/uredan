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
  notifications
} from "@uredan/ui";
import { PauseIcon, PlayIcon, SlidersHorizontalIcon, UnplugIcon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import {
  linearSettingsClient,
  LinearSettingsRequestError,
  type LinearClientAccounts
} from "@/lib/linear-integrations-client";

import { LinearResourceEditor } from "./linear-resource-editor";

export type LinearIntegrationsControllerProps = LinearClientAccounts & {
  timeZone: string;
  initialLoadError?: boolean;
};

export function linearCallbackNotification(outcome: string, hasSelectedResources = false) {
  if (outcome === "connected")
    return {
      level: "success" as const,
      message: hasSelectedResources
        ? "Linear connected. Your resource selections were preserved."
        : "Linear connected. Choose which teams to include."
    };
  if (outcome === "already_connected")
    return {
      level: "info" as const,
      message: "This Linear account is already connected. Its resources were preserved."
    };
  if (outcome === "cancelled")
    return {
      level: "info" as const,
      message: "Linear connection canceled. Existing accounts were preserved."
    };
  if (outcome === "wrong_account")
    return {
      level: "error" as const,
      message: "Choose the same Linear user and workspace to reconnect this account."
    };
  if (outcome === "permission_required")
    return {
      level: "error" as const,
      message: "Linear did not grant the requested permission. Existing accounts were preserved."
    };
  return {
    level: "error" as const,
    message: "Linear could not be connected. Existing accounts were preserved."
  };
}

export function presentLinearAccount(
  account: LinearClientAccounts["accounts"][number],
  state: LinearClientAccounts
) {
  const paused = account.state === "paused";
  const needsReconnect = ["reauthorization_required", "revoked"].includes(account.health);
  return {
    paused,
    needsReconnect,
    status: paused
      ? "Paused"
      : needsReconnect
        ? "Reconnect needed"
        : !state.available
          ? "Currently unavailable"
          : account.state === "syncing"
            ? "Refreshing"
            : account.health === "degraded" ||
                ["stale", "needs_attention"].includes(account.state ?? "")
              ? "Needs attention"
              : !account.selectedTeamCount
                ? "Choose resources"
                : account.lastConfirmedAt
                  ? "Connected"
                  : "Awaiting first fetch",
    creation: !state.issueCreateAvailable
      ? account.issueCreateGranted
        ? "Permission granted · issue creation unavailable"
        : "Issue creation unavailable"
      : account.issueCreateGranted
        ? "Issue creation permission granted"
        : "Issue creation needs separate permission",
    canResume: state.available && !state.readOnly && !needsReconnect,
    canAuthorize: state.available && !state.readOnly
  };
}

function lastFetch(value: string | null, timeZone: string) {
  return value
    ? new Intl.DateTimeFormat("en", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone,
        timeZoneName: "short"
      }).format(new Date(value))
    : null;
}
function safeMessage(error: unknown) {
  return error instanceof LinearSettingsRequestError
    ? error.message
    : "Linear account settings could not be changed. Try again.";
}

export function LinearIntegrationsController({
  timeZone,
  initialLoadError = false,
  ...initial
}: LinearIntegrationsControllerProps) {
  const search = useSearchParams();
  const [state, setState] = useState(initial);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [disconnectId, setDisconnectId] = useState<string | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refreshError, setRefreshError] = useState<string | null>(
    initialLoadError ? "Linear accounts could not be loaded. Reload accounts to try again." : null
  );
  const [refreshing, setRefreshing] = useState(false);
  const announced = useRef(false);
  const mounted = useRef(true);
  const actionButtons = useRef(new Map<string, HTMLButtonElement>());
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const refreshed = useRef(0);
  const disconnectAccount = state.accounts.find(({ id }) => id === disconnectId);

  async function reload() {
    const revision = ++refreshed.current;
    setRefreshing(true);
    setRefreshError(null);
    try {
      const result = await linearSettingsClient.accounts();
      if (mounted.current && revision === refreshed.current) setState(result);
    } catch (caught) {
      if (mounted.current && revision === refreshed.current) setRefreshError(safeMessage(caught));
    } finally {
      if (mounted.current && revision === refreshed.current) setRefreshing(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      refreshed.current += 1;
    };
  }, []);
  useEffect(() => {
    const outcome = search.get("linearOutcome");
    if (!outcome || announced.current) return;
    announced.current = true;
    const account = initial.accounts.find(({ id }) => id === search.get("linearAccount"));
    const notice = linearCallbackNotification(outcome, Boolean(account?.selectedTeamCount));
    notifications[notice.level](notice.message);
    if (
      outcome === "connected" &&
      account &&
      !account.selectedTeamCount &&
      !account.issueCreateGranted &&
      account.state !== "paused"
    )
      setExpanded(account.id);
  }, [search, initial.accounts]);

  function accountPending(accountId: string, value: boolean) {
    setPending((previous) => {
      const next = new Set(previous);
      if (value) next.add(accountId);
      else next.delete(accountId);
      return next;
    });
  }
  function closeEditor() {
    const button = expanded ? actionButtons.current.get(expanded) : null;
    setExpanded(null);
    button?.focus();
  }
  async function pause(accountId: string, paused: boolean) {
    if (pending.has(accountId)) return;
    accountPending(accountId, true);
    setErrors((previous) => ({ ...previous, [accountId]: "" }));
    try {
      const scope = await linearSettingsClient.scope(accountId);
      await linearSettingsClient.pause(scope, paused);
      if (!mounted.current) return;
      if (expanded === accountId) setExpanded(null);
      setState((previous) => ({
        ...previous,
        accounts: previous.accounts.map((account) =>
          account.id === accountId ? { ...account, state: paused ? "paused" : "stale" } : account
        )
      }));
      notifications.success(
        paused ? "Linear account paused. Your tasks are unchanged." : "Linear account resumed."
      );
      await reload();
    } catch (caught) {
      if (mounted.current)
        setErrors((previous) => ({ ...previous, [accountId]: safeMessage(caught) }));
    } finally {
      if (mounted.current) accountPending(accountId, false);
    }
  }
  async function disconnect() {
    const accountId = disconnectId;
    if (!accountId || pending.has(accountId)) return;
    accountPending(accountId, true);
    setErrors((previous) => ({ ...previous, [accountId]: "" }));
    try {
      const result = await linearSettingsClient.disconnect(accountId);
      if (!mounted.current) return;
      setDisconnectId(null);
      if (expanded === accountId) setExpanded(null);
      setState((previous) => ({
        ...previous,
        accounts: previous.accounts.filter(({ id }) => id !== accountId)
      }));
      notifications[result.remoteRevocation === "revoked" ? "success" : "info"](
        result.remoteRevocation === "revoked"
          ? "Linear disconnected. Your tasks and source links were preserved."
          : "Linear disconnected locally. Review the app's access in Linear settings; remote revocation was not confirmed."
      );
      await reload();
    } catch (caught) {
      if (mounted.current)
        setErrors((previous) => ({ ...previous, [accountId]: safeMessage(caught) }));
    } finally {
      if (mounted.current) accountPending(accountId, false);
    }
  }

  if (!state.enabled && !state.accounts.length) return null;
  return (
    <section
      className="min-w-0 rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6"
      aria-labelledby="linear-integrations-heading"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id="linear-integrations-heading"
            tabIndex={-1}
            className="text-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Linear
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            Bring selected issues and projects into Uredan as linked tasks. Linear keeps its
            workflow; your Uredan tasks stay independent.
          </p>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            Read access includes titles, state and workspace, team and project context. Uredan
            excludes descriptions, comments and attachments. Creating a Linear issue is a separate
            permission and always needs your review.
          </p>
        </div>
        <form action="/api/integrations/linear/connect" method="post">
          <Button
            type="submit"
            disabled={!state.available || state.readOnly || state.accounts.length >= 25}
          >
            {state.accounts.length ? "Add another Linear account" : "Connect Linear"}
          </Button>
        </form>
      </div>
      {!state.available ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Linear is currently unavailable. Existing tasks and connection cleanup remain accessible.
        </p>
      ) : null}
      {state.readOnly ? (
        <p className="mt-4 text-sm text-muted-foreground">
          The planner is read-only. You can view resources, pause or disconnect an account.
        </p>
      ) : null}
      {refreshError ? <InlineError className="mt-4">{refreshError}</InlineError> : null}
      <div className="mt-4 flex items-center gap-3">
        <Button type="button" variant="ghost" disabled={refreshing} onClick={() => void reload()}>
          {refreshing ? "Loading accounts…" : "Reload accounts"}
        </Button>
      </div>
      {!state.accounts.length ? (
        !refreshError ? (
          <p className="mt-2 text-sm text-muted-foreground">No Linear accounts connected.</p>
        ) : null
      ) : (
        <ul className="mt-4 space-y-4">
          {state.accounts.map((account) => {
            const presentation = presentLinearAccount(account, state);
            const busy = pending.has(account.id);
            const confirmed = lastFetch(account.lastConfirmedAt, timeZone);
            return (
              <li key={account.id} className="min-w-0 rounded-lg border bg-background/50 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="break-words text-sm font-semibold">{account.workspaceName}</h3>
                    <p className="break-words text-sm text-muted-foreground">{account.label}</p>
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">
                      {presentation.status} · {account.selectedTeamCount}{" "}
                      {account.selectedTeamCount === 1 ? "team" : "teams"} selected
                    </p>
                    {confirmed ? (
                      <p className="text-xs leading-5 text-muted-foreground">
                        Last successful fetch: {confirmed}
                      </p>
                    ) : null}
                    <p className="text-xs leading-5 text-muted-foreground">
                      {presentation.creation}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      aria-expanded={expanded === account.id}
                      ref={(button) => {
                        if (button) actionButtons.current.set(account.id, button);
                        else actionButtons.current.delete(account.id);
                      }}
                      onClick={() => {
                        if (expanded === account.id) closeEditor();
                        else setExpanded(account.id);
                      }}
                    >
                      <SlidersHorizontalIcon />
                      {expanded === account.id ? "Close resources" : "Resources"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy || (presentation.paused && !presentation.canResume)}
                      onClick={() => void pause(account.id, !presentation.paused)}
                    >
                      {presentation.paused ? <PlayIcon /> : <PauseIcon />}
                      {presentation.paused ? "Resume" : "Pause"}
                    </Button>
                    {presentation.needsReconnect ? (
                      <form
                        action={`/api/integrations/linear/accounts/${account.id}/reconnect`}
                        method="post"
                      >
                        <Button
                          type="submit"
                          variant="outline"
                          disabled={busy || !presentation.canAuthorize}
                        >
                          Reconnect
                        </Button>
                      </form>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      onClick={(event) => {
                        returnFocus.current = event.currentTarget;
                        setDisconnectId(account.id);
                      }}
                    >
                      <UnplugIcon />
                      Disconnect
                    </Button>
                  </div>
                </div>
                {state.issueCreateAvailable && !account.issueCreateGranted ? (
                  <form
                    className="mt-3"
                    action={`/api/integrations/linear/accounts/${account.id}/issue-permission`}
                    method="post"
                  >
                    <Button
                      type="submit"
                      variant="outline"
                      disabled={busy || !presentation.canAuthorize}
                    >
                      Allow reviewed issue creation
                    </Button>
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">
                      This asks Linear for separate issue creation permission. It creates no issue
                      and does not change selected teams.
                    </p>
                  </form>
                ) : null}
                {errors[account.id] ? (
                  <InlineError className="mt-3">{errors[account.id]}</InlineError>
                ) : null}
                {expanded === account.id && !busy ? (
                  <LinearResourceEditor
                    account={account}
                    available={state.available}
                    readOnly={state.readOnly}
                    onClose={closeEditor}
                    onSaved={() => {
                      closeEditor();
                      notifications.success("Linear resources saved. Your tasks are unchanged.");
                      void reload();
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <Dialog
        open={Boolean(disconnectAccount)}
        dismissible={!(disconnectId && pending.has(disconnectId))}
        onOpenChange={(open) => {
          if (!open && !(disconnectId && pending.has(disconnectId))) setDisconnectId(null);
        }}
      >
        <DialogContent
          closeButtonDisabled={Boolean(disconnectId && pending.has(disconnectId))}
          finalFocus={() =>
            returnFocus.current?.isConnected
              ? returnFocus.current
              : document.getElementById("linear-integrations-heading")
          }
        >
          <DialogHeader>
            <DialogTitle>Disconnect Linear?</DialogTitle>
            <DialogDescription>
              Stop fetching work from {disconnectAccount?.workspaceName}. Your Uredan tasks and
              retained source links stay available. Linear issues and projects are unchanged.
            </DialogDescription>
          </DialogHeader>
          {disconnectId && errors[disconnectId] ? (
            <InlineError>{errors[disconnectId]}</InlineError>
          ) : null}
          <DialogFooter>
            <DialogClose
              render={
                <Button
                  type="button"
                  variant="outline"
                  disabled={Boolean(disconnectId && pending.has(disconnectId))}
                />
              }
            >
              Cancel
            </DialogClose>
            <Button
              type="button"
              variant="destructive"
              disabled={!disconnectAccount || Boolean(disconnectId && pending.has(disconnectId))}
              onClick={() => void disconnect()}
            >
              {disconnectId && pending.has(disconnectId) ? "Disconnecting…" : "Disconnect account"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
