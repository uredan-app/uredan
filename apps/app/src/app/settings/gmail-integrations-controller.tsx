"use client";

import { notifications } from "@uredan/ui";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";

import type { GmailAccountsState } from "@/lib/gmail-integration-service";

import {
  GmailIntegrationsSection,
  type GmailFocusRequest,
  type GmailIntegrationAccount,
  type GmailPendingAction
} from "./gmail-integrations-section";

const accountStateSchema = z
  .object({
    enabled: z.boolean(),
    available: z.boolean(),
    readOnly: z.boolean(),
    captureEnabled: z.boolean(),
    draftRolloutEnabled: z.boolean(),
    accounts: z
      .array(
        z
          .object({
            id: z.uuid(),
            provider: z.literal("gmail"),
            label: z.email().max(100),
            health: z.enum(["healthy", "degraded", "reauthorization_required", "revoked"]),
            state: z
              .enum([
                "connecting",
                "syncing",
                "stale",
                "paused",
                "needs_attention",
                "permission_required",
                "disconnected"
              ])
              .nullable(),
            statusReason: z
              .string()
              .regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)
              .nullable(),
            captureGranted: z.boolean(),
            draftGranted: z.boolean(),
            lastSuccessfulProviderActionAt: z.iso.datetime({ offset: true }).nullable()
          })
          .strict()
      )
      .max(25)
  })
  .strict()
  .superRefine((state, context) => {
    if (new Set(state.accounts.map(({ id }) => id)).size !== state.accounts.length) {
      context.addIssue({ code: "custom", message: "Duplicate Gmail account." });
    }
  });
const disconnectResultSchema = z
  .object({
    disconnected: z.literal(true),
    remoteRevocation: z.enum(["revoked", "unconfirmed"])
  })
  .strict();

export type GmailIntegrationsControllerProps = GmailAccountsState & { timeZone: string };

function parseState(value: unknown): GmailAccountsState {
  return accountStateSchema.parse(value) as GmailAccountsState;
}

export function presentGmailIntegrationAccount(
  account: GmailAccountsState["accounts"][number],
  state: GmailAccountsState
): GmailIntegrationAccount {
  const reconnectRequired =
    account.health === "reauthorization_required" ||
    account.health === "revoked" ||
    account.state === "permission_required";
  return {
    id: account.id,
    email: account.label,
    health: account.health,
    state: account.state,
    captureGranted: account.captureGranted,
    draftGranted: account.draftGranted,
    captureStatus: reconnectRequired
      ? "reconnect_required"
      : !account.captureGranted || account.state !== null
        ? "unavailable"
        : state.captureEnabled
          ? "enabled"
          : "disabled",
    draftPermissionStatus: reconnectRequired
      ? "revoked"
      : account.state !== null
        ? "unavailable"
        : !state.draftRolloutEnabled
          ? "disabled"
          : account.draftGranted
            ? "enabled"
            : "not_enabled",
    lastConfirmedAt: account.lastSuccessfulProviderActionAt
  };
}

function submitAuthorization(path: string): void {
  if (!/^\/api\/integrations\/gmail(?:\/[A-Za-z0-9_/-]+)?$/.test(path)) {
    throw new Error("Gmail authorization is unavailable.");
  }
  const form = document.createElement("form");
  form.method = "POST";
  form.action = path;
  document.body.append(form);
  form.requestSubmit();
}

async function loadAccounts(): Promise<GmailAccountsState> {
  const response = await fetch("/api/integrations/gmail/accounts", {
    headers: { Accept: "application/json" },
    credentials: "same-origin",
    cache: "no-store"
  });
  if (!response.ok) throw new Error("Connected Gmail accounts could not be loaded.");
  return parseState(await response.json());
}

function callbackOutcome(search: Pick<URLSearchParams, "get">): {
  kind: string;
  accountId: string | null;
} | null {
  const kind = search.get("gmailOutcome");
  if (
    !kind ||
    ![
      "connected",
      "already_connected",
      "cancelled",
      "wrong_account",
      "permission_required",
      "unsupported_account",
      "error"
    ].includes(kind)
  ) {
    return null;
  }
  const account = search.get("gmailAccount");
  return {
    kind,
    accountId: account && z.uuid().safeParse(account).success ? account : null
  };
}

