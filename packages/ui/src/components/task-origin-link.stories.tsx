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
