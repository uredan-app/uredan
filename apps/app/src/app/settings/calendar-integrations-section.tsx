"use client";

import {
  Button,
  Checkbox,
  ColorPicker,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  InlineError,
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  buttonVariants
} from "@uredan/ui";
import {
  CalendarDaysIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  Link2OffIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  Settings2Icon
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
  providerLabel: string;
  displayLabel: string | null;
  color: string;
  defaultColor: string;
  providerColor: string | null;
  displayColor: string | null;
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
  onSaveCalendarPreferences: (
    account: CalendarIntegrationAccount,
    calendar: CalendarIntegrationCalendar,
    preferences: { displayLabel: string | null; displayColor: string | null }
  ) => Promise<void>;
  onDisconnect: (account: CalendarIntegrationAccount) => Promise<DisconnectResult>;
};

const calendarColorSwatches = [
  { label: "Rose", value: "#F43F5E" },
  { label: "Red", value: "#EF4444" },
  { label: "Orange", value: "#F97316" },
  { label: "Amber", value: "#F59E0B" },
  { label: "Lime", value: "#84CC16" },
  { label: "Green", value: "#22C55E" },
  { label: "Emerald", value: "#10B981" },
  { label: "Teal", value: "#14B8A6" },
  { label: "Cyan", value: "#06B6D4" },
  { label: "Sky", value: "#0EA5E9" },
  { label: "Blue", value: "#3B82F6" },
  { label: "Indigo", value: "#6366F1" },
  { label: "Violet", value: "#8B5CF6" },
  { label: "Purple", value: "#A855F7" },
  { label: "Fuchsia", value: "#D946EF" },
  { label: "Pink", value: "#EC4899" },
  { label: "Stone", value: "#78716C" }
] as const;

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

function accountStatusLabel(account: CalendarIntegrationAccount): string {
  if (account.status === "healthy") return "Connected";
  if (account.status === "syncing") return "Updating";
  if (account.status === "stale") return "Last confirmed";
  return "Needs attention";
}

