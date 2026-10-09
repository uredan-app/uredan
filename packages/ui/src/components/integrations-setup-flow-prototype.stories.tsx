import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  CheckCircle2Icon,
  CircleAlertIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  Settings2Icon,
  UnplugIcon
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { Button } from "./button";
import { Checkbox } from "./checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "./dialog";
import { GoogleCalendarIcon } from "./google-calendar-icon";
import { InlineError } from "./inline-error";

type AccountStatus = "healthy" | "syncing" | "paused" | "needs_attention" | "permission_required";

type Account = {
  id: "work" | "personal";
  label: string;
  status: AccountStatus;
};

type PrototypeState =
  | "available"
  | "connecting"
  | "connected"
  | "many"
  | "syncing"
  | "paused"
  | "needs_attention"
  | "permission_required"
  | "unavailable"
  | "read_only"
  | "disconnected";

type IntegrationsSetupFlowPrototypeProps = {
  ambiguousResourceChoice?: boolean;
  initialState: PrototypeState;
  longLabels?: boolean;
};

const workAccount: Account = {
  id: "work",
  label: "work@example.com",
  status: "healthy"
};

const personalAccount: Account = {
  id: "personal",
  label: "personal@example.com",
  status: "healthy"
};

function accountsForState(state: PrototypeState, longLabels: boolean): Account[] {
  const label = longLabels
    ? "calendar-planning-and-partnerships@very-long-example-domain.com"
    : workAccount.label;
  const status: AccountStatus =
    state === "syncing" ||
    state === "paused" ||
    state === "needs_attention" ||
    state === "permission_required"
      ? state
      : "healthy";

  if (state === "available" || state === "connecting" || state === "disconnected") return [];
  if (state === "many") return [{ ...workAccount, label }, personalAccount];
  return [{ ...workAccount, label, status }];
}

function accountStatusCopy(account: Account): string | null {
  if (account.status === "syncing") return "Checking for calendar changes…";
  if (account.status === "paused") return "Paused. Last-confirmed events remain visible.";
  if (account.status === "needs_attention") {
    return "Reconnect this account. Your other accounts and Uredan tasks are unchanged.";
  }
  if (account.status === "permission_required") {
    return "Permission required to keep showing event details beside your tasks.";
  }
  return null;
}

