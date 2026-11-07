import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  TaskSourceIndicator,
  taskSourceAccessibleName,
  taskSourceFromAzureDevOps,
  taskSourceFromLinear,
  taskSourceFromOrigin,
  taskSourceStates,
  type AzureDevOpsTaskSourceDisplay,
  type LinearTaskSourceDisplay,
  type TaskOrigin,
  type TaskSourceDisplay
} from "./task-source-indicator";

const taskTitle = "Weekly product review";

const gmailOrigin = {
  kind: "gmail" as const,
  linkId: "00000000-0000-4000-8000-000000000397",
  externalHref:
    "https://mail.google.com/mail/u/0/?view=pt&th=synthetic_thread_397&search=all&source=sync&tf=1",
  accountLabel: "work@example.com",
  connectionState: "connected" as const,
  sourceState: "available" as const,
  draftThreadAvailable: true,
  capturedAt: "2026-09-02T08:15:00.000Z",
  lastConfirmedAt: "2026-09-02T08:15:00.000Z",
  linkVersion: 1
};

const githubOrigin = {
  kind: "github" as const,
  externalHref: "https://github.com/uredan-app/uredan/issues/344",
  repositoryOwner: "uredan-app",
  repositoryName: "uredan",
  itemNumber: 344,
  itemKind: "issue" as const,
  lifecycleState: "open" as const,
  relationship: "assigned" as const,
  stale: false,
  linkVersion: 1
};

const linearSource: LinearTaskSourceDisplay = {
  resourceKind: "issue",
  title: "Review planner interactions",
  identifier: "SYN-42",
  workspaceName: "Synthetic workspace",
  accountLabels: ["owner@example.test"],
  externalHref: "https://linear.app/synthetic/issue/SYN-42/review-planner-interactions",
  connectionState: "connected",
  sourceState: "available",
  relationshipMode: "created_from",
  capturedAt: "2026-10-09T08:00:00.000Z",
  lastConfirmedAt: "2026-10-09T09:00:00.000Z"
};

function compact(sources: readonly TaskSourceDisplay[], linkDisabledReason?: string) {
  return renderToStaticMarkup(
    <TaskSourceIndicator
      sources={sources}
      taskTitle={taskTitle}
      linkDisabledReason={linkDisabledReason}
    />
  );
}

function detail(sources: readonly TaskSourceDisplay[], linkDisabledReason?: string) {
  return renderToStaticMarkup(
    <TaskSourceIndicator
      sources={sources}
      taskTitle={taskTitle}
      presentation="detail"
      linkDisabledReason={linkDisabledReason}
    />
  );
}

