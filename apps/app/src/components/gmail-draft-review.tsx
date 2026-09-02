"use client";

import {
  Button,
  Input,
  InlineError,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea
} from "@uredan/ui";
import { ExternalLinkIcon, RefreshCwIcon } from "lucide-react";
import { type KeyboardEvent, type RefObject, useEffect, useId, useMemo, useRef } from "react";

export type GmailDraftReviewAccount = {
  id: string;
  email: string;
};

export type GmailDraftReviewValue = {
  accountId: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
};

export type GmailDraftReviewField = keyof GmailDraftReviewValue;
export type GmailDraftReviewStatus =
  "editing" | "creating" | "acknowledged" | "uncertain" | "revoked" | "error";

export type GmailDraftFocusRequest = {
  id: string;
  target: GmailDraftReviewField | "create" | "reconnect";
};

export type GmailDraftReviewProps = {
  accounts: readonly GmailDraftReviewAccount[];
  value: GmailDraftReviewValue;
  status: GmailDraftReviewStatus;
  canCreate: boolean;
  disabled?: boolean;
  disabledReason?: string;
  errorMessage?: string | null;
  fieldErrors?: Partial<Record<GmailDraftReviewField, string>>;
  creationBlockedReason?: string | null;
  autoFocus?: boolean;
  focusRequest?: GmailDraftFocusRequest | null;
  threadAssociation?: Readonly<{
    sourceAccountLabel: string | null;
    available: boolean;
    selected: boolean;
    onChange: (selected: boolean) => void;
  }>;
  returnFocusRef?: RefObject<HTMLElement | null>;
  onChange: (value: GmailDraftReviewValue) => void;
  onCreate: () => void;
  onCancel: () => void;
  onReconnect?: (account: GmailDraftReviewAccount) => void;
  onOpenDraft?: () => void;
  onCheckDrafts?: () => void;
};

const fieldOrder: readonly GmailDraftReviewField[] = [
  "accountId",
  "to",
  "cc",
  "bcc",
  "subject",
  "body"
];

