import type { Meta, StoryObj } from "@storybook/react-vite";
import { ClipboardListIcon, InboxIcon, LayersIcon } from "lucide-react";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import {
  AvailableWorkPanel,
  type AvailableWorkCaptureState,
  type AzureDevOpsAvailableWorkItem,
  type AzureDevOpsAvailableWorkRefinements,
  type LinearAvailableWorkItem,
  type LinearAvailableWorkRefinements
} from "./available-work-panel";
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
        .getByRole("tab", { name: "PRs, Pull requests" })
        .querySelector('[data-work-kind-icon="pull-request"]')
    ).toBeInTheDocument();
    await expect(canvas.getByRole("tab", { name: "Discuss, Discussions" })).toBeInTheDocument();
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
      name: `Add to another destination for ${item.title}: Add to…`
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
      name: `Add to another destination for ${item.title}: Add to…`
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

export const DiscussionItem: Story = {
  args: {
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
      const tab = canvas.getByRole("tab", { name: "Discuss, Discussions" });
      expect(tab).toBeVisible();
      return tab;
    });
    await expect(canvas.getByRole("tab", { name: "All" })).toBeInTheDocument();
    await expect(canvas.getByRole("tab", { name: "Issues" })).toBeInTheDocument();
    await expect(canvas.getByRole("tab", { name: "PRs, Pull requests" })).toBeInTheDocument();
    await expect(discussions).toHaveTextContent("Discuss");
    await expect(
      discussions.querySelector('[data-work-kind-icon="discussion"]')
    ).toBeInTheDocument();
    await expect(canvas.getByText(/Discussion · Open · Authored/)).toBeVisible();
    await userEvent.click(discussions);
    await expect(onItemKindChange).toHaveBeenCalledWith("discussion");
  }
};

export const DiscussionItemNarrow: Story = {
  ...DiscussionItem,
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("tab", { name: "Discuss, Discussions" })).toBeVisible();
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};

const linearIssue: LinearAvailableWorkItem = {
  id: "10000000-0000-4000-8000-000000000010",
  provider: "linear",
  title: "Review planner interactions",
  itemKind: "issue",
  identifier: "SYN-42",
  workspace: { id: "workspace", name: "Synthetic workspace" },
  teams: [{ id: "team", key: "SYN", name: "Synthetic team" }],
  project: { id: "project", name: "Planner improvements" },
  parentIdentifier: "SYN-1",
  providerState: { name: "In progress", type: "started" },
  relationships: ["assigned"],
  priority: 2,
  estimatePoints: 5,
  dueDate: "2026-10-12",
  startDate: null,
  targetDate: null,
  archivedAt: null,
  accountLabels: ["Synthetic account"],
  externalUrl: "https://linear.app/synthetic/issue/SYN-42",
  stale: false,
  captureHandle: "synthetic-ui-only-handle"
};
const linearProject: LinearAvailableWorkItem = {
  ...linearIssue,
  id: "10000000-0000-4000-8000-000000000011",
  title: "Planner improvements",
  itemKind: "project",
  identifier: null,
  project: null,
  parentIdentifier: null,
  providerState: { name: "Planned", type: "planned" },
  relationships: ["lead", "member"],
  priority: null,
  estimatePoints: null,
  dueDate: null,
  targetDate: { kind: "timeframe", label: "Q4 2026", precision: "quarter" },
  externalUrl: "https://linear.app/synthetic/project/planner-improvements/overview"
};
const linearRefinements: LinearAvailableWorkRefinements = {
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
  workspaces: [linearIssue.workspace],
  accounts: [
    {
      connectionId: "account",
      workspaceId: "workspace",
      label: "Synthetic account",
      state: "healthy"
    }
  ],
  teams: [{ ...linearIssue.teams[0]!, workspaceId: "workspace" }],
  projects: [{ id: "project", workspaceId: "workspace", name: "Planner improvements" }],
  limited: { teams: false, projects: false },
  onChange: fn()
};
const linearSourceTabs = (
  <WorkSourceTabs
    value="linear"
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
      },
      {
        id: "linear",
        label: "Linear",
        icon: <LayersIcon />,
        panelId: "available-work-linear-content"
      }
    ]}
    onValueChange={fn()}
  />
);
const linearArgs = {
  provider: "linear" as const,
  id: "available-work-linear",
  items: [linearIssue, linearProject],
  linear: linearRefinements,
  sourceNavigation: linearSourceTabs,
  onQueryChange: fn(),
  onItemDragStart: fn()
};

