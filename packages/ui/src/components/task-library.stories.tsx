import type { Meta, StoryObj } from "@storybook/react-vite";
import { BookmarkPlusIcon, EllipsisIcon, ListPlusIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { expect, fireEvent, fn, userEvent, within } from "storybook/test";

import { Button } from "./button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";
import { TaskCard } from "./task-card";
import { LabelColorIcon } from "./task-label-picker";
import {
  TaskLibrary,
  type TaskLibraryNavigationSection,
  type TaskLibraryProps
} from "./task-library";

const reorderLists = fn();
const reorderLabels = fn();

const sections: TaskLibraryNavigationSection[] = [
  {
    id: "views",
    label: "Views",
    items: [
      { id: "today", label: "Today", count: 3 },
      { id: "upcoming", label: "Upcoming", count: 8 },
      { id: "all", label: "All", count: 24 },
      { id: "important", label: "Important", count: 2 },
      { id: "overdue", label: "Overdue", count: 1 },
      { id: "completed", label: "Completed", count: 12 }
    ]
  },
  {
    id: "saved",
    label: "Saved views",
    items: [],
    action: (
      <Button type="button" variant="ghost" size="sm" aria-label="Save view" disabled>
        <BookmarkPlusIcon />
        <span className="md:hidden">Save view</span>
      </Button>
    )
  },
  {
    id: "lists",
    label: "Lists",
    items: [
      { id: "braindump", label: "Braindump", count: 6 },
      { id: "list:work", label: "Work", count: 9 },
      { id: "list:home", label: "Home", count: 4 }
    ],
    reorder: { onReorder: reorderLists },
    action: (
      <Button type="button" variant="ghost" size="sm" aria-label="Create a List">
        <ListPlusIcon />
        <span className="md:hidden">List</span>
      </Button>
    )
  },
  {
    id: "labels",
    label: "Labels",
    items: [
      {
        id: "label:focus",
        label: "Focus",
        visual: <LabelColorIcon colorToken="rose" />
      }
    ],
    reorder: { onReorder: reorderLabels },
    action: (
      <Button type="button" variant="ghost" size="sm" aria-label="Create a label">
        <PlusIcon />
        <span className="md:hidden">Label</span>
      </Button>
    )
  },
  {
    id: "lifecycle",
    label: "Manage",
    items: [
      { id: "archived", label: "Archived Lists" },
      { id: "trash", label: "Trash", count: 2 }
    ]
  }
];

const tasks = [
  {
    id: "task-1",
    title: "Prepare weekly review",
    notes: "Bring the open decisions.",
    plannedMinutes: 45,
    priority: "high" as const,
    completed: false,
    rolloverCount: 0,
    listName: "Work",
    dueLabel: "Today, 16:30",
    dueState: "today" as const
  },
  {
    id: "task-2",
    title: "Book the dentist",
    priority: "none" as const,
    completed: false,
    rolloverCount: 0,
    dueLabel: "Yesterday",
    dueState: "overdue" as const
  }
];

function InteractiveTaskLibrary(args: TaskLibraryProps) {
  const [searchValue, setSearchValue] = useState(args.searchValue);
  const [filtersOpen, setFiltersOpen] = useState(args.filtersOpen);

  return (
    <TaskLibrary
      {...args}
      searchValue={searchValue}
      filtersOpen={filtersOpen}
      onSearchValueChange={(value) => {
        setSearchValue(value);
        args.onSearchValueChange(value);
      }}
      onFiltersOpenChange={(open) => {
        setFiltersOpen(open);
        args.onFiltersOpenChange(open);
      }}
    />
  );
}

/** Drives a reload and a repeated failure around a command error, as Tasks does. */
function CommandErrorHarness(args: TaskLibraryProps) {
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState(1);

  return (
    <>
      <div className="flex gap-2 p-3">
        <Button size="sm" variant="outline" onClick={() => setLoading((current) => !current)}>
          {loading ? "Finish reload" : "Start reload"}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setFailure((current) => current + 1)}>
          Fail again
        </Button>
      </div>
      <InteractiveTaskLibrary {...args} loading={loading} commandErrorId={failure} />
    </>
  );
}

