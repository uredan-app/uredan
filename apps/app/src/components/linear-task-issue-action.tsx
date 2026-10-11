"use client";

import {
  Button,
  ExternalIssueReview,
  ExternalIssueResult,
  InlineError,
  TASK_NOTES_MAX_LENGTH,
  type ExternalIssueReviewChoice,
  type ExternalIssueReviewValue
} from "@uredan/ui";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject
} from "react";

import {
  linearSettingsClient,
  LinearSettingsRequestError,
  type LinearClientAccounts,
  type LinearClientCatalog,
  type LinearClientScope
} from "@/lib/linear-integrations-client";
import {
  enableLinearIssuePermission,
  linearIssueReviewInput,
  prepareLinearIssueReviewV2 as prepareLinearIssueReview,
  type LinearIssueReviewV2 as LinearIssueReview
} from "@/lib/linear-issue-review-v2-client";
import { TaskSystemRequestError } from "@/lib/task-system-request";
import {
  linearIssuePublicationClient,
  linearIssuePublishInput,
  LinearIssueRequestNotSentError
} from "@/lib/linear-issue-publication-client";
import { useLinearIssueResult } from "./use-linear-issue-result";

type Props = {
  taskId: string;
  taskVersion: number;
  ownerId: string | null;
  suggestedTitle: string;
  taskNotes: string;
  mode: "mock" | "live";
  online: boolean;
  readOnly: boolean;
  trashed: boolean;
  completed?: boolean;
  hasLinearSource: boolean | null;
  fallbackFocusRef?: RefObject<HTMLButtonElement | null>;
  onLinked?: () => void;
};
const ready = (account: LinearClientAccounts["accounts"][number]) =>
  account.health === "healthy" && account.state === null;
const message = (error: unknown) => {
  if (error instanceof TaskSystemRequestError) {
    if (error.status === 409)
      return "This task or destination changed. Your edits are preserved. Reload access and review again.";
    if (error.status === 403)
      return "This task or account cannot prepare an issue. Check access; your edits are preserved.";
    if (error.status === 404)
      return "This task or account is no longer available. Your edits are preserved.";
    if (error.status === 429) return "Linear needs a short wait. Your edits are preserved.";
  }
  if (error instanceof LinearSettingsRequestError) return error.message;
  return "The issue review could not be prepared. Your edited fields are preserved. Try again.";
};

export function LinearTaskIssueAction(props: Props) {
  if (props.mode !== "live" || !props.ownerId) return null;
  return (
    <ScopedLinearTaskIssueAction
      key={`${props.ownerId}:${props.taskId}`}
      {...props}
      ownerId={props.ownerId}
    />
  );
}

