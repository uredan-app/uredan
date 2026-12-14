import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, spyOn, userEvent, waitFor, within } from "storybook/test";
import { useState } from "react";

import {
  QuickAddPanel,
  type QuickAddDraftOperation,
  type QuickAddFollowUp,
  type QuickAddPanelProps,
  type QuickAddValue
} from "./quick-add-panel";
import {
  TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
  TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE,
  TaskAttachmentDraftError
} from "./task-attachment-drafts";

const planningOptions = [
  { label: "Today", value: "2026-07-29" },
  { label: "Tomorrow", value: "2026-07-30" },
  { label: "This week’s backlog", value: "backlog:2026-07-27" },
  { label: "Remove from plan", value: null }
];

const dueOptions = [
  { label: "Today", value: "2026-07-29" },
  { label: "Tomorrow", value: "2026-07-30" },
  { label: "This weekend", value: "2026-08-02" },
  { label: "No due date", value: null }
];

const labelOptions = [
  { id: "label-focus", name: "Focus", version: 1 },
  { id: "label-waiting", name: "Waiting", version: 2 }
];

const retryLabels = fn(() => Promise.resolve());
const githubItem = {
  id: "10000000-0000-4000-8000-000000000344",
  provider: "github" as const,
  title: "Implement GitHub work sources",
  itemKind: "issue" as const,
  lifecycleState: "open" as const,
  relationship: "assigned" as const,
  repository: { owner: "uredan-app", name: "uredan", number: 344 },
  accountLabels: ["uredan-app"],
  externalUrl: "https://github.com/uredan-app/uredan/issues/344",
  stale: false
};

function RemountingQuickAdd(props: QuickAddPanelProps) {
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState<QuickAddValue>();
  const [operation, setOperation] = useState<QuickAddDraftOperation | null>(null);
  const [followUps, setFollowUps] = useState<QuickAddFollowUp[]>([]);
  return (
    <div>
      <button type="button" onClick={() => setOpen((current) => !current)}>
        {open ? "Close panel" : "Open panel"}
      </button>
      {open ? (
        <QuickAddPanel
          {...props}
          initialDraft={draft}
          onDraftChange={setDraft}
          initialOperation={operation}
          onOperationChange={setOperation}
          initialFollowUps={followUps}
          onFollowUpsChange={setFollowUps}
        />
      ) : null}
    </div>
  );
}

/** Skips the screen-reader status region, which repeats the visible message. */
const VISIBLE_ONLY = '[role="status"], script, style';

const meta = {
  title: "Product/QuickAddPanel",
  component: QuickAddPanel,
  parameters: { layout: "centered" },
  decorators: [
    (Story) => (
      <div className="w-[min(35rem,calc(100vw-1rem))]">
        <Story />
      </div>
    )
  ],
  args: {
    listOptions: [
      { id: "work", name: "Work", icon: "briefcase" },
      { id: "home", name: "Home", icon: null }
    ],
    labelOptions,
    planningOptions,
    dueOptions,
    onSubmit: fn()
  }
} satisfies Meta<typeof QuickAddPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });

    await expect(title).toHaveAttribute("contenteditable", "true");
    await userEvent.type(title, "Call the dentist");
    await userEvent.click(canvas.getByRole("button", { name: "Add task" }));

    await expect(args.onSubmit).toHaveBeenCalledWith(
      {
        title: "Call the dentist",
        listId: null,
        plannedDestination: null,
        dueDate: null,
        dueTime: null,
        priority: "none",
        plannedMinutes: null,
        labelIds: []
      },
      {
        createMutationId: expect.any(String),
        labelAssignmentIdempotencyKey: expect.any(String)
      },
      [],
      null
    );
    await expect(title).toHaveValue("");
    await waitFor(() => expect(title).toHaveFocus());
  }
};

