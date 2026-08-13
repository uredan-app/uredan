"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";

import { calendarProjectionEpochSchema } from "@/lib/calendar-events-client";
import {
  purgePlannerReplicaCalendarEventRanges,
  reconcilePlannerReplicaCalendarProjectionEpoch
} from "@/lib/planner-replica";

import {
  CalendarIntegrationsSection,
  type CalendarCallbackOutcome,
  type CalendarIntegrationAccount,
  type CalendarIntegrationCalendar,
  type CalendarConnectionsStatus
} from "./calendar-integrations-section";

const localIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);
const safeDisplayTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(
    (value) =>
      ![...value].some((character) => {
        const codePoint = character.codePointAt(0)!;
        return (
          codePoint <= 0x1f ||
          (codePoint >= 0x7f && codePoint <= 0x9f) ||
          codePoint === 0x200b ||
          codePoint === 0x200e ||
          codePoint === 0x200f ||
          (codePoint >= 0x202a && codePoint <= 0x202e) ||
          (codePoint >= 0x2060 && codePoint <= 0x206f)
        );
      }),
    "Unsafe display text"
  );
const isoTimestampSchema = z
  .string()
  .max(64)
  .refine((value) => {
    const date = new Date(value);
    return Number.isFinite(date.valueOf()) && date.toISOString() === value;
  });
const calendarColorSchema = z.string().regex(/^#[0-9A-F]{6}$/);
const calendarSchema = z
  .object({
    id: localIdSchema,
    label: safeDisplayTextSchema,
    providerLabel: safeDisplayTextSchema,
    displayLabel: safeDisplayTextSchema.nullable(),
    color: calendarColorSchema,
    defaultColor: calendarColorSchema,
    providerColor: calendarColorSchema.nullable(),
    displayColor: calendarColorSchema.nullable(),
    timeZone: safeDisplayTextSchema.max(100),
    primary: z.boolean(),
    selected: z.boolean(),
    selectable: z.boolean(),
    unavailableReason: z.enum(["busy_only"]).nullable(),
    status: z.enum(["healthy", "syncing", "stale", "reconnect_required", "unavailable"]),
    lastConfirmedAt: isoTimestampSchema.nullable(),
    alsoEnabledByAccountLabels: z.array(safeDisplayTextSchema.max(320)).max(24)
  })
  .strict();
const accountSchema = z
  .object({
    id: localIdSchema,
    provider: z.literal("google_calendar"),
    label: safeDisplayTextSchema.max(320),
    email: z.string().email().max(320),
    primaryCalendarLabel: safeDisplayTextSchema.nullable(),
    enabledCalendarCount: z.number().int().min(0).max(10_000),
    status: z.enum(["healthy", "syncing", "stale", "reconnect_required", "unavailable"]),
    lastConfirmedAt: isoTimestampSchema.nullable(),
    calendars: z.array(calendarSchema).max(1_000)
  })
  .strict()
  .superRefine((account, context) => {
    if (
      new Set(account.calendars.map((calendar) => calendar.id)).size !== account.calendars.length
    ) {
      context.addIssue({ code: "custom", message: "Duplicate calendar" });
    }
    const selectedCount = account.calendars.filter((calendar) => calendar.selected).length;
    if (selectedCount !== account.enabledCalendarCount) {
      context.addIssue({ code: "custom", message: "Invalid enabled calendar count" });
    }
  });
const accountsResponseSchema = z
  .object({
    projectionEpoch: calendarProjectionEpochSchema,
    enabled: z.boolean(),
    available: z.boolean(),
    readOnly: z.boolean(),
    accounts: z.array(accountSchema).max(25)
  })
  .strict()
  .superRefine((response, context) => {
    if (new Set(response.accounts.map((account) => account.id)).size !== response.accounts.length) {
      context.addIssue({ code: "custom", message: "Duplicate account" });
    }
  });
const disconnectResponseSchema = z
  .object({
    projectionEpoch: calendarProjectionEpochSchema,
    remoteRevocation: z.enum(["confirmed", "unconfirmed"])
  })
  .strict();
const selectionResponseSchema = z
  .object({ projectionEpoch: calendarProjectionEpochSchema, account: accountSchema })
  .strict();
const retryResponseSchema = z.object({ account: accountSchema }).strict();
const errorResponseSchema = z.object({ error: z.string().min(1).max(200) }).strict();

export type CalendarAccountsResponse = z.infer<typeof accountsResponseSchema>;

export function parseCalendarAccountsResponse(value: unknown): CalendarAccountsResponse {
  return accountsResponseSchema.parse(value);
}

export function safeCalendarManagementEndpoint(value: string): string | null {
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    !/^\/[a-z0-9/_-]+$/i.test(value) ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return null;
  }
  return value.replace(/\/+$/, "") || null;
}