function ScopedLinearTaskIssueAction({
  taskId,
  taskVersion,
  ownerId,
  suggestedTitle,
  taskNotes,
  online,
  readOnly,
  trashed,
  completed = false,
  hasLinearSource,
  fallbackFocusRef,
  onLinked
}: Props & { ownerId: string }) {
  const result = useLinearIssueResult({ ownerId, taskId, online, readOnly, onLinked });
  const [accounts, setAccounts] = useState<LinearClientAccounts | null>(null);
  const [accountLoading, setAccountLoading] = useState(true);
  const [scope, setScope] = useState<LinearClientScope | null>(null);
  const [catalog, setCatalog] = useState<LinearClientCatalog | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [value, setValue] = useState<ExternalIssueReviewValue>({
    connectionId: "",
    teamId: "",
    projectId: null,
    title: suggestedTitle,
    description: ""
  });
  const valueRef = useRef(value);
  const [review, setReview] = useState<LinearIssueReview | null>(null);
  const reviewRef = useRef<LinearIssueReview | null>(null);
  const [choicesLoading, setChoicesLoading] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publicationStarted, setPublicationStarted] = useState(false);
  const publicationInFlight = useRef(false);
  const retainedDraft = useRef(false);
  const restoreOnClose = useRef(true);
  const publicationSucceeded = useRef(false);
  const publicationFocus = useRef<HTMLElement | null>(null);
  const publicationFocusMoved = useRef(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [projectSearch, setProjectSearch] = useState("");
  const [reload, setReload] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const resultRetryFocus = useRef<HTMLButtonElement | null>(null);
  const mounted = useRef(true);
  const permissionHandoff = useRef(false);
  const choiceSequence = useRef(0);
  const prepareSequence = useRef(0);
  const choiceAbort = useRef<AbortController | null>(null);
  const prepareAbort = useRef<AbortController | null>(null);
  const accessAbort = useRef<AbortController | null>(null);
  const accessSequence = useRef(0);
  const expandedRef = useRef(false);
  const wasExpanded = useRef(false);
  const authority = useRef({ taskVersion, online, readOnly, trashed, completed, hasLinearSource });

  useLayoutEffect(() => {
    const previous = resultRetryFocus.current;
    if (!previous || result.loading) return;
    resultRetryFocus.current = null;
    if (result.error) return;
    if (
      document.activeElement === previous ||
      (!previous.isConnected && document.activeElement === document.body)
    ) {
      const target =
        trigger.current && !trigger.current.disabled ? trigger.current : fallbackFocusRef?.current;
      target?.focus();
    }
  }, [result.loading, result.error, fallbackFocusRef]);

  const invalidate = useCallback((showStale = true) => {
    prepareSequence.current++;
    prepareAbort.current?.abort();
    prepareAbort.current = null;
    if (showStale && reviewRef.current) setStale(true);
    reviewRef.current = null;
    setReview(null);
    setPreparing(false);
  }, []);
  function writeValue(next: ExternalIssueReviewValue) {
    valueRef.current = next;
    setValue(next);
  }
  useLayoutEffect(() => {
    // Restore within the commit that removes the focused editor, before the
    // surrounding task dialog restores focus to its container.
    if (wasExpanded.current && !expanded && restoreOnClose.current) {
      const target =
        publicationSucceeded.current && fallbackFocusRef?.current
          ? fallbackFocusRef.current
          : trigger.current && !trigger.current.disabled
            ? trigger.current
            : fallbackFocusRef?.current;
      target?.focus();
    }
    publicationSucceeded.current = false;
    wasExpanded.current = expanded;
  }, [expanded, fallbackFocusRef]);
  useLayoutEffect(() => {
    authority.current = { taskVersion, online, readOnly, trashed, completed, hasLinearSource };
    invalidate();
    choiceSequence.current++;
    choiceAbort.current?.abort();
    accessSequence.current++;
    if (accessAbort.current) {
      accessAbort.current.abort();
      setAccountLoading(false);
    }
    setChoicesLoading(false);
  }, [taskVersion, online, readOnly, trashed, completed, hasLinearSource, invalidate]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      choiceSequence.current++;
      prepareSequence.current++;
      choiceAbort.current?.abort();
      prepareAbort.current?.abort();
      accessSequence.current++;
      accessAbort.current?.abort();
      expandedRef.current = false;
    };
  }, []);
  useEffect(() => {
    const moved = (event: Event) => {
      if (
        !publicationInFlight.current ||
        !expandedRef.current ||
        !(event.target instanceof Element)
      )
        return;
      if (event.target.closest("[data-linear-issue-review]")) return;
      // Disabling the focused Create button can move browser focus to the
      // body/dialog. A deliberate outside interaction cancels focus return.
      if (
        event.type === "focusin" &&
        (event.target === document.body || event.target.matches("[data-task-details-dialog]"))
      )
        return;
      publicationFocusMoved.current = true;
    };
    document.addEventListener("focusin", moved);
    document.addEventListener("pointerdown", moved);
    return () => {
      document.removeEventListener("focusin", moved);
      document.removeEventListener("pointerdown", moved);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: The explicit retry revision starts a fresh bounded account read.
  useEffect(() => {
    if (!online || trashed || hasLinearSource !== false) return;
    const abort = new AbortController();
    let active = true;
    setAccountLoading(true);
    void linearSettingsClient.accounts(abort.signal).then(
      (state) => {
        if (active) {
          setAccounts(state);
          setAccountLoading(false);
        }
      },
      () => {
        if (active) {
          setAccountLoading(false);
          setError("Linear account access could not be loaded. Your edits are preserved.");
        }
      }
    );
    return () => {
      active = false;
      abort.abort();
    };
  }, [online, trashed, hasLinearSource, reload]);
  useEffect(() => {
    if (!review) return;
    const timer = setTimeout(
      () => invalidate(),
      Math.max(0, Math.min(600_000, Date.parse(review.expiresAt) - Date.now()))
    );
    return () => clearTimeout(timer);
  }, [review, invalidate]);

  async function loadChoices(
    accountId: string,
    requestedTeam: string,
    search = "",
    accountState = accounts
  ) {
    if (!expandedRef.current || valueRef.current.connectionId !== accountId) return;
    const sequence = ++choiceSequence.current;
    choiceAbort.current?.abort();
    const abort = new AbortController();
    choiceAbort.current = abort;
    invalidate();
    setChoicesLoading(true);
    setError(null);
    try {
      const account = accountState?.accounts.find(({ id }) => id === accountId);
      if (!account || !ready(account)) throw new LinearSettingsRequestError(403);
      const current = await linearSettingsClient.scope(accountId, abort.signal);
      if (!mounted.current || sequence !== choiceSequence.current) return;
      if (current.workspaceId !== account.workspaceId) throw new LinearSettingsRequestError(409);
      setScope(current);
      if (!current.available || current.paused || current.readOnly)
        throw new LinearSettingsRequestError(403);
      const selected = current.selectedScope.teams;
      const candidate = selected.some(({ teamId }) => teamId === requestedTeam)
        ? requestedTeam
        : !requestedTeam && selected.length === 1
          ? selected[0]!.teamId
          : "";
      const choices = await linearSettingsClient.catalog(
        accountId,
        {
          teamIds: candidate ? [candidate] : [],
          ...(search.trim() ? { projectSearch: search.trim() } : {})
        },
        abort.signal
      );
      if (!mounted.current || sequence !== choiceSequence.current) return;
      if (
        choices.scopeVersion !== current.scopeVersion ||
        choices.grantRevision !== current.grantRevision
      )
        throw new LinearSettingsRequestError(409);
      const next = valueRef.current;
      if (next.connectionId !== accountId || next.teamId !== requestedTeam) return;
      setCatalog((previous) => {
        const keep =
          previous?.accountId === accountId &&
          previous.scopeVersion === choices.scopeVersion &&
          previous.grantRevision === choices.grantRevision
            ? [...previous.projects, ...previous.selectedProjects].find(
                ({ id }) => id === next.projectId
              )
            : null;
        return keep &&
          !choices.projects.some(({ id }) => id === keep.id) &&
          !choices.selectedProjects.some(({ id }) => id === keep.id)
          ? {
              ...choices,
              projects: [...choices.projects.slice(0, 99), keep],
              projectHasMore: choices.projectHasMore || choices.projects.length === 100
            }
          : choices;
      });
      if (!requestedTeam && candidate && choices.selectedTeams.some(({ id }) => id === candidate))
        writeValue({ ...next, teamId: candidate });
    } catch (caught) {
      if (mounted.current && sequence === choiceSequence.current && !abort.signal.aborted) {
        setError(message(caught));
        setStale(true);
        setCatalog(null);
      }
    } finally {
      if (mounted.current && sequence === choiceSequence.current) setChoicesLoading(false);
    }
  }
  async function reloadAccess() {
    const sequence = ++accessSequence.current;
    accessAbort.current?.abort();
    const abort = new AbortController();
    accessAbort.current = abort;
    invalidate();
    setError(null);
    setAccountLoading(true);
    const selected = valueRef.current.connectionId;
    try {
      const state = await linearSettingsClient.accounts(abort.signal);
      if (!mounted.current || sequence !== accessSequence.current || abort.signal.aborted) return;
      setAccounts(state);
      if (
        expandedRef.current &&
        selected === valueRef.current.connectionId &&
        state.issueCreateAvailable &&
        selected
      )
        await loadChoices(selected, valueRef.current.teamId, projectSearch, state);
    } catch (caught) {
      if (mounted.current && sequence === accessSequence.current && !abort.signal.aborted)
        setError(message(caught));
    } finally {
      if (mounted.current && sequence === accessSequence.current) {
        setAccountLoading(false);
        accessAbort.current = null;
      }
    }
  }
  const returnedFromPermission = useEffectEvent(() => void reloadAccess());
  useEffect(() => {
    const returned = () => {
      if (permissionHandoff.current) {
        permissionHandoff.current = false;
        returnedFromPermission();
      }
    };
    window.addEventListener("focus", returned);
    return () => window.removeEventListener("focus", returned);
  }, []);

  const connected = accounts?.accounts.filter(({ state }) => state !== "disconnected") ?? [];
  const account = connected.find(({ id }) => id === value.connectionId);
  const selectedTeam = scope?.selectedScope.teams.find(({ teamId }) => teamId === value.teamId);
  const teams: ExternalIssueReviewChoice[] = (catalog?.selectedTeams ?? [])
    .filter(({ id }) => scope?.selectedScope.teams.some(({ teamId }) => teamId === id))
    .map(({ id, name, key }) => ({ id, label: `${name} (${key})` }));
  if (value.teamId && !teams.some(({ id }) => id === value.teamId))
    teams.push({
      id: value.teamId,
      label: "Selected team unavailable",
      disabled: true
    });
  const projects: ExternalIssueReviewChoice[] = [
    ...new Map(
      [...(catalog?.projects ?? []), ...(catalog?.selectedProjects ?? [])]
        .filter(
          (project) =>
            project.teamIds.includes(value.teamId) &&
            selectedTeam &&
            (selectedTeam.projectIds === null || selectedTeam.projectIds.includes(project.id))
        )
        .map((project) => [project.id, { id: project.id, label: project.name }])
    ).values()
  ];
  if (value.projectId && !projects.some(({ id }) => id === value.projectId))
    projects.push({
      id: value.projectId,
      label: "Selected project unavailable",
      disabled: true
    });
  const disabledReason =
    readOnly || accounts?.readOnly || scope?.readOnly
      ? "Your planner is read-only. Your edited fields are preserved."
      : trashed
        ? "Tasks in Trash cannot prepare an issue. Your edited fields are preserved."
        : completed
          ? "Completed tasks cannot create an issue. Your edited fields are preserved."
          : !online
            ? "Reconnect to prepare this review. Your edited fields are preserved."
            : hasLinearSource === true
              ? "This task is already linked to Linear. Use its existing source action. Your edits are preserved."
              : hasLinearSource === null
                ? "Checking the task's source links. Your edited fields are preserved."
                : result.blocked
                  ? "Checking the task's issue creation result. Your edited fields are preserved."
                  : !accounts?.issueCreateAvailable
                    ? "Linear issue preparation is unavailable. Your edited fields are preserved."
                    : undefined;
  const disabled = Boolean(disabledReason);
  const canPrepare =
    !disabled && Boolean(account && ready(account) && scope?.available && !scope.paused && catalog);

  function begin() {
    if (disabled || accountLoading) return;
    const chosen = retainedDraft.current
      ? valueRef.current.connectionId
      : connected.length === 1
        ? connected[0]!.id
        : "";
    const initial = retainedDraft.current
      ? valueRef.current
      : {
          connectionId: chosen,
          teamId: "",
          projectId: null,
          title: suggestedTitle,
          description: ""
        };
    writeValue(initial);
    invalidate(false);
    setExpanded(true);
    restoreOnClose.current = true;
    setPublicationStarted(false);
    expandedRef.current = true;
    setScope(null);
    setCatalog(null);
    setStale(false);
    setProjectSearch("");
    setError(null);
    if (chosen) void loadChoices(chosen, initial.teamId);
  }
  function change(next: ExternalIssueReviewValue) {
    if (publicationInFlight.current || result.blocked) return;
    const previous = valueRef.current;
    invalidate();
    setError(null);
    writeValue(next);
    if (next.connectionId !== previous.connectionId || next.teamId !== previous.teamId) {
      setCatalog(null);
      if (next.connectionId !== previous.connectionId) setScope(null);
      setProjectSearch("");
      if (next.connectionId) void loadChoices(next.connectionId, next.teamId);
    }
  }
  async function prepare() {
    if (!canPrepare || choicesLoading || preparing || accountLoading || !account) return;
    invalidate(false);
    const sequence = ++prepareSequence.current;
    const abort = new AbortController();
    prepareAbort.current = abort;
    setPreparing(true);
    setError(null);
    try {
      const input = linearIssueReviewInput(taskId, taskVersion, valueRef.current);
      const result = await prepareLinearIssueReview(input, abort.signal);
      if (!mounted.current || sequence !== prepareSequence.current || abort.signal.aborted) return;
      if (
        authority.current.taskVersion !== input.taskVersion ||
        JSON.stringify(
          linearIssueReviewInput(taskId, authority.current.taskVersion, valueRef.current)
        ) !== JSON.stringify(input) ||
        result.destination.workspace.id !== account.workspaceId ||
        Date.parse(result.expiresAt) <= Date.now()
      )
        throw new Error();
      writeValue({
        ...valueRef.current,
        title: result.fields.title,
        description: result.fields.description
      });
      reviewRef.current = result;
      setReview(result);
      setStale(false);
    } catch (caught) {
      if (mounted.current && sequence === prepareSequence.current && !abort.signal.aborted) {
        setError(message(caught));
        setStale(true);
      }
    } finally {
      if (mounted.current && sequence === prepareSequence.current) setPreparing(false);
    }
  }
  async function publish() {
    const prepared = reviewRef.current;
    const current = authority.current;
    if (
      publicationInFlight.current ||
      !prepared ||
      disabled ||
      !canPrepare ||
      preparing ||
      accountLoading ||
      choicesLoading ||
      !current.online ||
      current.readOnly ||
      current.trashed ||
      current.completed ||
      current.hasLinearSource !== false ||
      prepared.creationPermission !== "granted" ||
      Date.parse(prepared.expiresAt) <= Date.now()
    )
      return;
    let input: ReturnType<typeof linearIssuePublishInput>;
    try {
      input = linearIssuePublishInput(prepared, crypto.randomUUID());
      const fields = linearIssueReviewInput(taskId, current.taskVersion, valueRef.current);
      const {
        operationId: _operation,
        reviewHandle: _handle,
        confirmation: _confirmation,
        ...reviewedFields
      } = input;
      if (JSON.stringify(fields) !== JSON.stringify(reviewedFields)) throw new Error();
    } catch {
      invalidate();
      setError(
        "This review changed. Your edits are preserved. Review it again before creating an issue."
      );
      return;
    }
    publicationFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    publicationFocusMoved.current = false;
    if (!result.reserve(input.operationId)) return;
    publicationInFlight.current = true;
    retainedDraft.current = true;
    setPublishing(true);
    setPublicationStarted(true);
    setError(null);
    try {
      const operation = await linearIssuePublicationClient.publish(input);
      result.accept(operation);
      if (!mounted.current) return;
      if (operation.status === "not_created") {
        setPublicationStarted(false);
        invalidate();
        setError(
          "The issue request was not sent. Your edits are preserved. Review again before creating an issue."
        );
      } else if (operation.status === "linked") {
        // Collapse the completed review, returning focus only if the person
        // is still working inside it. Background success never steals focus.
        restoreOnClose.current =
          expandedRef.current &&
          !publicationFocusMoved.current &&
          Boolean(
            publicationFocus.current?.isConnected &&
            publicationFocus.current.closest("[data-linear-issue-review]")
          );
        publicationSucceeded.current = true;
        invalidate(false);
        setExpanded(false);
        expandedRef.current = false;
      }
    } catch (caught) {
      if (
        caught instanceof LinearIssueRequestNotSentError &&
        result.requestNotSent(input.operationId)
      ) {
        if (mounted.current) {
          setPublicationStarted(false);
          invalidate();
          setError(`${message(caught)} The issue request was not sent.`);
        }
      } else result.uncertain(input.operationId);
    } finally {
      publicationInFlight.current = false;
      if (mounted.current) setPublishing(false);
    }
  }
  function cancel() {
    publicationSucceeded.current = false;
    const keepDraft =
      publicationInFlight.current ||
      publicationStarted ||
      result.operation?.status === "checking_creation" ||
      result.operation?.status === "link_pending";
    invalidate(false);
    choiceSequence.current++;
    choiceAbort.current?.abort();
    accessSequence.current++;
    accessAbort.current?.abort();
    accessAbort.current = null;
    setAccountLoading(false);
    setExpanded(false);
    restoreOnClose.current = true;
    expandedRef.current = false;
    retainedDraft.current = keepDraft;
    if (!keepDraft)
      writeValue({ connectionId: "", teamId: "", projectId: null, title: "", description: "" });
    setScope(null);
    setCatalog(null);
    setChoicesLoading(false);
    setError(null);
    setStale(false);
  }
  function includeNotes() {
    const current = valueRef.current;
    const description = `${current.description}${current.description ? "\n\n" : ""}${taskNotes}`;
    if (description.length > TASK_NOTES_MAX_LENGTH) {
      setError(
        "The description is too long to include all notes. Select and paste only the notes you want to export."
      );
      return;
    }
    change({ ...current, description });
  }
  function enablePermission() {
    if (disabled || !account || !ready(account)) return;
    invalidate();
    permissionHandoff.current = true;
    try {
      enableLinearIssuePermission(account.id);
    } catch {
      permissionHandoff.current = false;
      setError("Linear permission could not be opened. Your edited fields are preserved.");
    }
  }
  const receipt = result.operation ? (
    <ExternalIssueResult
      providerName="Linear"
      status={result.operation.status}
      issueIdentifier={result.operation.issue?.issueIdentifier}
      loading={result.loading}
      online={online}
      readOnly={readOnly || Boolean(accounts?.readOnly)}
      error={result.error}
      onRefresh={result.refresh}
      onRecover={result.recover}
    />
  ) : null;
  if (
    !expanded &&
    (!accounts?.enabled ||
      !accounts.available ||
      !accounts.issueCreateAvailable ||
      hasLinearSource !== false ||
      trashed ||
      completed)
  )
    return receipt ? (
      <section className="space-y-3 border-t border-border pt-4" aria-label="Linear issue creation">
        {receipt}
      </section>
    ) : null;
  const settings = () => window.open("/settings/integrations", "_blank", "noopener,noreferrer");
  return (
    <section className="space-y-3 border-t border-border pt-4" aria-label="Linear issue creation">
      {receipt}
      {!receipt && result.error ? (
        <div className="space-y-2">
          <InlineError>{result.error}</InlineError>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={!online || result.loading}
            focusableWhenDisabled
            onClick={(event) => {
              resultRetryFocus.current = event.currentTarget;
              result.refresh();
            }}
          >
            Refresh status
          </Button>
        </div>
      ) : null}
      <Button
        ref={trigger}
        type="button"
        variant="outline"
        className={expanded ? "hidden" : "min-h-11 w-full sm:w-auto"}
        disabled={disabled || accountLoading || connected.length === 0}
        onClick={begin}
      >
        Prepare Linear issue
      </Button>
      {!expanded && connected.length === 0 ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Connect a Linear account and select resources in Settings.
          </p>
          <Button type="button" variant="outline" onClick={settings}>
            Review account in Settings
          </Button>
        </div>
      ) : null}
      {!expanded && disabledReason ? (
        <p className="text-xs text-muted-foreground">{disabledReason}</p>
      ) : null}
      {!expanded && error ? (
        <div className="space-y-2">
          <InlineError>{error}</InlineError>
          <Button
            type="button"
            variant="outline"
            disabled={accountLoading || !online}
            onClick={() => setReload((current) => current + 1)}
          >
            Reload account access
          </Button>
        </div>
      ) : null}
      {expanded ? (
        <div data-linear-issue-review>
          <ExternalIssueReview
            providerName="Linear"
            accounts={connected.map(({ id, label, workspaceName }) => ({
              id,
              label: `${label} · ${workspaceName}`
            }))}
            teams={teams}
            projects={projects}
            value={value}
            workspaceName={account?.workspaceName}
            allowNoProject={selectedTeam?.includeUnprojected ?? true}
            review={
              review
                ? {
                    accountLabel: review.accountLabel,
                    workspaceName: review.destination.workspace.name,
                    teamName: `${review.destination.team.name} (${review.destination.team.key})`,
                    projectName: review.project?.name ?? null,
                    title: review.fields.title,
                    exportedDescription: review.exportedDescription,
                    taskBacklink: review.taskBacklink,
                    defaultStatus: review.destination.effectiveDefaultCandidate.name,
                    defaultVerified: review.destination.liveVerified
                  }
                : null
            }
            status={
              publishing
                ? "publishing"
                : choicesLoading || accountLoading || preparing
                  ? "loading"
                  : error
                    ? "error"
                    : review
                      ? "prepared"
                      : stale
                        ? "stale"
                        : "editing"
            }
            loadingMessage={preparing ? "Preparing issue review…" : "Loading destination choices…"}
            canPrepare={canPrepare && !accountLoading}
            canCreate={canPrepare && Boolean(review?.creationPermission === "granted")}
            defaultStatusPolicy="configured"
            publicationStarted={publicationStarted}
            disabled={disabled}
            disabledReason={disabledReason}
            errorMessage={error}
            creationBlockedReason={
              result.blocked ? "Check this creation before creating another issue." : undefined
            }
            permissionRequired={Boolean(
              account &&
              ready(account) &&
              (review ? review.creationPermission === "required" : !account.issueCreateGranted)
            )}
            canIncludeNotes={Boolean(taskNotes.trim())}
            onIncludeNotes={includeNotes}
            projectSearch={projectSearch}
            projectHasMore={catalog?.projectHasMore}
            onProjectSearchChange={setProjectSearch}
            onSearchProjects={() =>
              void loadChoices(value.connectionId, value.teamId, projectSearch)
            }
            returnFocusRef={trigger}
            onChange={change}
            onPrepare={() => void prepare()}
            onCreate={() => void publish()}
            onCancel={cancel}
            onEnablePermission={enablePermission}
            onReloadAccess={() => void reloadAccess()}
            onSettings={settings}
          />
        </div>
      ) : null}
    </section>
  );
}
