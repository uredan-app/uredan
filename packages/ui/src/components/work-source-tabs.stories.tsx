import type { Meta, StoryObj } from "@storybook/react-vite";
import { InboxIcon, LayersIcon } from "lucide-react";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { AvailableWorkPanel } from "./available-work-panel";
import { BraindumpPanel } from "./braindump-panel";
import { GitHubIcon } from "./github-icon";
import { WorkSourceTabs } from "./work-source-tabs";

const tabs = [
  {
    id: "braindump",
    label: "Braindump",
    icon: <InboxIcon />,
    panelId: "work-source-braindump-content"
  },
  {
    id: "github",
    label: "GitHub",
    icon: <GitHubIcon />,
    panelId: "work-source-github-content"
  }
];

function WorkSourceTabsExample() {
  const [value, setValue] = useState("braindump");
  const activeTab = tabs.find((tab) => tab.id === value);
  return (
    <>
      <WorkSourceTabs value={value} tabs={tabs} onValueChange={setValue} />
      <span id={activeTab?.panelId} className="sr-only">
        {activeTab?.label} source selected
      </span>
    </>
  );
}

function WorkSourceRailExample() {
  const [value, setValue] = useState("braindump");
  const sourceTabs = (
    <WorkSourceTabs
      value={value}
      tabs={tabs}
      onValueChange={(nextValue) => {
        setValue(nextValue);
        requestAnimationFrame(() => {
          document.querySelector<HTMLElement>(`[data-work-source-tab="${nextValue}"]`)?.focus();
        });
      }}
    />
  );

  return value === "github" ? (
    <AvailableWorkPanel
      id="work-source-github"
      sourceNavigation={sourceTabs}
      items={[
        {
          id: "10000000-0000-4000-8000-000000000001",
          provider: "github",
          title: "Move available work into source tabs",
          itemKind: "issue",
          lifecycleState: "open",
          relationship: "author",
          repository: { owner: "uredan-app", name: "uredan", number: 501 },
          accountLabels: ["uredan-app"],
          externalUrl: "https://github.com/uredan-app/uredan/issues/501",
          stale: false
        }
      ]}
      destinations={[]}
      planningOptions={[
        { value: null, label: "Braindump" },
        { value: "2026-08-25", label: "Today" },
        { value: "2026-08-26", label: "Tomorrow" },
        { value: "backlog:2026-08-24", label: "This week’s backlog" },
        { value: "backlog:2026-08-31", label: "Next week’s backlog" }
      ]}
      defaultDestinationLabel="Braindump"
      onAdd={() => undefined}
      onAddTo={() => undefined}
      onAddToPlanning={() => undefined}
      onItemKindChange={() => undefined}
      onRelationshipChange={() => undefined}
      onQueryChange={() => undefined}
    />
  ) : (
    <BraindumpPanel
      id="work-source-braindump"
      sourceNavigation={sourceTabs}
      tasks={[]}
      onAddTask={() => undefined}
    />
  );
}

const meta = {
  title: "Product/WorkSourceTabs",
  component: WorkSourceTabs,
  render: () => <WorkSourceTabsExample />,
  decorators: [
    (Story) => (
      <div className="w-80 rounded-xl border bg-background/80">
        <Story />
      </div>
    )
  ],
  args: {
    value: "braindump",
    tabs,
    onValueChange: () => undefined
  }
} satisfies Meta<typeof WorkSourceTabs>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const braindump = canvas.getByRole("tab", { name: "Braindump" });
    const github = canvas.getByRole("tab", { name: "GitHub" });
    const tablist = canvas.getByRole("tablist", { name: "Work sources" });

    await expect(braindump).toHaveAttribute("aria-selected", "true");
    await expect(github).toHaveAttribute("aria-selected", "false");
    await expect(tablist.getBoundingClientRect().height).toBe(44);
    await expect(braindump.getBoundingClientRect().height).toBe(28);
    await expect(github.getBoundingClientRect().height).toBe(28);
    await expect(canvasElement.querySelector('[data-slot="work-source-tabs"]')).not.toHaveClass(
      "border-b"
    );
    await expect(braindump.querySelector('[data-work-source-visual="braindump"]')).toHaveClass(
      "bg-secondary",
      "text-secondary-foreground"
    );
    await expect(within(braindump).getByText("Braindump")).toBeVisible();
    await expect(within(github).queryByText("GitHub")).not.toBeInTheDocument();
    await braindump.focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(github).toHaveFocus();
    await expect(github).toHaveAttribute("aria-selected", "true");
    await expect(github).toHaveAttribute("aria-controls", "work-source-github-content");
    await expect(within(github).getByText("GitHub")).toBeVisible();
    await expect(within(braindump).queryByText("Braindump")).not.toBeInTheDocument();
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("tablist", { name: "Work sources" }).getBoundingClientRect()
        .height
    ).toBe(44);
    const tabsInCanvas = within(canvasElement).getAllByRole("tab");
    for (const tab of tabsInCanvas) {
      const bounds = tab.getBoundingClientRect();
      await expect(bounds.width).toBeGreaterThanOrEqual(44);
      await expect(bounds.height).toBeGreaterThanOrEqual(44);
      const visual = tab.querySelector<HTMLElement>("[data-work-source-visual]");
      await expect(visual?.getBoundingClientRect().height).toBe(28);
    }
    await expect(within(tabsInCanvas[0]!).getByText("Braindump")).toBeVisible();
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};

