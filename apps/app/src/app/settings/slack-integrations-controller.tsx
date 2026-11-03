"use client";

import { notifications } from "@uredan/ui";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";

import type { SlackAccountsState } from "@/lib/slack-integration-service";

import {
  SlackIntegrationsSection,
  type SlackFocusRequest,
  type SlackPendingAction,
  type SlackWorkspace
} from "./slack-integrations-section";

const accountsStateSchema = z
  .object({
    enabled: z.boolean(),
    available: z.boolean(),
    readOnly: z.boolean(),
    workspaces: z
      .array(
        z
          .object({
            id: z.uuid(),
            workspaceLabel: z.string().min(1).max(100),
            organizationInstall: z.boolean(),
            health: z.enum(["healthy", "degraded", "reauthorization_required", "revoked"]),
            state: z.enum(["permission_required", "stale", "disconnected"]).nullable(),
            statusReason: z
              .string()
              .regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)
              .nullable(),
            linkState: z.enum(["linked", "revoked"]),
            grantedCapabilities: z
              .array(
                z.enum([
                  "selected_message_capture",
                  "app_mention_observation",
                  "reviewed_post",
                  "list_projection"
                ])
              )
              .max(4),
            retainedUnusedScopes: z
              .array(z.enum(["app_mentions:read", "chat:write", "lists:write"]))
              .max(3),
            lastSuccessfulAction: z.enum(["linked", "reconnected"]),
            lastSuccessfulActionAt: z.iso.datetime({ offset: true })
          })
          .strict()
      )
      .max(25)
  })
  .strict();
const disconnectResultSchema = z
  .object({
    disconnected: z.literal(true),
    remoteRevocation: z.enum(["revoked", "unconfirmed", "not_required"])
  })
  .strict();

export type SlackIntegrationsControllerProps = SlackAccountsState & { timeZone: string };

const outcomeKinds = [
  "connected",
  "already_connected",
  "cancelled",
  "wrong_workspace",
  "wrong_account",
  "bound_elsewhere",
  "not_installed",
  "permission_required",
  "error"
] as const;

export function slackCallbackNotification(kind: string): {
  level: "success" | "info" | "error";
  message: string;
} {
  switch (kind) {
    case "connected":
      return { level: "success", message: "Slack connected." };
    case "already_connected":
      return { level: "success", message: "This Slack account is already connected." };
    case "cancelled":
      return { level: "info", message: "Slack connection canceled." };
    case "wrong_workspace":
      return { level: "error", message: "Reconnect the same Slack workspace." };
    case "wrong_account":
      return { level: "error", message: "Reconnect with the same Slack account." };
    case "bound_elsewhere":
      return {
        level: "error",
        message:
          "This Slack account is already connected to another Uredan account. Disconnect it there first."
      };
    case "not_installed":
      return {
        level: "error",
        message: "Uredan is not installed in that Slack workspace yet. Connect Slack to install it."
      };
    case "permission_required":
      return { level: "error", message: "Slack did not grant the permission Uredan needs." };
    default:
      return { level: "error", message: "Slack could not be connected." };
  }
}

function callbackOutcome(search: Pick<URLSearchParams, "get">) {
  const kind = search.get("slackOutcome");
  if (!kind || !(outcomeKinds as readonly string[]).includes(kind)) return null;
  const workspace = search.get("slackWorkspace");
  return {
    kind,
    workspaceId: workspace && z.uuid().safeParse(workspace).success ? workspace : null
  };
}

function submitAuthorization(path: string, intent?: "install" | "link"): void {
  if (!/^\/api\/integrations\/slack(?:\/[A-Za-z0-9_/-]+)?$/.test(path)) {
    throw new Error("Slack authorization is unavailable.");
  }
  const form = document.createElement("form");
  form.method = "POST";
  form.action = path;
  if (intent) {
    const field = document.createElement("input");
    field.type = "hidden";
    field.name = "intent";
    field.value = intent;
    form.append(field);
  }
  document.body.append(form);
  form.requestSubmit();
}