async function calendarMutationError(response: Response, fallback: string): Promise<Error> {
  try {
    const parsed = errorResponseSchema.parse(await response.json());
    if (
      parsed.error === "You can enable up to 100 calendars." ||
      parsed.error === "This account has no enabled calendars to sync."
    ) {
      return new Error(parsed.error);
    }
  } catch {
    // Mutation failures expose only the small allowlist above.
  }
  return new Error(fallback);
}

function callbackOutcomeFromLocation(): CalendarCallbackOutcome | null {
  const search = new URLSearchParams(window.location.search);
  const rawOutcome = search.get("calendarOutcome");
  const kind =
    rawOutcome === "connected" ||
    rawOutcome === "already-connected" ||
    rawOutcome === "wrong-account" ||
    rawOutcome === "cancelled" ||
    rawOutcome === "error"
      ? rawOutcome
      : null;
  if (!kind) return null;
  const rawAccount = search.get("account");
  const accountId = rawAccount && localIdSchema.safeParse(rawAccount).success ? rawAccount : null;
  return { kind, accountId };
}

function submitAuthorization(path: string, pending: () => void) {
  const action = safeCalendarManagementEndpoint(path);
  if (!action) throw new Error("Calendar authorization is unavailable.");
  pending();
  const form = document.createElement("form");
  form.method = "POST";
  form.action = action;
  const returnTo = document.createElement("input");
  returnTo.type = "hidden";
  returnTo.name = "returnTo";
  returnTo.value = "/settings/integrations";
  form.append(returnTo);
  document.body.append(form);
  form.requestSubmit();
}

export type CalendarIntegrationsControllerProps = {
  enabled: boolean;
  available: boolean;
  readOnly: boolean;
  timeZone: string;
  replicaOwnerId: string;
  replicaSessionBinding: string | null;
  initialAccounts?: CalendarIntegrationAccount[];
  accountsEndpoint?: string;
  connectEndpoint?: string;
};

export async function disconnectCalendarAccount(input: {
  accountId: string;
  accountsEndpoint: string;
  replicaOwnerId: string;
  replicaSessionBinding: string | null;
  fetcher?: typeof globalThis.fetch;
  purgeCalendarEvents?: (
    ownerId: string,
    options: { sessionBinding: string | null }
  ) => Promise<boolean>;
  reconcileCalendarEpoch?: (
    ownerId: string,
    projectionEpoch: string,
    options: { sessionBinding: string | null }
  ) => Promise<boolean | null>;
}) {
  const accountsEndpoint = safeCalendarManagementEndpoint(input.accountsEndpoint);
  if (!accountsEndpoint || !localIdSchema.safeParse(input.accountId).success) {
    throw new Error("Calendar disconnection is unavailable.");
  }
  const fetcher = input.fetcher ?? globalThis.fetch;
  if (!fetcher) throw new Error("Calendar disconnection is unavailable.");
  const response = await fetcher(`${accountsEndpoint}/${encodeURIComponent(input.accountId)}`, {
    method: "DELETE",
    headers: { accept: "application/json" },
    credentials: "same-origin"
  });
  if (!response.ok) throw await calendarMutationError(response, "Calendar disconnection failed.");
  const result = disconnectResponseSchema.parse(await response.json());
  const reconcileCalendarEpoch =
    input.reconcileCalendarEpoch ?? reconcilePlannerReplicaCalendarProjectionEpoch;
  await reconcileCalendarEpoch(input.replicaOwnerId, result.projectionEpoch, {
    sessionBinding: input.replicaSessionBinding
  });
  const purgeCalendarEvents =
    input.purgeCalendarEvents ??
    ((ownerId: string, options: { sessionBinding: string | null }) =>
      purgePlannerReplicaCalendarEventRanges(ownerId, options));
  await purgeCalendarEvents(input.replicaOwnerId, {
    sessionBinding: input.replicaSessionBinding
  });
  return { remoteRevocation: result.remoteRevocation } as const;
}