export const LinearMixedKinds: Story = {
  args: linearArgs,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getByRole("complementary", { name: "Linear available work" })).toBeVisible()
    );
    await expect(canvas.getByRole("tab", { name: "Linear" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(canvas.getByRole("tab", { name: "Projects" })).toBeVisible();
    await expect(canvas.queryByRole("tab", { name: "PRs, Pull requests" })).not.toBeInTheDocument();
    await expect(canvas.getByText("5 points", { exact: false })).toBeVisible();
    await expect(canvas.getByText("Source target: Q4 2026")).toBeVisible();
    await expect(canvas.getByText("Sub-issue of SYN-1")).toBeVisible();
    await expect(canvas.getByText("Add creates one linked planning task.")).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: `Open ${linearProject.title} in Linear` })
    ).toHaveAttribute("href", linearProject.externalUrl!);
    await userEvent.click(
      canvas.getByRole("button", { name: `Add ${linearProject.title} to Today` })
    );
    await expect(args.onAdd).toHaveBeenCalledWith(linearProject);
    await userEvent.click(canvas.getByRole("tab", { name: "Projects" }));
    await expect(args.linear!.onChange).toHaveBeenCalledWith({
      itemKind: "project",
      unprojectedOnly: false,
      projectId: "all",
      subIssues: "all"
    });
  }
};
export const LinearFilters: Story = {
  args: linearArgs,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement),
      body = within(canvasElement.ownerDocument.body);
    const filter = canvas.getByRole("button", {
      name: "Filter Linear work, no additional filters"
    });
    await userEvent.click(filter);
    const menu = await body.findByRole("dialog", { name: "Filter Linear work" });
    await waitFor(() =>
      expect(
        within(menu).getByRole("searchbox", { name: "Search teams and projects" })
      ).toBeVisible()
    );
    await userEvent.click(within(menu).getByRole("combobox", { name: "Project membership" }));
    const projectMenu = await body.findByRole("listbox", { name: "Project membership filter" });
    await userEvent.click(
      within(projectMenu).getByRole("option", { name: "Issues without a project" })
    );
    await expect(args.linear!.onChange).toHaveBeenCalledWith({
      unprojectedOnly: true,
      projectId: "all",
      itemKind: "issue"
    });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(filter).toHaveFocus());
  }
};
export const LinearUnavailableSource: Story = {
  args: {
    ...linearArgs,
    items: [{ ...linearIssue, stale: true, captureHandle: null, externalUrl: null }]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("link", { name: /in Linear/ })).not.toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: `Add ${linearIssue.title} to Today` })
    ).toBeDisabled();
    await expect(
      canvas.getByRole("button", {
        name: `Add to another destination for ${linearIssue.title}: Add to…`
      })
    ).toBeDisabled();
    await expect(canvasElement.querySelector("[data-available-work-item]")).toHaveAttribute(
      "draggable",
      "false"
    );
  }
};
export const LinearUnknownStatus: Story = {
  args: {
    ...linearArgs,
    items: [
      {
        ...linearIssue,
        providerState: { name: "Future state", type: "unknown" },
        captureHandle: null
      }
    ]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText(/Unsupported source status/)).toBeVisible());
    await expect(
      canvas.getByRole("button", { name: `Add ${linearIssue.title} to Today` })
    ).toBeDisabled();
  }
};
export const LinearPendingRowError: Story = {
  args: {
    ...linearArgs,
    busyItemIds: [linearIssue.id],
    rowErrors: { [linearProject.id]: "Available work changed. Reload and try again." }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: `Adding ${linearIssue.title} to Today` })
    ).toBeDisabled();
    await expect(
      canvas.getByRole("button", { name: `Add ${linearProject.title} to Today` })
    ).toBeEnabled();
    await waitFor(() =>
      expect(canvas.getByText("Available work changed. Reload and try again.")).toBeVisible()
    );
  }
};
export const LinearReadOnlyNarrow: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: { ...linearArgs, readOnly: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const add = canvas.getByRole("button", { name: `Add ${linearProject.title} to Today` });
    await expect(add).toBeDisabled();
    await expect(add.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};
export const LinearLoading: Story = { args: { ...linearArgs, items: [], loading: true } };
export const LinearEmpty: Story = { args: { ...linearArgs, items: [] } };
export const LinearNoMatch: Story = {
  args: { ...linearArgs, items: [], query: "Nothing matches" }
};
export const LinearError: Story = {
  args: {
    ...linearArgs,
    error: "Linear needs attention. Reconnect this account in Settings.",
    onRetry: fn()
  }
};
export const LinearLimitedChoices: Story = {
  args: {
    ...linearArgs,
    linear: { ...linearRefinements, limited: { teams: true, projects: true } }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Filter Linear work, no additional filters" })
    );
    const menu = await within(canvasElement.ownerDocument.body).findByRole("dialog", {
      name: "Filter Linear work"
    });
    await waitFor(() =>
      expect(
        within(menu).getByText("First 100 choices shown. Search names to find more.")
      ).toBeVisible()
    );
    await userEvent.keyboard("{Escape}");
  }
};