export const WrappedTitle: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" }) as HTMLTextAreaElement;
    const initialHeight = title.getBoundingClientRect().height;
    const longTitle =
      "Prepare the detailed handoff notes for the launch review with every remaining decision and owner included before tomorrow morning";

    await userEvent.type(title, longTitle);
    await waitFor(() =>
      expect(title.getBoundingClientRect().height).toBeGreaterThan(initialHeight)
    );
    await expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth + 1);
    await userEvent.keyboard("{Enter}");

    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ title: longTitle }),
      expect.any(Object),
      [],
      null
    );
    await expect(title).toHaveValue("");
  }
};

export const ExactGitHubUrl: Story = {
  args: {
    initialDraft: {
      title: githubItem.externalUrl,
      listId: null,
      plannedDestination: null,
      dueDate: null,
      dueTime: null,
      priority: "none",
      plannedMinutes: null,
      labelIds: []
    },
    resolveSourceSuggestion: fn(async () => githubItem),
    onSubmit: fn()
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Use GitHub item" }));
    await expect(canvas.getByRole("textbox", { name: "Task title" })).toHaveValue(githubItem.title);
    await expect(canvas.getByText(/uredan-app\/uredan#344/)).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Add task" }));
    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ title: githubItem.title }),
      expect.any(Object),
      [],
      githubItem
    );
  }
};

export const ProgressiveDetails: Story = {
  args: {
    labelOptions: [
      ...labelOptions,
      { id: "label-review", name: "Review", version: 1, listId: "work" }
    ]
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Add details" }));

    await expect(canvas.getByText("List")).toBeVisible();
    const listTrigger = canvas.getByRole("combobox", { name: "List" });
    await expect(listTrigger).toHaveTextContent("No list");
    await expect(listTrigger.querySelector('[data-task-list-icon="none"]')).not.toBeInTheDocument();
    await expect(canvas.getByText("Planned")).toBeVisible();
    await expect(canvas.getByText("Due")).toBeVisible();
    await expect(canvas.getByText("Planned time")).toBeVisible();
    await expect(canvas.getByRole("button", { name: /^Planned time: Not set/ })).toBeVisible();
    await expect(canvas.getByRole("heading", { name: "Labels" })).toBeVisible();
    await userEvent.click(listTrigger);
    await userEvent.click(await body.findByRole("option", { name: "Work" }));
    await expect(canvas.getByRole("group", { name: "Global labels" })).toBeVisible();
    await expect(canvas.getByRole("group", { name: "Work labels" })).toBeVisible();
    await userEvent.click(canvas.getByRole("checkbox", { name: "Apply Review" }));
    await userEvent.type(canvas.getByRole("searchbox", { name: "Search labels" }), "Focus{enter}");
    await expect(args.onSubmit).not.toHaveBeenCalled();
  }
};

export const SmartDirectives: Story = {
  args: {
    onSubmit: fn(),
    labelOptions: [
      ...labelOptions,
      { id: "label-review", name: "Review", version: 1, listId: "work" }
    ]
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });

    await userEvent.type(title, "Prepare launch #wor");
    await userEvent.keyboard("{Enter}");
    await expect(title).toHaveValue("Prepare launch ");
    await userEvent.type(title, "@rev");
    await userEvent.keyboard("{Enter}");
    await expect(title).toHaveValue("Prepare launch ");
    await userEvent.type(title, "!h");
    await userEvent.keyboard("{Enter}");
    await expect(title).toHaveValue("Prepare launch ");
    await userEvent.type(title, "!help");
    await userEvent.click(canvas.getByRole("button", { name: "Add task" }));

    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Prepare launch !help",
        listId: "work",
        priority: "high",
        labelIds: ["label-review"]
      }),
      expect.any(Object),
      [],
      null
    );
  }
};

export const RejectedSubmit: Story = {
  args: {
    onSubmit: fn(() => Promise.reject(new Error("Network unavailable")))
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });

    await userEvent.type(title, "Keep this draft");
    await userEvent.click(canvas.getByRole("button", { name: "Add task" }));

    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "This task could not be created. Your draft is still here."
    );
    await expect(title).toHaveValue("Keep this draft");
  }
};

