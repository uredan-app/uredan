"use client";

import {
  createTaskIntegrationSourceDetachV2Intent,
  detachTaskIntegrationSourceV3,
  type TaskIntegrationSourceDetachV2Intent,
  type TaskIntegrationSourceDetachV2Result
} from "@/lib/task-integration-source-detach-client";
import {
  loadTaskIntegrationSourcesV2,
  loadTaskIntegrationSourcesV3,
  type AzureDevOpsTaskIntegrationSource,
  type LinearTaskIntegrationSource
} from "@/lib/task-integration-sources-client";
import { taskSourceUnlinks } from "@/lib/task-source-unlink-runtime";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineError,
  TaskSourceIndicator,
  buttonVariants,
  taskSourceFromAzureDevOps,
  taskSourceFromLinear,
  type TaskSourceDisplay
} from "@uredan/ui";
import { Link2OffIcon } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject
} from "react";

type Props = {
  taskId: string;
  taskTitle: string;
  ownerId: string | null;
  mode: "mock" | "live";
  online: boolean;
  readOnly: boolean;
  completionFocusTarget?: RefObject<HTMLButtonElement | null>;
  onEligibilityChange?: (hasLinearSource: boolean | null) => void;
  refreshRevision?: number;
  dispatchUnlink?: (
    intent: TaskIntegrationSourceDetachV2Intent
  ) => Promise<TaskIntegrationSourceDetachV2Result>;
};
type PresentedSource = Readonly<{ linkId: string; linkVersion: number; title: string }>;
type Dispatch = (
  intent: TaskIntegrationSourceDetachV2Intent
) => Promise<TaskIntegrationSourceDetachV2Result>;
/** Provider presentation and transport for one retained source kind. */
type SourceProvider<S extends PresentedSource> = Readonly<{
  kind: "linear" | "azure_devops";
  label: string;
  load: (
    taskId: string,
    options: { signal: AbortSignal }
  ) => Promise<{ sources: readonly ({ linkId: string } & ({ kind: string } | S))[] }>;
  select: (sources: readonly unknown[]) => S[];
  display: (source: S) => TaskSourceDisplay;
  reviewLine: (source: S) => string;
  dispatch?: Dispatch;
  /** Hide loading and failure chrome unless this provider has a source to show. */
  quietUntilFound: boolean;
}>;
const linearProvider: SourceProvider<LinearTaskIntegrationSource> = {
  kind: "linear",
  label: "Linear",
  load: loadTaskIntegrationSourcesV2,
  select: (sources) =>
    (sources as { kind: string }[]).filter(
      (source): source is LinearTaskIntegrationSource => source.kind === "linear"
    ),
  display: taskSourceFromLinear,
  reviewLine: (source) => `${source.identifier ? `${source.identifier} · ` : ""}${source.title}`,
  quietUntilFound: false
};
const azureDevOpsProvider: SourceProvider<AzureDevOpsTaskIntegrationSource> = {
  kind: "azure_devops",
  label: "Azure DevOps",
  load: loadTaskIntegrationSourcesV3,
  select: (sources) =>
    (sources as { kind: string }[]).filter(
      (source): source is AzureDevOpsTaskIntegrationSource => source.kind === "azure_devops"
    ),
  display: taskSourceFromAzureDevOps,
  reviewLine: (source) =>
    `${source.itemKind === "pull_request" ? "PR" : source.typeLabel} #${source.number} · ${source.title}`,
  dispatch: detachTaskIntegrationSourceV3,
  quietUntilFound: true
};
type ReadState<S> = {
  sources: S[] | null;
  activeLinkIds: readonly string[];
  loading: boolean;
  error: boolean;
  epoch: number;
  revision: number;
};
const emptyOperations = Object.freeze([]);
const sameId = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/** Retained reads/local unlink remain available independently of Linear capture rollout. */
export function LinearTaskSources({ ownerId, mode, ...props }: Props) {
  if (mode !== "live" || !ownerId) return null;
  return (
    <ScopedTaskSources
      key={`${ownerId}:${props.taskId}`}
      ownerId={ownerId}
      provider={linearProvider}
      {...props}
    />
  );
}