export const LinearDark: Story = {
  ...LinearMixedKinds,
  globals: { colorMode: "dark" }
};

export const LinearLoadingMore: Story = {
  args: { ...linearArgs, hasMore: true, loadingMore: true, onLoadMore: fn() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Loading…" })).toBeDisabled();
    await expect(
      canvas.getByRole("button", { name: `Add ${linearProject.title} to Today` })
    ).toBeEnabled();
  }
};

function LinearKeyboardFiltersExample() {
  const [filters, setFilters] = useState(linearRefinements.filters);
  return (
    <AvailableWorkPanel
      {...linearArgs}
      linear={{
        ...linearRefinements,
        filters,
        onChange: (patch) => setFilters((current) => ({ ...current, ...patch }))
      }}
      destinations={[]}
      planningOptions={[]}
      defaultDestinationLabel="Today"
      onAdd={fn()}
      onAddTo={fn()}
      onAddToPlanning={fn()}
    />
  );
}
export const LinearKeyboardFilters: Story = {
  render: () => <LinearKeyboardFiltersExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const filter = canvas.getByRole("button", {
      name: "Filter Linear work, no additional filters"
    });
    filter.focus();
    await userEvent.keyboard("{Enter}");
    const menu = await within(canvasElement.ownerDocument.body).findByRole("dialog", {
      name: "Filter Linear work"
    });
    const search = within(menu).getByRole("searchbox", { name: "Search teams and projects" });
    await waitFor(() => expect(search).toHaveFocus());
    await userEvent.keyboard("Planner");
    await expect(search).toHaveValue("Planner");
    await userEvent.tab();
    const workspace = within(menu).getByRole("combobox", { name: "Workspace" });
    await waitFor(() => expect(workspace).toHaveFocus());
    await userEvent.keyboard("{ArrowDown}");
    await within(canvasElement.ownerDocument.body).findByRole("listbox", {
      name: "Workspace filter"
    });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(workspace).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(filter).toHaveFocus());
  }
};

export const LinearFiltersOpen: Story = {
  args: linearArgs,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: "Filter Linear work, no additional filters"
      })
    );
    const popup = await within(canvasElement.ownerDocument.body).findByRole("dialog", {
      name: "Filter Linear work"
    });
    await waitFor(() => expect(popup).toBeVisible());
  }
};