export const ClearDraft: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });

    await userEvent.type(title, "Discard this local draft");
    await userEvent.click(canvas.getByRole("button", { name: "Clear draft" }));

    await expect(title).toHaveValue("");
    await waitFor(() => expect(title).toHaveFocus());
    await expect(canvas.queryByRole("button", { name: "Clear draft" })).not.toBeInTheDocument();
  }
};

export const RetainedDraft: Story = {
  args: {
    initialDraft: {
      title: "Return to this thought",
      listId: null,
      plannedDestination: null,
      dueDate: null,
      dueTime: null,
      priority: "none",
      plannedMinutes: null,
      labelIds: []
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("textbox", { name: "Task title" })).toHaveValue(
      "Return to this thought"
    );
    await expect(canvas.getByRole("button", { name: "Clear draft" })).toBeVisible();
  }
};

export const LocalCommitDoesNotBlockQuickAdd: Story = {
  args: {
    onSubmit: fn(() => new Promise<void>(() => undefined))
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByRole("textbox", { name: "Task title" }), "Saving task");
    await userEvent.click(canvas.getByRole("button", { name: "Add task" }));

    const title = canvas.getByRole("textbox", { name: "Task title" });
    await expect(title).toHaveValue("");
    await expect(title).not.toHaveAttribute("readonly");
    await expect(title.closest("form")).not.toHaveAttribute("aria-busy");
    await userEvent.type(title, "Another task");
    await expect(canvas.getByRole("button", { name: "Add task" })).toBeEnabled();
  }
};

export const OfflineQueue: Story = {
  args: {
    offline: true,
    initialDraft: {
      title: "",
      listId: "work",
      plannedDestination: "2026-07-30",
      dueDate: "2026-08-02",
      dueTime: "09:30",
      priority: "high",
      plannedMinutes: 30,
      labelIds: ["label-focus"]
    }
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("textbox", { name: "Task title" })).not.toHaveAttribute(
      "contenteditable"
    );
    await expect(canvas.getByRole("button", { name: "Fewer details" })).toBeEnabled();
    await userEvent.type(canvas.getByRole("textbox", { name: "Task title" }), "Capture offline");
    await userEvent.click(canvas.getByRole("button", { name: "Queue task" }));
    await expect(args.onSubmit).toHaveBeenCalledWith(
      {
        title: "Capture offline",
        listId: "work",
        plannedDestination: "2026-07-30",
        dueDate: "2026-08-02",
        dueTime: "09:30",
        priority: "high",
        plannedMinutes: 30,
        labelIds: ["label-focus"]
      },
      {
        createMutationId: expect.any(String),
        labelAssignmentIdempotencyKey: expect.any(String)
      },
      [],
      null
    );
  }
};

export const CreatedWithLabelsPending: Story = {
  args: {
    onSubmit: fn(async () => ({
      followUp: {
        id: "created-task",
        message: "Task created, but its labels still need to be applied.",
        retry: retryLabels
      }
    }))
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });
    await userEvent.type(title, "First task");
    await userEvent.click(canvas.getByRole("button", { name: "Add task" }));

    await expect(title).toHaveValue("");
    await userEvent.type(title, "A different draft");
    await userEvent.click(canvas.getByRole("button", { name: "Retry" }));

    await expect(retryLabels).toHaveBeenCalledTimes(1);
    await expect(args.onSubmit).toHaveBeenCalledTimes(1);
    await expect(title).toHaveValue("A different draft");
  }
};

export const ReorderedLabelRetry: Story = {
  args: {
    onSubmit: fn(() => Promise.reject(new Error("Create timed out")))
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByRole("textbox", { name: "Task title" }), "Stable retry");
    await userEvent.click(canvas.getByRole("button", { name: "Add details" }));
    await userEvent.type(canvas.getByRole("searchbox", { name: "Search labels" }), "Waiting");
    await userEvent.click(canvas.getByRole("checkbox", { name: "Apply Waiting" }));
    await userEvent.clear(canvas.getByRole("searchbox", { name: "Search labels" }));
    await userEvent.click(canvas.getByRole("checkbox", { name: "Apply Focus" }));
    await userEvent.click(canvas.getByRole("button", { name: "Add task" }));

    const firstKeys = args.onSubmit.mock.calls[0]?.[1];
    await userEvent.click(canvas.getByRole("checkbox", { name: "Apply Focus" }));
    await userEvent.click(canvas.getByRole("checkbox", { name: "Apply Focus" }));
    await userEvent.click(canvas.getByRole("button", { name: "Add task" }));

    await expect(args.onSubmit).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ labelIds: ["label-focus", "label-waiting"] }),
      firstKeys,
      [],
      null
    );
    await expect(args.onSubmit).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ labelIds: ["label-focus", "label-waiting"] }),
      firstKeys,
      [],
      null
    );
  }
};