function IntegrationsSetupFlowPrototype({
  ambiguousResourceChoice = false,
  initialState,
  longLabels = false
}: IntegrationsSetupFlowPrototypeProps) {
  const [accounts, setAccounts] = useState(() => accountsForState(initialState, longLabels));
  const [providerHandoff, setProviderHandoff] = useState<{
    kind: "connect" | "add" | "reconnect";
    expectedAccountId: Account["id"];
  } | null>(initialState === "connecting" ? { kind: "connect", expectedAccountId: "work" } : null);
  const [resourceChoice, setResourceChoice] = useState<Account | null>(null);
  const [advancedAccountId, setAdvancedAccountId] = useState<Account["id"] | null>(null);
  const [disconnectId, setDisconnectId] = useState<Account["id"] | null>(null);
  const [callbackError, setCallbackError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState(
    initialState === "disconnected" ? "work@example.com was disconnected." : ""
  );
  const connectRef = useRef<HTMLButtonElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const accountHeadingRefs = useRef(new Map<Account["id"], HTMLHeadingElement>());
  const actionRefs = useRef(new Map<string, HTMLButtonElement>());
  const providerAvailable = initialState !== "unavailable";
  const readOnly = initialState === "read_only";

  useEffect(() => {
    if (initialState === "connecting") return;
    if (initialState === "disconnected") connectRef.current?.focus();
  }, [initialState]);

  function focusAccount(id: Account["id"]) {
    window.setTimeout(() => accountHeadingRefs.current.get(id)?.focus(), 0);
  }

  function completeProviderHandoff(account: Account) {
    const handoff = providerHandoff;
    setProviderHandoff(null);
    setCallbackError(null);
    if (!handoff) return;

    if (handoff.kind === "reconnect") {
      if (account.id !== handoff.expectedAccountId) {
        setCallbackError(
          `That is ${account.label}. Reconnect ${accounts.find((item) => item.id === handoff.expectedAccountId)?.label ?? "the original account"} instead.`
        );
        requestAnimationFrame(() =>
          actionRefs.current.get(`reconnect-${handoff.expectedAccountId}`)?.focus()
        );
        return;
      }
      setAccounts((current) =>
        current.map((item) => (item.id === account.id ? { ...item, status: "healthy" } : item))
      );
      setAnnouncement(`${account.label} reconnected.`);
      focusAccount(account.id);
      return;
    }

    if (ambiguousResourceChoice) {
      setResourceChoice(account);
      requestAnimationFrame(() => document.getElementById("prototype-resource-choice")?.focus());
      return;
    }

    setAccounts((current) =>
      current.some((item) => item.id === account.id) ? current : [...current, account]
    );
    setAnnouncement(`${account.label} connected with its primary calendar enabled.`);
    focusAccount(account.id);
  }

  function cancelProviderHandoff() {
    const kind = providerHandoff?.kind;
    const expectedAccountId = providerHandoff?.expectedAccountId;
    setProviderHandoff(null);
    setAnnouncement("Connection canceled. Existing accounts were not changed.");
    requestAnimationFrame(() => {
      if (kind === "connect") connectRef.current?.focus();
      else if (kind === "add") addRef.current?.focus();
      else if (expectedAccountId) actionRefs.current.get(`reconnect-${expectedAccountId}`)?.focus();
    });
  }

  function finishResourceChoice() {
    const account = resourceChoice;
    if (!account) return;
    setResourceChoice(null);
    setAccounts((current) =>
      current.some((item) => item.id === account.id) ? current : [...current, account]
    );
    setAnnouncement(`${account.label} connected with the selected calendars.`);
    focusAccount(account.id);
  }

  function togglePause(account: Account) {
    const nextStatus = account.status === "paused" ? "healthy" : "paused";
    setAccounts((current) =>
      current.map((item) => (item.id === account.id ? { ...item, status: nextStatus } : item))
    );
    setAnnouncement(`${account.label} ${nextStatus === "paused" ? "paused" : "resumed"}.`);
    requestAnimationFrame(() => actionRefs.current.get(`pause-${account.id}`)?.focus());
  }

  function disconnectAccount() {
    const targetIndex = accounts.findIndex((account) => account.id === disconnectId);
    if (targetIndex < 0) return;
    const target = accounts[targetIndex]!;
    const nextAccounts = accounts.filter((account) => account.id !== target.id);
    const nextFocus = nextAccounts[targetIndex] ?? nextAccounts[targetIndex - 1];
    setAccounts(nextAccounts);
    setDisconnectId(null);
    setAnnouncement(`${target.label} disconnected. Other accounts were not changed.`);
    window.setTimeout(() => {
      if (nextFocus) accountHeadingRefs.current.get(nextFocus.id)?.focus();
      else if (nextAccounts.length > 0) addRef.current?.focus();
      else connectRef.current?.focus();
    }, 0);
  }

  const disconnectAccountTarget = accounts.find((account) => account.id === disconnectId) ?? null;

  return (
    <main className="mx-auto min-h-[42rem] w-full max-w-4xl bg-background p-4 text-foreground sm:p-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Integrations</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          Connect the tools that help you plan. Each account stays independently manageable.
        </p>
      </header>

      <section className="mt-8" aria-labelledby="prototype-calendars-heading">
        <h2 id="prototype-calendars-heading" className="text-xl font-semibold">
          Calendars
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          See external events beside the tasks you plan in Uredan.
        </p>

        <article className="mt-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-6">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 items-start gap-3">
              <GoogleCalendarIcon width={36} height={36} className="size-9 shrink-0" />
              <div className="min-w-0">
                <h3 className="text-base font-semibold">Google Calendar</h3>
                <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
                  Show events beside your tasks. Uredan reads your calendar list and events and
                  cannot change Google Calendar.
                </p>
              </div>
            </div>
            {accounts.length === 0 ? (
              <Button
                ref={connectRef}
                className="w-full sm:w-auto"
                disabled={!providerAvailable || readOnly || providerHandoff !== null}
                onClick={() => setProviderHandoff({ kind: "connect", expectedAccountId: "work" })}
              >
                {providerHandoff?.kind === "connect"
                  ? "Opening Google…"
                  : "Connect Google Calendar"}
              </Button>
            ) : null}
          </div>

          {!providerAvailable ? (
            <div className="mt-4 rounded-lg border bg-muted/55 p-4 text-sm">
              <p className="font-medium">Google Calendar is unavailable right now</p>
              <p className="mt-1 leading-6 text-muted-foreground">
                Existing accounts remain visible and can still be disconnected. New connections,
                configuration, and refresh are paused.
              </p>
            </div>
          ) : null}

          {readOnly ? (
            <p className="mt-4 rounded-lg border bg-muted/55 p-3 text-sm leading-6">
              Calendar updates are paused while your planner is read-only. Disconnect remains
              available.
            </p>
          ) : null}

          <p
            className="mt-3 min-h-5 text-sm text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            {announcement}
          </p>

          {accounts.length > 0 ? (
            <div className="mt-3">
              <Button
                ref={addRef}
                variant="outline"
                className="w-full sm:w-auto"
                disabled={!providerAvailable || readOnly || providerHandoff !== null}
                onClick={() => setProviderHandoff({ kind: "add", expectedAccountId: "personal" })}
              >
                <PlusIcon aria-hidden="true" />
                {providerHandoff?.kind === "add" ? "Opening Google…" : "Add another account"}
              </Button>
            </div>
          ) : null}

          {resourceChoice ? (
            <section
              className="mt-4 rounded-lg border p-4"
              aria-labelledby="prototype-resource-choice"
            >
              <h4
                id="prototype-resource-choice"
                tabIndex={-1}
                className="rounded-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Choose calendars for {resourceChoice.label}
              </h4>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                Google did not identify one safe default. Choose the calendars Uredan may read.
              </p>
              <div className="mt-3 space-y-2">
                <label className="flex min-h-11 items-center gap-3 rounded-md border px-3 text-sm">
                  <Checkbox defaultChecked />
                  Work
                </label>
                <label className="flex min-h-11 items-center gap-3 rounded-md border px-3 text-sm">
                  <Checkbox />
                  Shared launches
                </label>
              </div>
              <Button className="mt-4 w-full sm:w-auto" onClick={finishResourceChoice}>
                Finish connection
              </Button>
            </section>
          ) : null}

          {callbackError ? <InlineError className="mt-4">{callbackError}</InlineError> : null}

          {accounts.length > 0 ? (
            <div className="mt-4 space-y-3" aria-label="Google Calendar accounts">
              {accounts.map((account) => {
                const advancedOpen = advancedAccountId === account.id;
                const statusCopy = accountStatusCopy(account);
                return (
                  <section
                    key={account.id}
                    className="min-w-0 rounded-lg border bg-background/65 p-4"
                    aria-labelledby={`prototype-account-${account.id}`}
                  >
                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <h4
                          id={`prototype-account-${account.id}`}
                          ref={(node) => {
                            if (node) accountHeadingRefs.current.set(account.id, node);
                            else accountHeadingRefs.current.delete(account.id);
                          }}
                          tabIndex={-1}
                          className="break-words rounded-sm text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                        >
                          {account.label}
                        </h4>
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">
                          Primary calendar enabled · Last confirmed just now
                        </p>
                      </div>
                      {account.status === "healthy" ? (
                        <span className="sr-only">Connected</span>
                      ) : account.status === "syncing" ? (
                        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <RefreshCwIcon className="size-4" aria-hidden="true" />
                          Syncing
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <CircleAlertIcon className="size-4" aria-hidden="true" />
                          {account.status === "paused"
                            ? "Paused"
                            : account.status === "permission_required"
                              ? "Permission required"
                              : "Needs attention"}
                        </span>
                      )}
                    </div>

                    {statusCopy ? (
                      <p className="mt-2 text-sm leading-6 text-muted-foreground">{statusCopy}</p>
                    ) : null}

                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={readOnly || !providerAvailable}
                        aria-expanded={advancedOpen}
                        aria-controls={`prototype-advanced-${account.id}`}
                        onClick={() => setAdvancedAccountId(advancedOpen ? null : account.id)}
                      >
                        <Settings2Icon aria-hidden="true" />
                        Configure
                      </Button>
                      {account.status === "needs_attention" ||
                      account.status === "permission_required" ? (
                        <Button
                          ref={(node) => {
                            if (node) actionRefs.current.set(`reconnect-${account.id}`, node);
                            else actionRefs.current.delete(`reconnect-${account.id}`);
                          }}
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={readOnly || !providerAvailable}
                          onClick={() =>
                            setProviderHandoff({
                              kind: "reconnect",
                              expectedAccountId: account.id
                            })
                          }
                        >
                          <RefreshCwIcon aria-hidden="true" />
                          {account.status === "permission_required"
                            ? "Review permission"
                            : "Reconnect"}
                        </Button>
                      ) : (
                        <Button
                          ref={(node) => {
                            if (node) actionRefs.current.set(`pause-${account.id}`, node);
                            else actionRefs.current.delete(`pause-${account.id}`);
                          }}
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={readOnly || !providerAvailable}
                          onClick={() => togglePause(account)}
                        >
                          {account.status === "paused" ? (
                            <PlayIcon aria-hidden="true" />
                          ) : (
                            <PauseIcon aria-hidden="true" />
                          )}
                          {account.status === "paused" ? "Resume" : "Pause"}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setDisconnectId(account.id)}
                      >
                        <UnplugIcon aria-hidden="true" />
                        Disconnect
                      </Button>
                    </div>

                    {advancedOpen ? (
                      <div
                        id={`prototype-advanced-${account.id}`}
                        className="mt-3 rounded-md bg-muted/45 p-3"
                      >
                        <div className="flex items-start gap-2 text-sm">
                          <CheckCircle2Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                          <div>
                            <p className="font-medium">Recommended default</p>
                            <p className="mt-1 leading-6 text-muted-foreground">
                              The primary calendar is enabled. Other calendars stay off until you
                              choose them.
                            </p>
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="link"
                          className="mt-2 px-0"
                          disabled={readOnly}
                        >
                          Choose calendars
                        </Button>
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>
          ) : providerHandoff === null && !resourceChoice ? (
            <div className="mt-4 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              No calendar accounts connected.
            </div>
          ) : null}
        </article>
      </section>

      {providerHandoff ? (
        <section
          role="dialog"
          aria-modal="true"
          aria-label="Google-owned consent prototype"
          className="fixed inset-4 z-50 m-auto h-fit max-w-lg rounded-xl border-2 border-dashed bg-background p-5 shadow-lg"
          data-provider-owned-handoff
        >
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            External provider prototype
          </p>
          <h2 className="mt-2 text-lg font-semibold">Choose a Google account and review access</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            This step belongs to Google. Uredan returns only after Google approves, cancels, or
            reports an installation problem.
          </p>
          <div className="mt-4 grid gap-2">
            <Button
              type="button"
              onClick={() =>
                completeProviderHandoff(
                  providerHandoff.expectedAccountId === "work" ? workAccount : personalAccount
                )
              }
            >
              Continue as{" "}
              {providerHandoff.expectedAccountId === "work"
                ? workAccount.label
                : personalAccount.label}
            </Button>
            {providerHandoff.kind === "reconnect" ? (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  completeProviderHandoff(
                    providerHandoff.expectedAccountId === "work" ? personalAccount : workAccount
                  )
                }
              >
                Use a different account
              </Button>
            ) : null}
            <Button type="button" variant="ghost" onClick={cancelProviderHandoff}>
              Cancel
            </Button>
          </div>
        </section>
      ) : null}

      <Dialog open={disconnectId !== null} onOpenChange={(open) => !open && setDisconnectId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="break-words">
              Disconnect {disconnectAccountTarget?.label ?? "this account"}?
            </DialogTitle>
            <DialogDescription>
              Uredan removes only this account’s access and configuration. Google Calendar, your
              other accounts, and Uredan tasks stay unchanged.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose>Keep connected</DialogClose>
            <Button type="button" variant="destructive" onClick={disconnectAccount}>
              Disconnect account
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}

const meta = {
  title: "Research/IntegrationsSetupFlowPrototype",
  component: IntegrationsSetupFlowPrototype,
  args: {
    initialState: "available",
    ambiguousResourceChoice: false,
    longLabels: false
  },
  parameters: {
    layout: "fullscreen"
  }
} satisfies Meta<typeof IntegrationsSetupFlowPrototype>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FirstAccountWithRecommendedDefault: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Connect Google Calendar" }));
    await expect(
      canvas.getByRole("dialog", { name: "Google-owned consent prototype" })
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Continue as work@example.com" }));
    const accountHeading = await canvas.findByRole("heading", { name: "work@example.com" });
    await expect(accountHeading).toHaveFocus();
    await expect(
      canvas.getByText("Primary calendar enabled · Last confirmed just now")
    ).toBeVisible();
    await expect(canvas.queryByText("Recommended default")).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Configure" }));
    await expect(canvas.getByText("Recommended default")).toBeVisible();
  }
};

export const AmbiguousResourceChoice: Story = {
  args: { ambiguousResourceChoice: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Connect Google Calendar" }));
    await userEvent.click(canvas.getByRole("button", { name: "Continue as work@example.com" }));
    const choiceHeading = await canvas.findByRole("heading", {
      name: "Choose calendars for work@example.com"
    });
    await expect(choiceHeading).toHaveFocus();
    await userEvent.click(canvas.getByRole("checkbox", { name: "Shared launches" }));
    await userEvent.click(canvas.getByRole("button", { name: "Finish connection" }));
    await expect(await canvas.findByRole("heading", { name: "work@example.com" })).toHaveFocus();
  }
};

export const AddAnotherAccountAndPauseIndependently: Story = {
  args: { initialState: "connected" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Add another account" }));
    await userEvent.click(canvas.getByRole("button", { name: "Continue as personal@example.com" }));
    const personalHeading = await canvas.findByRole("heading", { name: "personal@example.com" });
    await expect(personalHeading).toHaveFocus();
    const personalSection = personalHeading.closest("section");
    if (!personalSection) throw new Error("Personal account section was not rendered.");
    await userEvent.click(within(personalSection).getByRole("button", { name: "Pause" }));
    await expect(within(personalSection).getByText("Paused")).toBeVisible();
    const workHeading = canvas.getByRole("heading", { name: "work@example.com" });
    const workSection = workHeading.closest("section");
    if (!workSection) throw new Error("Work account section was not rendered.");
    await expect(within(workSection).queryByText("Paused")).not.toBeInTheDocument();
  }
};

export const DisconnectFirstAccountFocusesTheNext: Story = {
  args: { initialState: "many" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    const workHeading = canvas.getByRole("heading", { name: "work@example.com" });
    const workSection = workHeading.closest("section");
    if (!workSection) throw new Error("Work account section was not rendered.");
    await userEvent.click(within(workSection).getByRole("button", { name: "Disconnect" }));
    await userEvent.click(canvas.getByRole("button", { name: "Disconnect account" }));
    await expect(
      canvas.queryByRole("heading", { name: "work@example.com" })
    ).not.toBeInTheDocument();
    await expect(canvas.getByRole("heading", { name: "personal@example.com" })).toHaveFocus();
  }
};

export const WrongAccountReconnect: Story = {
  args: { initialState: "needs_attention" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body);
    const reconnect = canvas.getByRole("button", { name: "Reconnect" });
    await userEvent.click(reconnect);
    await userEvent.click(canvas.getByRole("button", { name: "Use a different account" }));
    await expect(canvas.getByText(/Reconnect work@example.com instead/)).toBeVisible();
    await waitFor(() => expect(reconnect).toHaveFocus());
    await userEvent.click(reconnect);
    await userEvent.click(canvas.getByRole("button", { name: "Continue as work@example.com" }));
    await waitFor(() =>
      expect(canvas.getByRole("heading", { name: "work@example.com" })).toHaveFocus()
    );
    await expect(canvas.queryByText("Needs attention")).not.toBeInTheDocument();
  }
};

export const Connecting: Story = { args: { initialState: "connecting" } };
export const Syncing: Story = { args: { initialState: "syncing" } };
export const Paused: Story = { args: { initialState: "paused" } };
export const NeedsAttention: Story = { args: { initialState: "needs_attention" } };
export const PermissionRequired: Story = { args: { initialState: "permission_required" } };
export const Unavailable: Story = { args: { initialState: "unavailable" } };
export const ReadOnly: Story = { args: { initialState: "read_only" } };
export const Disconnected: Story = { args: { initialState: "disconnected" } };

export const NarrowLongAccountLabels: Story = {
  args: { initialState: "many", longLabels: true },
  globals: { viewport: { value: "mobile1", isRotated: false } }
};

export const ReducedMotion: Story = {
  args: { initialState: "many" },
  parameters: { reducedMotion: "reduce" }
};