function CalendarPreferenceEditor({
  account,
  calendar,
  disabled,
  onSave
}: {
  account: CalendarIntegrationAccount;
  calendar: CalendarIntegrationCalendar;
  disabled: boolean;
  onSave: CalendarIntegrationsSectionProps["onSaveCalendarPreferences"];
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(calendar.label);
  const [color, setColor] = useState(calendar.color);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function resetDraft() {
    setName(calendar.label);
    setColor(calendar.color);
    setError(null);
  }

  async function save() {
    const normalizedName = name.trim();
    if (!normalizedName || pending) return;
    setPending(true);
    setError(null);
    try {
      await onSave(account, calendar, {
        displayLabel: normalizedName === calendar.providerLabel ? null : normalizedName,
        displayColor: color === calendar.defaultColor ? null : color
      });
      setOpen(false);
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : "Calendar preferences did not save."
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (pending) return;
        setOpen(nextOpen);
        if (nextOpen) resetDraft();
      }}
    >
      <PopoverTrigger
        className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
        aria-label={`Settings for ${calendar.label}`}
        disabled={disabled}
      >
        <Settings2Icon aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-2rem))] p-4">
        <PopoverHeader>
          <PopoverTitle>Calendar settings</PopoverTitle>
          <PopoverDescription>
            These choices change how this calendar appears in Uredan, not Google Calendar.
          </PopoverDescription>
        </PopoverHeader>
        <div className="grid gap-4">
          <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
            Display name
            <Input
              value={name}
              maxLength={500}
              disabled={pending}
              aria-invalid={!name.trim() || undefined}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <ColorPicker
            value={color}
            onValueChange={setColor}
            swatches={calendarColorSwatches}
            label="Calendar color"
            allowCustom
            disabled={pending}
          />
          {error ? <InlineError>{error}</InlineError> : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              className="justify-start"
              disabled={pending}
              onClick={() => {
                setName(calendar.providerLabel);
                setColor(calendar.defaultColor);
                setError(null);
              }}
            >
              <RotateCcwIcon aria-hidden="true" />
              Restore Google defaults
            </Button>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <Button type="button" disabled={pending || !name.trim()} onClick={() => void save()}>
                {pending ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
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
  onSaveCalendarPreferences,
  onDisconnect
}: CalendarIntegrationsSectionProps) {
  const domIdPrefix = useId();
  const providerHeadingRef = useRef<HTMLHeadingElement>(null);
  const connectRef = useRef<HTMLButtonElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const accountHeadingRefs = useRef(new Map<string, HTMLHeadingElement>());
  const manageAccountRefs = useRef(new Map<string, HTMLButtonElement>());
  const retryButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const calendarCheckboxRefs = useRef(new Map<string, HTMLElement>());
  const preferencesHeadingRef = useRef<HTMLHeadingElement>(null);
  const handledOutcomeRef = useRef<CalendarCallbackOutcome | null>(null);
  const disconnectInvokerRef = useRef<HTMLElement | null>(null);
  const disconnectRetryRef = useRef<HTMLButtonElement>(null);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(accounts[0]?.id ?? null);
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
      const manage = manageAccountRefs.current.get(account.id);
      if (manage) manage.focus();
      else accountHeadingRefs.current.get(account.id)?.focus();
    };
    if (callbackOutcome.kind === "connected") {
      clearAccountCallbackError();
      const needsCalendarSelection = account?.enabledCalendarCount === 0;
      if (account && needsCalendarSelection) {
        setActiveAccountId(account.id);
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

  useEffect(() => {
    if (activeAccountId && accounts.some((account) => account.id === activeAccountId)) return;
    setActiveAccountId(accounts[0]?.id ?? null);
  }, [accounts, activeAccountId]);

  if (!enabled) return null;

  function setAccountHeadingRef(id: string, node: HTMLHeadingElement | null) {
    if (node) accountHeadingRefs.current.set(id, node);
    else accountHeadingRefs.current.delete(id);
  }

  function setManageAccountRef(id: string, node: HTMLButtonElement | null) {
    if (node) manageAccountRefs.current.set(id, node);
    else manageAccountRefs.current.delete(id);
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

  function openDisconnect(account: CalendarIntegrationAccount, invoker: HTMLElement) {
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

  const activeAccount = accounts.find((account) => account.id === activeAccountId) ?? accounts[0];

  return (
    <section className="rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
      <h2 className="text-base font-semibold">Integrations</h2>
      <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
        Connect the tools that help you plan. Each account stays independently manageable.
      </p>

      <div className="mt-5 border-t pt-5" aria-busy={connectionsStatus === "loading"}>
        <div className="flex items-start gap-3">
          <img
            src="/providers/google-calendar.svg"
            alt=""
            width={36}
            height={36}
            className="size-9 shrink-0"
          />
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
          <div className="mt-4 rounded-lg border bg-background/65 p-4">
            <div className="mb-3 max-w-2xl">
              <CalendarConsentDisclosure />
            </div>
            <div>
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
          </div>
        ) : null}

        {accounts.length > 0 ? (
          <>
            <div className="mt-4 overflow-hidden rounded-lg border bg-background/65">
              <div className="border-b px-4 py-3">
                <h4 className="text-sm font-semibold">Connected accounts</h4>
                <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                  Each Google account keeps its own access and recovery actions.
                </p>
              </div>
              <ul aria-label="Connected Google Calendar accounts" className="divide-y">
                {accounts.map((account, accountIndex) => {
                  const recovery = accountRecovery(account);
                  const accountHeadingId = `${domIdPrefix}-account-${accountIndex}`;
                  const accountRecoveryId = `${domIdPrefix}-account-recovery-${accountIndex}`;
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
                    [recovery ? accountRecoveryId : null, callbackError ? callbackErrorId : null]
                      .filter(Boolean)
                      .join(" ") || undefined;
                  const healthy = account.status === "healthy";
                  return (
                    <li key={account.id} className="min-w-0 px-3 py-3 sm:px-4">
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <h4
                            id={accountHeadingId}
                            ref={(node) => setAccountHeadingRef(account.id, node)}
                            tabIndex={-1}
                            className="break-words rounded-sm text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                          >
                            {account.email}
                          </h4>
                          <p className="mt-0.5 break-words text-xs leading-5 text-muted-foreground">
                            {account.enabledCalendarCount}{" "}
                            {account.enabledCalendarCount === 1 ? "calendar" : "calendars"} enabled
                            {account.lastConfirmedAt ? (
                              <>
                                {" · "}
                                <time dateTime={account.lastConfirmedAt}>
                                  {formatLastConfirmed(account.lastConfirmedAt, timeZone)}
                                </time>
                              </>
                            ) : null}
                          </p>
                        </div>
                        <span className="sr-only shrink-0 items-center gap-1.5 pt-1 text-xs text-muted-foreground sm:not-sr-only sm:flex">
                          {healthy ? (
                            <CheckCircle2Icon
                              className="size-4 text-success-foreground"
                              aria-hidden="true"
                            />
                          ) : (
                            <CircleAlertIcon className="size-4" aria-hidden="true" />
                          )}
                          {accountStatusLabel(account)}
                        </span>
                        {showRetry ? (
                          <Button
                            ref={(node) => setRetryButtonRef(account.id, node)}
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="shrink-0 aria-disabled:opacity-50"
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
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            ref={(node) => setManageAccountRef(account.id, node)}
                            className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
                            aria-label={`Manage ${account.email}`}
                            aria-describedby={reconnectDescription}
                          >
                            <EllipsisIcon aria-hidden="true" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onClick={() => {
                                setActiveAccountId(account.id);
                                requestAnimationFrame(() => preferencesHeadingRef.current?.focus());
                              }}
                            >
                              <Settings2Icon aria-hidden="true" />
                              Calendar preferences
                            </DropdownMenuItem>
                            <DropdownMenuItem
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
                                : "Reconnect account"}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={(event) =>
                                openDisconnect(
                                  account,
                                  manageAccountRefs.current.get(account.id) ?? event.currentTarget
                                )
                              }
                            >
                              <Link2OffIcon aria-hidden="true" />
                              Disconnect account
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                      {recovery ? (
                        <p
                          id={accountRecoveryId}
                          className="mt-2 max-w-xl text-xs leading-5 text-muted-foreground"
                        >
                          {recovery}
                        </p>
                      ) : null}
                      {account.status === "reconnect_required" ? (
                        <div className="mt-2">
                          <CalendarReconnectDisclosure />
                        </div>
                      ) : null}
                      {retryError ? (
                        <InlineError id={retryErrorId} className="mt-2">
                          {retryError}
                        </InlineError>
                      ) : null}
                      {callbackError ? (
                        <InlineError id={callbackErrorId} className="mt-2">
                          {callbackError}
                        </InlineError>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>

            {activeAccount ? (
              <section
                className="mt-4 overflow-hidden rounded-lg border bg-background/65"
                aria-labelledby={`${domIdPrefix}-preferences-heading`}
              >
                <div className="border-b px-4 py-3">
                  <h4
                    id={`${domIdPrefix}-preferences-heading`}
                    ref={preferencesHeadingRef}
                    tabIndex={-1}
                    className="rounded-sm text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  >
                    Calendar preferences
                  </h4>
                  <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                    Choose calendars and customize how they appear in Uredan.
                  </p>
                </div>

                {accounts.length > 1 ? (
                  <div className="border-b p-3 md:hidden">
                    <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">
                      Calendar account
                      <Select
                        value={String(accounts.indexOf(activeAccount))}
                        onValueChange={(value) => {
                          const account = accounts[Number(value)];
                          if (account) setActiveAccountId(account.id);
                        }}
                      >
                        <SelectTrigger className="min-h-11 w-full">
                          <SelectValue>{activeAccount.email}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {accounts.map((account, accountIndex) => (
                            <SelectItem key={account.id} value={String(accountIndex)}>
                              {account.email}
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
                    <nav className="hidden border-r p-2 md:block" aria-label="Calendar accounts">
                      {accounts.map((account) => (
                        <button
                          key={account.id}
                          type="button"
                          aria-current={account.id === activeAccount.id ? "page" : undefined}
                          className="flex min-h-11 w-full items-center rounded-md px-3 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-accent aria-[current=page]:font-medium"
                          onClick={() => setActiveAccountId(account.id)}
                        >
                          <span className="min-w-0 break-all">{account.email}</span>
                        </button>
                      ))}
                    </nav>
                  ) : null}

                  <div className="min-w-0 p-4">
                    <div className="min-w-0">
                      <h5 className="break-all text-sm font-semibold">{activeAccount.email}</h5>
                      <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                        Changes to calendar visibility save immediately.
                      </p>
                    </div>
                    {activeAccount.calendars.length === 0 ? (
                      <p className="mt-3 rounded-lg border border-dashed px-3 py-4 text-sm leading-6 text-muted-foreground">
                        No readable calendars are available for this account yet.
                        {activeAccount.status === "reconnect_required"
                          ? " Reconnect this account to refresh the list."
                          : null}
                      </p>
                    ) : (
                      <div className="mt-3 divide-y rounded-lg border">
                        {activeAccount.calendars.map((calendar, calendarIndex) => {
                          const key = calendarSelectionKey(activeAccount.id, calendar.id);
                          const pending = selectionPending.has(key);
                          const checked = selectionOverrides[key] ?? calendar.selected;
                          const error = selectionErrors[key];
                          const recovery =
                            available && !readOnly ? calendarRecovery(calendar, timeZone) : null;
                          const inputId = `${domIdPrefix}-calendar-${calendarIndex}`;
                          const descriptionId = `${domIdPrefix}-description-${calendarIndex}`;
                          const errorId = `${domIdPrefix}-error-${calendarIndex}`;
                          return (
                            <div key={calendar.id} className="min-w-0 p-3">
                              <div className="flex min-w-0 items-start gap-3">
                                <Checkbox
                                  id={inputId}
                                  ref={(node) => setCalendarCheckboxRef(key, node)}
                                  checked={checked}
                                  disabled={
                                    pending || readOnly || !available || !calendar.selectable
                                  }
                                  aria-label={`Show ${calendar.label}`}
                                  aria-describedby={`${descriptionId}${error ? ` ${errorId}` : ""}`}
                                  aria-invalid={Boolean(error)}
                                  onCheckedChange={(selected) =>
                                    void changeCalendarSelection(activeAccount, calendar, selected)
                                  }
                                />
                                <span
                                  className="mt-0.5 size-4 shrink-0 rounded-full border border-black/15 shadow-sm"
                                  style={{ backgroundColor: calendar.color }}
                                  aria-hidden="true"
                                />
                                <div className="min-w-0 flex-1">
                                  <label
                                    htmlFor={inputId}
                                    className="block break-words text-sm font-medium"
                                  >
                                    {calendar.label}
                                    {calendar.primary ? (
                                      <>
                                        <span
                                          aria-hidden="true"
                                          className="ml-1 font-normal text-muted-foreground"
                                        >
                                          Primary
                                        </span>
                                        <span className="sr-only">, primary calendar</span>
                                      </>
                                    ) : null}
                                  </label>
                                  <p
                                    id={descriptionId}
                                    className="mt-0.5 break-words text-xs leading-5 text-muted-foreground"
                                  >
                                    {calendar.unavailableReason === "busy_only"
                                      ? "Busy-only access is not supported yet."
                                      : pending
                                        ? "Saving…"
                                        : calendar.alsoEnabledByAccountLabels.length > 0
                                          ? `Also enabled via ${calendar.alsoEnabledByAccountLabels.join(", ")}.`
                                          : calendar.timeZone}
                                    {calendar.displayLabel || calendar.displayColor ? (
                                      <span className="mt-0.5 block">Customized in Uredan</span>
                                    ) : null}
                                    {recovery ? (
                                      <span className="mt-0.5 block">{recovery}</span>
                                    ) : null}
                                  </p>
                                </div>
                                <CalendarPreferenceEditor
                                  account={activeAccount}
                                  calendar={calendar}
                                  disabled={readOnly || !available || pending}
                                  onSave={onSaveCalendarPreferences}
                                />
                              </div>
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
                  </div>
                </div>
              </section>
            ) : null}
          </>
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
