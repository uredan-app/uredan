import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";

import {
  TaskSourceIndicator,
  taskSourceFromAzureDevOps,
  taskSourceFromLinear,
  taskSourceFromOrigin,
  taskSourceStates,
  type LinearTaskSourceDisplay
} from "./task-source-indicator";

const calendar = taskSourceFromOrigin({
  kind: "google_calendar",
  externalHref: "https://calendar.google.com/calendar/event?eid=opaque"
});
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
const github = taskSourceFromOrigin(githubOrigin);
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
const gmail = taskSourceFromOrigin(gmailOrigin);
const linearSource: LinearTaskSourceDisplay = {
  resourceKind: "issue",
  title: "Review planner interactions",
  identifier: "SYN-42",
  workspaceName: "Synthetic workspace",
  accountLabels: ["owner@example.test", "work@example.test"],
  externalHref: "https://linear.app/synthetic/issue/SYN-42/review-planner-interactions",
  connectionState: "connected",
  sourceState: "available",
  relationshipMode: "created_from",
  capturedAt: "2026-10-09T08:00:00.000Z",
  lastConfirmedAt: "2026-10-09T09:00:00.000Z"
};
const linear = taskSourceFromLinear(linearSource);

const meta = {
  title: "Product/TaskSourceIndicator",
  component: TaskSourceIndicator,
  decorators: [
    (Story) => (
      <div className="w-full max-w-xl rounded-lg border border-border bg-card p-4">
        <Story />
      </div>
    )
  ],
  args: { taskTitle: "Weekly product review", sources: [calendar] }
} satisfies Meta<typeof TaskSourceIndicator>;

export default meta;
type Story = StoryObj<typeof meta>;

export const CalendarCompact: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = canvas.getByRole("link", {
      name: "Open Google Calendar event for Weekly product review. From Google Calendar."
    });
    await expect(link).toHaveAttribute(
      "href",
      "https://calendar.google.com/calendar/event?eid=opaque"
    );
    await expect(link).toHaveAttribute("title", "Open Google Calendar event");
    await expect(link.querySelector("[data-task-source-state-glyph]")).toBeNull();
    await userEvent.tab();
    await expect(link).toHaveFocus();
    await expect(link.getBoundingClientRect().width).toBeGreaterThanOrEqual(32);
    await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);
  }
};

export const GithubCompact: Story = {
  args: { sources: [github] },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("link", {
      name: "Open GitHub issue: uredan-app/uredan#344 · Open · Assigned for Weekly product review. From GitHub."
    });
    await expect(link).toHaveAttribute("href", "https://github.com/uredan-app/uredan/issues/344");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noreferrer");
  }
};

export const GithubStaleCompact: Story = {
  args: { sources: [taskSourceFromOrigin({ ...githubOrigin, stale: true })] },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("link", {
      name: /^Open GitHub issue, showing last confirmed details: /
    });
    await expect(link.querySelector('[data-task-source-state-glyph="stale"]')).not.toBeNull();
  }
};

