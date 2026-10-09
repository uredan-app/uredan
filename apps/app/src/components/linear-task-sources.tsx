"use client";

import {
  loadTaskIntegrationSourcesV2,
  type LinearTaskIntegrationSource
} from "@/lib/task-integration-sources-client";
import { Button, InlineError, LinearTaskSourceLink } from "@uredan/ui";
import { useEffect, useState } from "react";

type Props = {
  taskId: string;
  taskTitle: string;
  ownerId: string | null;
  mode: "mock" | "live";
  online: boolean;
};
type ReadState = {
  sources: LinearTaskIntegrationSource[] | null;
  loading: boolean;
  error: boolean;
};

/** Retained reads remain available independently of Linear capture rollout. */
export function LinearTaskSources({ ownerId, mode, ...props }: Props) {
  if (mode !== "live" || !ownerId) return null;
  // Remount before painting a different principal/task. Neither title edits nor
  // an offline transition remount this bounded, in-memory retained projection.
  return <ScopedLinearTaskSources key={`${ownerId}:${props.taskId}`} {...props} />;
}

function ScopedLinearTaskSources({ taskId, taskTitle, online }: Omit<Props, "ownerId" | "mode">) {
  const [state, setState] = useState<ReadState>({ sources: null, loading: true, error: false });
  const [revision, setRevision] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the explicit retry revision intentionally restarts this bounded exact-task read.
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    let active = true;
    setState((current) => ({ ...current, loading: true, error: false }));
    void loadTaskIntegrationSourcesV2(taskId, { signal: controller.signal }).then(
      (result) => {
        if (!active) return;
        setState({
          sources: result.sources.filter((source) => source.kind === "linear"),
          loading: false,
          error: false
        });
      },
      () => {
        if (!active) return;
        setState((current) => ({ ...current, loading: false, error: true }));
      }
    );
    return () => {
      active = false;
      controller.abort();
    };
  }, [taskId, online, revision]);

  if (state.sources?.length === 0 && (!online || (!state.loading && !state.error))) return null;
  const disabledReason = !online
    ? "Open Linear when you are back online."
    : state.loading
      ? "Checking the source link…"
      : state.error
        ? "The source link could not be checked."
        : undefined;

  return (
    <section
      aria-label={state.sources?.length ? "Linear sources" : "Task sources"}
      data-task-integration-sources
      className="grid min-w-0 gap-3 border-t border-border pt-4"
    >
      {state.sources?.map((source) => (
        <LinearTaskSourceLink
          key={source.linkId}
          source={source}
          taskTitle={taskTitle}
          linkDisabledReason={disabledReason}
        />
      ))}
      {!online && state.sources === null ? (
        <p className="text-xs text-muted-foreground">Task sources are available when online.</p>
      ) : null}
      {online && state.loading ? (
        <p role="status" className="text-xs text-muted-foreground">
          Loading task sources…
        </p>
      ) : null}
      {online && state.error ? (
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
  );
}