/** Removes the Work List while it is the selected view, as Tasks does after a confirmed removal. */
function ListRemovalHarness(args: TaskLibraryProps) {
  const [selectedId, setSelectedId] = useState(args.selectedId);
  const [removed, setRemoved] = useState(false);
  const visibleSections = removed
    ? args.sections.map((section) => ({
        ...section,
        items: section.items.filter((item) => item.id !== "list:work")
      }))
    : args.sections;

  return (
    <>
      <div className="flex gap-2 p-3">
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setRemoved(true);
            setSelectedId("all");
          }}
        >
          Remove Work
        </Button>
      </div>
      <InteractiveTaskLibrary
        {...args}
        sections={visibleSections}
        selectedId={selectedId}
        onSelectedIdChange={(nextId) => {
          setSelectedId(nextId);
          args.onSelectedIdChange(nextId);
        }}
      />
    </>
  );
}

const meta = {
  title: "Product/TaskLibrary",
  component: TaskLibrary,
  parameters: { layout: "fullscreen" },
  render: (args) => <InteractiveTaskLibrary {...args} />,
  args: {
    sections,
    selectedId: "today",
    onSelectedIdChange: fn(),
    title: "Today",
    description: "Overdue, due today, and planned today — each task shown once.",
    searchValue: "",
    onSearchValueChange: fn(),
    onSearch: fn(),
    filtersOpen: false,
    onFiltersOpenChange: fn(),
    activeFilterCount: 0,
    filterControls: (
      <Select value="any">
        <SelectTrigger size="sm" aria-label="Filter by priority">
          <SelectValue>Priority: Any</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="any">Any priority</SelectItem>
          <SelectItem value="high">High priority</SelectItem>
        </SelectContent>
      </Select>
    ),
    resultCount: 2,
    actions: <Button size="sm">New task</Button>,
    overflowAction: (
      <Button variant="ghost" size="icon-sm" aria-label="More task view actions">
        <EllipsisIcon />
      </Button>
    ),
    hasResults: true,
    hasMore: true,
    onLoadMore: fn(),
    children: (
      <div className="grid gap-2">
        {tasks.map((task) => (
          <TaskCard key={task.id} task={task} onEdit={fn()} onToggle={fn()} />
        ))}
      </div>
    )
  }
} satisfies Meta<typeof TaskLibrary>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const navigationSurface = canvasElement.querySelector('[data-slot="task-library-navigation"]');
    const contentSurface = canvasElement.querySelector('[data-slot="task-library-content"]');

    await expect(navigationSurface).toBeVisible();
    await expect(contentSurface).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Upcoming 8" }));
    await expect(args.onSelectedIdChange).toHaveBeenCalledWith("upcoming");
    await expect(
      canvas
        .getByRole("button", { name: "Focus" })
        .querySelector('[data-label-color="rose"][data-label-indicator="tag"]')
    ).toBeInTheDocument();
    await expect(canvas.getByRole("button", { name: "Create a List" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Create a label" })).toBeVisible();
    const workList = canvas.getByRole("button", { name: "Work 9" });
    const homeList = canvas.getByRole("button", { name: "Home 4" });
    await expect(workList).toHaveAttribute("draggable", "true");
    const dataTransfer = new DataTransfer();
    fireEvent.dragStart(workList, { dataTransfer });
    fireEvent.dragOver(homeList, { dataTransfer });
    fireEvent.drop(homeList, { dataTransfer });
    await expect(reorderLists).toHaveBeenCalledWith(["braindump", "list:home", "list:work"]);

    await expect(canvas.queryByRole("searchbox", { name: "Search tasks" })).not.toBeInTheDocument();
    const filters = canvas.getByRole("button", { name: "Filters" });
    await expect(filters.nextElementSibling).toBe(
      canvas.getByRole("button", { name: "More task view actions" })
    );
    await userEvent.click(filters);
    await expect(args.onFiltersOpenChange).toHaveBeenCalledWith(true);
    await expect(filters).toHaveAttribute("aria-expanded", "true");

    const search = canvas.getByRole("searchbox", { name: "Search tasks" });
    await userEvent.type(search, "dentist{Enter}");
    await expect(args.onSearch).toHaveBeenCalledWith("dentist");
    await expect(canvas.getByRole("combobox", { name: "Filter by priority" })).toHaveTextContent(
      "Priority: Any"
    );

    await userEvent.click(filters);
    await expect(filters).toHaveFocus();
    await expect(canvas.queryByRole("searchbox", { name: "Search tasks" })).not.toBeInTheDocument();

    await userEvent.click(canvas.getByRole("button", { name: "Load more" }));
    await expect(args.onLoadMore).toHaveBeenCalled();
  }
};

export const NestedLists: Story = {
  args: {
    selectedId: "list:work",
    title: "Work",
    description: "Tasks in this List.",
    sections: [
      sections[0]!,
      {
        id: "lists",
        label: "Lists",
        items: [
          { id: "list:work", label: "Work", count: 9, depth: 0 },
          { id: "list:clients", label: "Clients", count: 3, depth: 1 },
          { id: "list:home", label: "Home", count: 4, depth: 0 }
        ],
        reorder: { nestable: true, onReorder: reorderLists },
        action: sections.find((section) => section.id === "lists")?.action
      }
    ]
  },
  play: async ({ canvasElement }) => {
    reorderLists.mockClear();
    const canvas = within(canvasElement);
    const workList = canvas.getByRole("button", { name: "Work 9" });
    const homeList = canvas.getByRole("button", { name: "Home 4" });
    const clientsList = canvas.getByRole("button", { name: "Clients 3" });
    await expect(clientsList).toHaveAttribute("data-depth", "1");
    const rect = homeList.getBoundingClientRect();
    const point = {
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2
    };
    const dataTransfer = new DataTransfer();
    fireEvent.dragStart(workList, { dataTransfer, ...point });
    fireEvent.dragOver(homeList, { dataTransfer, ...point });
    fireEvent.drop(homeList, { dataTransfer, ...point });
    await expect(reorderLists).toHaveBeenCalledWith(
      ["list:home", "list:work", "list:clients"],
      [
        { id: "list:home", parentId: null },
        { id: "list:work", parentId: "list:home" },
        { id: "list:clients", parentId: "list:work" }
      ]
    );
  }
};

export const Empty: Story = {
  args: {
    resultCount: 0,
    hasResults: false,
    hasMore: false,
    empty: {
      title: "No overdue tasks",
      description: "Nothing needs your attention here."
    },
    children: undefined
  }
};

export const Loading: Story = {
  args: { loading: true, resultCount: undefined, children: undefined }
};

export const Error: Story = {
  args: {
    error: "Tasks could not be loaded. Your current view has not changed.",
    onRetry: fn(),
    resultCount: undefined,
    children: undefined
  }
};

export const LoadingMore: Story = {
  args: { loadingMore: true }
};

export const ActiveFilters: Story = {
  args: {
    searchValue: "dentist",
    filtersOpen: true,
    activeFilterCount: 1
  }
};

export const StackedFilters: Story = {
  args: {
    filtersOpen: true,
    filterLayout: "stacked"
  }
};

export const ReadOnly: Story = {
  args: { readOnly: true }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector('[data-slot="task-library-navigation"]')
    ).not.toBeVisible();
    await expect(canvasElement.querySelector('[data-slot="task-library-content"]')).toBeVisible();
  }
};

