"use client";

import {
  Button,
  Checkbox,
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
  CalendarDaysIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  Link2OffIcon,
  PlusIcon,
  RefreshCwIcon
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

const calendarPrivacyUrl = `${process.env.NEXT_PUBLIC_WEB_URL?.replace(/\/$/, "") ?? "https://uredan.com"}/privacy`;

function CalendarConsentDisclosure() {
  return (
    <p className="text-sm leading-6 text-muted-foreground">
      Google asks you to approve read-only access to your calendar list and events. Uredan uses
      selected calendar names, event titles, dates, times, and Google links only to show events
      beside your tasks. It cannot change Google Calendar or use this data for advertising or
      general AI model training. You can disconnect at any time.{" "}
      <a
        className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4"
        href={calendarPrivacyUrl}
        target="_blank"
        rel="noreferrer"
      >
        Read the privacy notice
        <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
      </a>
      .
    </p>
  );
}

function CalendarReconnectDisclosure() {
  return (
    <p className="max-w-sm text-left text-xs leading-5 text-muted-foreground">
      Reconnect asks Google to restore the same read-only calendar-list and event access. Uredan
      uses it only to show events, never to change Google Calendar, advertise, or train general AI
      models.{" "}
      <a
        className="font-medium text-foreground underline underline-offset-4"
        href={calendarPrivacyUrl}
        target="_blank"
        rel="noreferrer"
      >
        Privacy notice
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      .
    </p>
  );
}

export type CalendarAccountStatus =
  "healthy" | "syncing" | "stale" | "reconnect_required" | "unavailable";

export type CalendarIntegrationCalendar = {
  id: string;
  label: string;
  timeZone: string;
  primary: boolean;
  selected: boolean;
  selectable: boolean;
  unavailableReason: "busy_only" | null;
  status: CalendarAccountStatus;
  lastConfirmedAt: string | null;
  alsoEnabledByAccountLabels: string[];
};

export type CalendarIntegrationAccount = {
  id: string;
  provider: "google_calendar";
  label: string;
  email: string;
  primaryCalendarLabel: string | null;
  enabledCalendarCount: number;
  status: CalendarAccountStatus;
  lastConfirmedAt: string | null;
  calendars: CalendarIntegrationCalendar[];
};

export type CalendarConnectionsStatus = "loading" | "ready" | "error";
export type CalendarCallbackOutcome = {
  kind: "connected" | "already-connected" | "wrong-account" | "cancelled" | "error";
  accountId: string | null;
};

type DisconnectResult = { remoteRevocation: "confirmed" | "unconfirmed" };

export type CalendarIntegrationsSectionProps = {
  enabled: boolean;
  available: boolean;
  readOnly: boolean;
  timeZone: string;
  accounts: CalendarIntegrationAccount[];
  connectionsStatus: CalendarConnectionsStatus;
  callbackOutcome?: CalendarCallbackOutcome | null;
  authorizationPending?: string | null;
  onConnect: () => void;
  onAddAccount: () => void;
  onReconnect: (account: CalendarIntegrationAccount) => void;
  onRetryAccount: (account: CalendarIntegrationAccount) => Promise<void>;
  onRetryConnections?: () => void;
  onSelectCalendar: (
    account: CalendarIntegrationAccount,
    calendar: CalendarIntegrationCalendar,
    selected: boolean
  ) => Promise<void>;
  onDisconnect: (account: CalendarIntegrationAccount) => Promise<DisconnectResult>;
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

function accountRecovery(account: CalendarIntegrationAccount): string | null {
  if (account.status === "syncing") return "Updating calendars…";
  if (account.status === "stale") {
    return "Showing last-confirmed events while this account catches up.";
  }
  if (account.status === "reconnect_required") {
    return "Google access needs to be reconnected before events can update.";
  }
  if (account.status === "unavailable") {
    return "This account needs attention. Other connected accounts are unaffected.";
  }
  return null;
}

function calendarRecovery(calendar: CalendarIntegrationCalendar, timeZone: string): string | null {
  if (!calendar.selected || calendar.status === "healthy") return null;
  if (calendar.status === "syncing") return "Updating events…";
  if (calendar.status === "stale") {
    return calendar.lastConfirmedAt
      ? `Showing events last confirmed ${formatLastConfirmed(calendar.lastConfirmedAt, timeZone)}.`
      : "Waiting for a fresh event update.";
  }
  if (calendar.status === "reconnect_required") {
    return "Reconnect this account to update events from this calendar.";
  }
  return "Events from this calendar need attention. Try syncing this account again.";
}

function calendarSelectionKey(accountId: string, calendarId: string): string {
  return `${accountId}:${calendarId}`;
}

export function CalendarIntegrationsSection({
  enabled,
  available,
  readOnly,
  timeZone,
  accounts,
  connectionsStatus,
  callbackOutcome,
  authorizationPending,
  onConnect,
  onAddAccount,
  onReconnect,
  onRetryAccount,
  onRetryConnections,
  onSelectCalendar,
  onDisconnect
}: CalendarIntegrationsSectionProps) {
  const domIdPrefix = useId();
  const providerHeadingRef = useRef<HTMLHeadingElement>(null);
  const connectRef = useRef<HTMLButtonElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const accountHeadingRefs = useRef(new Map<string, HTMLHeadingElement>());
  const reconnectRefs = useRef(new Map<string, HTMLButtonElement>());
  const retryButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const calendarCheckboxRefs = useRef(new Map<string, HTMLElement>());
  const handledOutcomeRef = useRef<CalendarCallbackOutcome | null>(null);
  const disconnectInvokerRef = useRef<HTMLButtonElement | null>(null);
  const disconnectRetryRef = useRef<HTMLButtonElement>(null);
  const [expandedAccounts, setExpandedAccounts] = useState<Set<string>>(
    () => new Set(accounts.filter((account) => account.calendars.length === 0).map(({ id }) => id))
  );
  const [selectionOverrides, setSelectionOverrides] = useState<Record<string, boolean>>({});
  const [selectionPending, setSelectionPending] = useState<Set<string>>(() => new Set());
  const [selectionErrors, setSelectionErrors] = useState<Record<string, string>>({});
  const [retryPending, setRetryPending] = useState<Set<string>>(() => new Set());
  const [retryQueued, setRetryQueued] = useState<Set<string>>(() => new Set());
  const [retryErrors, setRetryErrors] = useState<Record<string, string>>({});
  const [callbackErrors, setCallbackErrors] = useState<Record<string, string>>({});
  const [disconnectTarget, setDisconnectTarget] = useState<CalendarIntegrationAccount | null>(null);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnectPending, setDisconnectPending] = useState(false);
  const disconnectPendingRef = useRef(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const [pendingDisconnectFocus, setPendingDisconnectFocus] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [manualRevocationAccount, setManualRevocationAccount] = useState<string | null>(null);

  useEffect(() => {
    if (
      !callbackOutcome ||
      connectionsStatus === "loading" ||
      handledOutcomeRef.current === callbackOutcome
    ) {
      return;
    }
    handledOutcomeRef.current = callbackOutcome;
    const account = callbackOutcome.accountId
      ? accounts.find((candidate) => candidate.id === callbackOutcome.accountId)
      : null;
    const clearAccountCallbackError = () => {
      if (!account) return;
      setCallbackErrors((current) => {
        const next = { ...current };
        delete next[account.id];
        return next;
      });
    };
    const focusAccountRecovery = () => {
      if (!account) {
        providerHeadingRef.current?.focus();
        return;
      }
      const reconnect = reconnectRefs.current.get(account.id);
      if (reconnect && !reconnect.disabled) reconnect.focus();
      else accountHeadingRefs.current.get(account.id)?.focus();
    };
    if (callbackOutcome.kind === "connected") {
      clearAccountCallbackError();
      const needsCalendarSelection = account?.enabledCalendarCount === 0;
      if (account && needsCalendarSelection) {
        setExpandedAccounts((current) => new Set(current).add(account.id));
      }
      setAnnouncement(
        account
          ? needsCalendarSelection
            ? `${account.email} connected. Choose a calendar to show events.`
            : `${account.email} connected.`
          : "Google Calendar connected."
      );
      requestAnimationFrame(() =>
        account
          ? accountHeadingRefs.current.get(account.id)?.focus()
          : providerHeadingRef.current?.focus()
      );
      return;
    }
    if (callbackOutcome.kind === "already-connected") {
      clearAccountCallbackError();
      setAnnouncement(account ? `${account.email} is already connected.` : "Already connected.");
      requestAnimationFrame(() =>
        account
          ? accountHeadingRefs.current.get(account.id)?.focus()
          : providerHeadingRef.current?.focus()
      );
      return;
    }
    if (callbackOutcome.kind === "wrong-account") {
      if (account) {
        setAnnouncement("");
        setCallbackErrors((current) => ({
          ...current,
          [account.id]: `Reconnect ${account.email} with the same Google account.`
        }));
      } else {
        setAnnouncement("The selected Google account did not match this connection.");
      }
      requestAnimationFrame(focusAccountRecovery);
      return;
    }
    if (callbackOutcome.kind === "error" && account) {
      setAnnouncement("");
      setCallbackErrors((current) => ({
        ...current,
        [account.id]:
          "Google Calendar could not reconnect. Existing accounts were not changed. Try again in a few minutes."
      }));
      requestAnimationFrame(focusAccountRecovery);
      return;
    }
    if (callbackOutcome.kind === "cancelled" && account) {
      setAnnouncement(
        `Reconnecting ${account.email} was cancelled. Existing accounts were not changed.`
      );
      requestAnimationFrame(focusAccountRecovery);
      return;
    }
    setAnnouncement(
      callbackOutcome.kind === "cancelled"
        ? "Google Calendar connection was cancelled. Existing accounts were not changed."
        : "Google Calendar could not be connected. Existing accounts were not changed. Try again in a few minutes."
    );
    requestAnimationFrame(() => {
      const initiatingAction = accounts.length > 0 ? addRef.current : connectRef.current;
      if (initiatingAction && !initiatingAction.disabled) initiatingAction.focus();
      else providerHeadingRef.current?.focus();
    });
  }, [accounts, callbackOutcome, connectionsStatus]);

  useEffect(() => {
    if (!disconnectError) return;
    requestAnimationFrame(() => disconnectRetryRef.current?.focus());
  }, [disconnectError]);

  useEffect(() => {
    if (!pendingDisconnectFocus) return;
    if (pendingDisconnectFocus === "add") {
      addRef.current?.focus();
    } else if (pendingDisconnectFocus === "connect") {
      connectRef.current?.focus();
    } else if (pendingDisconnectFocus === "provider") {
      providerHeadingRef.current?.focus();
    } else {
      accountHeadingRefs.current.get(pendingDisconnectFocus)?.focus();
    }
    setPendingDisconnectFocus(null);
  }, [pendingDisconnectFocus]);

  if (!enabled) return null;

  function setAccountHeadingRef(id: string, node: HTMLHeadingElement | null) {
    if (node) accountHeadingRefs.current.set(id, node);
    else accountHeadingRefs.current.delete(id);
  }

  function setReconnectRef(id: string, node: HTMLButtonElement | null) {
    if (node) reconnectRefs.current.set(id, node);
    else reconnectRefs.current.delete(id);
  }

  function setRetryButtonRef(id: string, node: HTMLButtonElement | null) {
    if (node) retryButtonRefs.current.set(id, node);
    else retryButtonRefs.current.delete(id);
  }

  function setCalendarCheckboxRef(key: string, node: HTMLElement | null) {
    if (node) calendarCheckboxRefs.current.set(key, node);
    else calendarCheckboxRefs.current.delete(key);
  }

  async function changeCalendarSelection(
    account: CalendarIntegrationAccount,
    calendar: CalendarIntegrationCalendar,
    selected: boolean
  ) {
    const key = calendarSelectionKey(account.id, calendar.id);
    if (selectionPending.has(key)) return;
    setSelectionOverrides((current) => ({ ...current, [key]: selected }));
    setSelectionPending((current) => new Set(current).add(key));
    setSelectionErrors((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    let restoreFocus = false;
    try {
      await onSelectCalendar(account, calendar, selected);
      setAnnouncement(
        `${calendar.label} ${selected ? "enabled" : "disabled"} for ${account.email}.`
      );
    } catch (error) {
      const message =
        error instanceof Error &&
        (error.message === "You can enable up to 100 calendars." ||
          error.message === "Calendar choices changed in another tab. Check the current selection.")
          ? error.message
          : `${calendar.label} could not be fully updated. Reload and try again.`;
      setSelectionOverrides((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
      setSelectionErrors((current) => ({
        ...current,
        [key]: message
      }));
      restoreFocus = true;
    } finally {
      setSelectionPending((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
      setSelectionOverrides((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
      if (restoreFocus) {
        requestAnimationFrame(() => calendarCheckboxRefs.current.get(key)?.focus());
      }
    }
  }

  async function retryAccount(account: CalendarIntegrationAccount) {
    if (retryPending.has(account.id) || retryQueued.has(account.id)) return;
    setRetryPending((current) => new Set(current).add(account.id));
    setRetryQueued((current) => {
      const next = new Set(current);
      next.delete(account.id);
      return next;
    });
    setAnnouncement(`Trying calendar sync again for ${account.email}.`);
    setRetryErrors((current) => {
      const next = { ...current };
      delete next[account.id];
      return next;
    });
    try {
      await onRetryAccount(account);
      setAnnouncement(`Sync queued for ${account.email}.`);
      setRetryQueued((current) => new Set(current).add(account.id));
      requestAnimationFrame(() => {
        if (document.activeElement === retryButtonRefs.current.get(account.id)) return;
        setRetryQueued((current) => {
          const next = new Set(current);
          next.delete(account.id);
          return next;
        });
      });
    } catch (error) {
      setRetryErrors((current) => ({
        ...current,
        [account.id]:
          error instanceof Error && error.message
            ? error.message
            : "Calendar sync could not be queued. Try again."
      }));
      setAnnouncement(`Calendar sync could not be queued for ${account.email}.`);
    } finally {
      setRetryPending((current) => {
        const next = new Set(current);
        next.delete(account.id);
        return next;
      });
    }
  }

  function openDisconnect(account: CalendarIntegrationAccount, invoker: HTMLButtonElement) {
    disconnectInvokerRef.current = invoker;
    setDisconnectTarget(account);
    setDisconnectError(null);
    setDisconnectOpen(true);
  }

  function handleDisconnectOpenChange(open: boolean) {
    if (!open && disconnectPendingRef.current) return;
    setDisconnectOpen(open);
    if (!open) {
      setDisconnectTarget(null);
      setDisconnectError(null);
      requestAnimationFrame(() => disconnectInvokerRef.current?.focus());
    }
  }

  async function disconnectAccount() {
    if (!disconnectTarget || disconnectPendingRef.current) return;
    const target = disconnectTarget;
    const targetIndex = accounts.findIndex((account) => account.id === target.id);
    const focusTarget =
      accounts[targetIndex + 1]?.id ??
      accounts[targetIndex - 1]?.id ??
      (!readOnly && available ? (accounts.length === 1 ? "connect" : "add") : "provider");
    disconnectPendingRef.current = true;
    setDisconnectPending(true);
    setDisconnectError(null);
    try {
      const result = await onDisconnect(target);
      setDisconnectOpen(false);
      setDisconnectTarget(null);
      setPendingDisconnectFocus(focusTarget);
      const remoteRevocationUnconfirmed = result.remoteRevocation === "unconfirmed";
      setAnnouncement(remoteRevocationUnconfirmed ? "" : `${target.email} disconnected.`);
      setManualRevocationAccount(remoteRevocationUnconfirmed ? target.email : null);
    } catch {
      setDisconnectError(
        `Disconnect could not be confirmed. Reload and check ${target.email} before trying again.`
      );
    } finally {
      disconnectPendingRef.current = false;
      setDisconnectPending(false);
    }
  }

  return (
    <section className="rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
      <h2 className="text-base font-semibold">Integrations</h2>
      <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
        Connect the tools that help you plan. Each account stays independently manageable.
      </p>

      <div className="mt-5 border-t pt-5" aria-busy={connectionsStatus === "loading"}>
        <div className="flex items-start gap-3">
          <span
            className="mt-0.5 grid size-9 shrink-0 place-content-center rounded-lg border bg-background/80 text-muted-foreground"
            aria-hidden="true"
          >
            <CalendarDaysIcon className="size-4" />
          </span>
          <div className="min-w-0">
            <h3
              ref={providerHeadingRef}
              tabIndex={-1}
              className="rounded-sm text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              Google Calendar
            </h3>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
              Show events beside your tasks. Uredan cannot change Google Calendar.
            </p>
          </div>
        </div>

        {!available ? (
          <div className="mt-4 rounded-lg border bg-muted/55 p-4 text-sm">
            <p className="font-medium">Google Calendar is unavailable right now</p>
            <p className="mt-1 leading-6 text-muted-foreground">
              Existing connections and last-confirmed events stay visible. You can still disconnect
              an account.
            </p>
          </div>
        ) : null}

        {readOnly ? (
          <p className="mt-4 rounded-lg border bg-muted/55 p-3 text-sm leading-6">
            Calendar updates are paused while your planner is read-only. Disconnect remains
            available.
          </p>
        ) : null}

        {connectionsStatus === "loading" ? (
          <p className="mt-4 text-sm text-muted-foreground" role="status">
            Loading connected accounts…
          </p>
        ) : null}

        {connectionsStatus === "error" ? (
          <div className="mt-4">
            <InlineError>
              Connected accounts could not be refreshed. Existing provider access was not changed.
            </InlineError>
            {onRetryConnections ? (
              <Button type="button" variant="outline" className="mt-3" onClick={onRetryConnections}>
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
          {announcement}
        </p>

        {manualRevocationAccount ? (
          <p
            className="mt-2 rounded-lg border bg-muted/55 p-3 text-sm leading-6"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {manualRevocationAccount} was removed from Uredan, but Google did not confirm remote
            revocation. Review access in{" "}
            <a
              href="https://myaccount.google.com/permissions"
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-1 rounded-md font-medium underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              Google Account
              <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
            .
          </p>
        ) : null}

        {accounts.length > 0 ? (
          <ul className="mt-2 grid gap-3">
            {accounts.map((account, accountIndex) => {
              const calendarsOpen = expandedAccounts.has(account.id);
              const recovery = accountRecovery(account);
              const accountHeadingId = `${domIdPrefix}-account-${accountIndex}`;
              const calendarSelectionId = `${domIdPrefix}-selection-${accountIndex}`;
              const accountRecoveryId = `${domIdPrefix}-account-recovery-${accountIndex}`;
              const emptyCalendarsId = `${domIdPrefix}-empty-calendars-${accountIndex}`;
              const callbackError = callbackErrors[account.id];
              const callbackErrorId = `${domIdPrefix}-callback-error-${accountIndex}`;
              const retryError = retryErrors[account.id];
              const retryErrorId = `${domIdPrefix}-retry-error-${accountIndex}`;
              const retryIsPending = retryPending.has(account.id);
              const retryIsQueued = retryQueued.has(account.id);
              const showRetry =
                (((account.status === "stale" || account.status === "unavailable") &&
                  account.enabledCalendarCount > 0) ||
                  retryIsPending ||
                  retryIsQueued) &&
                !readOnly &&
                available;
              const reconnectDescription =
                [
                  recovery ? accountRecoveryId : null,
                  callbackError ? callbackErrorId : null,
                  account.calendars.length === 0 ? emptyCalendarsId : null
                ]
                  .filter(Boolean)
                  .join(" ") || undefined;
              return (
                <li key={account.id}>
                  <section
                    aria-labelledby={accountHeadingId}
                    className="min-w-0 rounded-lg border bg-background/70 p-4"
                  >
                    <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <h4
                          id={accountHeadingId}
                          ref={(node) => setAccountHeadingRef(account.id, node)}
                          tabIndex={-1}
                          className="break-words rounded-sm text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                        >
                          {account.email}
                        </h4>
                        <p className="mt-1 break-words text-xs leading-5 text-muted-foreground">
                          {account.primaryCalendarLabel ?? "Primary calendar unavailable"} ·{" "}
                          {account.enabledCalendarCount}{" "}
                          {account.enabledCalendarCount === 1 ? "calendar" : "calendars"} enabled
                        </p>
                        {account.lastConfirmedAt ? (
                          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                            Last confirmed{" "}
                            <time dateTime={account.lastConfirmedAt}>
                              {formatLastConfirmed(account.lastConfirmedAt, timeZone)}
                            </time>
                          </p>
                        ) : null}
                        {recovery ? (
                          <p
                            id={accountRecoveryId}
                            className="mt-2 max-w-xl text-xs leading-5 text-muted-foreground"
                          >
                            {recovery}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex w-full flex-col gap-2 sm:w-auto sm:items-end">
                        <Button
                          type="button"
                          variant="outline"
                          className="w-full sm:w-auto"
                          aria-expanded={calendarsOpen}
                          aria-controls={calendarSelectionId}
                          onClick={() =>
                            setExpandedAccounts((current) => {
                              const next = new Set(current);
                              if (next.has(account.id)) next.delete(account.id);
                              else next.add(account.id);
                              return next;
                            })
                          }
                        >
                          <ChevronDownIcon
                            className={calendarsOpen ? "rotate-180" : undefined}
                            aria-hidden="true"
                          />
                          {calendarsOpen ? "Hide calendars" : "Choose calendars"}
                        </Button>
                        {account.status === "reconnect_required" ? (
                          <div className="grid w-full gap-2 sm:w-auto sm:justify-items-end">
                            <CalendarReconnectDisclosure />
                            <Button
                              ref={(node) => setReconnectRef(account.id, node)}
                              type="button"
                              variant="outline"
                              className="w-full sm:w-auto"
                              disabled={readOnly || !available || Boolean(authorizationPending)}
                              aria-describedby={reconnectDescription}
                              onClick={() => {
                                setCallbackErrors((current) => {
                                  const next = { ...current };
                                  delete next[account.id];
                                  return next;
                                });
                                onReconnect(account);
                              }}
                            >
                              <RefreshCwIcon aria-hidden="true" />
                              {authorizationPending === account.id
                                ? "Opening Google…"
                                : "Reconnect"}
                            </Button>
                          </div>
                        ) : null}
                        {showRetry ? (
                          <Button
                            ref={(node) => setRetryButtonRef(account.id, node)}
                            type="button"
                            variant="outline"
                            className="w-full aria-disabled:opacity-50 sm:w-auto"
                            aria-disabled={retryIsPending || retryIsQueued}
                            aria-describedby={retryError ? retryErrorId : undefined}
                            onClick={() => {
                              if (!retryIsPending && !retryIsQueued) void retryAccount(account);
                            }}
                            onBlur={() => {
                              if (!retryIsQueued) return;
                              setRetryQueued((current) => {
                                const next = new Set(current);
                                next.delete(account.id);
                                return next;
                              });
                            }}
                          >
                            <RefreshCwIcon aria-hidden="true" />
                            {retryIsPending
                              ? "Trying again…"
                              : retryIsQueued
                                ? "Sync queued"
                                : "Try sync again"}
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="outline"
                          className="w-full sm:w-auto"
                          aria-label={`Disconnect ${account.email}`}
                          onClick={(event) => openDisconnect(account, event.currentTarget)}
                        >
                          <Link2OffIcon aria-hidden="true" />
                          Disconnect account
                        </Button>
                        {retryError ? (
                          <InlineError id={retryErrorId} className="w-full sm:max-w-xs">
                            {retryError}
                          </InlineError>
                        ) : null}
                        {callbackError ? (
                          <InlineError id={callbackErrorId} className="w-full sm:max-w-xs">
                            {callbackError}
                          </InlineError>
                        ) : null}
                      </div>
                    </div>

                    {calendarsOpen ? (
                      <fieldset id={calendarSelectionId} className="mt-4 border-t pt-4">
                        <legend className="text-sm font-medium">Calendars</legend>
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">
                          Changes save immediately. Only your primary calendar starts enabled.
                        </p>
                        {account.calendars.length === 0 ? (
                          <p
                            id={emptyCalendarsId}
                            className="mt-3 rounded-lg border border-dashed px-3 py-4 text-sm leading-6 text-muted-foreground"
                          >
                            No readable calendars are available for this account yet.
                            {account.status === "reconnect_required"
                              ? " Reconnect this account to refresh the list."
                              : null}
                          </p>
                        ) : (
                          <div className="mt-3 grid gap-2">
                            {account.calendars.map((calendar, calendarIndex) => {
                              const key = calendarSelectionKey(account.id, calendar.id);
                              const pending = selectionPending.has(key);
                              const checked = selectionOverrides[key] ?? calendar.selected;
                              const error = selectionErrors[key];
                              const recovery =
                                available && !readOnly
                                  ? calendarRecovery(calendar, timeZone)
                                  : null;
                              const descriptionId = `${domIdPrefix}-description-${accountIndex}-${calendarIndex}`;
                              const errorId = `${domIdPrefix}-error-${accountIndex}-${calendarIndex}`;
                              return (
                                <div key={calendar.id}>
                                  <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border bg-card/75 px-3 py-2.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background">
                                    <Checkbox
                                      ref={(node) => setCalendarCheckboxRef(key, node)}
                                      checked={checked}
                                      disabled={
                                        pending || readOnly || !available || !calendar.selectable
                                      }
                                      aria-describedby={`${descriptionId}${error ? ` ${errorId}` : ""}`}
                                      aria-invalid={Boolean(error)}
                                      onCheckedChange={(selected) =>
                                        void changeCalendarSelection(account, calendar, selected)
                                      }
                                    />
                                    <span className="min-w-0 flex-1">
                                      <span className="block break-words text-sm font-medium">
                                        {calendar.label}
                                        {calendar.primary ? " (Primary)" : ""}
                                      </span>
                                      <span
                                        id={descriptionId}
                                        className="mt-0.5 block break-words text-xs leading-5 text-muted-foreground"
                                      >
                                        {calendar.unavailableReason === "busy_only"
                                          ? "Busy-only access is not supported yet."
                                          : pending
                                            ? "Saving…"
                                            : calendar.alsoEnabledByAccountLabels.length > 0
                                              ? `Also enabled via ${calendar.alsoEnabledByAccountLabels.join(", ")}.`
                                              : calendar.timeZone}
                                        {recovery ? (
                                          <span className="mt-0.5 block">{recovery}</span>
                                        ) : null}
                                      </span>
                                    </span>
                                  </label>
                                  {error ? (
                                    <InlineError id={errorId} className="mt-2">
                                      {error}
                                    </InlineError>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </fieldset>
                    ) : null}
                  </section>
                </li>
              );
            })}
          </ul>
        ) : connectionsStatus === "ready" ? (
          <div className="mt-2 rounded-lg border border-dashed px-4 py-5">
            <p className="text-sm font-medium">No calendar accounts connected</p>
            <div className="mt-1 max-w-2xl">
              <CalendarConsentDisclosure />
            </div>
            <Button
              ref={connectRef}
              type="button"
              variant="outline"
              className="mt-4 w-full sm:w-auto"
              disabled={readOnly || !available || Boolean(authorizationPending)}
              onClick={onConnect}
            >
              <CalendarDaysIcon aria-hidden="true" />
              {authorizationPending === "connect" ? "Opening Google…" : "Connect Google Calendar"}
            </Button>
          </div>
        ) : null}

        {accounts.length > 0 ? (
          <div className="mt-4">
            <div className="mb-3 max-w-2xl">
              <CalendarConsentDisclosure />
            </div>
            <Button
              ref={addRef}
              type="button"
              variant="outline"
              className="w-full sm:w-auto"
              disabled={
                readOnly || !available || accounts.length >= 25 || Boolean(authorizationPending)
              }
              onClick={onAddAccount}
            >
              <PlusIcon aria-hidden="true" />
              {authorizationPending === "add" ? "Opening Google…" : "Add another account"}
            </Button>
            {accounts.length >= 25 ? (
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                You can connect up to 25 Google Calendar accounts.
              </p>
            ) : null}
          </div>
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
              Disconnect {disconnectTarget?.email ?? "this Google account"}?
            </DialogTitle>
            <DialogDescription>
              Uredan will remove only this account’s access, calendar choices, and
              otherwise-unreferenced cached events. Google Calendar events and your other connected
              accounts stay unchanged. A shared event may remain visible through another account.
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
              ref={disconnectRetryRef}
              type="button"
              variant="destructive"
              className="min-h-11"
              disabled={disconnectPending}
              onClick={() => void disconnectAccount()}
            >
              {disconnectPending
                ? "Disconnecting…"
                : disconnectError
                  ? "Try disconnecting again"
                  : "Disconnect account"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