export const LinearSelectedOutsideChoices: Story = {
  args: {
    ...linearArgs,
    linear: {
      ...linearRefinements,
      filters: {
        ...linearRefinements.filters,
        projectId: "outside-project",
        facetQuery: "Planner"
      },
      limited: { teams: false, projects: true }
    }
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const filter = canvas.getByRole("button", { name: "Filter Linear work, 1 active filter" });
    await userEvent.click(filter);
    const popup = await body.findByRole("dialog", { name: "Filter Linear work" });
    const project = within(popup).getByRole("combobox", { name: "Project" });
    await expect(project).toHaveTextContent("Selected project");
    await userEvent.click(project);
    const list = await body.findByRole("listbox", { name: "Project filter" });
    await expect(within(list).getByRole("option", { name: "Selected project" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await userEvent.click(within(list).getByRole("option", { name: "All projects" }));
    await expect(args.linear!.onChange).toHaveBeenCalledWith({
      projectId: "all",
      unprojectedOnly: false
    });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(filter).toHaveFocus());
  }
};

export const LinearKeyboardAddTo: Story = {
  args: linearArgs,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: `Add to another destination for ${linearProject.title}: Add to…`
    });
    trigger.focus();
    await userEvent.keyboard("{Enter}");
    const picker = await body.findByRole("dialog", { name: "Add to" });
    await waitFor(() => expect(picker).toBeVisible());
    await expect(within(picker).getByRole("button", { name: "Important" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    await expect(args.onAddTo).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await body.findByRole("dialog", { name: "Add to" });
    await waitFor(() => expect(body.getByRole("button", { name: "Important" })).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await expect(args.onAddTo).toHaveBeenCalledWith(linearProject, "important");
    await waitFor(() => expect(trigger).toHaveFocus());
  }
};

function LinearFocusExample() {
  const [items, setItems] = useState([linearIssue, linearProject]);
  return (
    <AvailableWorkPanel
      {...linearArgs}
      items={items}
      destinations={[{ id: "important", label: "Important" }]}
      planningOptions={[]}
      onAdd={(item) => setItems((current) => current.filter(({ id }) => id !== item.id))}
      onAddTo={(item) => setItems((current) => current.filter(({ id }) => id !== item.id))}
      onAddToPlanning={fn()}
      defaultDestinationLabel="Today"
    />
  );
}
export const LinearFocusAfterRemoval: Story = {
  render: () => <LinearFocusExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: `Add ${linearIssue.title} to Today` })
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("link", { name: `Open ${linearProject.title} in Linear` })
      ).toHaveFocus()
    );
    await userEvent.click(
      canvas.getByRole("button", { name: `Add ${linearProject.title} to Today` })
    );
    await waitFor(() =>
      expect(canvas.getByRole("searchbox", { name: "Search available work" })).toHaveFocus()
    );
  }
};

export const LinearFocusAfterPickerCapture: Story = {
  render: () => <LinearFocusExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", {
        name: `Add to another destination for ${linearIssue.title}: Add to…`
      })
    );
    const picker = await within(canvasElement.ownerDocument.body).findByRole("dialog", {
      name: "Add to"
    });
    await userEvent.click(within(picker).getByRole("button", { name: "Important" }));
    await waitFor(() =>
      expect(
        canvas.getByRole("link", { name: `Open ${linearProject.title} in Linear` })
      ).toHaveFocus()
    );
  }
};

export const LinearReducedMotion: Story = {
  ...LinearFiltersOpen,
  parameters: { reducedMotion: "reduce" }
};

export const LinearProjectKindClearsIssueFilters: Story = {
  args: {
    ...linearArgs,
    linear: {
      ...linearRefinements,
      filters: {
        ...linearRefinements.filters,
        itemKind: "issue",
        projectId: "project",
        subIssues: "sub_issues",
        relationship: "assigned",
        state: "triage"
      }
    }
  },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole("tab", { name: "Projects" }));
    await expect(args.linear!.onChange).toHaveBeenCalledWith({
      itemKind: "project",
      projectId: "all",
      unprojectedOnly: false,
      subIssues: "all",
      relationship: "all",
      state: "active"
    });
  }
};

