"use client";

import { readTaskSystemJson, TaskSystemRequestError } from "@/lib/task-system-request";
import {
  Button,
  GmailIcon,
  InlineError,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@uredan/ui";
import { RefreshCwIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { z } from "zod";

import {
  firstGmailDraftErrorField,
  GmailDraftReview,
  type GmailDraftFocusRequest,
  type GmailDraftReviewAccount,
  type GmailDraftReviewField,
  type GmailDraftReviewStatus,
  type GmailDraftReviewValue
} from "./gmail-draft-review";

const gmailAccountsStateSchema = z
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
  .strict();

const addressSchema = z.email().max(320);
const addressListSchema = z.array(addressSchema).max(100);
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const draftAssociationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new_message") }).strict(),
  z.object({ kind: z.literal("retained_thread") }).strict()
]);
const draftFieldsSchema = z
  .object({
    to: addressListSchema,
    cc: addressListSchema,
    bcc: addressListSchema,
    subject: z.string().min(1).max(998),
    body: z.string().max(100_000)
  })
  .strict();
const previewResponseSchema = z
  .object({
    provider: z.literal("gmail"),
    accountLabel: z.string().min(1).max(100),
    taskId: z.uuid(),
    taskVersion: z.number().int().nonnegative(),
    connectionId: z.uuid(),
    connectionGrantRevision: z.number().int().positive(),
    association: draftAssociationSchema,
    fields: draftFieldsSchema,
    previewRevision: z.literal(1),
    previewDigest: digestSchema,
    contentDigest: digestSchema
  })
  .strict();
const safeExternalUrlSchema = z
  .url()
  .max(2_048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        url.hostname === "mail.google.com" &&
        !url.username &&
        !url.password &&
        !url.port
      );
    } catch {
      return false;
    }
  });
const uncertainReceiptSchema = z
  .object({
    status: z.literal("creation_uncertain"),
    externalUrl: z.null()
  })
  .passthrough();
const acknowledgedReceiptSchema = z
  .object({
    status: z.literal("provider_acknowledged"),
    externalUrl: safeExternalUrlSchema.nullable()
  })
  .passthrough();
const createResponseSchema = z.discriminatedUnion("status", [
  z
    .object({
      taskId: z.uuid(),
      idempotencyKey: z.uuid(),
      status: z.literal("retryable_before_dispatch"),
      receipt: z.null()
    })
    .strict(),
  z
    .object({
      taskId: z.uuid(),
      idempotencyKey: z.uuid(),
      status: z.literal("dispatching"),
      receipt: z.null()
    })
    .strict(),
  z
    .object({
      taskId: z.uuid(),
      idempotencyKey: z.uuid(),
      status: z.literal("creation_uncertain"),
      receipt: uncertainReceiptSchema
    })
    .strict(),
  z
    .object({
      taskId: z.uuid(),
      idempotencyKey: z.uuid(),
      status: z.literal("provider_acknowledged"),
      receipt: acknowledgedReceiptSchema
    })
    .strict()
]);

type DraftFields = z.output<typeof draftFieldsSchema>;
type AccountsState = z.output<typeof gmailAccountsStateSchema>;

type GmailTaskDraftActionProps = {
  taskId: string;
  taskVersion: number;
  suggestedSubject: string;
  mode: "mock" | "live";
  online: boolean;
  readOnly: boolean;
  retainedThreadAccountLabel?: string | null;
};

type AccountsStatus = "idle" | "loading" | "ready" | "error";

function accountHealthLabel(health: AccountsState["accounts"][number]["health"]): string {
  if (health === "reauthorization_required") return "Reauthorization required";
  return `${health.slice(0, 1).toUpperCase()}${health.slice(1)}`;
}

const initialValue: GmailDraftReviewValue = {
  accountId: "",
  to: "",
  cc: "",
  bcc: "",
  subject: "",
  body: ""
};

