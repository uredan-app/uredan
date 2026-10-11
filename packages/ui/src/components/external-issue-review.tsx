"use client";

import { useEffect, useId, useRef, type KeyboardEvent, type RefObject } from "react";

import { TASK_NOTES_MAX_LENGTH, TASK_TITLE_MAX_LENGTH } from "../lib/task-content-limits";
import { Button } from "./button";
import { Input } from "./input";
import { InlineError } from "./inline-error";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";
import { Textarea } from "./textarea";

export type ExternalIssueReviewValue = {
  connectionId: string;
  teamId: string;
  projectId: string | null;
  title: string;
  description: string;
};
export type ExternalIssueReviewChoice = { id: string; label: string; disabled?: boolean };
export type ExternalIssueReviewSnapshot = {
  accountLabel: string;
  workspaceName: string;
  teamName: string;
  projectName: string | null;
  title: string;
  exportedDescription: string;
  taskBacklink: string;
  defaultStatus: string;
  defaultVerified: boolean;
};
export type ExternalIssueReviewProps = {
  providerName: string;
  accounts: readonly ExternalIssueReviewChoice[];
  teams: readonly ExternalIssueReviewChoice[];
  projects: readonly ExternalIssueReviewChoice[];
  value: ExternalIssueReviewValue;
  review: ExternalIssueReviewSnapshot | null;
  status: "editing" | "loading" | "prepared" | "publishing" | "stale" | "error";
  canPrepare: boolean;
  canCreate?: boolean;
  /** Explicit configured-default presentation; it grants no publication authority. */
  defaultStatusPolicy?: "verified" | "configured";
  publicationStarted?: boolean;
  allowNoProject?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  errorMessage?: string | null;
  creationBlockedReason?: string;
  loadingMessage?: string;
  workspaceName?: string;
  permissionRequired?: boolean;
  projectSearch?: string;
  projectHasMore?: boolean;
  canIncludeNotes?: boolean;
  autoFocus?: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
  onChange: (value: ExternalIssueReviewValue) => void;
  onPrepare: () => void;
  onCancel: () => void;
  onCreate?: () => void;
  onIncludeNotes?: () => void;
  onEnablePermission?: () => void;
  onReloadAccess?: () => void;
  onProjectSearchChange?: (value: string) => void;
  onSearchProjects?: () => void;
  onSettings?: () => void;
};