export const LinearIssueKindClearsProjectFilters: Story = {
  args: {
    ...linearArgs,
    linear: {
      ...linearRefinements,
      filters: {
        ...linearRefinements.filters,
        itemKind: "project",
        relationship: "lead",
        state: "planned"
      }
    }
  },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole("tab", { name: "Issues" }));
    await expect(args.linear!.onChange).toHaveBeenCalledWith({
      itemKind: "issue",
      relationship: "all",
      state: "active"
    });
  }
};

export const LinearProjectRefinements: Story = {
  args: {
    ...linearArgs,
    items: [linearProject],
    linear: { ...linearRefinements, filters: { ...linearRefinements.filters, itemKind: "project" } }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: "Filter Linear work, no additional filters" })
    );
    const popup = await body.findByRole("dialog", { name: "Filter Linear work" });
    for (const name of ["Project", "Project membership", "Sub-issues"]) {
      await expect(within(popup).getByRole("combobox", { name })).toBeDisabled();
    }
    await userEvent.click(within(popup).getByRole("combobox", { name: "Status" }));
    const list = await body.findByRole("listbox", { name: "Status filter" });
    await expect(within(list).queryByRole("option", { name: "Triage" })).not.toBeInTheDocument();
    await expect(within(list).getByRole("option", { name: "Planned" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(within(popup).getByRole("combobox", { name: "Status" })).toHaveFocus()
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Filter Linear work, no additional filters" })
      ).toHaveFocus()
    );
  }
};

