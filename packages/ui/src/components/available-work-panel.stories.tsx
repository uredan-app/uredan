import type { Meta, StoryObj } from "@storybook/react-vite";
import { InboxIcon } from "lucide-react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { AvailableWorkPanel } from "./available-work-panel";
import { GitHubIcon } from "./github-icon";
import { WorkSourceTabs } from "./work-source-tabs";

const item = {
  id: "10000000-0000-4000-8000-000000000001",
  provider: "github" as const,
  title: "Add GitHub work sources to Planner and Tasks",
  itemKind: "issue" as const,
  lifecycleState: "open" as const,
  relationship: "assigned" as const,
  repository: { owner: "uredan-app", name: "uredan", number: 344 },
  accountLabels: ["uredan-app"],
  externalUrl: "https://github.com/uredan-app/uredan/issues/344",
  stale: false
};
const seenItem = {
  ...item,
  id: "10000000-0000-4000-8000-000000000002",
  title: "Review planner keyboard behavior",
  repository: { ...item.repository, number: 345 },
  externalUrl: "https://github.com/uredan-app/uredan/issues/345"
};
const onItemKindChange = fn();
const onRelationshipChange = fn();
const onOrganizationChange = fn();
const onRepositoryChange = fn();
const onLifecycleChange = fn();
const onUpdatedChange = fn();
const onSourceChange = fn();
const sourceTabs = (
  <WorkSourceTabs
    value="github"
    tabs={[
      {
        id: "braindump",
        label: "Braindump",
        icon: <InboxIcon />,
        panelId: "available-work-braindump-content"
      },
      {
        id: "github",
        label: "GitHub",
        icon: <GitHubIcon />,
        panelId: "available-work-github-content"
      }
    ]}
    onValueChange={onSourceChange}
  />
);

const meta = {
  title: "Product/AvailableWorkPanel",
  component: AvailableWorkPanel,
  decorators: [
    (Story) => (
      <div className="w-80 max-w-full">
        <Story />
      </div>
    )
  ],
  parameters: { layout: "padded" },
  args: {
    id: "available-work-github",
    items: [item],
    destinations: [{ id: "important", label: "Important" }],
    planningOptions: [
      { value: null, label: "Braindump" },
      { value: "2026-08-25", label: "Today" },
      { value: "2026-08-26", label: "Tomorrow" },
      { value: "2026-09-01", label: "In one week" },
      { value: "backlog:2026-08-24", label: "This week’s backlog" },
      { value: "backlog:2026-08-31", label: "Next week’s backlog" }
    ],
    defaultDestinationLabel: "Today",
    sourceNavigation: sourceTabs,
    onItemKindChange,
    onRelationshipChange,
    onOrganizationChange,
    onRepositoryChange,
    onLifecycleChange,
    onUpdatedChange,
    organizations: ["uredan-app", "enterwell"],
    repositories: [
      { owner: "uredan-app", name: "uredan", sourceContainer: "uredan-app/uredan" },
      { owner: "enterwell", name: "digit", sourceContainer: "enterwell/digit" }
    ],
    onAdd: fn(),
    onAddTo: fn(),
    onAddToPlanning: fn()
  }
} satisfies Meta<typeof AvailableWorkPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("tab", { name: "GitHub" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(
      within(canvas.getByRole("tab", { name: "GitHub" })).getByText("GitHub")
    ).toBeInTheDocument();
    await expect(canvas.queryByRole("heading", { name: "GitHub" })).not.toBeInTheDocument();
    await expect(canvas.queryByText("Available work")).not.toBeInTheDocument();
    await expect(
      canvas.queryByText("Active GitHub items not yet linked to a task.")
    ).not.toBeInTheDocument();
    await expect(
      canvas.getByRole("tab", { name: "Issues" }).querySelector('[data-work-kind-icon="issue"]')
    ).toBeInTheDocument();
    await expect(
      canvas
        .getByRole("tab", { name: "Pull requests" })
        .querySelector('[data-work-kind-icon="pull-request"]')
    ).toBeInTheDocument();
    await expect(canvas.queryByRole("tab", { name: "Discussions" })).not.toBeInTheDocument();
    const filter = canvas.getByRole("button", {
      name: "Filter GitHub work, no additional filters"
    });
    await userEvent.click(filter);
    const documentBody = within(canvasElement.ownerDocument.body);
    const filterMenu = await documentBody.findByRole("menu", {
      name: "Filter GitHub work"
    });
    await userEvent.click(within(filterMenu).getByRole("menuitem", { name: /Relationship.*All/ }));
    const relationshipMenu = await documentBody.findByRole("menu", {
      name: "Relationship filter"
    });
    await expect(
      within(relationshipMenu).getByRole("menuitemradio", { name: "All relationships" })
    ).toBeChecked();
    await userEvent.click(
      within(relationshipMenu).getByRole("menuitemradio", { name: "Review requested" })
    );
    await expect(onRelationshipChange).toHaveBeenCalledWith("review_requested");
    await waitFor(() => expect(filter).toHaveFocus());
    await expect(
      canvas.queryByRole("link", { name: "Manage connections" })
    ).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("tab", { name: "Issues" }));
    await expect(onItemKindChange).toHaveBeenCalledWith("issue");
    const addTo = canvas.getByRole("button", {
      name: `Add ${item.title} to another destination`
    });
    const add = canvas.getByRole("button", { name: `Add ${item.title} to Today` });
    await expect(
      addTo.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    await expect(addTo).not.toHaveClass("border");
    await expect(add.querySelector("svg")).toBeVisible();
    await userEvent.click(add);
    await expect(args.onAdd).toHaveBeenCalledWith(item);
    await expect(canvas.getByRole("link", { name: item.title })).toBeInTheDocument();
  }
};