describe("taskSourceFromOrigin", () => {
  it("maps Google Calendar provenance as a quiet origin with a validated event link", () => {
    const source = taskSourceFromOrigin({
      kind: "google_calendar",
      externalHref: "https://calendar.google.com/calendar/event?eid=opaque"
    });
    expect(source).toMatchObject({
      provider: "google_calendar",
      itemKind: "event",
      relationship: "origin",
      state: "healthy",
      href: "https://calendar.google.com/calendar/event?eid=opaque"
    });
    expect(
      taskSourceFromOrigin({ kind: "google_calendar", externalHref: "https://example.com/x" }).href
    ).toBeNull();
  });

  it("maps GitHub identity, lifecycle, and stale state", () => {
    expect(taskSourceFromOrigin(githubOrigin)).toMatchObject({
      provider: "github",
      itemKind: "issue",
      state: "healthy",
      identity: "uredan-app/uredan#344",
      summary: "Open · Assigned"
    });
    expect(taskSourceFromOrigin({ ...githubOrigin, stale: true }).state).toBe("stale");
    expect(
      taskSourceFromOrigin({
        ...githubOrigin,
        itemKind: "pull_request",
        lifecycleState: "merged",
        relationship: "none"
      })
    ).toMatchObject({ itemKind: "pull_request", summary: "Merged" });
  });

  it.each([
    "https://example.com/uredan-app/uredan/issues/344",
    "https://github.com/uredan-app/uredan/issues/344?x=1",
    "https://user:pass@github.com/uredan-app/uredan/issues/344",
    "https://github.com/uredan-app/uredan/wiki/344"
  ])("fails closed for an unsafe GitHub URL: %s", (externalHref) => {
    const source = taskSourceFromOrigin({ ...githubOrigin, externalHref });
    expect(source.href).toBeNull();
    expect(source.state).toBe("unavailable");
  });

  it("maps Gmail connection and source availability to disconnected or unavailable", () => {
    expect(taskSourceFromOrigin(gmailOrigin)).toMatchObject({
      provider: "gmail",
      itemKind: "message",
      state: "healthy",
      scope: "work@example.com",
      confirmation: "at_capture"
    });
    expect(
      taskSourceFromOrigin({
        ...gmailOrigin,
        connectionState: "disconnected",
        sourceState: "unavailable"
      })
    ).toMatchObject({ state: "disconnected", href: null });
    expect(
      taskSourceFromOrigin({ ...gmailOrigin, sourceState: "unavailable", externalHref: null })
    ).toMatchObject({ state: "unavailable", href: null });
    expect(taskSourceFromOrigin({ ...gmailOrigin, accountLabel: null }).scope).toBe(
      "Gmail account"
    );
  });

  it.each([
    "https://example.com/mail/u/0/?view=pt&th=synthetic_thread_397",
    "https://mail.google.com/mail/u/0/?view=pt&th=synthetic_thread_397&next=https://example.com",
    "https://mail.google.com/mail/u/0/?view=pt&view=pt&th=synthetic_thread_397",
    "https://mail.google.com/mail/u/0/?view=pt&th=another://url"
  ])("fails closed for an unsafe Gmail backlink: %s", (externalHref) => {
    const source = taskSourceFromOrigin({ ...gmailOrigin, externalHref });
    expect(source).toMatchObject({ state: "unavailable", href: null });
  });

  it("never projects link identifiers or versions", () => {
    const html = detail([taskSourceFromOrigin(gmailOrigin)]);
    expect(html).not.toContain(gmailOrigin.linkId);
    expect(JSON.stringify(taskSourceFromOrigin(gmailOrigin))).not.toContain("linkVersion");
  });
});

describe("taskSourceFromLinear", () => {
  it("distinguishes origin from an attached relationship", () => {
    expect(taskSourceFromLinear(linearSource)).toMatchObject({
      provider: "linear",
      itemKind: "issue",
      relationship: "origin",
      state: "healthy",
      identity: "SYN-42 · Review planner interactions",
      scope: "Synthetic workspace · owner@example.test"
    });
    expect(
      taskSourceFromLinear({ ...linearSource, relationshipMode: "attached" }).relationship
    ).toBe("linked");
  });

  it("maps disconnect, unavailable, and an unsafe URL without a link", () => {
    expect(
      taskSourceFromLinear({
        ...linearSource,
        connectionState: "disconnected",
        sourceState: "unavailable",
        externalHref: null
      })
    ).toMatchObject({ state: "disconnected", href: null });
    expect(
      taskSourceFromLinear({ ...linearSource, sourceState: "unavailable", externalHref: null })
    ).toMatchObject({ state: "unavailable", href: null });
    expect(
      taskSourceFromLinear({
        ...linearSource,
        externalHref: "https://linear.app.evil.test/synthetic/issue/SYN-42"
      })
    ).toMatchObject({ state: "unavailable", href: null });
  });
});

const azureSource: AzureDevOpsTaskSourceDisplay = {
  itemKind: "pull_request",
  number: 77,
  title: "Route expired sessions",
  typeLabel: "Pull request",
  stateLabel: "active",
  organizationName: "Contoso",
  projectName: "Planner",
  repositoryName: "web",
  accountLabels: ["Work account"],
  externalHref: "https://dev.azure.com/contoso/Planner/_git/web/pullrequest/77",
  connectionState: "connected",
  sourceState: "available",
  relationshipMode: "created_from",
  capturedAt: "2026-11-03T10:00:00.000Z",
  lastConfirmedAt: "2026-11-03T10:00:00.000Z"
};