export async function updateCalendarSelection(input: {
  accountId: string;
  calendarId: string;
  selected: boolean;
  accountsEndpoint: string;
  replicaOwnerId: string;
  replicaSessionBinding: string | null;
  fetcher?: typeof globalThis.fetch;
  purgeCalendarEvents?: (
    ownerId: string,
    options: { sessionBinding: string | null }
  ) => Promise<boolean>;
  reconcileCalendarEpoch?: (
    ownerId: string,
    projectionEpoch: string,
    options: { sessionBinding: string | null }
  ) => Promise<boolean | null>;
}): Promise<CalendarIntegrationAccount | null> {
  const accountsEndpoint = safeCalendarManagementEndpoint(input.accountsEndpoint);
  if (
    !accountsEndpoint ||
    !localIdSchema.safeParse(input.accountId).success ||
    !localIdSchema.safeParse(input.calendarId).success
  ) {
    throw new Error("Calendar selection is unavailable.");
  }
  const fetcher = input.fetcher ?? globalThis.fetch;
  if (!fetcher) throw new Error("Calendar selection is unavailable.");
  const response = await fetcher(
    `${accountsEndpoint}/${encodeURIComponent(input.accountId)}/calendars`,
    {
      method: "PATCH",
      headers: { accept: "application/json", "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ calendarId: input.calendarId, selected: input.selected })
    }
  );
  if (!response.ok) throw await calendarMutationError(response, "Calendar selection failed.");
  const result = selectionResponseSchema.parse(await response.json());
  const reconcileCalendarEpoch =
    input.reconcileCalendarEpoch ?? reconcilePlannerReplicaCalendarProjectionEpoch;
  const accepted = await reconcileCalendarEpoch(input.replicaOwnerId, result.projectionEpoch, {
    sessionBinding: input.replicaSessionBinding
  });
  const purgeCalendarEvents =
    input.purgeCalendarEvents ??
    ((ownerId: string, options: { sessionBinding: string | null }) =>
      purgePlannerReplicaCalendarEventRanges(ownerId, options));
  await purgeCalendarEvents(input.replicaOwnerId, {
    sessionBinding: input.replicaSessionBinding
  });
  return accepted === null ? null : result.account;
}

export async function updateCalendarPreferences(input: {
  accountId: string;
  calendarId: string;
  displayLabel: string | null;
  displayColor: string | null;
  accountsEndpoint: string;
  replicaOwnerId: string;
  replicaSessionBinding: string | null;
  fetcher?: typeof globalThis.fetch;
  purgeCalendarEvents?: (
    ownerId: string,
    options: { sessionBinding: string | null }
  ) => Promise<boolean>;
  reconcileCalendarEpoch?: (
    ownerId: string,
    projectionEpoch: string,
    options: { sessionBinding: string | null }
  ) => Promise<boolean | null>;
}): Promise<CalendarIntegrationAccount | null> {
  const accountsEndpoint = safeCalendarManagementEndpoint(input.accountsEndpoint);
  const displayLabel = input.displayLabel
    ? safeDisplayTextSchema.safeParse(input.displayLabel)
    : { success: true as const, data: null };
  const displayColor = input.displayColor
    ? calendarColorSchema.safeParse(input.displayColor)
    : { success: true as const, data: null };
  if (
    !accountsEndpoint ||
    !localIdSchema.safeParse(input.accountId).success ||
    !localIdSchema.safeParse(input.calendarId).success ||
    !displayLabel.success ||
    !displayColor.success
  ) {
    throw new Error("Calendar preferences are unavailable.");
  }
  const fetcher = input.fetcher ?? globalThis.fetch;
  if (!fetcher) throw new Error("Calendar preferences are unavailable.");
  const response = await fetcher(
    `${accountsEndpoint}/${encodeURIComponent(input.accountId)}/calendars`,
    {
      method: "PATCH",
      headers: { accept: "application/json", "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        calendarId: input.calendarId,
        displayLabel: displayLabel.data,
        displayColor: displayColor.data
      })
    }
  );
  if (!response.ok)
    throw await calendarMutationError(response, "Calendar preferences did not save.");
  const result = selectionResponseSchema.parse(await response.json());
  const reconcileCalendarEpoch =
    input.reconcileCalendarEpoch ?? reconcilePlannerReplicaCalendarProjectionEpoch;
  const accepted = await reconcileCalendarEpoch(input.replicaOwnerId, result.projectionEpoch, {
    sessionBinding: input.replicaSessionBinding
  });
  const purgeCalendarEvents =
    input.purgeCalendarEvents ??
    ((ownerId: string, options: { sessionBinding: string | null }) =>
      purgePlannerReplicaCalendarEventRanges(ownerId, options));
  await purgeCalendarEvents(input.replicaOwnerId, {
    sessionBinding: input.replicaSessionBinding
  });
  return accepted === null ? null : result.account;
}