const originalCapture: AvailableWorkCaptureState = {
  title: linearIssue.title,
  destinationLabel: "Friday, Oct 9",
  status: "unknown"
};
export const LinearOriginalCaptureRetry: Story = {
  args: {
    ...linearArgs,
    defaultDestinationLabel: "Tomorrow",
    captureStates: { [linearIssue.id]: originalCapture },
    rowErrors: {
      [linearIssue.id]:
        "The capture result is unknown. Check the original request before adding again."
    },
    onRetryCapture: fn()
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const retry = canvas.getByRole("button", {
      name: `Retry capture of ${linearIssue.title} to Friday, Oct 9`
    });
    await waitFor(() => expect(retry).toBeVisible());
    await expect(canvas.getByText("Original destination: Friday, Oct 9.")).toBeVisible();
    await expect(
      canvas.getByRole("button", {
        name: `Add to another destination for ${linearIssue.title}: Add to…`
      })
    ).toBeDisabled();
    await expect(
      canvas.queryByRole("button", { name: `Add ${linearIssue.title} to Tomorrow` })
    ).not.toBeInTheDocument();
    await expect(
      canvasElement.querySelector(`[data-available-work-item="${linearIssue.id}"]`)
    ).toHaveAttribute("draggable", "false");
    await expect(
      canvas.getByRole("button", { name: `Add ${linearProject.title} to Tomorrow` })
    ).toBeEnabled();
    await userEvent.click(retry);
    await expect(args.onRetryCapture).toHaveBeenCalledWith(linearIssue.id);
    await expect(args.onAdd).not.toHaveBeenCalled();
    await expect(canvas.queryByRole("region", { name: "Capture status" })).not.toBeInTheDocument();
  }
};
export const LinearOriginalRetryAfterSourceLoss: Story = {
  args: {
    ...LinearOriginalCaptureRetry.args,
    items: [{ ...linearIssue, stale: true, captureHandle: null, externalUrl: null }]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(
        canvas.getByRole("button", {
          name: `Retry capture of ${linearIssue.title} to Friday, Oct 9`
        })
      ).toBeEnabled()
    );
    await expect(canvas.queryByRole("link", { name: /in Linear/ })).not.toBeInTheDocument();
    await expect(
      canvas.getByRole("button", {
        name: `Add to another destination for ${linearIssue.title}: Add to…`
      })
    ).toBeDisabled();
  }
};
export const LinearRetryReadOnlyNarrow: Story = {
  args: { ...LinearOriginalCaptureRetry.args, readOnly: true },
  globals: { viewport: { value: "mobile1", isRotated: false } },
  play: async ({ canvasElement }) => {
    const retry = within(canvasElement).getByRole("button", {
      name: `Retry capture of ${linearIssue.title} to Friday, Oct 9`
    });
    await expect(retry).toBeDisabled();
    await expect(retry.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
};
export const LinearCheckingOriginalCapture: Story = {
  args: {
    ...LinearOriginalCaptureRetry.args,
    captureStates: { [linearIssue.id]: { ...originalCapture, status: "checking" } },
    rowErrors: {}
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", {
        name: `Checking capture of ${linearIssue.title} to Friday, Oct 9`
      })
    ).toBeDisabled();
    await waitFor(() => expect(within(canvasElement).getByText("Checking…")).toBeVisible());
  }
};
export const LinearHiddenCaptureWhileLoading: Story = {
  args: { ...LinearOriginalCaptureRetry.args, items: [], loading: true },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getByRole("region", { name: "Capture status" })).toBeVisible()
    );
    await expect(
      canvas.getByText(`Unconfirmed capture of ${linearIssue.title} to Friday, Oct 9.`)
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: `Retry capture of ${linearIssue.title} to Friday, Oct 9` })
    );
    await expect(args.onRetryCapture).toHaveBeenCalledWith(linearIssue.id);
  }
};
export const LinearHiddenPendingCapture: Story = {
  args: {
    ...LinearOriginalCaptureRetry.args,
    items: [],
    captureStates: { [linearIssue.id]: { ...originalCapture, status: "adding" } }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getByText(`Adding ${linearIssue.title} to Friday, Oct 9.`)).toBeVisible()
    );
    await expect(
      canvas.getByRole("button", { name: `Adding ${linearIssue.title} to Friday, Oct 9` })
    ).toBeDisabled();
  }
};
function LinearHiddenRecoveryExample({ empty = false }: { empty?: boolean }) {
  const [captureStates, setCaptureStates] = useState<
    Readonly<Record<string, AvailableWorkCaptureState>>
  >({ [linearIssue.id]: originalCapture });
  return (
    <AvailableWorkPanel
      {...linearArgs}
      items={empty ? [] : [linearProject]}
      destinations={[]}
      planningOptions={[]}
      captureStates={captureStates}
      onAdd={fn()}
      onAddTo={fn()}
      onAddToPlanning={fn()}
      onRetryCapture={() => setCaptureStates({})}
    />
  );
}
export const LinearHiddenRecoveryFocus: Story = {
  render: () => <LinearHiddenRecoveryExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const retry = canvas.getByRole("button", {
      name: `Retry capture of ${linearIssue.title} to Friday, Oct 9`
    });
    retry.focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(canvas.queryByRole("region", { name: "Capture status" })).not.toBeInTheDocument()
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("link", { name: `Open ${linearProject.title} in Linear` })
      ).toHaveFocus()
    );
  }
};
export const LinearLastRecoveryFocus: Story = {
  render: () => <LinearHiddenRecoveryExample empty />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    canvas
      .getByRole("button", { name: `Retry capture of ${linearIssue.title} to Friday, Oct 9` })
      .focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(canvas.getByRole("searchbox", { name: "Search available work" })).toHaveFocus()
    );
  }
};
export const LinearExplicitDestinationRequired: Story = {
  args: { ...linearArgs, defaultDestinationAvailable: false },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: `Add ${linearIssue.title} to Today` })
    ).toBeDisabled();
    const choose = canvas.getByRole("button", {
      name: `Add to another destination for ${linearIssue.title}: Add to…`
    });
    await expect(choose).toBeEnabled();
    await waitFor(() =>
      expect(canvas.getByText("Choose Add to… to select a destination in this view.")).toBeVisible()
    );
    await userEvent.click(choose);
    const picker = await within(canvasElement.ownerDocument.body).findByRole("dialog", {
      name: "Add to"
    });
    await userEvent.click(within(picker).getByRole("button", { name: "Important" }));
    await expect(args.onAddTo).toHaveBeenCalledWith(linearIssue, "important");
    await expect(args.onAdd).not.toHaveBeenCalled();
    await expect(canvas.getByRole("searchbox", { name: "Search available work" })).toHaveAttribute(
      "maxlength",
      "200"
    );
  }
};

