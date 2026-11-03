import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { AzureDevOpsWorkFilters } from "./available-work-azure-devops-filters";
import type { AzureDevOpsAvailableWorkRefinements } from "./available-work-panel";
import { Button } from "./button";

const refinements: AzureDevOpsAvailableWorkRefinements = {
  filters: {
    itemKind: "all",
    connectionId: "all",
    organizationId: "all",
    projectId: "all",
    repositoryId: "all",
    workItemType: "all",
    state: "active",
    relationship: "all",
    updated: "any"
  },
  accounts: [{ connectionId: "account", label: "Contoso work account", state: "degraded" }],
  organizations: [{ id: "organization", name: "Contoso" }],
  projects: [{ id: "project", organizationId: "organization", name: "Planner" }],
  repositories: [{ id: "repository", projectId: "project", name: "web" }],
  workItemTypes: ["Bug", "User Story"],
  itemKinds: ["work_item", "pull_request"],
  onChange: fn()
};
const meta = {
  title: "Product/AvailableWorkAzureDevOpsFilters",
  component: AzureDevOpsWorkFilters,
  parameters: { layout: "padded" },
  args: {
    refinements,
    trigger: <Button variant="outline">Filter Azure DevOps work</Button>
  }
} satisfies Meta<typeof AzureDevOpsWorkFilters>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Filter Azure DevOps work" });
    await userEvent.click(trigger);
    const popup = await body.findByRole("dialog", { name: "Filter Azure DevOps work" });
    await expect(within(popup).getByRole("combobox", { name: "Account" })).toHaveTextContent(
      "All accounts"
    );
    await userEvent.click(within(popup).getByRole("combobox", { name: "Work item type" }));
    const list = await body.findByRole("listbox", { name: "Work item type filter" });
    await userEvent.click(within(list).getByRole("option", { name: "Bug" }));
    await expect(args.refinements!.onChange).toHaveBeenCalledWith({
      workItemType: "Bug",
      itemKind: "work_item",
      repositoryId: "all"
    });
    await userEvent.click(within(popup).getByRole("combobox", { name: "Relationship" }));
    const relationships = await body.findByRole("listbox", { name: "Relationship filter" });
    await userEvent.click(within(relationships).getByRole("option", { name: "Created by me" }));
    await expect(args.refinements!.onChange).toHaveBeenCalledWith({ relationship: "author" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};

export const PullRequestsOnly: Story = {
  args: {
    refinements: {
      ...refinements,
      filters: { ...refinements.filters, itemKind: "pull_request" },
      itemKinds: ["pull_request"]
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Filter Azure DevOps work" }));
    const popup = await body.findByRole("dialog", { name: "Filter Azure DevOps work" });
    await expect(within(popup).getByRole("combobox", { name: "Work item type" })).toBeDisabled();
    await userEvent.click(within(popup).getByRole("combobox", { name: "Relationship" }));
    const list = await body.findByRole("listbox", { name: "Relationship filter" });
    await expect(within(list).queryByRole("option", { name: "Assigned to me" })).toBeNull();
    await userEvent.keyboard("{Escape}");
  }
};