function ReviewChoice({
  label,
  value,
  choices,
  disabled,
  triggerRef,
  onChange
}: {
  label: string;
  value: string;
  choices: readonly ExternalIssueReviewChoice[];
  disabled: boolean;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-2">
      <label id={id} className="block text-sm font-medium">
        {label}
      </label>
      <Select value={value || null} onValueChange={(next) => next !== null && onChange(next)}>
        <SelectTrigger
          ref={triggerRef}
          aria-labelledby={id}
          className="min-h-11 w-full min-w-0"
          disabled={disabled || choices.length === 0}
        >
          <SelectValue>
            {choices.find((choice) => choice.id === value)?.label ??
              `Choose ${label.toLowerCase()}`}
          </SelectValue>
        </SelectTrigger>
        <SelectContent listLabel={label}>
          {choices.map((choice) => (
            <SelectItem key={choice.id} value={choice.id} disabled={choice.disabled}>
              {choice.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Presentation only. The application owns review validity and publication authority. */
export function ExternalIssueReview({
  providerName,
  accounts,
  teams,
  projects,
  value,
  review,
  status,
  canPrepare,
  canCreate = false,
  defaultStatusPolicy = "verified",
  publicationStarted = false,
  allowNoProject = true,
  disabled = false,
  disabledReason,
  errorMessage,
  creationBlockedReason,
  loadingMessage = "Preparing issue review…",
  workspaceName,
  permissionRequired = false,
  projectSearch = "",
  projectHasMore = false,
  canIncludeNotes = false,
  autoFocus = true,
  returnFocusRef,
  onChange,
  onPrepare,
  onCancel,
  onCreate,
  onIncludeNotes,
  onEnablePermission,
  onReloadAccess,
  onProjectSearchChange,
  onSearchProjects,
  onSettings
}: ExternalIssueReviewProps) {
  const id = useId();
  const accountRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const initialConnection = useRef(value.connectionId);
  const publishing = status === "publishing";
  const busy = status === "loading" || publishing;
  const fieldsDisabled = disabled || publishing;
  useEffect(() => {
    if (!autoFocus) return;
    if (!accountRef.current?.disabled && !initialConnection.current) accountRef.current?.focus();
    else titleRef.current?.focus();
    // Focus only when the review opens; subsequent data reads preserve focus.
  }, [autoFocus]);
  function cancel() {
    onCancel();
    requestAnimationFrame(() => returnFocusRef?.current?.focus());
  }
  function keyDown(event: KeyboardEvent<HTMLElement>) {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.currentTarget.querySelector('[role="combobox"][aria-expanded="true"]') ||
      (event.target instanceof Element && event.target.closest('[data-slot="select-content"]'))
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }
  const selectedAccount = accounts.find(({ id }) => id === value.connectionId);
  const selectedTeam = teams.find(({ id }) => id === value.teamId);
  const selectedProject =
    value.projectId === null ||
    projects.some(({ id, disabled: unavailable }) => id === value.projectId && !unavailable);
  const destinationValid = Boolean(
    selectedAccount &&
    !selectedAccount.disabled &&
    selectedTeam &&
    !selectedTeam.disabled &&
    selectedProject &&
    (value.projectId !== null || allowNoProject)
  );
  const createEnabled =
    !disabled &&
    status === "prepared" &&
    destinationValid &&
    !permissionRequired &&
    Boolean(
      review &&
      (review.defaultVerified || defaultStatusPolicy === "configured") &&
      canCreate &&
      onCreate
    );
  return (
    <section
      className="min-w-0 space-y-4 rounded-lg border bg-background/65 p-4"
      aria-labelledby={`${id}-heading`}
      onKeyDown={keyDown}
    >
      <div>
        <h3 id={`${id}-heading`} className="text-sm font-semibold">
          Review {providerName} issue
        </h3>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          {publicationStarted || publishing
            ? "The creation request is being checked. Closing this review keeps its result with the task."
            : "Review the destination and complete export. Preparing or cancelling this review creates no issue."}
        </p>
      </div>
      {disabledReason ? (
        <p role="status" className="text-sm leading-6 text-muted-foreground">
          {disabledReason}
        </p>
      ) : null}
      <ReviewChoice
        label="Account"
        value={value.connectionId}
        choices={accounts}
        disabled={disabled || busy}
        triggerRef={accountRef}
        onChange={(connectionId) =>
          onChange({ ...value, connectionId, teamId: "", projectId: null })
        }
      />
      {workspaceName ? (
        <p className="break-words text-xs text-muted-foreground">Workspace: {workspaceName}</p>
      ) : null}
      <ReviewChoice
        label="Team"
        value={value.teamId}
        choices={teams}
        disabled={disabled || busy || !value.connectionId}
        onChange={(teamId) => onChange({ ...value, teamId, projectId: null })}
      />
      <ReviewChoice
        label={allowNoProject ? "Project (optional)" : "Project"}
        value={value.projectId ?? "none"}
        choices={[...(allowNoProject ? [{ id: "none", label: "No project" }] : []), ...projects]}
        disabled={disabled || busy || !value.teamId}
        onChange={(projectId) =>
          onChange({ ...value, projectId: projectId === "none" ? null : projectId })
        }
      />
      {!allowNoProject ? (
        <p className="text-xs leading-5 text-muted-foreground">
          This selected team requires a permitted project.
        </p>
      ) : null}
      {onProjectSearchChange && onSearchProjects && value.teamId ? (
        <div className="space-y-2">
          <label htmlFor={`${id}-project-search`} className="block text-sm font-medium">
            Find a project
          </label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={`${id}-project-search`}
              value={projectSearch}
              maxLength={100}
              className="min-h-11 min-w-0 flex-1"
              disabled={disabled || busy}
              onChange={(event) => onProjectSearchChange(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (!disabled && !busy) onSearchProjects();
                }
              }}
            />
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={disabled || busy}
              onClick={onSearchProjects}
            >
              Search projects
            </Button>
          </div>
          {projectHasMore ? (
            <p className="text-xs leading-5 text-muted-foreground">
              More projects are available. Search to narrow the choices.
            </p>
          ) : null}
        </div>
      ) : null}
      {!busy && (!accounts.length || !teams.length || (!allowNoProject && !projects.length)) ? (
        <div className="space-y-2 text-sm leading-6 text-muted-foreground">
          <p>No available destination. Check the selected resources and access for this account.</p>
          {onSettings ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={onSettings}>
              Review account in Settings
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="space-y-2">
        <label htmlFor={`${id}-title`} className="block text-sm font-medium">
          Issue title
        </label>
        <Input
          ref={titleRef}
          id={`${id}-title`}
          value={value.title}
          aria-required="true"
          maxLength={TASK_TITLE_MAX_LENGTH}
          disabled={fieldsDisabled}
          className="min-h-11"
          onChange={(event) => onChange({ ...value, title: event.currentTarget.value })}
        />
      </div>
      <div className="space-y-2">
        <label htmlFor={`${id}-description`} className="block text-sm font-medium">
          Issue description
        </label>
        <Textarea
          id={`${id}-description`}
          value={value.description}
          maxLength={TASK_NOTES_MAX_LENGTH}
          disabled={fieldsDisabled}
          rows={5}
          aria-describedby={`${id}-description-help`}
          onChange={(event) => onChange({ ...value, description: event.currentTarget.value })}
        />
        <p id={`${id}-description-help`} className="text-xs leading-5 text-muted-foreground">
          Your task notes stay private unless you include them here. You can edit exactly what will
          be exported.
        </p>
        {canIncludeNotes && onIncludeNotes ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={fieldsDisabled}
            onClick={onIncludeNotes}
          >
            Include task notes
          </Button>
        ) : null}
      </div>
      {permissionRequired ? (
        <div className="space-y-2">
          <p className="text-sm leading-6 text-muted-foreground">
            Issue creation permission is required for this account. Your edited fields are
            preserved.
          </p>
          {onEnablePermission ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={disabled || busy}
              onClick={onEnablePermission}
            >
              Enable issue creation
            </Button>
          ) : null}
        </div>
      ) : null}
      {onReloadAccess ? (
        <Button
          type="button"
          variant="ghost"
          className="min-h-11"
          disabled={disabled || busy}
          onClick={onReloadAccess}
        >
          Reload account access
        </Button>
      ) : null}
      {status === "loading" ? (
        <p role="status" className="text-sm text-muted-foreground">
          {loadingMessage}
        </p>
      ) : null}
      {publishing ? (
        <p role="status" className="text-sm text-muted-foreground">
          Sending the reviewed issue request…
        </p>
      ) : null}
      {status === "stale" ? (
        <p role="status" className="text-sm leading-6 text-muted-foreground">
          This review changed or expired. Your edits are preserved. Review it again before creating
          an issue.
        </p>
      ) : null}
      {errorMessage ? <InlineError className="break-words">{errorMessage}</InlineError> : null}
      {review ? (
        <div
          className="space-y-3 rounded-md border bg-muted/35 p-3"
          aria-label="Complete issue export"
        >
          <h4 className="text-sm font-semibold">Complete issue export</h4>
          <dl className="space-y-1 break-words text-sm">
            <div>
              <dt className="inline font-medium">Account: </dt>
              <dd className="inline">{review.accountLabel}</dd>
            </div>
            <div>
              <dt className="inline font-medium">Workspace: </dt>
              <dd className="inline">{review.workspaceName}</dd>
            </div>
            <div>
              <dt className="inline font-medium">Team: </dt>
              <dd className="inline">{review.teamName}</dd>
            </div>
            <div>
              <dt className="inline font-medium">Project: </dt>
              <dd className="inline">{review.projectName ?? "No project"}</dd>
            </div>
            <div>
              <dt className="inline font-medium">Status: </dt>
              <dd className="inline">
                {review.defaultStatus}
                {defaultStatusPolicy === "configured"
                  ? ` (${providerName} default)`
                  : review.defaultVerified
                    ? ""
                    : " (not yet verified)"}
              </dd>
            </div>
          </dl>
          {defaultStatusPolicy === "configured" ? (
            <p className="text-xs leading-5 text-muted-foreground">
              {providerName} chooses this status from the team's current configuration.
            </p>
          ) : null}
          <p className="break-words text-sm font-medium">{review.title}</p>
          <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-6 [overflow-wrap:anywhere]">
            {review.exportedDescription}
          </pre>
          <a
            className="inline-block text-sm underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
            href={review.taskBacklink}
          >
            Open task in Uredan
          </a>
        </div>
      ) : null}
      <p className="text-sm leading-6 text-muted-foreground">
        Confirming creates one real issue visible to people with access in {providerName} and may
        cause notifications.
      </p>
      {creationBlockedReason ? (
        <p id={`${id}-creation-blocked`} className="text-xs leading-5 text-muted-foreground">
          {creationBlockedReason}
        </p>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full sm:w-auto"
          disabled={disabled || busy || !canPrepare || !destinationValid || !value.title.trim()}
          onClick={onPrepare}
        >
          {publishing ? "Review issue" : busy ? "Preparing review…" : "Review issue"}
        </Button>
        <Button
          type="button"
          className="min-h-11 w-full sm:w-auto"
          disabled={!createEnabled}
          aria-describedby={creationBlockedReason ? `${id}-creation-blocked` : undefined}
          onClick={() => createEnabled && onCreate?.()}
        >
          {publishing ? `Sending ${providerName} issue…` : `Create ${providerName} issue`}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full sm:w-auto"
          onClick={cancel}
        >
          {publicationStarted || publishing ? "Close review" : "Cancel"}
        </Button>
      </div>
    </section>
  );
}