function LinearMovedRecoveryExample() {
  const [hidden, setHidden] = useState(false);
  return (
    <AvailableWorkPanel
      {...linearArgs}
      items={hidden ? [] : [linearIssue, linearProject]}
      destinations={[]}
      planningOptions={[]}
      captureStates={{ [linearIssue.id]: originalCapture }}
      onAdd={fn()}
      onAddTo={fn()}
      onAddToPlanning={fn()}
      onRetryCapture={() => setHidden(true)}
    />
  );
}
export const LinearRecoveryMovedToStatusFocus: Story = {
  render: () => <LinearMovedRecoveryExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    canvas
      .getByRole("button", { name: `Retry capture of ${linearIssue.title} to Friday, Oct 9` })
      .focus();
    await userEvent.keyboard("{Enter}");
    const region = await canvas.findByRole("region", { name: "Capture status" });
    await waitFor(() =>
      expect(
        within(region).getByRole("button", {
          name: `Retry capture of ${linearIssue.title} to Friday, Oct 9`
        })
      ).toHaveFocus()
    );
  }
};
export const LinearHiddenRecoveryNarrow: Story = {
  args: { ...LinearHiddenCaptureWhileLoading.args, loading: false },
  globals: { viewport: { value: "mobile1", isRotated: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const region = canvas.getByRole("region", { name: "Capture status" });
    await waitFor(() => expect(region).toBeVisible());
    const panel = canvas.getByRole("complementary", { name: "Linear available work" });
    await expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
    await expect(
      within(region)
        .getByRole("button", { name: `Retry capture of ${linearIssue.title} to Friday, Oct 9` })
        .getBoundingClientRect().height
    ).toBeGreaterThanOrEqual(44);
  }
};

const azureWorkItem: AzureDevOpsAvailableWorkItem = {
  id: "30000000-0000-4000-8000-000000000001",
  provider: "azure_devops",
  title: "Fix sign-in redirect on expired sessions",
  itemKind: "work_item",
  number: 4182,
  typeLabel: "Bug",
  state: { label: "Committed", category: "in_progress" },
  draft: false,
  relationship: "assigned",
  organization: { id: "30000000-0000-4000-8000-000000000010", name: "Contoso" },
  project: { id: "30000000-0000-4000-8000-000000000011", name: "Planner" },
  repository: null,
  accountLabels: ["Contoso work account"],
  externalUrl: "https://dev.azure.com/contoso/Planner/_workitems/edit/4182",
  stale: false
};
const azurePullRequest: AzureDevOpsAvailableWorkItem = {
  ...azureWorkItem,
  id: "30000000-0000-4000-8000-000000000002",
  title: "Route expired sessions through refresh",
  itemKind: "pull_request",
  number: 77,
  typeLabel: "Pull request",
  state: { label: "active", category: "active" },
  draft: true,
  relationship: "review_requested",
  repository: { id: "30000000-0000-4000-8000-000000000012", name: "web" },
  externalUrl: "https://dev.azure.com/contoso/Planner/_git/web/pullrequest/77"
};
const azureRefinements: AzureDevOpsAvailableWorkRefinements = {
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
  accounts: [
    {
      connectionId: "30000000-0000-4000-8000-000000000020",
      label: "Contoso work account",
      state: "healthy"
    }
  ],
  organizations: [azureWorkItem.organization],
  projects: [{ ...azureWorkItem.project, organizationId: azureWorkItem.organization.id }],
  repositories: [{ ...azurePullRequest.repository!, projectId: azureWorkItem.project.id }],
  workItemTypes: ["Bug", "User Story"],
  itemKinds: ["work_item", "pull_request"],
  onChange: fn()
};
const azureArgs = {
  provider: "azure_devops" as const,
  id: "available-work-azure-devops",
  items: [azureWorkItem, azurePullRequest],
  azureDevOps: azureRefinements,
  sourceNavigation: (
    <WorkSourceTabs
      value="azure_devops"
      tabs={[
        {
          id: "braindump",
          label: "Braindump",
          icon: <InboxIcon />,
          panelId: "available-work-braindump-content"
        },
        {
          id: "azure_devops",
          label: "Azure DevOps",
          icon: <ClipboardListIcon />,
          panelId: "available-work-azure-devops-content"
        }
      ]}
      onValueChange={fn()}
    />
  ),
  onQueryChange: fn(),
  onItemDragStart: fn()
};

export const AzureDevOpsMixedKinds: Story = {
  args: azureArgs,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(
        canvas.getByRole("complementary", { name: "Azure DevOps available work" })
      ).toBeVisible()
    );
    await expect(canvas.getByRole("tab", { name: "Work items" })).toBeVisible();
    await expect(canvas.queryByRole("tab", { name: "Issues" })).not.toBeInTheDocument();
    await expect(canvas.getByText("Bug #4182 · Committed · Assigned to me")).toBeVisible();
    await expect(
      canvas.getByText("Pull request #77 · active · Draft · Review requested")
    ).toBeVisible();
    await expect(canvas.getByText("Contoso · Planner · web")).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: `Open ${azurePullRequest.title} in Azure DevOps` })
    ).toHaveAttribute("href", azurePullRequest.externalUrl);
    await userEvent.click(
      canvas.getByRole("button", { name: `Add ${azureWorkItem.title} to Today` })
    );
    await expect(args.onAdd).toHaveBeenCalledWith(azureWorkItem);
    await userEvent.click(canvas.getByRole("tab", { name: "PRs, Pull requests" }));
    await expect(args.azureDevOps!.onChange).toHaveBeenCalledWith({
      itemKind: "pull_request",
      workItemType: "all"
    });
  }
};