export const Empty: Story = { args: { items: [] } };

export const NewItems: Story = {
  args: { items: [item, seenItem], newItemIds: [item.id] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const newItem = canvas.getByRole("link", { name: `New item: ${item.title}` });
    const newItemCard = newItem.closest(`[data-available-work-item="${item.id}"]`);
    const marker = newItemCard?.querySelector<HTMLElement>(
      `[data-available-work-new-item="${item.id}"]`
    );

    await expect(newItemCard).not.toBeNull();
    if (!marker) throw new globalThis.Error("New item marker was not rendered.");
    const markerStyle = getComputedStyle(marker);
    const markerRect = marker.getBoundingClientRect();
    await expect(markerRect.width).toBe(6);
    await expect(markerRect.height).toBe(6);
    await expect(markerStyle.visibility).toBe("visible");
    await expect(markerStyle.opacity).toBe("1");
    await expect(markerStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    await expect(markerStyle.backgroundColor).not.toBe("transparent");
    await expect(canvas.getByRole("link", { name: seenItem.title })).toBeInTheDocument();
    await expect(
      canvas.queryByRole("link", { name: `New item: ${seenItem.title}` })
    ).not.toBeInTheDocument();
    await expect(canvasElement.querySelectorAll("[data-available-work-new-item]")).toHaveLength(1);
  }
};

export const PlanningPicker: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);
    const addTo = canvas.getByRole("button", {
      name: `Add ${item.title} to another destination`
    });

    await userEvent.click(addTo);
    let picker = await documentBody.findByRole("dialog", { name: "Add to" });
    await waitFor(() => expect(picker).toBeVisible());
    await expect(within(picker).getByRole("button", { name: "Important" })).toBeVisible();
    await expect(within(picker).getByRole("button", { name: "Braindump" })).toBeVisible();
    await expect(within(picker).getByRole("button", { name: "Tomorrow" })).toBeVisible();
    await expect(within(picker).getByRole("button", { name: "Next week’s backlog" })).toBeVisible();
    await expect(
      within(picker).getByRole("group", { name: "Choose a planned date" })
    ).toBeVisible();

    await userEvent.click(within(picker).getByRole("button", { name: "Important" }));
    await expect(args.onAddTo).toHaveBeenCalledWith(item, "important");

    await userEvent.click(addTo);
    picker = await documentBody.findByRole("dialog", { name: "Add to" });
    await waitFor(() => expect(picker).toBeVisible());
    await userEvent.click(within(picker).getByRole("button", { name: "Tomorrow" }));
    await expect(args.onAddToPlanning).toHaveBeenCalledWith(item, "2026-08-26");

    await userEvent.click(addTo);
    picker = await documentBody.findByRole("dialog", { name: "Add to" });
    await waitFor(() => expect(picker).toBeVisible());
    await userEvent.click(within(picker).getByRole("button", { name: "Next week’s backlog" }));
    await expect(args.onAddToPlanning).toHaveBeenCalledWith(item, "backlog:2026-08-31");

    await userEvent.click(addTo);
    picker = await documentBody.findByRole("dialog", { name: "Add to" });
    await waitFor(() => expect(picker).toBeVisible());
    const calendar = within(picker).getByRole("group", { name: "Choose a planned date" });
    await userEvent.click(within(calendar).getByRole("button", { name: /Sunday, August 30/ }));
    await expect(args.onAddToPlanning).toHaveBeenCalledWith(item, "2026-08-30");

    await userEvent.click(addTo);
    picker = await documentBody.findByRole("dialog", { name: "Add to" });
    await waitFor(() => expect(picker).toBeVisible());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(addTo).toHaveFocus());
  }
};