export const RemountedCreateRetry: Story = {
  args: {
    onSubmit: fn(() => Promise.reject(new Error("Create timed out")))
  },
  render: (args) => <RemountingQuickAdd {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByRole("textbox", { name: "Task title" }), "Keep operation");
    await userEvent.click(canvas.getByRole("button", { name: "Add task" }));
    const firstKeys = args.onSubmit.mock.calls[0]?.[1];

    await userEvent.click(canvas.getByRole("button", { name: "Close panel" }));
    await userEvent.click(canvas.getByRole("button", { name: "Open panel" }));
    await expect(canvas.getByRole("textbox", { name: "Task title" })).toHaveValue("Keep operation");
    await userEvent.click(canvas.getByRole("button", { name: "Add task" }));

    await expect(args.onSubmit).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ title: "Keep operation" }),
      firstKeys,
      [],
      null
    );
  }
};

export const ReadOnly: Story = {
  args: { readOnly: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });
    await expect(title).toBeDisabled();
    await expect(title).not.toHaveAttribute("contenteditable");
    await expect(canvas.getByRole("button", { name: "Add task" })).toBeDisabled();
    await expect(canvas.getByText(/unavailable while your planner is read-only/)).toBeVisible();
  }
};

export const DroppedAttachment: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });
    const transfer = new DataTransfer();
    transfer.items.add(new File(["brief"], "project-brief.pdf", { type: "application/pdf" }));

    title.dispatchEvent(
      new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer })
    );
    title.dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer })
    );

    await expect(await canvas.findByText("project-brief.pdf")).toBeVisible();
    await waitFor(() => expect(title).toHaveFocus());
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } }
};

export const OfflineFilesSavedOnDevice: Story = {
  args: { offline: true, attachmentsSavedOnDevice: true, onSubmit: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });
    await expect(canvas.getByText(/Task details and files are saved on this device/)).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Attach files" })).toBeEnabled();

    const transfer = new DataTransfer();
    transfer.items.add(new File(["brief"], "project-brief.pdf", { type: "application/pdf" }));
    title.dispatchEvent(
      new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer })
    );
    title.dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer })
    );
    await expect(await canvas.findByText("project-brief.pdf")).toBeVisible();
    await expect(canvas.getByText("Uploads when online")).toBeVisible();

    await userEvent.type(title, "Read the brief");
    await userEvent.click(canvas.getByRole("button", { name: "Queue task" }));
    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Read the brief" }),
      expect.any(Object),
      [expect.objectContaining({ kind: "file" })],
      null
    );
  }
};

export const OfflineImageUrlStaysText: Story = {
  args: { offline: true, attachmentsSavedOnDevice: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });
    await userEvent.click(title);
    await userEvent.paste("https://images.example.test/garden.jpg");
    await expect(title).toHaveValue("https://images.example.test/garden.jpg");
    await expect(
      canvas.getByText(/Images from links are added when online\./, { ignore: VISIBLE_ONLY })
    ).toBeVisible();

    // The hint describes the link in the title, so it goes when the link does.
    await userEvent.clear(title);
    await userEvent.type(title, "Water the plants");
    await expect(
      canvas.queryByText(/Images from links are added when online\./, { ignore: VISIBLE_ONLY })
    ).not.toBeInTheDocument();
  }
};