export const AzureDevOpsFilters: Story = {
  args: azureArgs,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement),
      body = within(canvasElement.ownerDocument.body);
    const filter = canvas.getByRole("button", {
      name: "Filter Azure DevOps work, no additional filters"
    });
    await userEvent.click(filter);
    const menu = await body.findByRole("dialog", { name: "Filter Azure DevOps work" });
    await userEvent.click(within(menu).getByRole("combobox", { name: "Status" }));
    const list = await body.findByRole("listbox", { name: "Status filter" });
    await userEvent.click(within(list).getByRole("option", { name: "Draft pull requests" }));
    await expect(args.azureDevOps!.onChange).toHaveBeenCalledWith({
      state: "draft",
      itemKind: "pull_request",
      workItemType: "all"
    });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(filter).toHaveFocus());
  }
};

export const AzureDevOpsStaleWithReposOff: Story = {
  args: {
    ...azureArgs,
    items: [{ ...azureWorkItem, stale: true }],
    azureDevOps: { ...azureRefinements, itemKinds: ["work_item"] }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText(/Last confirmed data/)).toBeVisible());
    await expect(
      canvas.getByRole("button", { name: `Add ${azureWorkItem.title} to Today` })
    ).toBeDisabled();
    await expect(
      canvas.getByRole("button", {
        name: `Add to another destination for ${azureWorkItem.title}: Add to…`
      })
    ).toBeDisabled();
    await expect(canvas.getByRole("tab", { name: "PRs, Pull requests" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
  }
};

export const AzureDevOpsReadOnlyNarrow: Story = {
  args: { ...azureArgs, readOnly: true },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: `Add ${azurePullRequest.title} to Today` })
    ).toBeDisabled();
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};