/**
 * Removing the view picked in the compact picker leaves the view Tasks moves to. The picker does
 * not report the removal as a choice of another view, and later choices still navigate.
 */
export const NarrowPickerSelectionRemoved: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: (args) => <ListRemovalHarness {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const picker = canvas.getByRole("combobox", { name: "Task view" });

    await userEvent.click(picker);
    await userEvent.click(await body.findByRole("option", { name: /^Work/ }));
    await expect(args.onSelectedIdChange).toHaveBeenCalledTimes(1);
    await expect(args.onSelectedIdChange).toHaveBeenLastCalledWith("list:work");
    await expect(picker).toHaveTextContent("Work");

    await userEvent.click(canvas.getByRole("button", { name: "Remove Work" }));
    await expect(picker).toHaveTextContent("All");
    await expect(args.onSelectedIdChange).toHaveBeenCalledTimes(1);

    await userEvent.click(picker);
    await userEvent.click(await body.findByRole("option", { name: /^Home/ }));
    await expect(args.onSelectedIdChange).toHaveBeenCalledTimes(2);
    await expect(args.onSelectedIdChange).toHaveBeenLastCalledWith("list:home");
    await expect(picker).toHaveTextContent("Home");
  }
};

const commandFailure =
  "Your latest change could not be saved on this device. Your tasks are unchanged. Try again.";

