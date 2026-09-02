import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TaskOriginLink } from "./task-origin-link";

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

describe("TaskOriginLink Gmail presentation", () => {
  it("renders only an exact staged-web Gmail source as an external link", () => {
    const html = renderToStaticMarkup(
      <TaskOriginLink origin={gmailOrigin} taskTitle="Weekly product review" />
    );

    expect(html).toContain("Gmail");
    expect(html).not.toContain("uredan-task-card-action-text");
    expect(html).toContain('title="Open in Gmail"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer"');
    expect(html).toContain('href="https://mail.google.com/mail/u/0/?view=pt&amp;th=');
  });

  it.each([
    "https://example.com/mail/u/0/?view=pt&th=synthetic_thread_397",
    "https://mail.google.com/mail/u/0/?view=pt&th=synthetic_thread_397&next=https://example.com",
    "https://mail.google.com/mail/u/0/?view=pt&view=pt&th=synthetic_thread_397",
    "https://mail.google.com/mail/u/0/?view=pt&th=another://url"
  ])("fails closed for an unsafe Gmail backlink: %s", (externalHref) => {
    const html = renderToStaticMarkup(
      <TaskOriginLink
        origin={{ ...gmailOrigin, externalHref }}
        taskTitle="Weekly product review"
        presentation="detail"
      />
    );

    expect(html).not.toContain("<a ");
    expect(html).toContain("Gmail · Source link unavailable");
  });

  it("retains account, disconnected, capture, and confirmation labels without a live action", () => {
    const html = renderToStaticMarkup(
      <TaskOriginLink
        origin={{
          ...gmailOrigin,
          externalHref: null,
          connectionState: "disconnected",
          sourceState: "unavailable"
        }}
        taskTitle="Weekly product review"
        presentation="detail"
      />
    );

    expect(html).not.toContain("<a ");
    expect(html).toContain("work@example.com · Disconnected");
    expect(html).toContain("Captured Sep 2, 2026");
    expect(html).toContain("Last confirmed at capture Sep 2, 2026");
  });
});