describe("taskSourceFromAzureDevOps", () => {
  it("maps kind, number, location, state and a validated provider link", () => {
    expect(taskSourceFromAzureDevOps(azureSource)).toMatchObject({
      provider: "azure_devops",
      itemKind: "pull_request",
      relationship: "origin",
      state: "healthy",
      identity: "PR #77 · Route expired sessions",
      summary: "active",
      scope: "Contoso / Planner / web · Work account",
      href: azureSource.externalHref
    });
    expect(
      taskSourceFromAzureDevOps({
        ...azureSource,
        itemKind: "work_item",
        typeLabel: "Bug",
        number: 7,
        repositoryName: null,
        externalHref: "https://contoso.visualstudio.com/Planner/_workitems/edit/7"
      })
    ).toMatchObject({ identity: "Bug #7 · Route expired sessions", state: "healthy" });
  });
  it("never links a disconnected, mismatched or unsafe source", () => {
    expect(
      taskSourceFromAzureDevOps({
        ...azureSource,
        connectionState: "disconnected",
        sourceState: "unavailable",
        externalHref: null
      })
    ).toMatchObject({ state: "disconnected", href: null });
    for (const externalHref of [
      "https://dev.azure.com/contoso/Planner/_git/web/pullrequest/78",
      "https://evil.example/contoso/Planner/_git/web/pullrequest/77",
      `${azureSource.externalHref}?token=secret`,
      "http://dev.azure.com/contoso/Planner/_git/web/pullrequest/77"
    ])
      expect(taskSourceFromAzureDevOps({ ...azureSource, externalHref })).toMatchObject({
        state: "unavailable",
        href: null
      });
  });
});

describe("taskSourceAccessibleName", () => {
  it("names provider, item, state, identity, task, and relationship", () => {
    expect(
      taskSourceAccessibleName(
        { ...taskSourceFromOrigin(githubOrigin), state: "paused" },
        taskTitle
      )
    ).toBe(
      "GitHub issue, sync paused: uredan-app/uredan#344 · Open · Assigned for Weekly product review. From GitHub."
    );
    expect(
      taskSourceAccessibleName(
        taskSourceFromLinear({ ...linearSource, relationshipMode: "attached" }),
        taskTitle,
        { action: true, additionalSources: 2 }
      )
    ).toBe(
      "Open Linear issue: SYN-42 · Review planner interactions +2 for Weekly product review. Linked to Linear. Plus 2 more sources in task details."
    );
  });

  it("keeps healthy sources quiet", () => {
    expect(taskSourceAccessibleName(taskSourceFromOrigin(gmailOrigin), taskTitle)).toBe(
      "Gmail message for Weekly product review. From Gmail."
    );
  });
});

describe("TaskSourceIndicator compact", () => {
  it("renders a validated healthy source as an icon link without a state glyph", () => {
    const html = compact([taskSourceFromOrigin(githubOrigin)]);
    expect(html).toContain('href="https://github.com/uredan-app/uredan/issues/344"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer"');
    expect(html).toContain('data-source-state="healthy"');
    expect(html).toContain("uredan-task-card-action-text");
    expect(html).not.toContain("data-task-source-state-glyph");
  });

  it.each(taskSourceStates.filter((state) => state !== "healthy"))(
    "renders a %s glyph and names the state",
    (state) => {
      const html = compact([{ ...taskSourceFromOrigin(githubOrigin), state }]);
      expect(html).toContain(`data-task-source-state-glyph="${state}"`);
      expect(html).toMatch(/aria-label="(?:Open )?GitHub issue, [^"]+"/);
    }
  );

  it.each(["permission_required", "disconnected", "unavailable", "deleted_at_source", "unlinked"])(
    "does not offer a source link while %s",
    (state) => {
      const html = compact([
        { ...taskSourceFromOrigin(githubOrigin), state: state as TaskSourceDisplay["state"] }
      ]);
      expect(html).not.toContain("<a ");
      expect(html).toContain('role="img"');
    }
  );

  it("keeps the last confirmed link while stale or paused", () => {
    for (const state of ["stale", "paused"] as const) {
      expect(compact([{ ...taskSourceFromOrigin(githubOrigin), state }])).toContain("<a ");
    }
  });

  it("renders a passive mark while offline or checking", () => {
    const html = compact(
      [taskSourceFromOrigin(githubOrigin)],
      "Open GitHub when you are back online."
    );
    expect(html).not.toContain("<a ");
    expect(html).toContain('aria-label="GitHub issue: uredan-app/uredan#344');
  });

  it("summarizes multiple providers and multiple links from one provider compactly", () => {
    const html = compact([
      taskSourceFromOrigin(githubOrigin),
      taskSourceFromOrigin({ ...githubOrigin, itemNumber: 345 }),
      taskSourceFromLinear(linearSource)
    ]);
    expect(html.match(/data-slot="task-source"/g)).toHaveLength(1);
    expect(html).toContain("+2");
    expect(html).toContain("Plus 2 more sources in task details.");
  });

  it("renders nothing without sources", () => {
    expect(compact([])).toBe("");
  });
});

