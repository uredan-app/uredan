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
  GitHubIcon,
  InlineError,
  notifications
} from "@uredan/ui";
import { ExternalLinkIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import type { GithubAccountsState } from "@/lib/github-work-source-service";

export type GithubIntegrationsControllerProps = GithubAccountsState;

const safeProviderLabelSchema = z
  .string()
  .min(1)
  .max(100)
  .refine((value) =>
    [...value].every((character) => {
      const codePoint = character.codePointAt(0)!;
      return (
        codePoint > 31 &&
        (codePoint < 127 || codePoint > 159) &&
        (codePoint < 8_234 || codePoint > 8_238) &&
        (codePoint < 8_294 || codePoint > 8_297)
      );
    })
  );
const githubAccountsStateSchema = z
  .object({
    enabled: z.boolean(),
    available: z.boolean(),
    readOnly: z.boolean(),
    installationUrl: z
      .url()
      .refine((value) => {
        const url = new URL(value);
        return (
          url.origin === "https://github.com" &&
          /^\/apps\/[A-Za-z0-9-]+\/installations\/new$/.test(url.pathname) &&
          !url.search &&
          !url.hash
        );
      })
      .nullable(),
    accounts: z
      .array(
        z
          .object({
            id: z.uuid(),
            provider: z.literal("github"),
            label: safeProviderLabelSchema,
            status: z.enum(["healthy", "syncing", "stale", "needs_reconnect", "unavailable"]),
            statusReason: z
              .string()
              .regex(/^[a-z0-9][a-z0-9._-]{0,79}$/)
              .nullable(),
            lastConfirmedAt: z.iso.datetime({ offset: true }).nullable(),
            installations: z
              .array(
                z
                  .object({
                    accountLabel: safeProviderLabelSchema,
                    repositorySelection: z.enum(["all", "selected"]),
                    repositoryCount: z.number().int().min(0).max(100_000),
                    status: z.enum(["healthy", "pending_approval", "stale", "unavailable"]),
                    lastConfirmedAt: z.iso.datetime({ offset: true }).nullable()
                  })
                  .strict()
              )
              .max(100)
          })
          .strict()
      )
      .max(16)
  })
  .strict()
  .superRefine((value, context) => {
    const ids = new Set<string>();
    for (const [index, account] of value.accounts.entries()) {
      if (ids.has(account.id)) {
        context.addIssue({
          code: "custom",
          path: ["accounts", index, "id"],
          message: "Duplicate GitHub account."
        });
      }
      ids.add(account.id);
    }
  });

export function parseGithubAccountsState(value: unknown): GithubAccountsState {
  return githubAccountsStateSchema.parse(value) as GithubAccountsState;
}

function formatLastConfirmed(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return null;
  return new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short"
  }).format(date);
}

async function loadAccounts(): Promise<GithubAccountsState> {
  const response = await fetch("/api/integrations/github/accounts", {
    headers: { Accept: "application/json" },
    cache: "no-store"
  });
  if (!response.ok) throw new Error("GitHub accounts could not be loaded.");
  return parseGithubAccountsState(await response.json());
}