/** A command's failure above the results, which stay visible and keep their actions. */
export const CommandError: Story = {
  args: { commandError: commandFailure },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const message = canvas.getByRole("alert");

    await expect(message).toHaveTextContent(commandFailure);
    await expect(message).toHaveAttribute("data-slot", "task-library-command-error");
    await expect(canvas.getByText("Prepare weekly review")).toBeVisible();
    await expect(canvas.getByText("Book the dentist")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Load more" })).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    // The message is announced without taking focus.
    await expect(message).not.toHaveFocus();
    await expect(message.contains(document.activeElement)).toBe(false);
  }
};

/** A command's failure above the empty state, which keeps its own guidance. */
export const CommandErrorOverEmpty: Story = {
  args: {
    ...Empty.args,
    commandError: commandFailure
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole("alert")).toHaveTextContent(commandFailure);
    await expect(canvas.getByRole("heading", { name: "No overdue tasks" })).toBeVisible();
  }
};

/** A load error leaves no results to show, so it replaces them and the command error. */
export const CommandErrorWithLoadError: Story = {
  args: {
    ...Error.args,
    commandError: commandFailure
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const alerts = canvas.getAllByRole("alert");

    await expect(alerts).toHaveLength(1);
    await expect(alerts[0]).toHaveTextContent(
      "Tasks could not be loaded. Your current view has not changed."
    );
    await expect(canvas.queryByText(commandFailure)).not.toBeInTheDocument();
    await expect(canvas.getByRole("button", { name: "Try again" })).toBeVisible();
  }
};

/** At 375 px the message wraps inside the results column instead of overflowing it. */
export const CommandErrorNarrow: Story = {
  args: { commandError: commandFailure },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const message = canvas.getByRole("alert");
    const results = canvasElement.querySelector("[data-task-library-results]")!;

    await expect(message).toBeVisible();
    await expect(message.getBoundingClientRect().right).toBeLessThanOrEqual(
      results.getBoundingClientRect().right
    );
    await expect(message.scrollWidth).toBeLessThanOrEqual(message.clientWidth);
    await expect(canvas.getByText("Prepare weekly review")).toBeVisible();
  }
};

/** A reload shows the skeleton below the message, which stays mounted and is not announced again. */
export const CommandErrorWhileReloading: Story = {
  args: { commandError: commandFailure },
  render: (args) => <CommandErrorHarness {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const message = canvas.getByRole("alert");

    await userEvent.click(canvas.getByRole("button", { name: "Start reload" }));
    await expect(canvas.getByText("Loading tasks…")).toBeInTheDocument();
    await expect(canvas.queryByText("Prepare weekly review")).not.toBeInTheDocument();
    await expect(canvas.getByRole("alert")).toBe(message);

    await userEvent.click(canvas.getByRole("button", { name: "Finish reload" }));
    await expect(canvas.getByText("Prepare weekly review")).toBeVisible();
    await expect(canvas.getByRole("alert")).toBe(message);
  }
};

/** The same failure again is a new alert, so it is announced again with the same text. */
export const CommandErrorRepeated: Story = {
  args: { commandError: commandFailure },
  render: (args) => <CommandErrorHarness {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const first = canvas.getByRole("alert");

    await userEvent.click(canvas.getByRole("button", { name: "Fail again" }));
    const second = canvas.getByRole("alert");

    await expect(second).toHaveTextContent(commandFailure);
    await expect(second).not.toBe(first);
    await expect(first.isConnected).toBe(false);
  }
};
