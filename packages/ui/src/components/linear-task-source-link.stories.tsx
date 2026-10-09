import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { LinearTaskSourceLink, type LinearTaskSourceDisplay } from "./linear-task-source-link";

const source: LinearTaskSourceDisplay = {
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
const meta = {
  title: "Product/LinearTaskSourceLink",
  component: LinearTaskSourceLink,
  decorators: [
    (Story) => (
      <div className="w-full max-w-xl rounded-lg border border-border bg-card p-4">
        <Story />
      </div>
    )
  ],
  args: { source, taskTitle: "My renamed planning task" }
} satisfies Meta<typeof LinearTaskSourceLink>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Issue: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = canvas.getByRole("link", {
      name: "Open issue SYN-42 · Review planner interactions for My renamed planning task in Linear"
    });
    await expect(link).toHaveAttribute("href", source.externalHref!);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noreferrer");
    await expect(
      canvas.getByText(/Synthetic workspace · owner@example.test · work@example.test/)
    ).toBeVisible();
    await expect(
      canvas.getByText(/Captured Oct 9, 2026.*Last confirmed Oct 9, 2026/)
    ).toBeVisible();
    await userEvent.tab();
    await expect(link).toHaveFocus();
  }
};
export const Project: Story = {
  args: {
    source: {
      ...source,
      resourceKind: "project",
      identifier: null,
      title: "Planner improvements",
      externalHref: "https://linear.app/synthetic/project/planner-improvements/overview"
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Linear · Project · Captured from Linear")).toBeVisible();
    await expect(canvas.getByRole("link")).toHaveAttribute(
      "href",
      "https://linear.app/synthetic/project/planner-improvements/overview"
    );
  }
};
export const Attached: Story = {
  args: { source: { ...source, relationshipMode: "attached" } },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("Linear · Issue · Linked to Linear")
    ).toBeVisible();
  }
};
export const Disconnected: Story = {
  args: {
    source: {
      ...source,
      connectionState: "disconnected",
      sourceState: "unavailable",
      externalHref: null
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText(/Source link unavailable/)).toBeVisible();
    await expect(canvas.getByText(/work@example.test · Disconnected/)).toBeVisible();
    await expect(canvas.getByText("SYN-42 · Review planner interactions")).toBeVisible();
  }
};
export const UnavailableWithConnectedAccount: Story = {
  args: { source: { ...source, sourceState: "unavailable", externalHref: null } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText(/Source link unavailable/)).toBeVisible();
    await expect(canvas.getByText(/Last confirmed/)).toBeVisible();
  }
};
export const UnsafeUrl: Story = {
  args: {
    source: { ...source, externalHref: "https://linear.app.evil.test/synthetic/issue/SYN-42" }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText(/Source link unavailable/)).toBeVisible();
  }
};
export const MissingAccountContext: Story = {
  args: {
    source: {
      ...source,
      workspaceName: null,
      accountLabels: [],
      connectionState: "disconnected",
      sourceState: "unavailable",
      externalHref: null
    }
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Disconnected")).toBeVisible();
  }
};
export const Offline: Story = {
  args: { linkDisabledReason: "Open Linear when you are back online." },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText("Open Linear when you are back online.")).toBeVisible();
    await expect(canvas.getByText("SYN-42 · Review planner interactions")).toBeVisible();
  }
};
export const CheckingLink: Story = {
  args: { linkDisabledReason: "Checking the source link…" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText("Checking the source link…")).toBeVisible();
  }
};
export const DisconnectedAndOffline: Story = {
  args: {
    source: {
      ...source,
      connectionState: "disconnected",
      sourceState: "unavailable",
      externalHref: null
    },
    linkDisabledReason: "Open Linear when you are back online."
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link")).not.toBeInTheDocument();
    await expect(canvas.getByText(/Source link unavailable/)).toBeVisible();
    await expect(
      canvas.queryByText("Open Linear when you are back online.")
    ).not.toBeInTheDocument();
  }
};
export const NarrowDark: Story = {
  globals: { viewport: { value: "mobile2", isRotated: false }, colorMode: "dark" },
  args: {
    source: {
      ...source,
      title: "UnbrokenSourceName".repeat(20),
      workspaceName: "Synthetic workspace with multiple independent accounts",
      accountLabels: [
        "planning-and-partnerships@a-very-long-example-domain.test",
        "independently-authorized-owner@another-example-domain.test"
      ]
    }
  },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole("link");
    await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(link.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
    await userEvent.tab();
    await expect(link).toHaveFocus();
  }
};