export const RailJourney: Story = {
  render: () => (
    <div className="h-[34rem]">
      <WorkSourceRailExample />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvas.getByRole("complementary", { name: "Braindump" })).toBeVisible()
    );

    await userEvent.click(canvas.getByRole("tab", { name: "GitHub" }));
    await waitFor(() =>
      expect(canvas.getByRole("complementary", { name: "GitHub available work" })).toBeVisible()
    );
    await expect(canvas.getByRole("tab", { name: "GitHub" })).toHaveFocus();
    await expect(
      within(canvas.getByRole("tab", { name: "GitHub" })).getByText("GitHub")
    ).toBeVisible();
    await expect(canvas.queryByRole("heading", { name: "GitHub" })).not.toBeInTheDocument();
    await expect(
      canvas.queryByText("Active GitHub items not yet linked to a task.")
    ).not.toBeInTheDocument();
    await expect(canvas.getByRole("tab", { name: "Issues" })).toBeVisible();
    await expect(canvas.getByRole("tab", { name: "PRs, Pull requests" })).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Filter GitHub work, no additional filters" })
    ).toBeVisible();
    await expect(
      canvas.queryByRole("link", { name: "Manage connections" })
    ).not.toBeInTheDocument();

    await userEvent.click(canvas.getByRole("tab", { name: "Braindump" }));
    await waitFor(() =>
      expect(canvas.getByRole("complementary", { name: "Braindump" })).toBeVisible()
    );
    await expect(canvas.getByRole("tab", { name: "Braindump" })).toHaveFocus();
    await expect(canvas.getByRole("textbox", { name: "Add task to Braindump" })).toBeVisible();
  }
};

export const DisabledSource: Story = {
  args: {
    tabs: [tabs[0]!, { ...tabs[1]!, disabled: true }]
  },
  render: (args) => (
    <>
      <WorkSourceTabs {...args} />
      <span id={tabs[0]!.panelId} className="sr-only">
        Braindump source selected
      </span>
    </>
  ),
  play: async ({ canvasElement }) => {
    const github = within(canvasElement).getByRole("tab", { name: "GitHub" });
    await expect(github).toHaveAttribute("aria-disabled", "true");
  }
};

export const NewItems: Story = {
  args: {
    tabs: [tabs[0]!, { ...tabs[1]!, hasNewItems: true }]
  },
  render: (args) => (
    <>
      <WorkSourceTabs {...args} />
      <span id="work-source-braindump-content" className="sr-only">
        Braindump source selected
      </span>
      <span id="work-source-github-content" className="sr-only">
        GitHub source
      </span>
    </>
  ),
  play: async ({ canvasElement }) => {
    const github = within(canvasElement).getByRole("tab", { name: "GitHub, new items" });
    await expect(github.querySelector('[data-work-source-new-items="github"]')).toBeVisible();
    await expect(github).toHaveAttribute("aria-selected", "false");
  }
};