/** The feature flag alone changes nothing online: an image URL still becomes a chip (ADR 0024). */
export const OnlineImageUrlWithSavedOnDevice: Story = {
  args: { attachmentsSavedOnDevice: true, onSubmit: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });
    await userEvent.click(title);
    await userEvent.paste("https://images.example.test/garden.jpg");
    await expect(title).toHaveValue("");
    await expect(canvas.getByText("images.example.test")).toBeVisible();

    await userEvent.type(title, "Review garden photo");
    await userEvent.click(canvas.getByRole("button", { name: "Add task" }));
    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Review garden photo" }),
      expect.any(Object),
      [expect.objectContaining({ kind: "image_url" })],
      null
    );
  }
};

/** Quick Add with Track E's feature enabled, and a switch for the device's connection. */
function ConnectivityQuickAdd(props: QuickAddPanelProps) {
  const [offline, setOffline] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOffline((current) => !current)}>
        {offline ? "Go online" : "Go offline"}
      </button>
      <QuickAddPanel {...props} attachmentsSavedOnDevice offline={offline} />
    </div>
  );
}

/**
 * An image URL staged online is not queued when the device goes offline (ADR 0056 A3): its chip
 * says it needs a connection, and submit stops on that chip until it is removed.
 */
export const OfflineImageUrlDraftWaits: Story = {
  args: { onSubmit: fn() },
  render: (args) => <ConnectivityQuickAdd {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });
    await userEvent.click(title);
    await userEvent.paste("https://images.example.test/garden.jpg");
    await expect(canvas.getByText("images.example.test")).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Go offline" }));
    await expect(canvas.getByText("Needs a connection")).toBeVisible();
    await userEvent.type(title, "Garden");
    await userEvent.click(canvas.getByRole("button", { name: "Queue task" }));

    await expect(args.onSubmit).not.toHaveBeenCalled();
    const remove = canvas.getByRole("button", { name: "Remove images.example.test" });
    await expect(remove).toHaveAccessibleDescription(TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE);
    await waitFor(() =>
      expect(canvas.getByRole("status")).toHaveTextContent(
        TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE
      )
    );

    remove.focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(canvas.getByRole("button", { name: "Attach files" })).toHaveFocus());
    await userEvent.click(canvas.getByRole("button", { name: "Queue task" }));
    await expect(args.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Garden" }),
      expect.any(Object),
      [],
      null
    );
  }
};

const refuseAttachments = fn(
  async (_value: QuickAddValue, _keys: unknown, attachments: Array<{ id: string }>) => {
    throw new TaskAttachmentDraftError(
      TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
      attachments.map(({ id }) => id)
    );
  }
);

/** A clipped line has more content than room; `toBeVisible()` passes either way. */
async function expectFullyShown(element: HTMLElement) {
  await expect({
    scrollWidth: element.scrollWidth,
    overflows: element.scrollWidth > element.clientWidth
  }).toEqual({ scrollWidth: element.clientWidth, overflows: false });
  await expect(element.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
}

export const OfflineDeviceStorageRefusal: Story = {
  args: { offline: true, attachmentsSavedOnDevice: true, onSubmit: refuseAttachments },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });
    const clipboard = new DataTransfer();
    clipboard.items.add(new File(["video"], "walkthrough.mov", { type: "video/quicktime" }));
    await userEvent.click(title);
    await userEvent.paste(clipboard);
    await userEvent.type(title, "Share the walkthrough");
    await userEvent.click(canvas.getByRole("button", { name: "Queue task" }));

    const reason = await canvas.findByText(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE, {
      ignore: VISIBLE_ONLY
    });
    await expect(reason).toBeVisible();
    // Touch has no hover tooltip, so the whole reason wraps inside the narrow panel.
    await expectFullyShown(reason);
    await expect(title).toHaveValue("Share the walkthrough");
    await expect(canvas.getByText("walkthrough.mov")).toBeVisible();
    await expect(canvas.queryByText(/could not be queued/)).not.toBeInTheDocument();
    const remove = canvas.getByRole("button", { name: "Remove walkthrough.mov" });
    await expect(remove).toHaveAccessibleDescription(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE);

    // A second identical refusal empties the live region, then announces again.
    const status = canvas.getByRole("status");
    await waitFor(() => expect(status).toHaveTextContent(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE));
    const texts: string[] = [];
    const observer = new MutationObserver(() => texts.push(status.textContent ?? ""));
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    await userEvent.click(canvas.getByRole("button", { name: "Queue task" }));
    await waitFor(() => expect(args.onSubmit).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(texts.at(-1)).toBe(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE));
    observer.disconnect();
    await expect(texts).toContain("");

    // Removing the refused file by keyboard leaves focus on the attach button.
    canvas.getByRole("button", { name: "Remove walkthrough.mov" }).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(canvas.getByRole("button", { name: "Attach files" })).toHaveFocus());
  }
};

