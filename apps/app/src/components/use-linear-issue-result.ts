"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  linearIssuePublicationClient,
  type LinearIssueOperation
} from "@/lib/linear-issue-publication-client";

export function useLinearIssueResult({
  taskId,
  online,
  readOnly,
  onLinked
}: {
  taskId: string;
  online: boolean;
  readOnly: boolean;
  onLinked?: () => void;
}) {
  const [operation, setOperation] = useState<LinearIssueOperation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const known = useRef<LinearIssueOperation | null>(null);
  const abort = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const mounted = useRef(true);
  const authority = useRef({ online, readOnly });
  const linked = useRef(new Set<string>());
  // Recovery callbacks are actions, so keep the callback current without
  // making an automatic read depend on its parent's identity.
  const onLinkedRef = useRef(onLinked);
  useLayoutEffect(() => {
    onLinkedRef.current = onLinked;
  }, [onLinked]);
  useLayoutEffect(() => {
    authority.current = { online, readOnly };
    sequence.current++;
    abort.current?.abort();
    setLoading(online);
  }, [online, readOnly]);
  const accept = useCallback((result: LinearIssueOperation | null) => {
    known.current = result;
    setOperation(result);
    setError(null);
    if (result?.status === "linked" && !linked.current.has(result.operationId)) {
      linked.current.add(result.operationId);
      onLinkedRef.current?.();
    }
  }, []);
  const check = useCallback(
    async (recover = false) => {
      if (!authority.current.online || (recover && authority.current.readOnly)) return;
      const current = known.current;
      if (recover && !current) return;
      const request = ++sequence.current;
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      setLoading(true);
      try {
        let result =
          recover && current
            ? await linearIssuePublicationClient.recover(
                taskId,
                current.operationId,
                controller.signal
              )
            : await linearIssuePublicationClient.pending(taskId, controller.signal);
        if (!result && current)
          result = await linearIssuePublicationClient.read(
            taskId,
            current.operationId,
            controller.signal
          );
        if (!mounted.current || request !== sequence.current) return;
        accept(result);
      } catch {
        if (mounted.current && request === sequence.current)
          setError(
            "Status could not be checked. The previous result is preserved. Refresh before preparing another issue."
          );
      } finally {
        if (mounted.current && request === sequence.current) setLoading(false);
      }
    },
    [taskId, accept]
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      sequence.current++;
      abort.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (online) void check();
  }, [online, readOnly, check]);
  return {
    operation,
    loading,
    error,
    blocked:
      loading ||
      Boolean(error) ||
      operation?.status === "checking_creation" ||
      operation?.status === "link_pending",
    refresh: () => {
      void check();
    },
    recover: () => {
      void check(true);
    }
  };
}