export async function retryCalendarAccount(input: {
  accountId: string;
  accountsEndpoint: string;
  fetcher?: typeof globalThis.fetch;
}): Promise<CalendarIntegrationAccount> {
  const accountsEndpoint = safeCalendarManagementEndpoint(input.accountsEndpoint);
  if (!accountsEndpoint || !localIdSchema.safeParse(input.accountId).success) {
    throw new Error("Calendar sync could not be queued. Try again.");
  }
  const fetcher = input.fetcher ?? globalThis.fetch;
  if (!fetcher) throw new Error("Calendar sync could not be queued. Try again.");
  const response = await fetcher(
    `${accountsEndpoint}/${encodeURIComponent(input.accountId)}/retry`,
    {
      method: "POST",
      headers: { accept: "application/json" },
      credentials: "same-origin"
    }
  );
  if (!response.ok) {
    throw await calendarMutationError(response, "Calendar sync could not be queued. Try again.");
  }
  return retryResponseSchema.parse(await response.json()).account;
}

export function CalendarIntegrationsController({
  enabled,
  available: initialAvailable,
  readOnly: initialReadOnly,
  timeZone,
  replicaOwnerId,
  replicaSessionBinding,
  initialAccounts = [],
  accountsEndpoint = "/api/integrations/calendar/accounts",
  connectEndpoint = "/api/integrations/calendar/google/connect"
}: CalendarIntegrationsControllerProps) {
  const safeAccountsEndpoint = safeCalendarManagementEndpoint(accountsEndpoint);
  const [available, setAvailable] = useState(initialAvailable);
  const [readOnly, setReadOnly] = useState(initialReadOnly);
  const [accounts, setAccounts] = useState<CalendarIntegrationAccount[]>(initialAccounts);
  const [connectionsStatus, setConnectionsStatus] = useState<CalendarConnectionsStatus>(
    initialAccounts.length > 0 ? "ready" : "loading"
  );
  const [callbackOutcome, setCallbackOutcome] = useState<CalendarCallbackOutcome | null>(null);
  const [authorizationPending, setAuthorizationPending] = useState<string | null>(null);
  const refreshVersionRef = useRef(0);
  const initialLoadCompleteRef = useRef(initialAccounts.length > 0);
  const callbackOutcomeCapturedRef = useRef(false);

  const reloadAccounts = useCallback(
    async (showInitialLoading = false) => {
      if (!enabled || !safeAccountsEndpoint) {
        setConnectionsStatus("error");
        return;
      }
      const refreshVersion = refreshVersionRef.current + 1;
      refreshVersionRef.current = refreshVersion;
      if (showInitialLoading && !initialLoadCompleteRef.current) {
        setConnectionsStatus("loading");
      }
      try {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const response = await fetch(safeAccountsEndpoint, {
            method: "GET",
            headers: { accept: "application/json" },
            credentials: "same-origin",
            cache: "no-store"
          });
          if (!response.ok) throw new Error("Calendar accounts could not be loaded.");
          const parsed = parseCalendarAccountsResponse(await response.json());
          if (refreshVersionRef.current !== refreshVersion) return;
          const epochAccepted = await reconcilePlannerReplicaCalendarProjectionEpoch(
            replicaOwnerId,
            parsed.projectionEpoch,
            { sessionBinding: replicaSessionBinding }
          );
          if (epochAccepted === null) continue;
          if (!parsed.enabled) {
            window.location.replace("/settings/profile");
            return;
          }
          setAvailable(parsed.available);
          setReadOnly(parsed.readOnly);
          setAccounts(parsed.accounts);
          initialLoadCompleteRef.current = true;
          setConnectionsStatus("ready");
          return;
        }
        throw new Error("A current calendar account projection could not be loaded.");
      } catch {
        if (refreshVersionRef.current === refreshVersion) setConnectionsStatus("error");
      }
    },
    [enabled, replicaOwnerId, replicaSessionBinding, safeAccountsEndpoint]
  );

  useEffect(() => {
    if (!enabled) return;
    if (!callbackOutcomeCapturedRef.current) {
      callbackOutcomeCapturedRef.current = true;
      const outcome = callbackOutcomeFromLocation();
      if (outcome) {
        setCallbackOutcome(outcome);
        window.history.replaceState(window.history.state, "", "/settings/integrations");
      }
    }
    void reloadAccounts(true);
  }, [enabled, reloadAccounts]);

  useEffect(() => {
    if (!enabled) return;
    const revalidate = () => {
      if (document.visibilityState === "visible" && navigator.onLine) void reloadAccounts();
    };
    window.addEventListener("online", revalidate);
    window.addEventListener("focus", revalidate);
    document.addEventListener("visibilitychange", revalidate);
    const intervalId = window.setInterval(revalidate, 30_000);
    return () => {
      window.removeEventListener("online", revalidate);
      window.removeEventListener("focus", revalidate);
      document.removeEventListener("visibilitychange", revalidate);
      window.clearInterval(intervalId);
    };
  }, [enabled, reloadAccounts]);

  async function selectCalendar(
    account: CalendarIntegrationAccount,
    calendar: CalendarIntegrationCalendar,
    selected: boolean
  ) {
    if (!safeAccountsEndpoint || readOnly || !available) {
      throw new Error("Calendar selection is unavailable.");
    }
    const updated = await updateCalendarSelection({
      accountId: account.id,
      calendarId: calendar.id,
      selected,
      accountsEndpoint: safeAccountsEndpoint,
      replicaOwnerId,
      replicaSessionBinding
    });
    if (!updated) {
      await reloadAccounts();
      throw new Error("Calendar choices changed in another tab. Check the current selection.");
    }
    setAccounts((current) => current.map((item) => (item.id === updated.id ? updated : item)));
  }

  async function retryAccount(account: CalendarIntegrationAccount) {
    if (!safeAccountsEndpoint || readOnly || !available) {
      throw new Error("Calendar sync could not be queued. Try again.");
    }
    const updated = await retryCalendarAccount({
      accountId: account.id,
      accountsEndpoint: safeAccountsEndpoint
    });
    setAccounts((current) => current.map((item) => (item.id === updated.id ? updated : item)));
  }

  async function saveCalendarPreferences(
    account: CalendarIntegrationAccount,
    calendar: CalendarIntegrationCalendar,
    preferences: { displayLabel: string | null; displayColor: string | null }
  ) {
    if (!safeAccountsEndpoint || readOnly || !available) {
      throw new Error("Calendar preferences are unavailable.");
    }
    const updated = await updateCalendarPreferences({
      accountId: account.id,
      calendarId: calendar.id,
      ...preferences,
      accountsEndpoint: safeAccountsEndpoint,
      replicaOwnerId,
      replicaSessionBinding
    });
    if (!updated) {
      await reloadAccounts();
      throw new Error("Calendar preferences changed in another tab. Review the current values.");
    }
    setAccounts((current) => current.map((item) => (item.id === updated.id ? updated : item)));
  }

  async function disconnectAccount(account: CalendarIntegrationAccount) {
    if (!safeAccountsEndpoint) throw new Error("Calendar disconnection is unavailable.");
    const result = await disconnectCalendarAccount({
      accountId: account.id,
      accountsEndpoint: safeAccountsEndpoint,
      replicaOwnerId,
      replicaSessionBinding
    });
    refreshVersionRef.current += 1;
    setAccounts((current) => current.filter((item) => item.id !== account.id));
    setConnectionsStatus("ready");
    return result;
  }

  return (
    <CalendarIntegrationsSection
      enabled={enabled}
      available={available}
      readOnly={readOnly}
      timeZone={timeZone}
      accounts={accounts}
      connectionsStatus={connectionsStatus}
      callbackOutcome={callbackOutcome}
      authorizationPending={authorizationPending}
      onConnect={() =>
        submitAuthorization(connectEndpoint, () => setAuthorizationPending("connect"))
      }
      onAddAccount={() =>
        submitAuthorization(connectEndpoint, () => setAuthorizationPending("add"))
      }
      onReconnect={(account) =>
        submitAuthorization(`${safeAccountsEndpoint}/${account.id}/reconnect`, () =>
          setAuthorizationPending(account.id)
        )
      }
      onRetryAccount={retryAccount}
      onRetryConnections={() => void reloadAccounts()}
      onSelectCalendar={selectCalendar}
      onSaveCalendarPreferences={saveCalendarPreferences}
      onDisconnect={disconnectAccount}
    />
  );
}