function GmailDraftOutcome({
  kind,
  accountLabel,
  returnFocusRef,
  onCancel,
  onOpenDraft,
  onCheckDrafts
}: Pick<GmailDraftReviewProps, "returnFocusRef" | "onCancel" | "onOpenDraft" | "onCheckDrafts"> & {
  kind: "acknowledged" | "uncertain";
  accountLabel?: string;
}) {
  const headingId = useId();

  function finish() {
    onCancel();
    requestAnimationFrame(() => returnFocusRef?.current?.focus());
  }

  if (kind === "acknowledged") {
    return (
      <section className="min-w-0 rounded-lg border bg-muted/35 p-4" aria-labelledby={headingId}>
        <div role="status" aria-live="polite" aria-atomic="true">
          <h3 id={headingId} className="text-sm font-semibold">
            Draft created in Gmail
          </h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Gmail now owns editing, sending, and deleting this draft. The Uredan task was not
            changed.
            {accountLabel ? ` The draft belongs to ${accountLabel}.` : ""}
          </p>
        </div>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          {onOpenDraft ? (
            <Button type="button" className="w-full sm:w-auto" onClick={onOpenDraft}>
              <ExternalLinkIcon aria-hidden="true" />
              Open draft
            </Button>
          ) : onCheckDrafts ? (
            <Button type="button" className="w-full sm:w-auto" onClick={onCheckDrafts}>
              <ExternalLinkIcon aria-hidden="true" />
              Open Gmail drafts
            </Button>
          ) : null}
          <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={finish}>
            Done
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className="min-w-0 rounded-lg border bg-muted/35 p-4" aria-labelledby={headingId}>
      <div role="status" aria-live="polite" aria-atomic="true">
        <h3 id={headingId} className="text-sm font-semibold">
          Creation uncertain
        </h3>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          We could not confirm whether Gmail created the draft. Uredan will not retry this creation
          automatically. Check Gmail drafts
          {accountLabel ? ` for ${accountLabel}` : ""} before starting a new one to avoid a
          duplicate.
        </p>
      </div>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        {onCheckDrafts ? (
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={onCheckDrafts}
          >
            <ExternalLinkIcon aria-hidden="true" />
            Check Gmail drafts
          </Button>
        ) : null}
        <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={finish}>
          Done
        </Button>
      </div>
    </section>
  );
}

export function GmailDraftReview({
  accounts,
  value,
  status,
  canCreate,
  disabled = false,
  disabledReason,
  errorMessage,
  fieldErrors = {},
  creationBlockedReason,
  autoFocus = true,
  focusRequest = null,
  threadAssociation,
  returnFocusRef,
  onChange,
  onCreate,
  onCancel,
  onReconnect,
  onOpenDraft,
  onCheckDrafts
}: GmailDraftReviewProps) {
  const domIdPrefix = useId();
  const accountTriggerRef = useRef<HTMLButtonElement>(null);
  const toRef = useRef<HTMLInputElement>(null);
  const ccRef = useRef<HTMLInputElement>(null);
  const bccRef = useRef<HTMLInputElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const reconnectRef = useRef<HTMLButtonElement>(null);
  const autoFocusHandledRef = useRef(false);
  const handledFocusRequestRef = useRef<string | null>(null);
  const selectedAccount = accounts.find((account) => account.id === value.accountId) ?? null;
  const locked = status === "creating";
  const formDisabled = disabled || locked;
  const createDisabled = formDisabled || status === "revoked" || !canCreate;

  const fieldRefs = useMemo(
    () => ({
      accountId: accountTriggerRef,
      to: toRef,
      cc: ccRef,
      bcc: bccRef,
      subject: subjectRef,
      body: bodyRef
    }),
    []
  );

  useEffect(() => {
    if (!autoFocus || autoFocusHandledRef.current) return;
    autoFocusHandledRef.current = true;
    requestAnimationFrame(() => {
      const accountTrigger = accountTriggerRef.current;
      if (accountTrigger && !accountTrigger.disabled) accountTrigger.focus();
      else toRef.current?.focus();
    });
  }, [autoFocus]);

  useEffect(() => {
    if (!focusRequest || handledFocusRequestRef.current === focusRequest.id) return;
    handledFocusRequestRef.current = focusRequest.id;
    requestAnimationFrame(() => {
      const target =
        focusRequest.target === "create"
          ? createRef.current
          : focusRequest.target === "reconnect"
            ? reconnectRef.current
            : fieldRefs[focusRequest.target].current;
      (target ?? accountTriggerRef.current)?.focus();
    });
  }, [fieldRefs, focusRequest]);

  if (status === "acknowledged" || status === "uncertain") {
    return (
      <GmailDraftOutcome
        kind={status}
        accountLabel={selectedAccount?.email}
        returnFocusRef={returnFocusRef}
        onCancel={onCancel}
        onOpenDraft={onOpenDraft}
        onCheckDrafts={onCheckDrafts}
      />
    );
  }

  function update<Key extends GmailDraftReviewField>(field: Key, next: GmailDraftReviewValue[Key]) {
    onChange({ ...value, [field]: next });
  }

  function cancel() {
    if (locked) return;
    onCancel();
    requestAnimationFrame(() => returnFocusRef?.current?.focus());
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || locked) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }

  function fieldDescription(field: GmailDraftReviewField, helpId?: string): string | undefined {
    const errorId = fieldErrors[field] ? `${domIdPrefix}-${field}-error` : null;
    return [helpId, errorId].filter(Boolean).join(" ") || undefined;
  }

  const accountError = fieldErrors.accountId;

  return (
    <section
      className="rounded-lg border bg-background/65 p-4"
      aria-labelledby={`${domIdPrefix}-heading`}
      onKeyDown={handleKeyDown}
    >
      <h3 id={`${domIdPrefix}-heading`} className="text-sm font-semibold">
        Review Gmail draft
      </h3>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        Review every field before Uredan creates one Gmail-owned draft. Nothing is sent.
      </p>

      {disabled ? (
        <p className="mt-3 rounded-md border bg-muted/55 px-3 py-2 text-sm leading-5">
          {disabledReason ??
            "Gmail draft actions are unavailable right now. Your reviewed fields are preserved."}
        </p>
      ) : null}

      {status === "revoked" ? (
        <div className="mt-3">
          <InlineError className="break-words">
            Draft permission for {selectedAccount?.email ?? "this Gmail account"} was revoked. Your
            reviewed fields are preserved. The separate current-message capture gate is unchanged.
          </InlineError>
          {selectedAccount && onReconnect ? (
            <Button
              ref={reconnectRef}
              type="button"
              variant="outline"
              className="mt-3 w-full sm:w-auto"
              disabled={disabled}
              onClick={() => onReconnect(selectedAccount)}
            >
              <RefreshCwIcon aria-hidden="true" />
              Restore draft permission
            </Button>
          ) : null}
        </div>
      ) : null}

      {status === "error" ? (
        <InlineError className="mt-3">
          {errorMessage ??
            "Gmail could not create this draft. Your reviewed fields were preserved."}
        </InlineError>
      ) : null}

      <form
        className="mt-4 grid min-w-0 gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!createDisabled) onCreate();
        }}
      >
        <div className="grid min-w-0 gap-1.5">
          <label
            id={`${domIdPrefix}-account-label`}
            className="text-xs font-medium text-muted-foreground"
          >
            Account
          </label>
          <Select
            value={value.accountId || null}
            disabled={formDisabled || accounts.length === 0}
            onValueChange={(accountId) => accountId && update("accountId", accountId)}
          >
            <SelectTrigger
              ref={accountTriggerRef}
              className="min-h-11 w-full min-w-0"
              aria-labelledby={`${domIdPrefix}-account-label`}
              aria-describedby={fieldDescription("accountId")}
              aria-invalid={Boolean(accountError) || undefined}
            >
              <SelectValue className="min-w-0 flex-1 text-left">
                <span className="block truncate">
                  {selectedAccount?.email ?? "Choose a Gmail account"}
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="start">
              {accounts.map((account) => (
                <SelectItem key={account.id} value={account.id}>
                  <span className="block max-w-[min(22rem,calc(100vw-5rem))] truncate">
                    {account.email}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {accountError ? (
            <p
              id={`${domIdPrefix}-accountId-error`}
              className="text-xs leading-5 text-error-foreground"
            >
              {accountError}
            </p>
          ) : null}
        </div>

        {threadAssociation?.available ? (
          <label className="flex min-h-11 items-start gap-3 rounded-md border bg-muted/35 px-3 py-2.5 text-sm leading-5">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-current"
              checked={threadAssociation.selected}
              disabled={formDisabled}
              onChange={(event) => threadAssociation.onChange(event.target.checked)}
            />
            <span>
              <span className="block font-medium text-foreground">
                Reply in the captured Gmail thread
              </span>
              <span className="block text-xs text-muted-foreground">
                Uredan uses only the retained reply headers. It never copies message history.
              </span>
            </span>
          </label>
        ) : threadAssociation?.sourceAccountLabel && selectedAccount ? (
          <p className="rounded-md border bg-muted/35 px-3 py-2 text-xs leading-5 text-muted-foreground">
            This account will create a new message. The captured Gmail thread is available only
            through {threadAssociation.sourceAccountLabel}.
          </p>
        ) : null}

        <label className="grid min-w-0 gap-1.5 text-xs font-medium text-muted-foreground">
          To
          <Input
            ref={toRef}
            value={value.to}
            className="min-h-11"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            inputMode="email"
            spellCheck={false}
            disabled={formDisabled}
            aria-invalid={Boolean(fieldErrors.to) || undefined}
            aria-describedby={fieldDescription("to", `${domIdPrefix}-recipient-help`)}
            onChange={(event) => update("to", event.target.value)}
          />
          {fieldErrors.to ? (
            <span
              id={`${domIdPrefix}-to-error`}
              className="text-xs leading-5 text-error-foreground"
            >
              {fieldErrors.to}
            </span>
          ) : null}
        </label>

        <p
          id={`${domIdPrefix}-recipient-help`}
          className="-mt-2 text-xs leading-5 text-muted-foreground"
        >
          Enter the exact recipients you want saved in the Gmail draft.
        </p>

        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1.5 text-xs font-medium text-muted-foreground">
            Cc
            <Input
              ref={ccRef}
              value={value.cc}
              className="min-h-11"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              inputMode="email"
              spellCheck={false}
              disabled={formDisabled}
              aria-invalid={Boolean(fieldErrors.cc) || undefined}
              aria-describedby={fieldDescription("cc")}
              onChange={(event) => update("cc", event.target.value)}
            />
            {fieldErrors.cc ? (
              <span
                id={`${domIdPrefix}-cc-error`}
                className="text-xs leading-5 text-error-foreground"
              >
                {fieldErrors.cc}
              </span>
            ) : null}
          </label>

          <label className="grid min-w-0 gap-1.5 text-xs font-medium text-muted-foreground">
            Bcc
            <Input
              ref={bccRef}
              value={value.bcc}
              className="min-h-11"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              inputMode="email"
              spellCheck={false}
              disabled={formDisabled}
              aria-invalid={Boolean(fieldErrors.bcc) || undefined}
              aria-describedby={fieldDescription("bcc")}
              onChange={(event) => update("bcc", event.target.value)}
            />
            {fieldErrors.bcc ? (
              <span
                id={`${domIdPrefix}-bcc-error`}
                className="text-xs leading-5 text-error-foreground"
              >
                {fieldErrors.bcc}
              </span>
            ) : null}
          </label>
        </div>

        <label className="grid min-w-0 gap-1.5 text-xs font-medium text-muted-foreground">
          Subject
          <Input
            ref={subjectRef}
            value={value.subject}
            className="min-h-11"
            disabled={formDisabled}
            aria-invalid={Boolean(fieldErrors.subject) || undefined}
            aria-describedby={fieldDescription("subject")}
            onChange={(event) => update("subject", event.target.value)}
          />
          {fieldErrors.subject ? (
            <span
              id={`${domIdPrefix}-subject-error`}
              className="text-xs leading-5 text-error-foreground"
            >
              {fieldErrors.subject}
            </span>
          ) : null}
        </label>

        <label className="grid min-w-0 gap-1.5 text-xs font-medium text-muted-foreground">
          Body
          <Textarea
            ref={bodyRef}
            value={value.body}
            className="min-h-36"
            disabled={formDisabled}
            aria-invalid={Boolean(fieldErrors.body) || undefined}
            aria-describedby={fieldDescription("body")}
            onChange={(event) => update("body", event.target.value)}
          />
          {fieldErrors.body ? (
            <span
              id={`${domIdPrefix}-body-error`}
              className="text-xs leading-5 text-error-foreground"
            >
              {fieldErrors.body}
            </span>
          ) : null}
        </label>

        <p className="rounded-md border bg-muted/35 px-3 py-2 text-xs leading-5 text-muted-foreground">
          Create Gmail draft saves these exact reviewed fields to the selected account. Gmail can
          then edit, send, or delete the draft. Uredan will not send it or change this task.
        </p>

        {!canCreate ? (
          <p className="text-xs leading-5 text-muted-foreground" role="status">
            {creationBlockedReason ?? "This reviewed draft is not ready to create yet."}
          </p>
        ) : null}

        {locked ? (
          <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
            Creating Gmail draft…
          </p>
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            ref={createRef}
            type="submit"
            className="w-full sm:w-auto"
            disabled={createDisabled}
          >
            {locked ? "Creating draft…" : "Create Gmail draft"}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            disabled={locked}
            onClick={cancel}
          >
            Cancel
          </Button>
        </div>
      </form>
    </section>
  );
}

export function firstGmailDraftErrorField(
  fieldErrors: Partial<Record<GmailDraftReviewField, string>>
): GmailDraftReviewField | null {
  return fieldOrder.find((field) => Boolean(fieldErrors[field])) ?? null;
}