export const Loading: Story = { args: { items: [], loading: true } };
export const Error: Story = { args: { items: [], error: "GitHub is unavailable.", onRetry: fn() } };
export const Stale: Story = {
  args: { items: [{ ...item, stale: true }] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const staleNotice = canvas.getByText(/Last confirmed data/);
    await expect(staleNotice).toBeInTheDocument();
    await expect(canvas.getByRole("button", { name: `Add ${item.title} to Today` })).toBeDisabled();
  }
};

export const Filtered: Story = {
  args: { relationship: "author" },
  play: async ({ canvasElement }) => {
    const filter = within(canvasElement).getByRole("button", {
      name: "Filter GitHub work, 1 active filter"
    });
    await expect(filter).toHaveAttribute("aria-pressed", "true");
    await expect(filter).toHaveClass("bg-accent", "text-accent-foreground");
  }
};

export const RefinementFilters: Story = {
  args: {
    relationship: "author",
    organization: "uredan-app",
    repository: "uredan-app/uredan",
    lifecycle: "draft",
    updated: "week"
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documentBody = within(canvasElement.ownerDocument.body);
    const filter = canvas.getByRole("button", { name: "Filter GitHub work, 5 active filters" });
    await userEvent.click(filter);
    const menu = await documentBody.findByRole("menu", { name: "Filter GitHub work" });
    await waitFor(() =>
      expect(within(menu).getByRole("menuitem", { name: /Organization.*uredan-app/ })).toBeVisible()
    );
    await expect(
      within(menu).getByRole("menuitem", { name: /Repository.*uredan-app\/uredan/ })
    ).toBeVisible();
    await expect(within(menu).getByRole("menuitem", { name: /Status.*Draft/ })).toBeVisible();
    await expect(
      within(menu).getByRole("menuitem", { name: /Updated.*Past 7 days/ })
    ).toBeVisible();

    await userEvent.click(within(menu).getByRole("menuitem", { name: /Organization/ }));
    const organizationMenu = await documentBody.findByRole("menu", {
      name: "Organization filter"
    });
    await expect(
      within(organizationMenu).getByRole("menuitemradio", { name: "uredan-app" })
    ).toBeChecked();
    await userEvent.click(
      within(organizationMenu).getByRole("menuitemradio", { name: "enterwell" })
    );
    await expect(onOrganizationChange).toHaveBeenCalledWith("enterwell");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(filter).toHaveFocus());
  }
};

export const RailOpen: Story = {
  args: { id: "available-work-github", onClose: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const panel = canvas.getByRole("complementary", { name: "GitHub available work" });
    await expect(panel).toHaveAttribute("data-slot", "side-panel");
    const close = canvas.getByRole("button", { name: "Collapse GitHub source" });
    await userEvent.click(close);
    await expect(args.onClose).toHaveBeenCalledOnce();
  }
};
export const ReadOnlyNarrow: Story = {
  args: { readOnly: true },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: `Add ${item.title} to Today` })).toBeDisabled();
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};

export const DiscussionsEnabled: Story = {
  args: {
    discussionsEnabled: true,
    items: [
      {
        ...item,
        id: "10000000-0000-4000-8000-000000000003",
        title: "Decide GitHub Discussions capture",
        itemKind: "discussion",
        relationship: "author",
        repository: { owner: "uredan-app", name: "uredan", number: 524 },
        externalUrl: "https://github.com/uredan-app/uredan/discussions/524"
      }
    ]
  },
  parameters: { viewport: { defaultViewport: "tablet" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const discussions = await waitFor(() => {
      const tab = canvas.getByRole("tab", { name: "Discussions" });
      expect(tab).toBeVisible();
      return tab;
    });
    await expect(canvas.getByRole("tab", { name: "All" })).toBeInTheDocument();
    await expect(canvas.getByRole("tab", { name: "Issues" })).toBeInTheDocument();
    await expect(canvas.getByRole("tab", { name: "Pull requests" })).toBeInTheDocument();
    await expect(discussions).toHaveTextContent("Discuss");
    await expect(
      discussions.querySelector('[data-work-kind-icon="discussion"]')
    ).toBeInTheDocument();
    await expect(canvas.getByText(/Discussion · Open · Authored/)).toBeVisible();
    await userEvent.click(discussions);
    await expect(onItemKindChange).toHaveBeenCalledWith("discussion");
  }
};

export const DiscussionsEnabledNarrow: Story = {
  ...DiscussionsEnabled,
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("tab", { name: "Discussions" })).toBeVisible();
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};