/** Retained Azure DevOps provenance and local unlink, independent of capture rollout. */
export function AzureDevOpsTaskSources({
  ownerId,
  mode,
  ...props
}: Omit<Props, "onEligibilityChange">) {
  if (mode !== "live" || !ownerId) return null;
  return (
    <ScopedTaskSources
      key={`${ownerId}:${props.taskId}`}
      ownerId={ownerId}
      provider={azureDevOpsProvider}
      {...props}
    />
  );
}

function ScopedTaskSources<S extends PresentedSource>({
  provider,
  taskId,
  taskTitle,
  ownerId,
  online,
  readOnly,
  completionFocusTarget,
  onEligibilityChange,
  refreshRevision = 0,
  dispatchUnlink
}: Omit<Props, "ownerId" | "mode"> & { ownerId: string; provider: SourceProvider<S> }) {
  const [state, setState] = useState<ReadState<S>>({
    sources: null,
    activeLinkIds: [],
    loading: true,
    error: false,
    epoch: -1,
    revision: -1
  });
  const [internalRevision, setRevision] = useState(0);
  const revision = internalRevision + refreshRevision;
  const [connection, setConnection] = useState({ online, epoch: 0 });
  // Invalidate a previous online check during render, before a stale href/action
  // can paint on reconnect. The next effect still owns the bounded source read.
  if (connection.online !== online) setConnection({ online, epoch: connection.epoch + 1 });
  const [review, setReview] = useState<S | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const keepLinkedRef = useRef<HTMLButtonElement>(null);
  const confirmedFocusRef = useRef(false);
  const sectionRef = useRef<HTMLElement>(null);
  const [undoFocusLink, setUndoFocusLink] = useState<string | null>(null);
  const rejectedReadsRef = useRef(new Set<string>());

  const subscribe = useCallback(
    (listener: () => void) =>
      taskSourceUnlinks.subscribe(ownerId, taskId, (event, linkId) => {
        listener();
        if (
          event === "confirmed" &&
          taskSourceUnlinks.getSnapshot(ownerId, taskId).some(({ phase }) => phase === "confirmed")
        )
          setRevision((current) => current + 1);
        if (event === "undone") setUndoFocusLink(linkId);
      }),
    [ownerId, taskId]
  );
  const getSnapshot = useCallback(
    () => taskSourceUnlinks.getSnapshot(ownerId, taskId),
    [ownerId, taskId]
  );
  const operations = useSyncExternalStore(subscribe, getSnapshot, () => emptyOperations);
  const checked =
    online &&
    !state.loading &&
    !state.error &&
    state.epoch === connection.epoch &&
    state.revision === revision;

  useEffect(() => {
    onEligibilityChange?.(checked ? Boolean(state.sources?.length) : null);
  }, [onEligibilityChange, checked, state.sources?.length]);

  useLayoutEffect(() => {
    if (!undoFocusLink) return;
    const button = [
      ...(sectionRef.current?.querySelectorAll<HTMLButtonElement>("[data-task-source-unlink]") ??
        [])
    ].find((candidate) => sameId(candidate.dataset.taskSourceUnlink ?? "", undoFocusLink));
    if (button?.isConnected && button.getClientRects().length && !button.disabled) {
      button.focus();
      // The existing toaster can synchronously return its previous focus on
      // blur. Finish the explicit Undo return after that handler has run.
      if (document.activeElement !== button) button.focus();
    }
    setUndoFocusLink(null);
  }, [undoFocusLink]);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    let active = true;
    setState((current) => ({ ...current, loading: true, error: false }));
    void provider.load(taskId, { signal: controller.signal }).then(
      (result) => {
        if (!active) return;
        setState({
          sources: provider.select(result.sources),
          activeLinkIds: result.sources.map(({ linkId }) => linkId),
          loading: false,
          error: false,
          epoch: connection.epoch,
          revision
        });
      },
      () => {
        if (!active) return;
        setState((current) => ({
          ...current,
          loading: false,
          error: true,
          epoch: connection.epoch,
          revision
        }));
      }
    );
    return () => {
      active = false;
      controller.abort();
    };
  }, [provider, taskId, online, revision, connection.epoch]);

  // Install the validated projection before clearing its optimistic overlay.
  // Include every v2 link UUID even when this reader only presents Linear.
  useEffect(() => {
    if (checked) taskSourceUnlinks.acknowledgeRead(ownerId, taskId, state.activeLinkIds);
  }, [checked, ownerId, taskId, state.activeLinkIds]);
  useEffect(() => {
    let reload = false;
    for (const operation of operations) {
      if (
        operation.phase !== "rejected" ||
        rejectedReadsRef.current.has(operation.intent.idempotencyKey)
      )
        continue;
      rejectedReadsRef.current.add(operation.intent.idempotencyKey);
      reload = true;
    }
    if (reload) setRevision((current) => current + 1);
  }, [operations]);

  const disabledReason = !online
    ? `Open ${provider.label} when you are back online.`
    : !checked && !state.error
      ? "Checking the source link…"
      : state.error
        ? "The source link could not be checked."
        : undefined;
  const sourceOperation = (linkId: string) =>
    operations.find(({ intent }) => sameId(intent.linkId, linkId));
  const visibleSources = state.sources?.filter((source) => {
    const phase = sourceOperation(source.linkId)?.phase;
    return phase !== "queued" && phase !== "committing" && phase !== "confirmed";
  });
  const currentReview =
    review && state.sources?.find(({ linkId }) => sameId(linkId, review.linkId));
  const reviewCurrent = Boolean(
    checked &&
    currentReview &&
    currentReview.linkVersion === review?.linkVersion &&
    (!sourceOperation(currentReview.linkId) ||
      sourceOperation(currentReview.linkId)?.phase === "rejected")
  );
  const inFlight = operations.some(({ phase }) => phase === "unknown" || phase === "committing");
  const showSection = provider.quietUntilFound
    ? Boolean(visibleSources?.length) || inFlight
    : Boolean(visibleSources?.length) ||
      state.sources === null ||
      (online && (!checked || state.error)) ||
      inFlight;
  const showReadChrome = !provider.quietUntilFound || Boolean(state.sources?.length);

  function confirmUnlink() {
    if (!review || !reviewCurrent || !online || readOnly) return;
    try {
      const result = taskSourceUnlinks.start(
        ownerId,
        createTaskIntegrationSourceDetachV2Intent({
          taskId,
          linkId: review.linkId,
          expectedLinkVersion: review.linkVersion,
          idempotencyKey: crypto.randomUUID()
        }),
        dispatchUnlink ?? provider.dispatch,
        provider.label
      );
      if (result !== "queued") {
        setReviewError(
          result === "limit"
            ? "Finish checking previous unlinks before removing another source."
            : "The source could not be removed. Keep linked and review it again."
        );
        return;
      }
      confirmedFocusRef.current = true;
      setReviewOpen(false);
    } catch {
      setReviewError("The source could not be removed. Keep linked and review it again.");
    }
  }

  return (
    <>
      {showSection ? (
        <section
          ref={sectionRef}
          aria-label={state.sources?.length ? `${provider.label} sources` : "Task sources"}
          data-task-integration-sources
          className="grid min-w-0 gap-3 border-t border-border pt-4"
        >
          {visibleSources?.map((source) => {
            const operation = sourceOperation(source.linkId);
            return (
              <div key={source.linkId} className="grid min-w-0 justify-items-start gap-2">
                <TaskSourceIndicator
                  sources={[provider.display(source)]}
                  taskTitle={taskTitle}
                  presentation="detail"
                  linkDisabledReason={
                    operation?.phase === "unknown"
                      ? "Check the unlink result before opening this source."
                      : disabledReason
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="min-h-11 text-muted-foreground"
                  aria-haspopup="dialog"
                  disabled={readOnly || !checked || operation?.phase === "unknown"}
                  data-task-source-unlink={source.linkId}
                  data-linear-source-unlink={provider.kind === "linear" ? source.linkId : undefined}
                  onClick={(event) => {
                    triggerRef.current = event.currentTarget;
                    confirmedFocusRef.current = false;
                    setReview(source);
                    setReviewError(null);
                    setReviewOpen(true);
                  }}
                >
                  <Link2OffIcon aria-hidden="true" />
                  Unlink
                </Button>
              </div>
            );
          })}
          {operations
            .filter(({ phase }) => phase === "unknown" || phase === "committing")
            .map((operation) => (
              <div key={operation.intent.idempotencyKey} className="grid justify-items-start gap-2">
                <p role="status" className="text-xs text-muted-foreground">
                  {operation.hadUnknownResult || operation.phase === "unknown"
                    ? "Unlink result not confirmed. Check the original unlink before changing this source."
                    : `Removing the ${provider.label} link…`}
                </p>
                {operation.phase === "unknown" || operation.hadUnknownResult ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    disabled={!online || readOnly || operation.phase === "committing"}
                    onClick={() =>
                      void taskSourceUnlinks.retry(ownerId, taskId, operation.intent.linkId)
                    }
                  >
                    {operation.phase === "committing"
                      ? "Checking unlink…"
                      : "Check original unlink"}
                  </Button>
                ) : null}
              </div>
            ))}
          {showReadChrome && !online && state.sources === null ? (
            <p className="text-xs text-muted-foreground">Task sources are available when online.</p>
          ) : null}
          {showReadChrome && online && !checked && !state.error ? (
            <p role="status" className="text-xs text-muted-foreground">
              Loading task sources…
            </p>
          ) : null}
          {showReadChrome && online && state.error ? (
            <div className="grid justify-items-start gap-2">
              <InlineError>Task sources could not be loaded. Try again.</InlineError>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11"
                onClick={() => setRevision((current) => current + 1)}
              >
                Try loading sources again
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
      <Dialog
        open={reviewOpen}
        onOpenChange={(open) => {
          setReviewOpen(open);
          if (!open) setReviewError(null);
        }}
      >
        <DialogContent
          role="alertdialog"
          initialFocus={keepLinkedRef}
          finalFocus={() => {
            const target = confirmedFocusRef.current
              ? completionFocusTarget?.current
              : triggerRef.current;
            return target?.isConnected && !target.disabled ? target : false;
          }}
        >
          <DialogHeader>
            <DialogTitle>Unlink this task from {provider.label}?</DialogTitle>
            <DialogDescription>
              The task and {provider.label} item will stay unchanged. This removes only this Uredan
              source link. The item may become available for another task, and you can Undo briefly
              before removal.
            </DialogDescription>
          </DialogHeader>
          {review ? (
            <p className="break-words text-sm text-muted-foreground">
              {provider.reviewLine(review)}
            </p>
          ) : null}
          {reviewError || (reviewOpen && !reviewCurrent) ? (
            <InlineError>
              {reviewError ?? "The source could not be checked. Keep linked and review it again."}
            </InlineError>
          ) : null}
          <DialogFooter>
            <DialogClose
              ref={keepLinkedRef}
              className={buttonVariants({ variant: "outline", className: "min-h-11" })}
            >
              Keep linked
            </DialogClose>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11"
              disabled={readOnly || !online || !reviewCurrent}
              onClick={confirmUnlink}
            >
              Unlink task
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