function splitAddresses(value: string): string[] {
  return value
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function reviewedFields(value: GmailDraftReviewValue): DraftFields {
  return {
    to: splitAddresses(value.to),
    cc: splitAddresses(value.cc),
    bcc: splitAddresses(value.bcc),
    subject: value.subject.trim(),
    body: value.body
  };
}

function reviewErrors(
  value: GmailDraftReviewValue,
  accounts: readonly GmailDraftReviewAccount[]
): Partial<Record<GmailDraftReviewField, string>> {
  const errors: Partial<Record<GmailDraftReviewField, string>> = {};
  if (!accounts.some(({ id }) => id === value.accountId)) {
    errors.accountId = "Choose an available Gmail account.";
  }
  const fields = reviewedFields(value);
  const recipientFields = ["to", "cc", "bcc"] as const;
  for (const field of recipientFields) {
    if (fields[field].some((address) => !addressSchema.safeParse(address).success)) {
      errors[field] =
        `Enter valid ${field === "to" ? "To" : field === "cc" ? "Cc" : "Bcc"} addresses separated by commas.`;
    } else if (new Set(fields[field]).size !== fields[field].length) {
      errors[field] = "Remove duplicate addresses from this field.";
    }
  }
  const recipientCount = fields.to.length + fields.cc.length + fields.bcc.length;
  if (recipientCount === 0) errors.to = "Enter at least one recipient.";
  else if (recipientCount > 100) errors.to = "A draft may contain at most 100 recipients.";
  if (
    !fields.subject ||
    fields.subject.length > 998 ||
    /[\r\n\0\u202a-\u202e\u2066-\u2069]/.test(fields.subject)
  ) {
    errors.subject = "Enter a safe subject of 998 characters or fewer.";
  }
  if (fields.body.length > 100_000 || fields.body.includes("\0")) {
    errors.body = "The draft body is too long or contains unsupported characters.";
  }
  return errors;
}

function browserIdempotencyKey(): string {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error("Secure draft confirmation is unavailable in this browser.");
  }
  return globalThis.crypto.randomUUID();
}

function requestErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof TaskSystemRequestError) {
    if (error.code === "read_only") return "Your planner is read-only.";
    if (error.code === "task_conflict") {
      return "This task changed. Review the current task and try preparing the draft again.";
    }
    if (error.code === "rate_limited") return "Too many requests were made. Try again later.";
    if (error.code === "unavailable") return "Gmail draft creation is temporarily unavailable.";
  }
  return fallback;
}

