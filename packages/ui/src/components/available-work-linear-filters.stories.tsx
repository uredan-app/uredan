import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { LinearWorkFilters } from "./available-work-linear-filters";
import type { LinearAvailableWorkRefinements } from "./available-work-panel";
import { Button } from "./button";

const refinements: LinearAvailableWorkRefinements = {
  filters: {
    itemKind: "all",
    workspaceId: "all",
    connectionId: "all",
    teamId: "all",
    projectId: "all",
    unprojectedOnly: false,
    state: "active",
    relationship: "all",
    subIssues: "all",
    includeArchived: false,
    updated: "any",
    facetQuery: ""
  },
  workspaces: [{ id: "workspace", name: "Synthetic workspace" }],
  accounts: [],
  teams: [{ id: "team", workspaceId: "workspace", key: "SYN", name: "Synthetic team" }],
  projects: [{ id: "project", workspaceId: "workspace", name: "Planner improvements" }],
  limited: { teams: false, projects: false },
  onChange: fn()
};
const meta = {
  title: "Product/AvailableWorkLinearFilters",
  component: LinearWorkFilters,
  parameters: { layout: "padded" },
  args: {
    refinements,
    trigger: <Button variant="outline">Filter Linear work</Button>
  }
} satisfies Meta<typeof LinearWorkFilters>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Filter Linear work" }));
    const popup = await body.findByRole("dialog", { name: "Filter Linear work" });
    await waitFor(() =>
      expect(
        within(popup).getByRole("searchbox", { name: "Search teams and projects" })
      ).toHaveFocus()
    );
    await userEvent.click(within(popup).getByRole("combobox", { name: "Status" }));
    const list = await body.findByRole("listbox", { name: "Status filter" });
    await userEvent.click(within(list).getByRole("option", { name: "Paused" }));
    await expect(args.refinements!.onChange).toHaveBeenCalledWith({ state: "paused" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Filter Linear work" })).toHaveFocus()
    );
  }
};

export const LoadingChoices: Story = {
  args: {
    refinements: { ...refinements, loading: true, limited: { teams: true, projects: true } }
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Filter Linear work" })
    );
    const popup = await within(canvasElement.ownerDocument.body).findByRole("dialog", {
      name: "Filter Linear work"
    });
    await waitFor(() =>
      expect(within(popup).getByRole("status")).toHaveTextContent("Loading choices…")
    );
  }
};

export const NarrowTouchTargets: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Filter Linear work" })
    );
    const popup = await within(canvasElement.ownerDocument.body).findByRole("dialog", {
      name: "Filter Linear work"
    });
    await waitFor(() => expect(popup).toBeVisible());
    await expect(
      within(popup).getByRole("combobox", { name: "Project" }).getBoundingClientRect().height
    ).toBeGreaterThanOrEqual(44);
    await expect(popup.scrollWidth).toBeLessThanOrEqual(popup.clientWidth);
  }
};

export const Disabled: Story = {
  args: { refinements: undefined, trigger: <Button disabled>Filter Linear work</Button> },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "Filter Linear work" })
    ).toBeDisabled();
  }
};