export const ManySourcesWrap: Story = {
  render: () => (
    <div className="w-40">
      <WorkSourceTabs
        value="braindump"
        tabs={[
          ...tabs,
          ...Array.from({ length: 6 }, (_, index) => ({
            id: `source-${index}`,
            label: `Source ${index + 1}`,
            icon: <InboxIcon />,
            panelId: `work-source-${index}-content`
          }))
        ]}
        onValueChange={() => undefined}
      />
      <span id="work-source-braindump-content" className="sr-only">
        Braindump source selected
      </span>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const sourceTabs = within(canvasElement).getAllByRole("tab");
    await expect(sourceTabs.at(-1)!.offsetTop).toBeGreaterThan(sourceTabs[0]!.offsetTop);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};

export const Dark: Story = {
  globals: { colorMode: "dark" }
};

export const ReducedMotion: Story = {
  parameters: { reducedMotion: "reduce" }
};

const dragTabs = [
  { ...tabs[0]!, dropDestination: true },
  tabs[1]!,
  {
    id: "linear",
    label: "Linear",
    icon: <LayersIcon />,
    panelId: "work-source-linear-content"
  }
];

export const DragDestination: Story = {
  args: { value: "linear", tabs: dragTabs, onValueChange: fn() },
  render: (args) => (
    <>
      <WorkSourceTabs {...args} />
      {args.tabs.map((tab) => (
        <span key={tab.id} id={tab.panelId} className="sr-only">
          {tab.label} source
        </span>
      ))}
    </>
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const braindump = canvas.getByRole("tab", { name: "Braindump" });
    const linear = canvas.getByRole("tab", { name: "Linear" });
    await expect(braindump).toHaveAttribute("data-work-source-drop-destination", "braindump");
    await expect(braindump).toHaveAccessibleDescription("Drop work into Braindump.");
    await expect(within(braindump).getByText("Braindump")).toBeVisible();
    await userEvent.hover(braindump);
    await expect(linear).toHaveAttribute("aria-selected", "true");
    await expect(braindump).toHaveAttribute("aria-selected", "false");
    await expect(args.onValueChange).not.toHaveBeenCalled();
    await braindump.focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(canvas.getByRole("tab", { name: "GitHub" })).toHaveFocus();
    await expect(args.onValueChange).toHaveBeenCalledWith("github");
  }
};

export const DragTarget: Story = {
  ...DragDestination,
  args: {
    ...DragDestination.args,
    tabs: [{ ...dragTabs[0]!, dropTarget: true }, ...dragTabs.slice(1)]
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const braindump = canvas.getByRole("tab", { name: "Braindump" });
    await expect(braindump).toHaveAttribute("data-work-source-drop-target", "true");
    await expect(braindump).toHaveAttribute("aria-selected", "false");
    await expect(canvas.getByRole("tab", { name: "Linear" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
  }
};

export const DisabledDragDestination: Story = {
  ...DragDestination,
  args: {
    ...DragDestination.args,
    tabs: [{ ...dragTabs[0]!, disabled: true, dropTarget: true }, ...dragTabs.slice(1)]
  },
  play: async ({ canvasElement }) => {
    const braindump = within(canvasElement).getByRole("tab", { name: "Braindump" });
    await expect(braindump).toHaveAttribute("aria-disabled", "true");
    await expect(braindump).not.toHaveAttribute("data-work-source-drop-destination");
    await expect(braindump).not.toHaveAttribute("data-work-source-drop-target");
    await expect(braindump).not.toHaveAttribute("aria-description");
  }
};

export const NarrowDragDestination: Story = {
  ...DragTarget,
  globals: { viewport: { value: "mobile1", isRotated: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const tab of canvas.getAllByRole("tab")) {
      const bounds = tab.getBoundingClientRect();
      await expect(bounds.width).toBeGreaterThanOrEqual(44);
      await expect(bounds.height).toBeGreaterThanOrEqual(44);
    }
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
    await expect(canvas.getByRole("tab", { name: "Linear" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
  }
};

export const DarkDragTarget: Story = { ...DragTarget, globals: { colorMode: "dark" } };
export const ReducedMotionDragTarget: Story = {
  ...DragTarget,
  parameters: { reducedMotion: "reduce" },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-work-source-visual="braindump"]')).toHaveClass(
      "motion-reduce:transition-none"
    );
  }
};
