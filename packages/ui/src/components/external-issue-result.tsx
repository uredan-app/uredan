"use client";

import { Button } from "./button";
import { InlineError } from "./inline-error";

export type ExternalIssueResultProps = {
  providerName: string;
  status: "checking_creation" | "link_pending" | "linked" | "not_created";
  issueIdentifier?: string;
  loading?: boolean;
  online?: boolean;
  readOnly?: boolean;
  error?: string | null;
  onRefresh: () => void;
  onRecover: () => void;
};

/** Receipt presentation grants no provider or source-opening authority. */
export function ExternalIssueResult({
  providerName,
  status,
  issueIdentifier,
  loading = false,
  online = true,
  readOnly = false,
  error,
  onRefresh,
  onRecover
}: ExternalIssueResultProps) {
  const pending = status === "checking_creation" || status === "link_pending";
  const text = {
    checking_creation: "Checking creation",
    link_pending: "Issue created · linking pending",
    linked: "Issue linked",
    not_created: "Issue was not created"
  }[status];
  return (
    <section
      aria-label={`${providerName} issue result`}
      className="space-y-3 rounded-lg border border-border p-3 text-sm"
    >
      <p role="status" className="break-words font-medium">
        {text}
        {issueIdentifier ? ` · ${issueIdentifier}` : ""}
      </p>
      <p className="text-muted-foreground">
        {status === "checking_creation"
          ? `The result is uncertain. Check this creation before preparing another ${providerName} issue.`
          : status === "link_pending"
            ? "The issue exists. Finish linking it to this task without creating another issue."
            : status === "linked"
              ? "Use the task source below to open the issue when its access is available."
              : "The request was not sent. A new issue needs a fresh review."}
      </p>
      {!online ? (
        <p className="text-muted-foreground">
          Offline · retained result. Reconnect to check its current status.
        </p>
      ) : null}
      {readOnly && pending ? (
        <p className="text-muted-foreground">Read-only · you can refresh the stored status.</p>
      ) : null}
      {error ? <InlineError>{error}</InlineError> : null}
      <Button
        type="button"
        variant="outline"
        className="min-h-11 max-w-full whitespace-normal sm:min-h-11"
        disabled={loading || !online}
        focusableWhenDisabled
        aria-busy={loading}
        onClick={readOnly || !pending ? onRefresh : onRecover}
      >
        {loading
          ? "Checking status…"
          : readOnly || !pending
            ? "Refresh status"
            : status === "link_pending"
              ? "Finish linking"
              : "Check creation"}
      </Button>
    </section>
  );
}
