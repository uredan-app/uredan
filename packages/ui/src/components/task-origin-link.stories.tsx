import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import { TaskOriginLink } from "./task-origin-link";

const meta = {
  title: "Product/TaskOriginLink",
  component: TaskOriginLink,
  decorators: [
    (Story) => (
      <div className="w-64 rounded-lg bg-card p-2">
        <Story />
      </div>
    )
  ],
  args: {
    taskTitle: "Weekly product review",
    origin: {
      kind: "google_calendar",
      externalHref: "https://calendar.google.com/calendar/event?eid=opaque"
    }
  }
} satisfies Meta<typeof TaskOriginLink>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Linked: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = canvas.getByRole("link", {
      name: "Open source event for Weekly product review in Google Calendar"
    });
    await expect(canvas.getByText("Google Calendar")).not.toBeVisible();
    await expect(
      link.querySelector('img[src="/providers/google-calendar.svg"]')
    ).toBeInTheDocument();
    await expect(link).toHaveAttribute(
      "href",
      "https://calendar.google.com/calendar/event?eid=opaque"
    );
    await userEvent.tab();
    await expect(link).toHaveFocus();
    await expect(link.getBoundingClientRect().width).toBeGreaterThanOrEqual(32);
    await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);
  }
};

export const GithubIssue: Story = {
  args: {
    origin: {
      kind: "github",
      externalHref: "https://github.com/uredan-app/uredan/issues/344",
      repositoryOwner: "uredan-app",
      repositoryName: "uredan",
      itemNumber: 344,
      itemKind: "issue",
      lifecycleState: "open",
      relationship: "assigned",
      stale: false,
      linkVersion: 1
    }
  },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("link", {
      name: "Open uredan-app/uredan#344 · Issue · Open · Assigned for Weekly product review in GitHub"
    });
    await expect(within(canvasElement).getByText(/uredan-app\/uredan#344/)).toBeVisible();
    await userEvent.tab();
    await expect(link).toHaveFocus();
    await expect(link).toHaveAttribute("href", "https://github.com/uredan-app/uredan/issues/344");
  }
};

export const GithubReviewRequest: Story = {
  args: {
    origin: {
      kind: "github",
      externalHref: "https://github.com/uredan-app/uredan/pull/345",
      repositoryOwner: "uredan-app",
      repositoryName: "uredan",
      itemNumber: 345,
      itemKind: "pull_request",
      lifecycleState: "draft",
      relationship: "review_requested",
      stale: false,
      linkVersion: 2
    }
  }
};

export const GithubMergedAuthoredPullRequest: Story = {
  args: {
    origin: {
      kind: "github",
      externalHref: "https://github.com/uredan-app/uredan/pull/343",
      repositoryOwner: "uredan-app",
      repositoryName: "uredan",
      itemNumber: 343,
      itemKind: "pull_request",
      lifecycleState: "merged",
      relationship: "author",
      stale: true,
      linkVersion: 4
    }
  }
};

export const GithubClosedIssue: Story = {
  args: {
    origin: {
      kind: "github",
      externalHref: "https://github.com/uredan-app/uredan/issues/342",
      repositoryOwner: "uredan-app",
      repositoryName: "uredan",
      itemNumber: 342,
      itemKind: "issue",
      lifecycleState: "closed",
      relationship: "none",
      stale: false,
      linkVersion: 2
    }
  }
};

export const GithubDiscussion: Story = {
  args: {
    origin: {
      kind: "github",
      externalHref: "https://github.com/uredan-app/uredan/discussions/524",
      repositoryOwner: "uredan-app",
      repositoryName: "uredan",
      itemNumber: 524,
      itemKind: "discussion",
      lifecycleState: "open",
      relationship: "author",
      stale: false,
      linkVersion: 1
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = canvas.getByRole("link", {
      name: "Open uredan-app/uredan#524 · Discussion · Open · Author for Weekly product review in GitHub"
    });
    await expect(canvas.getByText(/uredan-app\/uredan#524 · Discussion/)).toBeVisible();
    await userEvent.tab();
    await expect(link).toHaveFocus();
    await expect(link).toHaveAttribute(
      "href",
      "https://github.com/uredan-app/uredan/discussions/524"
    );
  }
};

export const UnsafeGithubLink: Story = {
  args: {
    origin: {
      kind: "github",
      externalHref: "https://example.com/uredan-app/uredan/issues/344",
      repositoryOwner: "uredan-app",
      repositoryName: "uredan",
      itemNumber: 344,
      itemKind: "issue",
      lifecycleState: "open",
      relationship: "assigned",
      stale: false,
      linkVersion: 1
    }
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("link")).not.toBeInTheDocument();
  }
};

export const GmailLinked: Story = {
  args: {
    origin: {
      kind: "gmail",
      linkId: "00000000-0000-4000-8000-000000000397",
      externalHref:
        "https://mail.google.com/mail/u/0/?view=pt&th=synthetic_thread_397&search=all&source=sync&tf=1",
      accountLabel: "work@example.com",
      connectionState: "connected",
      sourceState: "available",
      draftThreadAvailable: true,
      capturedAt: "2026-09-02T08:15:00.000Z",
      lastConfirmedAt: "2026-09-02T08:15:00.000Z",
      linkVersion: 1
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = canvas.getByRole("link", { name: /Open Gmail source for Weekly product review/ });
    await expect(canvas.getByText("Gmail")).toBeVisible();
    await expect(link).toHaveAttribute("title", "Open in Gmail");
    await expect(link).toHaveAttribute("target", "_blank");
    await userEvent.tab();
    await expect(link).toHaveFocus();
  }
};

export const GmailLinkedDetail: Story = {
  args: {
    presentation: "detail",
    origin: {
      kind: "gmail",
      linkId: "00000000-0000-4000-8000-000000000398",
      externalHref:
        "https://mail.google.com/mail/u/1/?source=sync&tf=1&view=pt&th=synthetic_thread_397&search=all",
      accountLabel: "work@example.com",
      connectionState: "connected",
      sourceState: "available",
      draftThreadAvailable: true,
      capturedAt: "2026-09-02T08:15:00.000Z",
      lastConfirmedAt: "2026-09-02T08:15:00.000Z",
      linkVersion: 1
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Open in Gmail")).toBeVisible();
    await expect(canvas.getByText(/work@example.com · Captured Sep 2, 2026/)).toBeVisible();
    await expect(canvas.getByText(/Last confirmed at capture Sep 2, 2026/)).toBeVisible();
  }
};

export const GmailSourceUnavailable: Story = {
  args: {
    presentation: "detail",
    origin: {
      kind: "gmail",
      linkId: "00000000-0000-4000-8000-000000000399",
      externalHref: null,
      accountLabel: "work@example.com",
      connectionState: "connected",
      sourceState: "unavailable",
      draftThreadAvailable: false,
      capturedAt: "2026-09-02T08:15:00.000Z",
      lastConfirmedAt: "2026-09-02T08:15:00.000Z",
      linkVersion: 2
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText("Gmail · Source link unavailable")).toBeVisible();
    await expect(canvas.getByRole("img", { name: /Gmail source link unavailable/ })).toBeVisible();
  }
};

export const GmailDisconnected: Story = {
  args: {
    presentation: "detail",
    origin: {
      kind: "gmail",
      linkId: "00000000-0000-4000-8000-000000000400",
      externalHref:
        "https://mail.google.com/mail/u/0/?view=pt&th=synthetic_thread_397&search=all&source=sync&tf=1",
      accountLabel: "personal@example.com",
      connectionState: "disconnected",
      sourceState: "unavailable",
      draftThreadAvailable: false,
      capturedAt: "2026-09-02T08:15:00.000Z",
      lastConfirmedAt: "2026-09-02T08:15:00.000Z",
      linkVersion: 2
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText(/personal@example.com · Disconnected/)).toBeVisible();
  }
};

export const UnsafeGmailLink: Story = {
  args: {
    presentation: "detail",
    origin: {
      kind: "gmail",
      linkId: "00000000-0000-4000-8000-000000000401",
      externalHref: "https://example.com/mail/u/0/?view=pt&th=synthetic_thread_397",
      accountLabel: "work@example.com",
      connectionState: "connected",
      sourceState: "available",
      draftThreadAvailable: true,
      capturedAt: "2026-09-02T08:15:00.000Z",
      lastConfirmedAt: "2026-09-02T08:15:00.000Z",
      linkVersion: 1
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText("Gmail · Source link unavailable")).toBeVisible();
  }
};

export const GmailNarrowDetail: Story = {
  globals: { viewport: { value: "mobile2", isRotated: false } },
  args: {
    presentation: "detail",
    origin: {
      kind: "gmail",
      linkId: "00000000-0000-4000-8000-000000000402",
      externalHref:
        "https://mail.google.com/mail/u/0/?view=pt&th=synthetic_thread_397&search=all&source=sync&tf=1",
      accountLabel: "planning-and-partnerships@a-very-long-example-domain.com",
      connectionState: "connected",
      sourceState: "available",
      draftThreadAvailable: true,
      capturedAt: "2026-09-02T08:15:00.000Z",
      lastConfirmedAt: "2026-09-02T08:15:00.000Z",
      linkVersion: 1
    }
  },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("link");
    await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};

export const NarrowTouchTarget: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("link");
    await expect(link.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};

export const MissingOrUnsafeLink: Story = {
  args: {
    origin: { kind: "google_calendar", externalHref: "https://example.com/calendar/event" }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(
      canvas.getByRole("img", { name: "Created from Google Calendar: Weekly product review" })
    ).toBeVisible();
    await expect(canvas.getByText("Google Calendar")).not.toBeVisible();
  }
};