export const GmailDisconnectedCompact: Story = {
  args: {
    sources: [
      taskSourceFromOrigin({
        ...gmailOrigin,
        connectionState: "disconnected",
        sourceState: "unavailable"
      })
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    const mark = canvas.getByRole("img", {
      name: "Gmail message, disconnected for Weekly product review. From Gmail."
    });
    await expect(
      mark.querySelector('[data-task-source-state-glyph="disconnected"]')
    ).not.toBeNull();
  }
};

/** Every state's glyph is a distinct shape on a neutral ring, never color alone. */
export const EveryStateCompact: Story = {
  render: (args) => (
    <div className="flex flex-wrap gap-2">
      {taskSourceStates.map((state) => (
        <TaskSourceIndicator key={state} {...args} sources={[{ ...github, state }]} />
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const marks = canvasElement.querySelectorAll('[data-slot="task-source"]');
    await expect(marks).toHaveLength(taskSourceStates.length);
    const glyphs = [...canvasElement.querySelectorAll("[data-task-source-state-glyph]")].map(
      (glyph) => glyph.querySelector("svg")?.getAttribute("class")
    );
    await expect(glyphs).toHaveLength(taskSourceStates.length - 1);
    // Unavailable and unlinked share link-off; every actionable failure differs.
    await expect(new Set(glyphs).size).toBe(taskSourceStates.length - 2);
    const heights = [...marks].map((mark) => mark.getBoundingClientRect().height);
    await expect(new Set(heights).size).toBe(1);
  }
};

export const MultipleSourcesCompact: Story = {
  args: {
    sources: [github, taskSourceFromOrigin({ ...githubOrigin, itemNumber: 345 }), linear]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = canvas.getByRole("link", { name: /Plus 2 more sources in task details\.$/ });
    await expect(canvas.getByText("+2")).toBeVisible();
    await expect(link).toHaveAttribute("href", "https://github.com/uredan-app/uredan/issues/344");
  }
};

export const OfflineCompact: Story = {
  args: { sources: [github], linkDisabledReason: "Open GitHub when you are back online." },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByRole("img", { name: /^GitHub issue: uredan-app/ })).toBeVisible();
  }
};

export const LinearDetail: Story = {
  args: { sources: [linear], presentation: "detail" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("From Linear · Issue")).toBeVisible();
    await expect(canvas.getByText("SYN-42 · Review planner interactions")).toBeVisible();
    await expect(
      canvas.getByText("Synthetic workspace · owner@example.test · work@example.test")
    ).toBeVisible();
    await expect(
      canvas.getByText(/Captured Oct 9, 2026.*Last confirmed Oct 9, 2026/)
    ).toBeVisible();
    const link = canvas.getByRole("link", {
      name: "Open in Linear, Linear issue: SYN-42 · Review planner interactions for Weekly product review. From Linear."
    });
    await expect(link).toHaveTextContent("Open in Linear");
    await userEvent.tab();
    await expect(link).toHaveFocus();
  }
};

export const AzureDevOpsDetail: Story = {
  args: {
    sources: [
      taskSourceFromAzureDevOps({
        itemKind: "work_item",
        number: 4182,
        title: "Fix sign-in redirect",
        typeLabel: "Bug",
        stateLabel: "Committed",
        organizationName: "Contoso",
        projectName: "Planner",
        repositoryName: null,
        accountLabels: ["Contoso work account"],
        externalHref: "https://dev.azure.com/contoso/Planner/_workitems/edit/4182",
        connectionState: "connected",
        sourceState: "available",
        relationshipMode: "created_from",
        capturedAt: "2026-11-03T09:00:00.000Z",
        lastConfirmedAt: "2026-11-03T10:00:00.000Z"
      })
    ],
    presentation: "detail"
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("From Azure DevOps · Work item")).toBeVisible();
    await expect(canvas.getByText(/Bug #4182 · Fix sign-in redirect/)).toBeVisible();
    const link = canvas.getByRole("link", {
      name: /^Open in Azure DevOps, Azure DevOps work item/
    });
    await expect(link).toHaveAttribute(
      "href",
      "https://dev.azure.com/contoso/Planner/_workitems/edit/4182"
    );
  }
};

export const AzureDevOpsDisconnectedDetail: Story = {
  args: {
    sources: [
      taskSourceFromAzureDevOps({
        itemKind: "pull_request",
        number: 77,
        title: "Route expired sessions",
        typeLabel: "Pull request",
        stateLabel: "completed",
        organizationName: "Contoso",
        projectName: "Planner",
        repositoryName: "web",
        accountLabels: [],
        externalHref: null,
        connectionState: "disconnected",
        sourceState: "unavailable",
        relationshipMode: "created_from",
        capturedAt: "2026-11-01T09:00:00.000Z",
        lastConfirmedAt: "2026-11-02T10:00:00.000Z"
      })
    ],
    presentation: "detail"
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText(/Disconnected/)).toBeVisible();
  }
};

export const LinearAttachedProjectDetail: Story = {
  args: {
    presentation: "detail",
    sources: [
      taskSourceFromLinear({
        ...linearSource,
        resourceKind: "project",
        identifier: null,
        title: "Planner improvements",
        relationshipMode: "attached",
        externalHref: "https://linear.app/synthetic/project/planner-improvements/overview"
      })
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Linked to Linear · Project")).toBeVisible();
    await expect(canvas.getByRole("link")).toHaveAttribute(
      "href",
      "https://linear.app/synthetic/project/planner-improvements/overview"
    );
  }
};

export const GmailDetail: Story = {
  args: { sources: [gmail], presentation: "detail" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("From Gmail · Message")).toBeVisible();
    await expect(canvas.getByText("work@example.com")).toBeVisible();
    await expect(canvas.getByText(/Last confirmed at capture Sep 2, 2026/)).toBeVisible();
    await expect(canvas.getByRole("link")).toHaveTextContent("Open in Gmail");
  }
};

export const GmailSourceUnavailableDetail: Story = {
  args: {
    presentation: "detail",
    sources: [taskSourceFromOrigin({ ...gmailOrigin, sourceState: "unavailable" })]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText(/^Source link unavailable\./)).toBeVisible();
  }
};

export const PermissionRequiredDetail: Story = {
  args: { presentation: "detail", sources: [{ ...linear, state: "permission_required" }] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(
      canvas.getByText("Permission required. Review access in Integrations.")
    ).toBeVisible();
  }
};

export const DeletedAtSourceDetail: Story = {
  args: { presentation: "detail", sources: [{ ...github, state: "deleted_at_source" }] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText("Deleted at source. The task stays in Uredan.")).toBeVisible();
  }
};

export const OfflineDetail: Story = {
  args: {
    presentation: "detail",
    sources: [linear],
    linkDisabledReason: "Open Linear when you are back online."
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText("Open Linear when you are back online.")).toBeVisible();
    await expect(canvas.getByText("SYN-42 · Review planner interactions")).toBeVisible();
  }
};

export const MultipleSourcesDetail: Story = {
  args: {
    presentation: "detail",
    sources: [
      github,
      taskSourceFromOrigin({ ...githubOrigin, itemNumber: 345, stale: true }),
      taskSourceFromLinear({ ...linearSource, relationshipMode: "attached" })
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = canvas.getByRole("list", { name: "3 sources" });
    await expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    await expect(canvas.getByText("Showing last confirmed details.")).toBeVisible();
    await expect(canvas.getByText("Linked to Linear · Issue")).toBeVisible();
    const links = canvas.getAllByRole("link");
    await expect(links).toHaveLength(3);
    await userEvent.tab();
    await expect(links[0]).toHaveFocus();
    await userEvent.tab();
    await expect(links[1]).toHaveFocus();
  }
};

export const NarrowDarkDetail: Story = {
  globals: { viewport: { value: "mobile2", isRotated: false }, colorMode: "dark" },
  args: {
    presentation: "detail",
    sources: [
      taskSourceFromLinear({
        ...linearSource,
        title: "UnbrokenSourceName".repeat(20),
        workspaceName: "Synthetic workspace with multiple independent accounts",
        accountLabels: [
          "planning-and-partnerships@a-very-long-example-domain.test",
          "independently-authorized-owner@another-example-domain.test"
        ]
      })
    ]
  },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("link");
    await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(link.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};

export const NarrowTouchTarget: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: { sources: [{ ...github, state: "paused" }] },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("link");
    await expect(link.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};