export function GithubIntegrationsController(initial: GithubIntegrationsControllerProps) {
  const search = useSearchParams();
  const [state, setState] = useState(initial);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [disconnectId, setDisconnectId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const announced = useRef(false);
  const disconnectAccount = state.accounts.find((account) => account.id === disconnectId) ?? null;
  const hasInstallation = state.accounts.some((account) => account.installations.length > 0);

  useEffect(() => {
    const outcome = search.get("githubOutcome");
    if (!outcome || announced.current) return;
    announced.current = true;
    if (outcome === "connected") {
      notifications.success("GitHub connected.");
      void loadAccounts()
        .then(setState)
        .catch(() => undefined);
    } else if (outcome === "cancelled") {
      notifications.info("GitHub connection canceled.");
    } else {
      notifications.error("GitHub could not be connected.");
    }
  }, [search]);

  async function refresh(accountId: string) {
    setPendingId(accountId);
    setError(null);
    try {
      const response = await fetch(
        `/api/integrations/github/accounts/${encodeURIComponent(accountId)}/refresh`,
        { method: "POST" }
      );
      if (!response.ok) throw new Error("GitHub work could not be refreshed.");
      setState(await loadAccounts());
      notifications.success("GitHub work refreshed.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "GitHub refresh failed.");
    } finally {
      setPendingId(null);
    }
  }

  async function disconnect() {
    const accountId = disconnectId;
    if (!accountId) return;
    setPendingId(accountId);
    setError(null);
    try {
      const response = await fetch(
        `/api/integrations/github/accounts/${encodeURIComponent(accountId)}`,
        { method: "DELETE" }
      );
      if (!response.ok) throw new Error("GitHub could not be disconnected.");
      const result = z
        .object({
          disconnected: z.literal(true),
          remoteRevocation: z.enum(["confirmed", "unconfirmed"])
        })
        .strict()
        .parse(await response.json());
      setState(await loadAccounts());
      setDisconnectId(null);
      if (result.remoteRevocation === "confirmed") {
        notifications.success("GitHub disconnected. Existing task links were preserved.");
      } else {
        notifications.action("GitHub disconnected locally", {
          description:
            "GitHub could not confirm remote revocation. Existing task links were preserved.",
          action: {
            label: "Review access",
            onClick: () =>
              window.open(
                "https://github.com/settings/apps/authorizations",
                "_blank",
                "noopener,noreferrer"
              )
          }
        });
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "GitHub disconnect failed.");
    } finally {
      setPendingId(null);
    }
  }

  if (!state.enabled) return null;
  return (
    <section className="rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <GitHubIcon className="size-5" />
            <h2 className="text-lg font-semibold">GitHub</h2>
          </div>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            Turn issues and pull requests into tasks. Uredan cannot change GitHub. It reads only the
            title, state, repository, and your relationship to each item—not bodies, comments,
            diffs, or code.
          </p>
        </div>
        <form action="/api/integrations/github/connect" method="post">
          <Button type="submit" disabled={!state.available || state.readOnly}>
            Connect GitHub
          </Button>
        </form>
      </div>
      {!state.available ? (
        <p className="mt-4 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
          GitHub is currently unavailable. Existing task links stay visible and unchanged.
        </p>
      ) : null}
      {error ? <InlineError className="mt-4">{error}</InlineError> : null}
      <div className="mt-5 space-y-3">
        {state.accounts.length === 0 ? (
          <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            No GitHub account is connected.
          </div>
        ) : (
          state.accounts.map((account) => (
            <article key={account.id} className="rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-medium">@{account.label}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {account.status === "healthy"
                      ? "Connected"
                      : account.status === "needs_reconnect"
                        ? "Reconnect required"
                        : "Using the last confirmed GitHub snapshot"}
                    {formatLastConfirmed(account.lastConfirmedAt)
                      ? ` · Last confirmed ${formatLastConfirmed(account.lastConfirmedAt)}`
                      : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {account.status === "needs_reconnect" ? (
                    <form
                      method="post"
                      action={`/api/integrations/github/accounts/${encodeURIComponent(account.id)}/reconnect`}
                    >
                      <Button type="submit" variant="outline" size="sm" disabled={state.readOnly}>
                        Reconnect
                      </Button>
                    </form>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={state.readOnly || pendingId === account.id}
                      onClick={() => void refresh(account.id)}
                    >
                      <RefreshCwIcon aria-hidden="true" />
                      {pendingId === account.id ? "Refreshing…" : "Refresh"}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pendingId === account.id}
                    onClick={() => setDisconnectId(account.id)}
                  >
                    <Trash2Icon aria-hidden="true" />
                    Disconnect
                  </Button>
                </div>
              </div>
              <ul
                className="mt-3 space-y-2"
                aria-label={`GitHub installations for ${account.label}`}
              >
                {account.installations.map((installation, index) => (
                  <li
                    key={`${installation.accountLabel}:${index}`}
                    className="rounded-md bg-muted/40 px-3 py-2 text-sm"
                  >
                    <span className="font-medium">{installation.accountLabel}</span>
                    <span className="ml-2 text-muted-foreground">
                      {installation.repositoryCount} selected{" "}
                      {installation.repositoryCount === 1 ? "repository" : "repositories"}
                      {installation.status === "pending_approval"
                        ? " · Pending organization approval"
                        : installation.status === "unavailable"
                          ? " · Unavailable"
                          : installation.status === "stale"
                            ? " · Last confirmed access"
                            : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </article>
          ))
        )}
      </div>
      {state.installationUrl ? (
        <Button
          className="mt-4"
          variant="ghost"
          render={<a href={state.installationUrl} target="_blank" rel="noreferrer" />}
        >
          <ExternalLinkIcon aria-hidden="true" />
          {hasInstallation ? "Manage repository access" : "Install GitHub App"}
        </Button>
      ) : null}

      <Dialog open={disconnectId !== null} onOpenChange={(open) => !open && setDisconnectId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Disconnect{disconnectAccount ? ` @${disconnectAccount.label}` : " GitHub"}?
            </DialogTitle>
            <DialogDescription>
              GitHub data for this account will stop updating and its available work will disappear.
              Tasks already created from GitHub keep their source link until you unlink them from
              Task details.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose>Keep connected</DialogClose>
            <Button
              type="button"
              variant="destructive"
              disabled={pendingId !== null}
              onClick={() => void disconnect()}
            >
              {pendingId ? "Disconnecting…" : "Disconnect"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