async function loadGmailAccounts(signal: AbortSignal): Promise<AccountsState> {
  const response = await fetch("/api/integrations/gmail/accounts", {
    headers: { Accept: "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    signal
  });
  if (!response.ok) throw new Error("Gmail accounts could not be loaded.");
  return gmailAccountsStateSchema.parse(await response.json());
}

function submitGmailAuthorization(path: string): void {
  if (
    !/^\/api\/integrations\/gmail\/accounts\/[0-9a-f-]{36}\/(?:draft-permission|reconnect)$/.test(
      path
    )
  ) {
    throw new Error("Gmail authorization is unavailable.");
  }
  const form = document.createElement("form");
  form.method = "POST";
  form.action = path;
  document.body.append(form);
  form.requestSubmit();
}

export function GmailTaskDraftAction({
  taskId,
  taskVersion,
  suggestedSubject,
  mode,
  online,
  readOnly,
  retainedThreadAccountLabel = null
}: GmailTaskDraftActionProps) {
  const headingId = useId();
  const prepareButtonRef = useRef<HTMLButtonElement>(null);
  const permissionAccountRef = useRef<HTMLButtonElement>(null);
  const permissionActionRef = useRef<HTMLButtonElement>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  const focusSequenceRef = useRef(0);
  const [accountsStatus, setAccountsStatus] = useState<AccountsStatus>("idle");
  const [accountsLoadAttempt, setAccountsLoadAttempt] = useState(0);
  const [accountsState, setAccountsState] = useState<AccountsState | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [accountSelectionActive, setAccountSelectionActive] = useState(false);
  const [permissionAccountId, setPermissionAccountId] = useState("");
  const [permissionPending, setPermissionPending] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [value, setValue] = useState<GmailDraftReviewValue>(initialValue);
  const [association, setAssociation] = useState<z.output<typeof draftAssociationSchema>>({
    kind: "new_message"
  });
  const [draftStatus, setDraftStatus] = useState<GmailDraftReviewStatus>("editing");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<GmailDraftReviewField, string>>>(
    {}
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<GmailDraftFocusRequest | null>(null);
  const [externalUrl, setExternalUrl] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the explicit attempt nonce intentionally restarts this bounded account request after a visible retry.
  useEffect(() => {
    if (mode !== "live" || !online) return;
    const controller = new AbortController();
    setAccountsStatus("loading");
    void loadGmailAccounts(controller.signal)
      .then((state) => {
        setAccountsState(state);
        setAccountsStatus("ready");
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setAccountsStatus("error");
      });
    return () => controller.abort();
  }, [accountsLoadAttempt, mode, online]);

  const connectedAccounts = useMemo(() => {
    if (!accountsState?.enabled || !accountsState.draftRolloutEnabled) return [];
    return accountsState.accounts.filter((account) => account.state !== "disconnected");
  }, [accountsState]);

  const accounts = useMemo<GmailDraftReviewAccount[]>(() => {
    if (!accountsState?.enabled || !accountsState.available || !accountsState.draftRolloutEnabled) {
      return [];
    }
    return accountsState.accounts
      .filter(
        (account) => account.draftGranted && account.health === "healthy" && account.state === null
      )
      .map((account) => ({ id: account.id, email: account.label }));
  }, [accountsState]);

  if (mode !== "live") return null;

  if (!accountsState && accountsStatus === "error") {
    const retryDescriptionId = `${headingId}-accounts-retry-description`;

    return (
      <section
        data-gmail-task-draft-state="error"
        aria-labelledby={headingId}
        className="space-y-3 border-t border-border pt-4"
      >
        <h3 id={headingId} className="flex items-center gap-2 text-sm font-medium">
          <GmailIcon className="size-4 shrink-0" aria-hidden="true" />
          Gmail draft
        </h3>
        <InlineError>Gmail draft availability could not be refreshed.</InlineError>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!online}
          aria-describedby={!online ? retryDescriptionId : undefined}
          onClick={() => setAccountsLoadAttempt((attempt) => attempt + 1)}
        >
          <RefreshCwIcon aria-hidden="true" />
          Try again
        </Button>
        {!online ? (
          <p id={retryDescriptionId} className="text-xs leading-5 text-muted-foreground">
            Reconnect to retry Gmail draft availability.
          </p>
        ) : null}
      </section>
    );
  }

  if (!accountsState) return null;

  if (
    !accountsState?.enabled ||
    !accountsState.draftRolloutEnabled ||
    connectedAccounts.length === 0
  ) {
    return null;
  }

  const effectiveReadOnly = readOnly || accountsState.readOnly;
  const providerUnavailable = !accountsState.available;
  const selectedPermissionAccount =
    connectedAccounts.find((account) => account.id === permissionAccountId) ?? null;
  const permissionNeedsReconnect = Boolean(
    selectedPermissionAccount &&
    (selectedPermissionAccount.health === "reauthorization_required" ||
      selectedPermissionAccount.health === "revoked" ||
      selectedPermissionAccount.state === "permission_required")
  );
  const permissionCanAuthorize = Boolean(
    selectedPermissionAccount &&
    !providerUnavailable &&
    !effectiveReadOnly &&
    online &&
    (permissionNeedsReconnect ||
      (selectedPermissionAccount.health === "healthy" &&
        selectedPermissionAccount.state === null &&
        !selectedPermissionAccount.draftGranted))
  );
  const permissionAccountReady = Boolean(
    selectedPermissionAccount &&
    accounts.some((account) => account.id === selectedPermissionAccount.id)
  );
  const permissionConsequenceRequired = selectedPermissionAccount
    ? !permissionAccountReady
    : connectedAccounts.every(
        (account) => !accounts.some((readyAccount) => readyAccount.id === account.id)
      );

  function requestDraftFocus(target: GmailDraftFocusRequest["target"], prefix: string) {
    focusSequenceRef.current += 1;
    setFocusRequest({ id: `${prefix}-${focusSequenceRef.current}`, target });
  }

  function resetReview() {
    setExpanded(false);
    setAccountSelectionActive(false);
    setValue(initialValue);
    setAssociation({ kind: "new_message" });
    setDraftStatus("editing");
    setFieldErrors({});
    setErrorMessage(null);
    setExternalUrl(null);
    setPermissionAccountId("");
    setPermissionPending(false);
    setPermissionError(null);
    idempotencyKeyRef.current = null;
  }

  function beginReview(accountId: string, retainThread = false) {
    setAccountSelectionActive(false);
    setValue({ ...initialValue, accountId, subject: suggestedSubject });
    setAssociation({ kind: retainThread ? "retained_thread" : "new_message" });
    setDraftStatus("editing");
    setFieldErrors({});
    setErrorMessage(null);
    setExternalUrl(null);
    idempotencyKeyRef.current = null;
    setExpanded(true);
  }

  function openReview() {
    const retainedConnectedAccount = retainedThreadAccountLabel
      ? connectedAccounts.find((account) => account.label === retainedThreadAccountLabel)
      : null;
    if (retainedConnectedAccount) {
      const ready = accounts.some((account) => account.id === retainedConnectedAccount.id);
      if (ready) {
        beginReview(retainedConnectedAccount.id, true);
      } else {
        setPermissionAccountId(retainedConnectedAccount.id);
        setPermissionPending(false);
        setPermissionError(null);
        setAccountSelectionActive(true);
        setExpanded(true);
        requestAnimationFrame(() => permissionActionRef.current?.focus());
      }
      return;
    }
    const needsAccountSelection = connectedAccounts.some(
      (account) => !accounts.some((readyAccount) => readyAccount.id === account.id)
    );
    if (needsAccountSelection) {
      const accountId = connectedAccounts.length === 1 ? (connectedAccounts[0]?.id ?? "") : "";
      setPermissionAccountId(accountId);
      setPermissionPending(false);
      setPermissionError(null);
      setAccountSelectionActive(true);
      setExpanded(true);
      requestAnimationFrame(() => {
        const target = accountId ? permissionActionRef.current : permissionAccountRef.current;
        target?.focus();
      });
      return;
    }
    const accountId = accounts.length === 1 ? (accounts[0]?.id ?? "") : "";
    beginReview(accountId);
  }

  function updateReview(next: GmailDraftReviewValue) {
    if (next.accountId !== value.accountId) {
      setAssociation({ kind: "new_message" });
    }
    setValue(next);
    setFieldErrors((current) => {
      const nextErrors = { ...current };
      for (const field of Object.keys(nextErrors) as GmailDraftReviewField[]) {
        if (value[field] !== next[field]) delete nextErrors[field];
      }
      return nextErrors;
    });
    setErrorMessage(null);
    setDraftStatus("editing");
    setExternalUrl(null);
    idempotencyKeyRef.current = null;
  }

  function failRequest(error: unknown) {
    if (error instanceof TaskSystemRequestError && error.code === "insufficient_scope") {
      setDraftStatus("revoked");
      setErrorMessage(null);
      requestDraftFocus("reconnect", "permission");
      return;
    }
    setDraftStatus("error");
    setErrorMessage(
      requestErrorMessage(
        error,
        "Gmail could not create this draft. Your reviewed fields were preserved."
      )
    );
    requestDraftFocus("create", "request");
  }

  function beginPermissionHandoff() {
    if (!selectedPermissionAccount || !permissionCanAuthorize || permissionPending) return;
    setPermissionPending(true);
    setPermissionError(null);
    const action = permissionNeedsReconnect ? "reconnect" : "draft-permission";
    try {
      submitGmailAuthorization(
        `/api/integrations/gmail/accounts/${encodeURIComponent(selectedPermissionAccount.id)}/${action}`
      );
    } catch {
      setPermissionPending(false);
      setPermissionError("Gmail authorization could not be opened. Try again.");
      requestAnimationFrame(() => permissionActionRef.current?.focus());
    }
  }

  async function createDraft() {
    if (draftStatus === "creating") return;
    const errors = reviewErrors(value, accounts);
    const firstError = firstGmailDraftErrorField(errors);
    if (firstError) {
      setFieldErrors(errors);
      setDraftStatus("error");
      setErrorMessage("Review the highlighted draft fields.");
      requestDraftFocus(firstError, "validation");
      return;
    }

    const fields = reviewedFields(value);
    const connectionId = value.accountId;
    let idempotencyKey = idempotencyKeyRef.current;
    try {
      idempotencyKey ??= browserIdempotencyKey();
    } catch (error) {
      failRequest(error);
      return;
    }
    idempotencyKeyRef.current = idempotencyKey;
    setDraftStatus("creating");
    setFieldErrors({});
    setErrorMessage(null);

    let preview: z.output<typeof previewResponseSchema>;
    try {
      const previewResponse = await fetch(
        `/api/task-system/tasks/${encodeURIComponent(taskId)}/external-draft/preview`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({
            taskVersion,
            connectionId,
            association,
            fields
          })
        }
      );
      preview = previewResponseSchema.parse(
        await readTaskSystemJson(previewResponse, "Gmail could not prepare this draft.")
      );
      if (
        preview.taskId !== taskId ||
        preview.taskVersion !== taskVersion ||
        preview.connectionId !== connectionId ||
        preview.accountLabel !== accounts.find((account) => account.id === connectionId)?.email ||
        JSON.stringify(preview.association) !== JSON.stringify(association) ||
        JSON.stringify(preview.fields) !== JSON.stringify(fields)
      ) {
        throw new Error("The draft preview did not match the reviewed fields.");
      }
    } catch (error) {
      failRequest(error);
      return;
    }

    try {
      const createResponse = await fetch(
        `/api/task-system/tasks/${encodeURIComponent(taskId)}/external-draft`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({
            taskVersion: preview.taskVersion,
            connectionId: preview.connectionId,
            connectionGrantRevision: preview.connectionGrantRevision,
            association: preview.association,
            fields: preview.fields,
            previewRevision: preview.previewRevision,
            previewDigest: preview.previewDigest,
            confirmed: true,
            idempotencyKey
          })
        }
      );
      const output = createResponseSchema.parse(
        await readTaskSystemJson(createResponse, "Gmail could not create this draft.")
      );
      if (output.taskId !== taskId || output.idempotencyKey !== idempotencyKey) {
        throw new Error("The draft receipt did not match this request.");
      }
      if (output.status === "provider_acknowledged") {
        setExternalUrl(output.receipt.externalUrl);
        setDraftStatus("acknowledged");
      } else if (output.status === "creation_uncertain" || output.status === "dispatching") {
        setExternalUrl(null);
        setDraftStatus("uncertain");
      } else {
        setDraftStatus("error");
        setErrorMessage(
          "Gmail rejected this request before creating a draft. Review the fields and try again."
        );
        requestDraftFocus("create", "retry");
      }
    } catch (error) {
      if (error instanceof TaskSystemRequestError) failRequest(error);
      else {
        // Once a create request leaves the browser, a missing or malformed
        // response cannot prove that Gmail did not create the draft.
        setExternalUrl(null);
        setDraftStatus("uncertain");
      }
    }
  }

  const currentErrors = reviewErrors(value, accounts);
  const canCreate =
    !effectiveReadOnly &&
    online &&
    Object.keys(currentErrors).length === 0 &&
    draftStatus !== "revoked";
  const creationBlockedReason = effectiveReadOnly
    ? "Your planner is read-only."
    : !online
      ? "Reconnect to prepare this Gmail draft."
      : Object.keys(currentErrors).length > 0
        ? "Choose an account and enter valid recipients and a subject."
        : null;

  return (
    <section
      data-gmail-task-draft-state={expanded ? draftStatus : "available"}
      aria-labelledby={headingId}
      aria-busy={accountsStatus === "loading" || draftStatus === "creating"}
      className="space-y-3 border-t border-border pt-4"
    >
      {accountsStatus === "error" ? (
        <div className="space-y-3">
          <InlineError>Gmail draft availability could not be refreshed.</InlineError>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!online}
            onClick={() => setAccountsLoadAttempt((attempt) => attempt + 1)}
          >
            <RefreshCwIcon aria-hidden="true" />
            Try again
          </Button>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 id={headingId} className="flex items-center gap-2 text-sm font-medium">
            <GmailIcon className="size-4 shrink-0" aria-hidden="true" />
            Gmail draft
          </h3>
          {!expanded ? (
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Prepare one reviewed draft. Uredan never sends it.
            </p>
          ) : null}
        </div>
        {!expanded ? (
          <Button
            ref={prepareButtonRef}
            data-prepare-gmail-draft
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11 w-full sm:w-auto"
            disabled={effectiveReadOnly || !online || providerUnavailable}
            aria-describedby={
              effectiveReadOnly || !online || providerUnavailable
                ? `${headingId}-disabled`
                : undefined
            }
            onClick={openReview}
          >
            Prepare Gmail draft
          </Button>
        ) : null}
      </div>

      {!expanded && (effectiveReadOnly || !online || providerUnavailable) ? (
        <p id={`${headingId}-disabled`} className="text-xs leading-5 text-muted-foreground">
          {effectiveReadOnly
            ? "Draft creation is unavailable while your planner is read-only."
            : !online
              ? "Reconnect to prepare a Gmail draft."
              : "Gmail draft creation is unavailable right now."}
        </p>
      ) : null}

      {expanded && accountSelectionActive ? (
        <section
          className="min-w-0 rounded-lg border bg-background/65 p-4"
          aria-labelledby={`${headingId}-permission`}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || permissionPending) return;
            event.preventDefault();
            event.stopPropagation();
            resetReview();
            requestAnimationFrame(() => prepareButtonRef.current?.focus());
          }}
        >
          <h4 id={`${headingId}-permission`} className="text-sm font-semibold">
            {permissionConsequenceRequired ? "Enable Gmail draft creation" : "Choose Gmail account"}
          </h4>
          {!permissionConsequenceRequired ? (
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              Choose the exact Gmail account that should own this draft, then continue to review.
            </p>
          ) : (
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              Google classifies <code>gmail.compose</code> as restricted and describes it as able to
              manage drafts and send email. Uredan requests it for one selected account and uses it
              only to create a draft after your review. Uredan never sends email.
            </p>
          )}

          {connectedAccounts.length > 1 ? (
            <div className="mt-4 grid min-w-0 gap-1.5">
              <label
                id={`${headingId}-permission-account-label`}
                className="text-xs font-medium text-muted-foreground"
              >
                Gmail account
              </label>
              <Select
                value={permissionAccountId || null}
                disabled={permissionPending}
                onValueChange={(accountId) => {
                  setPermissionAccountId(accountId ?? "");
                  setPermissionError(null);
                }}
              >
                <SelectTrigger
                  ref={permissionAccountRef}
                  className="min-h-11 w-full min-w-0"
                  aria-labelledby={`${headingId}-permission-account-label`}
                >
                  <SelectValue className="min-w-0 flex-1 text-left">
                    <span className="block truncate">
                      {selectedPermissionAccount?.label ?? "Choose a Gmail account"}
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                  {connectedAccounts.map((account) => (
                    <SelectItem key={account.id} value={account.id}>
                      <span className="block max-w-[min(22rem,calc(100vw-5rem))] truncate">
                        {account.label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : selectedPermissionAccount ? (
            <p className="mt-4 break-words text-sm font-medium">
              {selectedPermissionAccount.label}
            </p>
          ) : null}

          {selectedPermissionAccount ? (
            <div className="mt-3 rounded-md border bg-muted/35 px-3 py-2 text-xs leading-5 text-muted-foreground">
              <p>Connection health: {accountHealthLabel(selectedPermissionAccount.health)}.</p>
              <p>
                Gmail draft permission:{" "}
                {selectedPermissionAccount.draftGranted ? "Granted" : "Not granted"}.
              </p>
              {selectedPermissionAccount.health === "degraded" ||
              (selectedPermissionAccount.state !== null && !permissionNeedsReconnect) ? (
                <p>This account needs attention in Settings before draft creation can continue.</p>
              ) : null}
            </div>
          ) : (
            <p className="mt-3 text-xs leading-5 text-muted-foreground" role="status">
              Choose the exact Gmail account that should own future drafts.
            </p>
          )}

          {permissionError ? <InlineError className="mt-3">{permissionError}</InlineError> : null}

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            {permissionAccountReady && selectedPermissionAccount ? (
              <Button
                ref={permissionActionRef}
                type="button"
                className="min-h-11 w-full sm:w-auto"
                disabled={permissionPending}
                onClick={() => beginReview(selectedPermissionAccount.id)}
              >
                Continue to review
              </Button>
            ) : selectedPermissionAccount &&
              (permissionNeedsReconnect ||
                (selectedPermissionAccount.health === "healthy" &&
                  selectedPermissionAccount.state === null &&
                  !selectedPermissionAccount.draftGranted)) ? (
              <Button
                ref={permissionActionRef}
                type="button"
                className="min-h-11 w-full sm:w-auto"
                disabled={!permissionCanAuthorize || permissionPending}
                onClick={beginPermissionHandoff}
              >
                {permissionPending
                  ? "Opening Google…"
                  : permissionNeedsReconnect
                    ? "Reconnect this account"
                    : "Enable draft creation"}
              </Button>
            ) : selectedPermissionAccount ? (
              <Button
                ref={permissionActionRef}
                type="button"
                variant="outline"
                className="min-h-11 w-full sm:w-auto"
                onClick={() => window.location.assign("/settings/integrations")}
              >
                Review account in Settings
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className="min-h-11 w-full sm:w-auto"
              disabled={permissionPending}
              onClick={() => {
                resetReview();
                requestAnimationFrame(() => prepareButtonRef.current?.focus());
              }}
            >
              Cancel
            </Button>
          </div>
        </section>
      ) : expanded ? (
        <GmailDraftReview
          accounts={accounts}
          value={value}
          threadAssociation={{
            sourceAccountLabel: retainedThreadAccountLabel,
            available:
              Boolean(retainedThreadAccountLabel) &&
              accounts.some(
                (account) =>
                  account.id === value.accountId && account.email === retainedThreadAccountLabel
              ),
            selected: association.kind === "retained_thread",
            onChange(selected) {
              setAssociation({ kind: selected ? "retained_thread" : "new_message" });
              setDraftStatus("editing");
              setErrorMessage(null);
              idempotencyKeyRef.current = null;
            }
          }}
          status={draftStatus}
          canCreate={canCreate}
          disabled={effectiveReadOnly || !online}
          disabledReason={
            effectiveReadOnly
              ? "Your planner is read-only. Your reviewed fields are preserved."
              : !online
                ? "Reconnect to create this Gmail draft. Your reviewed fields are preserved."
                : undefined
          }
          errorMessage={errorMessage}
          fieldErrors={fieldErrors}
          creationBlockedReason={creationBlockedReason}
          focusRequest={focusRequest}
          returnFocusRef={prepareButtonRef}
          onChange={updateReview}
          onCreate={() => void createDraft()}
          onCancel={resetReview}
          onReconnect={() => window.location.assign("/settings/integrations")}
          onOpenDraft={
            externalUrl
              ? () => window.open(externalUrl, "_blank", "noopener,noreferrer")
              : undefined
          }
        />
      ) : null}
    </section>
  );
}

export type { GmailTaskDraftActionProps };