export function gmailCallbackNotification(kind: string): {
  level: "success" | "info" | "error";
  message: string;
} {
  if (kind === "connected") return { level: "success", message: "Gmail connected." };
  if (kind === "already_connected") {
    return { level: "success", message: "This Gmail account is already connected." };
  }
  if (kind === "cancelled") {
    return { level: "info", message: "Gmail connection canceled." };
  }
  if (kind === "wrong_account") {
    return {
      level: "error",
      message: "Reconnect the same Google account that was originally connected."
    };
  }
  if (kind === "permission_required") {
    return { level: "error", message: "The requested Gmail permission was not granted." };
  }
  if (kind === "unsupported_account") {
    return {
      level: "error",
      message: "This Google account is not supported by the current Gmail connection."
    };
  }
  return { level: "error", message: "Gmail could not be connected." };
}

export function GmailIntegrationsController(initial: GmailIntegrationsControllerProps) {
  const search = useSearchParams();
  const timeZone = initial.timeZone;
  const [state, setState] = useState<GmailAccountsState>(initial);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("ready");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<GmailPendingAction | null>(null);
  const [focusRequest, setFocusRequest] = useState<GmailFocusRequest | null>(null);
  const handledOutcome = useRef(false);

  const reload = useCallback(async () => {
    setStatus("loading");
    setError(null);
    try {
      const next = await loadAccounts();
      setState(next);
      setStatus("ready");
      return next;
    } catch (caught) {
      setStatus("error");
      setError(
        caught instanceof Error ? caught.message : "Connected Gmail accounts could not be loaded."
      );
      return null;
    }
  }, []);

  useEffect(() => {
    if (handledOutcome.current) return;
    const outcome = callbackOutcome(search);
    if (!outcome) return;
    handledOutcome.current = true;
    const success = outcome.kind === "connected" || outcome.kind === "already_connected";
    const notice = gmailCallbackNotification(outcome.kind);
    notifications[notice.level](notice.message);
    void reload().then(() => {
      setPending(null);
      setFocusRequest({
        id: `oauth-${Date.now()}`,
        target: outcome.accountId ? "account" : success ? "add-account" : "provider",
        ...(outcome.accountId ? { accountId: outcome.accountId } : {})
      });
    });
  }, [reload, search]);

  function authorize(kind: "connect" | "add-account", path: string) {
    setPending({ kind });
    setError(null);
    submitAuthorization(path);
  }

  function authorizeAccount(kind: "reconnect" | "enable-drafts", account: GmailIntegrationAccount) {
    setPending({ kind, accountId: account.id });
    setError(null);
    const action =
      kind === "enable-drafts"
        ? `/api/integrations/gmail/accounts/${encodeURIComponent(account.id)}/draft-permission`
        : `/api/integrations/gmail/accounts/${encodeURIComponent(account.id)}/reconnect`;
    submitAuthorization(action);
  }

  async function disconnect(account: GmailIntegrationAccount) {
    setPending({ kind: "disconnect", accountId: account.id });
    setError(null);
    try {
      const response = await fetch(
        `/api/integrations/gmail/accounts/${encodeURIComponent(account.id)}`,
        { method: "DELETE", credentials: "same-origin", headers: { Accept: "application/json" } }
      );
      if (!response.ok) throw new Error("Gmail could not be disconnected.");
      const result = disconnectResultSchema.parse(await response.json());
      const next = await loadAccounts();
      setState(next);
      setStatus("ready");
      notifications[result.remoteRevocation === "unconfirmed" ? "info" : "success"](
        result.remoteRevocation === "unconfirmed"
          ? "Gmail disconnected locally; Google could not confirm remote revocation."
          : "Gmail disconnected. Existing tasks remain unchanged."
      );
      setFocusRequest({
        id: `disconnect-${Date.now()}`,
        target: next.accounts.length > 0 ? "account" : "connect",
        ...(next.accounts[0] ? { accountId: next.accounts[0].id } : {})
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Gmail could not be disconnected.");
      setStatus("error");
      setFocusRequest({
        id: `disconnect-error-${Date.now()}`,
        target: "account",
        accountId: account.id
      });
    } finally {
      setPending(null);
    }
  }

  return (
    <GmailIntegrationsSection
      enabled={state.enabled}
      available={state.available}
      readOnly={state.readOnly}
      timeZone={timeZone}
      accounts={state.accounts.map((account) => presentGmailIntegrationAccount(account, state))}
      connectionsStatus={status}
      errorMessage={error}
      pendingAction={pending}
      focusRequest={focusRequest}
      onConnect={() => authorize("connect", "/api/integrations/gmail/connect")}
      onAddAccount={() => authorize("add-account", "/api/integrations/gmail/connect")}
      onReconnect={(account) => authorizeAccount("reconnect", account)}
      onEnableDrafts={(account) => authorizeAccount("enable-drafts", account)}
      onDisconnect={(account) => void disconnect(account)}
      onRetryConnections={() => void reload()}
    />
  );
}