describe("TaskSourceIndicator detail", () => {
  it("lists relationship, identity, scope, Open in source, and confirmation times", () => {
    const html = detail([taskSourceFromLinear(linearSource)]);
    expect(html).toContain("From Linear · Issue");
    expect(html).toContain("SYN-42 · Review planner interactions");
    expect(html).toContain("Synthetic workspace · owner@example.test");
    expect(html).toContain("Open in Linear");
    expect(html).toContain("Captured Oct 9, 2026");
    expect(html).toContain("Last confirmed Oct 9, 2026");
  });

  it("starts the Open in source link name with its visible text", () => {
    const html = detail([taskSourceFromLinear(linearSource)]);
    expect(html).toContain(
      'aria-label="Open in Linear, Linear issue: SYN-42 · Review planner interactions for Weekly product review. From Linear."'
    );
  });

  it("keeps Gmail confirmation wording at capture and never claims Synced", () => {
    const html = detail([taskSourceFromOrigin(gmailOrigin)]);
    expect(html).toContain("Open in Gmail");
    expect(html).toContain("Last confirmed at capture Sep 2, 2026");
    expect(html).not.toMatch(/Synced|Up to date/);
  });

  it("explains disconnect, permission loss, deletion, and unlink without a link", () => {
    const base = taskSourceFromLinear(linearSource);
    expect(detail([{ ...base, state: "disconnected", href: null }])).toContain(
      "Disconnected. Source link unavailable"
    );
    expect(detail([{ ...base, state: "permission_required" }])).toContain(
      "Permission required. Review access in Integrations."
    );
    expect(detail([{ ...base, state: "deleted_at_source" }])).toContain(
      "Deleted at source. The task stays in Uredan."
    );
    expect(detail([{ ...base, state: "unlinked" }])).toContain(
      "Unlinked. The task stays in Uredan."
    );
    for (const state of ["disconnected", "permission_required", "deleted_at_source"] as const) {
      expect(detail([{ ...base, state }])).not.toContain("<a ");
    }
  });

  it("shows a local offline reason only when the source itself is linkable", () => {
    const reason = "Open Linear when you are back online.";
    const base = taskSourceFromLinear(linearSource);
    const offline = detail([base], reason);
    expect(offline).toContain(reason);
    expect(offline).not.toContain("<a ");
    const disconnected = detail([{ ...base, state: "disconnected", href: null }], reason);
    expect(disconnected).not.toContain(reason);
    expect(disconnected).toContain("Source link unavailable");
  });

  it("lists every distinct source in details", () => {
    const html = detail([
      taskSourceFromOrigin(githubOrigin),
      taskSourceFromOrigin({ ...githubOrigin, itemNumber: 345, stale: true }),
      taskSourceFromLinear({ ...linearSource, relationshipMode: "attached" })
    ]);
    expect(html).toContain('aria-label="3 sources"');
    expect(html.match(/<li /g)).toHaveLength(3);
    expect(html).toContain("uredan-app/uredan#345");
    expect(html).toContain("Showing last confirmed details.");
    expect(html).toContain("Linked to Linear · Issue");
  });

  it("rejects a non-HTTPS href supplied without a mapper", () => {
    const html = detail([
      { ...taskSourceFromLinear(linearSource), href: "javascript:alert(1)" as string }
    ]);
    expect(html).not.toContain("<a ");
  });
});

// Exhaustiveness guard: every compact origin kind maps to a provider.
const allOrigins: TaskOrigin[] = [
  { kind: "google_calendar", externalHref: null },
  githubOrigin,
  gmailOrigin
];
describe("origin coverage", () => {
  it.each(allOrigins)("maps $kind", (origin) => {
    expect(taskSourceFromOrigin(origin).provider).toBe(origin.kind);
  });
});
