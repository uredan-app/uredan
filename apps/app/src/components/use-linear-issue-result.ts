"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  linearIssuePublicationClient,
  linearIssueReservation,
  type LinearIssueOperation
} from "@/lib/linear-issue-publication-client";

export function useLinearIssueResult({
  ownerId,
  taskId,
  online,
  readOnly,
  onLinked
}: {
  ownerId: string;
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
  const retentionFailure = useRef(false);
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
  const accept = useCallback(
    (result: LinearIssueOperation | null) => {
      const current = known.current;
      if (result && result.taskId !== taskId) return false;
      if (!result && retentionFailure.current) return false;
      if (
        current &&
        ["checking_creation", "link_pending"].includes(current.status) &&
        (!result || result.operationId !== current.operationId)
      )
        return false;
      let persistenceError = false;
      try {
        if (result) {
          if (["checking_creation", "link_pending"].includes(result.status))
            linearIssueReservation.retain(ownerId, taskId, result.operationId);
          else linearIssueReservation.clear(ownerId, taskId, result.operationId);
        }
      } catch {
        persistenceError = true;
      }
      retentionFailure.current = persistenceError;
      known.current = result;
      if (!mounted.current) return true;
      setOperation(result);
      setLoading(false);
      setError(
        persistenceError
          ? "Creation status could not be retained on this device. Refresh before preparing another issue."
          : null
      );
      if (result?.status === "linked" && !linked.current.has(result.operationId)) {
        linked.current.add(result.operationId);
        onLinkedRef.current?.();
      }
      return true;
    },
    [ownerId, taskId]
  );
  useLayoutEffect(() => {
    mounted.current = true;
    try {
      const operationId = linearIssueReservation.read(ownerId, taskId);
      if (operationId) {
        const retained: LinearIssueOperation = {
          provider: "linear",
          taskId,
          operationId,
          status: "checking_creation",
          issue: null,
          linkedSourceId: null,
          recordedAt: new Date().toISOString()
        };
        known.current = retained;
        setOperation(retained);
      }
    } catch {
      retentionFailure.current = true;
      setError(
        "Creation status could not be read on this device. Refresh before preparing another issue."
      );
    }
  }, [ownerId, taskId]);
  const check = useCallback(
    async (recover = false) => {
      if (!authority.current.online || (recover && authority.current.readOnly)) return;
      if (retentionFailure.current && !known.current) {
        try {
          const retained = linearIssueReservation.read(ownerId, taskId);
          if (retained) {
            known.current = {
              provider: "linear",
              taskId,
              operationId: retained,
              status: "checking_creation",
              issue: null,
              linkedSourceId: null,
              recordedAt: new Date().toISOString()
            };
            setOperation(known.current);
          }
          retentionFailure.current = false;
        } catch {
          setLoading(false);
          return;
        }
      }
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
        if (current && (!result || result.operationId !== current.operationId))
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
    [ownerId, taskId, accept]
  );
  const reserve = useCallback(
    (operationId: string) => {
      if (
        !authority.current.online ||
        authority.current.readOnly ||
        (known.current && ["checking_creation", "link_pending"].includes(known.current.status))
      )
        return false;
      try {
        if (linearIssueReservation.read(ownerId, taskId) !== null) {
          setError("A retained creation needs an exact status check before another request.");
          return false;
        }
        linearIssueReservation.retain(ownerId, taskId, operationId);
      } catch {
        retentionFailure.current = true;
        setError("Creation status could not be retained on this device. No request was sent.");
        return false;
      }
      sequence.current++;
      abort.current?.abort();
      known.current = {
        provider: "linear",
        taskId,
        operationId,
        status: "checking_creation",
        issue: null,
        linkedSourceId: null,
        recordedAt: new Date().toISOString()
      };
      setOperation(known.current);
      setError(null);
      setLoading(true);
      return true;
    },
    [ownerId, taskId]
  );
  const requestNotSent = useCallback(
    (operationId: string) => {
      if (known.current?.operationId !== operationId) return false;
      try {
        linearIssueReservation.clear(ownerId, taskId, operationId);
      } catch {
        retentionFailure.current = true;
        return false;
      }
      retentionFailure.current = false;
      known.current = null;
      if (!mounted.current) return true;
      sequence.current++;
      abort.current?.abort();
      setOperation(null);
      setError(null);
      void check();
      return true;
    },
    [ownerId, taskId, check]
  );
  const uncertain = useCallback((operationId: string) => {
    if (!mounted.current || known.current?.operationId !== operationId) return;
    setLoading(false);
    setError(
      "The creation response could not be confirmed. Check this exact creation before preparing another issue."
    );
  }, []);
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
    reserve,
    accept,
    requestNotSent,
    uncertain,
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