async function loadAccounts(): Promise<SlackAccountsState> {
  const response = await fetch("/api/integrations/slack/accounts", {
    headers: { Accept: "application/json" },
    credentials: "same-origin",
    cache: "no-store"
  });
  if (!response.ok) throw new Error("Connected Slack workspaces could not be loaded.");
  return accountsStateSchema.parse(await response.json());
}

export function SlackIntegrationsController(initial: SlackIntegrationsControllerProps) {
  const search = useSearchParams();
  const [state, setState] = useState<SlackAccountsState>(initial);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("ready");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<SlackPendingAction | null>(null);
  const [focusRequest, setFocusRequest] = useState<SlackFocusRequest | null>(null);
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
        caught instanceof Error ? caught.message : "Connected Slack workspaces could not be loaded."
      );
      return null;
    }
  }, []);

  useEffect(() => {
    if (handledOutcome.current) return;
    const outcome = callbackOutcome(search);
    if (!outcome) return;
    handledOutcome.current = true;
    const notice = slackCallbackNotification(outcome.kind);
    notifications[notice.level](notice.message);
    void reload().then(() => {
      setPending(null);
      // Success focuses the matching workspace; anything else returns to the
      // initiating action.
      setFocusRequest({
        id: `oauth-${Date.now()}`,
        target: outcome.workspaceId ? "workspace" : "install",
        ...(outcome.workspaceId ? { workspaceId: outcome.workspaceId } : {})
      });
    });
  }, [reload, search]);

  async function disconnect(workspace: SlackWorkspace) {
    setPending({ kind: "disconnect", workspaceId: workspace.id });
    setError(null);
    try {
      const response = await fetch(
        `/api/integrations/slack/accounts/${encodeURIComponent(workspace.id)}`,
        { method: "DELETE", credentials: "same-origin", headers: { Accept: "application/json" } }
      );
      if (!response.ok) throw new Error("Slack could not be disconnected.");
      const result = disconnectResultSchema.parse(await response.json());
      const next = await loadAccounts();
      setState(next);
      setStatus("ready");
      notifications[result.remoteRevocation === "unconfirmed" ? "info" : "success"](
        result.remoteRevocation === "unconfirmed"
          ? "Slack disconnected in Uredan. Slack could not confirm removal; a workspace admin can remove Uredan under Manage apps in Slack."
          : "Slack disconnected. Existing tasks remain unchanged."
      );
      setFocusRequest({
        id: `disconnect-${Date.now()}`,
        target: next.workspaces[0] ? "workspace" : "install",
        ...(next.workspaces[0] ? { workspaceId: next.workspaces[0].id } : {})
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Slack could not be disconnected.");
      setStatus("error");
      setFocusRequest({
        id: `disconnect-error-${Date.now()}`,
        target: "workspace",
        workspaceId: workspace.id
      });
    } finally {
      setPending(null);
    }
  }

  return (
    <SlackIntegrationsSection
      enabled={state.enabled}
      available={state.available}
      readOnly={state.readOnly}
      timeZone={initial.timeZone}
      workspaces={state.workspaces}
      connectionsStatus={status}
      errorMessage={error}
      pendingAction={pending}
      focusRequest={focusRequest}
      onInstall={() => {
        setPending({ kind: "install" });
        submitAuthorization("/api/integrations/slack/connect", "install");
      }}
      onLink={() => {
        setPending({ kind: "link" });
        submitAuthorization("/api/integrations/slack/connect", "link");
      }}
      onReconnect={(workspace) => {
        setPending({ kind: "reconnect", workspaceId: workspace.id });
        submitAuthorization(
          `/api/integrations/slack/accounts/${encodeURIComponent(workspace.id)}/reconnect`
        );
      }}
      onDisconnect={(workspace) => void disconnect(workspace)}
      onRetryConnections={() => void reload()}
    />
  );
}