/** A submit the story settles later, so the user can start the next task while it waits. */
let settleHeldSubmit: (outcome: "refuse-file" | "fail" | "accept") => void = () => undefined;
const heldSubmit = fn(
  (_value: QuickAddValue, _keys: unknown, attachments: Array<{ id: string }>) =>
    new Promise<void>((resolve, reject) => {
      settleHeldSubmit = (outcome) => {
        if (outcome === "accept") resolve();
        else if (outcome === "fail") reject(new Error("Server unavailable"));
        else
          reject(
            new TaskAttachmentDraftError(
              TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
              attachments.map(({ id }) => id)
            )
          );
      };
    })
);

/**
 * A refusal that arrives after the user has started the next task keeps that task, and an alert
 * names the one that was not added. Typing does not clear it, and focus stays in the field.
 */
export const DeviceStorageRefusalAfterNextTaskStarted: Story = {
  args: { offline: true, attachmentsSavedOnDevice: true, onSubmit: heldSubmit },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });
    const clipboard = new DataTransfer();
    clipboard.items.add(new File(["video"], "walkthrough.mov", { type: "video/quicktime" }));
    clipboard.items.add(new File(["image-data"], "venue-photo.png", { type: "image/png" }));
    await userEvent.click(title);
    await userEvent.paste(clipboard);
    const preview = canvasElement.querySelector("img")?.getAttribute("src");
    await expect(preview).toMatch(/^blob:/);
    await userEvent.type(title, "Share the walkthrough{Enter}");
    await expect(title).toHaveValue("");
    await userEvent.type(title, "Book the venue");

    const revoke = spyOn(URL, "revokeObjectURL");
    try {
      settleHeldSubmit("refuse-file");
      await expect(await canvas.findByRole("alert")).toHaveTextContent(
        `“Share the walkthrough” was not added. ${TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE}.`
      );
      // The refused task's files are not shown again, so their previews are released.
      await expect(revoke).toHaveBeenCalledWith(preview);
    } finally {
      revoke.mockRestore();
    }
    const alert = canvas.getByRole("alert");
    await expect(title).toHaveValue("Book the venue");
    await expect(title).toHaveFocus();
    await expect(canvas.queryByText("walkthrough.mov")).not.toBeInTheDocument();
    await expect(canvas.queryByText("venue-photo.png")).not.toBeInTheDocument();

    await userEvent.type(title, " for Friday");
    await expect(alert).toBeInTheDocument();
    await userEvent.type(title, "{Enter}");
    await waitFor(() => expect(args.onSubmit).toHaveBeenCalledTimes(2));
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
    settleHeldSubmit("accept");
    await waitFor(() => expect(title).toHaveValue(""));
  }
};

/** Any other failure after the next task was started names the lost task, not a kept draft. */
export const FailureAfterNextTaskStarted: Story = {
  args: { offline: true, attachmentsSavedOnDevice: true, onSubmit: heldSubmit },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByRole("textbox", { name: "Task title" });
    await userEvent.type(title, "Pay rent{Enter}");
    await expect(title).toHaveValue("");
    await userEvent.type(title, "Call the bank");

    settleHeldSubmit("fail");
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "“Pay rent” was not added. Try adding it again."
    );
    await expect(canvas.queryByText(/Your draft is still here/)).not.toBeInTheDocument();
    await expect(title).toHaveValue("Call the bank");
    await expect(title).toHaveFocus();
  }
};
