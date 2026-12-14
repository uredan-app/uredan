import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ComponentProps } from "react";
import { expect, fn, spyOn, userEvent, waitFor, within } from "storybook/test";

import {
  TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
  TASK_ATTACHMENT_IMAGE_URL_OFFLINE_MESSAGE,
  TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE,
  TaskAttachmentDraftError
} from "./task-attachment-drafts";
import { EMPTY_TASK_COMPOSER_DRAFT, TaskComposer } from "./task-composer";

let resolvePointerSubmit: (() => void) | undefined;
const pointerSubmit = fn(
  () =>
    new Promise<void>((resolve) => {
      resolvePointerSubmit = resolve;
    })
);

let resolveOutsideFocusSubmit: (() => void) | undefined;
const outsideFocusSubmit = fn(
  () =>
    new Promise<void>((resolve) => {
      resolveOutsideFocusSubmit = resolve;
    })
);

let resolvePendingSuccess: (() => void) | undefined;
const pendingSuccessSubmit = fn(
  () =>
    new Promise<void>((resolve) => {
      resolvePendingSuccess = resolve;
    })
);

let rejectPendingFailure: ((reason?: unknown) => void) | undefined;
const pendingFailureSubmit = fn(
  () =>
    new Promise<void>((_resolve, reject) => {
      rejectPendingFailure = reject;
    })
);

/** Skips the screen-reader status region, which repeats the visible message. */
const VISIBLE_ONLY = '[role="status"], script, style';

const meta = {
  title: "Product/TaskComposer",
  component: TaskComposer,
  decorators: [
    (Story) => (
      <div className="w-[min(22rem,calc(100vw-2rem))] rounded-lg border border-border p-2.5">
        <Story />
      </div>
    )
  ],
  args: {
    destinationId: "2026-07-28",
    destinationLabel: "Tuesday",
    onSubmit: fn()
  }
} satisfies Meta<typeof TaskComposer>;

export default meta;
type Story = StoryObj<typeof meta>;

async function expectActionEmphasis(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
  const neutralActions = [
    canvas.getByRole("button", { name: "Priority: No priority" }),
    canvas.getByRole("button", { name: /^Planned time: Not set/ }),
    canvas.getByRole("combobox", { name: "List for new task: No list" }),
    canvas.getByRole("button", { name: "Due date for new task: Not set" }),
    canvas.getByRole("button", { name: "Labels for new task: No labels" }),
    canvas.getByRole("button", { name: "Attach files" })
  ];
  const neutralColors = neutralActions.map(
    (action) => getComputedStyle(action.querySelector("svg")!).color
  );
  await expect(new Set(neutralColors)).toEqual(new Set([neutralColors[0]]));
  const add = canvas.getByRole("button", { name: "Add task to Tuesday" });
  await expect(getComputedStyle(add.querySelector("svg")!).color).toBe(
    getComputedStyle(input).color
  );
  await expect(getComputedStyle(add).color).not.toBe(neutralColors[0]);
}

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    const composer = input.closest("form");

    await expect(composer).not.toBeNull();
    await expect(input).toHaveAttribute("contenteditable", "true");
    await expect(composer?.querySelector('[data-slot="task-composer-actions"]')).toBeNull();
    await expect(input).toHaveStyle({ borderTopWidth: "0px" });
    await expect(input).toHaveStyle({
      height: "44px",
      lineHeight: "20px",
      paddingBottom: "12px",
      paddingTop: "12px"
    });
    await expect(composer?.getBoundingClientRect().height).toBeLessThan(80);
    await expect(canvas.queryByRole("button", { name: "Add task to Tuesday" })).toBeNull();
    await userEvent.type(input, "Call Ana");
    await expect(getComputedStyle(composer!).boxShadow).not.toBe("none");
    await expect(canvas.getByRole("button", { name: "Add task to Tuesday" })).toBeVisible();
    await userEvent.keyboard("{Enter}");

    await expect(args.onSubmit).toHaveBeenCalledWith(
      "Call Ana",
      {
        openDetails: false,
        priority: "none",
        plannedMinutes: null,
        listId: null,
        dueDate: null,
        labelIds: [],
        attachments: []
      },
      expect.any(Object)
    );
    const operationKeys = args.onSubmit.mock.calls[0]?.[2];
    await expect(operationKeys?.createMutationId).toMatch(/^[0-9a-f-]{36}$/);
    await expect(operationKeys?.labelAssignmentIdempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    await expect(input).toHaveValue("");
    await expect(input).toHaveFocus();
    await expect(canvas.queryByRole("button", { name: "Add task to Tuesday" })).toBeNull();
  }
};

export const DraftProperties: Story = {
  args: {
    onSubmit: fn(),
    dueOptions: [
      { value: "2026-08-01", label: "Today" },
      { value: null, label: "No due date" }
    ],
    listOptions: [{ id: "list-work", name: "Work", icon: "briefcase" }],
    labelOptions: [
      { id: "label-focus", name: "Focus", version: 1, colorToken: "blue" },
      {
        id: "label-review",
        name: "Review",
        version: 1,
        colorToken: "teal",
        listId: "list-work"
      }
    ]
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Prepare review");
    await expect(canvas.getByRole("button", { name: "Priority: No priority" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: /^Planned time: Not set/ })).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Due date for new task: Not set" })
    ).toBeVisible();
    await expect(
      canvas.getByRole("combobox", { name: "List for new task: No list" })
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Labels for new task: No labels" })
    ).toBeVisible();
    await expectActionEmphasis(canvasElement);

    await userEvent.click(canvas.getByRole("button", { name: "Priority: No priority" }));
    await userEvent.click(body.getByRole("button", { name: "High priority" }));
    await userEvent.click(canvas.getByRole("button", { name: /^Planned time: Not set/ }));
    await userEvent.click(body.getByRole("button", { name: "30m" }));
    await userEvent.click(canvas.getByRole("button", { name: "Due date for new task: Not set" }));
    await userEvent.click(body.getByRole("button", { name: /^Today/ }));
    await userEvent.click(canvas.getByRole("combobox", { name: "List for new task: No list" }));
    await userEvent.click(await body.findByRole("option", { name: "Work" }));
    await userEvent.click(canvas.getByRole("button", { name: "Labels for new task: No labels" }));
    await expect(body.getByRole("group", { name: "Global labels" })).toBeInTheDocument();
    await expect(body.getByRole("group", { name: "Work labels" })).toBeInTheDocument();
    await waitFor(() => expect(body.getByRole("checkbox", { name: "Apply Review" })).toBeVisible());
    await userEvent.click(body.getByRole("checkbox", { name: "Apply Focus" }));
    await userEvent.click(body.getByRole("checkbox", { name: "Apply Review" }));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(canvas.getByRole("button", { name: "Add task to Tuesday" }));

    await expect(args.onSubmit).toHaveBeenCalledWith(
      "Prepare review",
      {
        openDetails: false,
        priority: "high",
        plannedMinutes: 30,
        listId: "list-work",
        dueDate: "2026-08-01",
        labelIds: ["label-focus", "label-review"],
        attachments: []
      },
      expect.any(Object)
    );
    const operationKeys = args.onSubmit.mock.calls[0]?.[2];
    await expect(operationKeys?.createMutationId).toMatch(/^[0-9a-f-]{36}$/);
    await expect(operationKeys?.labelAssignmentIdempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(input).toHaveValue(""));
  }
};

export const ActionEmphasisDark: Story = {
  globals: { colorMode: "dark" },
  args: {
    value: { ...EMPTY_TASK_COMPOSER_DRAFT, title: "Prepare review" },
    dueOptions: [{ value: "2026-08-01", label: "Today" }],
    listOptions: [{ id: "list-work", name: "Work", icon: "briefcase" }],
    labelOptions: [{ id: "label-focus", name: "Focus", version: 1, colorToken: "blue" }]
  },
  play: async ({ canvasElement }) => expectActionEmphasis(canvasElement)
};

export const SmartDirectives: Story = {
  args: {
    onSubmit: fn(),
    listOptions: [{ id: "list-work", name: "Work", icon: "briefcase" }],
    labelOptions: [
      { id: "label-focus", name: "Deep focus", version: 1, colorToken: "blue" },
      {
        id: "label-review",
        name: "Review",
        version: 1,
        colorToken: "teal",
        listId: "list-work"
      }
    ]
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Prepare launch #wor");
    await userEvent.keyboard("{Enter}");
    await expect(input).toHaveValue("Prepare launch ");
    await userEvent.type(input, "@rev");
    await userEvent.keyboard("{Enter}");
    await expect(input).toHaveValue("Prepare launch ");
    await userEvent.type(input, "!h");
    await userEvent.keyboard("{Enter}");
    await expect(input).toHaveValue("Prepare launch ");
    await expect(canvas.getByRole("combobox", { name: "List for new task: Work" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Labels for new task: Review" })).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Priority: High priority" })).toBeVisible();

    await userEvent.type(input, "!help");
    await userEvent.click(canvas.getByRole("button", { name: "Add task to Tuesday" }));
    await expect(args.onSubmit).toHaveBeenCalledWith(
      "Prepare launch !help",
      expect.objectContaining({
        listId: "list-work",
        priority: "high",
        labelIds: ["label-review"]
      }),
      expect.any(Object)
    );
  }
};

export const OfflineLocalTaskFieldsRemainEditable: Story = {
  args: {
    attachmentsOffline: true,
    onSubmit: fn(),
    dueOptions: [{ value: "2026-08-01", label: "Today" }],
    listOptions: [{ id: "list-work", name: "Work", icon: "briefcase" }],
    labelOptions: [{ id: "label-focus", name: "Focus", version: 1, colorToken: "blue" }]
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Capture this offline");

    await expect(canvas.getByRole("button", { name: "Priority: No priority" })).toBeEnabled();
    await expect(canvas.getByRole("button", { name: /^Planned time: Not set/ })).toBeEnabled();
    await expect(
      canvas.getByRole("button", { name: "Due date for new task: Not set" })
    ).toBeEnabled();
    await expect(
      canvas.getByRole("combobox", { name: "List for new task: No list" })
    ).toBeEnabled();
    await expect(
      canvas.getByRole("button", { name: "Labels for new task: No labels" })
    ).toBeEnabled();
    await expect(canvas.getByRole("button", { name: "Attach files" })).toBeDisabled();
    await expect(input).not.toHaveAttribute("contenteditable");

    await userEvent.keyboard("{Enter}");
    await expect(args.onSubmit).toHaveBeenCalledWith(
      "Capture this offline",
      expect.objectContaining({ attachments: [] }),
      expect.any(Object)
    );
  }
};

export const ClipboardImageUrl: Story = {
  args: { onSubmit: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    await userEvent.click(input);
    await userEvent.paste("https://images.example.test/garden.jpg");

    await expect(input).toHaveValue("");
    await expect(canvas.getByText("images.example.test")).toBeVisible();
    await userEvent.type(input, "Review garden photo");
    await userEvent.click(canvas.getByRole("button", { name: "Add task to Tuesday" }));
    await expect(args.onSubmit).toHaveBeenCalledWith(
      "Review garden photo",
      expect.objectContaining({
        attachments: [
          {
            id: expect.any(String),
            kind: "image_url",
            url: "https://images.example.test/garden.jpg"
          }
        ]
      }),
      expect.any(Object)
    );
  }
};

export const ClipboardImageFile: Story = {
  args: { onSubmit: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    const file = new File(["image-data"], "garden.png", { type: "image/png" });
    const clipboard = new DataTransfer();
    clipboard.items.add(file);
    await userEvent.click(input);
    await userEvent.paste(clipboard);

    await expect(canvas.getByText("garden.png")).toBeVisible();
    await userEvent.type(input, "Keep garden image");
    await userEvent.click(canvas.getByRole("button", { name: "Add task to Tuesday" }));
    await expect(args.onSubmit).toHaveBeenCalled();
    const [submittedTitle, submittedOptions] = args.onSubmit.mock.calls.at(-1)!;
    await expect(submittedTitle).toBe("Keep garden image");
    await expect(submittedOptions.attachments).toHaveLength(1);
    const submittedAttachment = submittedOptions.attachments[0]!;
    await expect(submittedAttachment.kind).toBe("file");
    if (submittedAttachment.kind !== "file") throw new Error("Expected a pasted file draft.");
    await expect(submittedAttachment.id).toEqual(expect.any(String));
    await expect(submittedAttachment.file.name).toBe("garden.png");
    await expect(submittedAttachment.file.type).toBe("image/png");
  }
};

export const DroppedImageFile: Story = {
  args: { onSubmit: fn() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    const transfer = new DataTransfer();
    transfer.items.add(new File(["image-data"], "dropped-garden.png", { type: "image/png" }));

    input.dispatchEvent(
      new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer })
    );
    input.dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer })
    );

    await expect(await canvas.findByText("dropped-garden.png")).toBeVisible();
    await waitFor(() => expect(input).toHaveFocus());
  }
};

export const PointerSubmitRestoresFocus: Story = {
  args: { onSubmit: pointerSubmit },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Call Ana");
    await userEvent.click(canvas.getByRole("button", { name: "Add task to Tuesday" }));

    await expect(args.onSubmit).toHaveBeenCalledWith(
      "Call Ana",
      {
        openDetails: false,
        priority: "none",
        plannedMinutes: null,
        listId: null,
        dueDate: null,
        labelIds: [],
        attachments: []
      },
      expect.any(Object)
    );
    await expect(input).toHaveValue("");
    await expect(input).not.toHaveAttribute("readonly");
    resolvePointerSubmit?.();
    await waitFor(() => expect(input).toHaveValue(""));
    await waitFor(() => expect(input).toHaveFocus());
    await expect(canvas.queryByRole("button", { name: "Add task to Tuesday" })).toBeNull();
  }
};

export const PointerSubmitDoesNotStealFocus: Story = {
  args: { onSubmit: outsideFocusSubmit },
  render: (args) => (
    <div className="space-y-3">
      <TaskComposer {...args} />
      <button type="button" className="rounded-md border px-3 py-2">
        Outside action
      </button>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    const outsideAction = canvas.getByRole("button", { name: "Outside action" });

    await userEvent.type(input, "Call Ana");
    await userEvent.click(canvas.getByRole("button", { name: "Add task to Tuesday" }));
    await expect(input).toHaveValue("");
    await expect(input).not.toHaveAttribute("readonly");
    await userEvent.click(outsideAction);
    resolveOutsideFocusSubmit?.();

    await waitFor(() => expect(input).toHaveValue(""));
    await expect(outsideAction).toHaveFocus();
  }
};

export const OpenDetailsShortcut: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Draft proposal");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");

    await expect(args.onSubmit).toHaveBeenCalledWith(
      "Draft proposal",
      {
        openDetails: true,
        priority: "none",
        plannedMinutes: null,
        listId: null,
        dueDate: null,
        labelIds: [],
        attachments: []
      },
      expect.any(Object)
    );
  }
};

export const OpenDetailsMetaShortcut: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Draft proposal");
    await userEvent.keyboard("{Meta>}{Enter}{/Meta}");

    await expect(args.onSubmit).toHaveBeenCalledWith(
      "Draft proposal",
      {
        openDetails: true,
        priority: "none",
        plannedMinutes: null,
        listId: null,
        dueDate: null,
        labelIds: [],
        attachments: []
      },
      expect.any(Object)
    );
  }
};

export const EscapeClearsAndBlurs: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Never mind{Escape}");

    await expect(input).toHaveValue("");
    await expect(input).not.toHaveFocus();
    await expect(canvas.queryByRole("button", { name: "Add task to Tuesday" })).toBeNull();
  }
};

export const WhitespaceDraft: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "   ");

    await expect(canvas.queryByRole("button", { name: "Add task to Tuesday" })).toBeNull();
  }
};

export const WrappedLongTitle: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    const initialHeight = input.getBoundingClientRect().height;

    await userEvent.type(
      input,
      "Prepare the detailed customer review before the afternoon planning call with the complete project team"
    );

    await waitFor(() =>
      expect(input.getBoundingClientRect().height).toBeGreaterThan(initialHeight)
    );
    await expect(input.scrollWidth).toBeLessThanOrEqual(input.clientWidth + 1);
    await expect(input.getBoundingClientRect().height).toBeLessThanOrEqual(160);
  }
};

export const LabelFollowUpRetry: Story = {
  args: {
    onSubmit: fn(() =>
      Promise.resolve({
        followUp: {
          id: "labels-task-1",
          message: "Task was created, but its labels still need to be applied.",
          retry: fn(() => Promise.resolve())
        }
      })
    )
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Create with labels{Enter}");
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Task was created, but its labels still need to be applied."
    );
    const result = await args.onSubmit.mock.results[0]?.value;
    await userEvent.click(canvas.getByRole("button", { name: "Retry labels" }));
    await expect(result?.followUp.retry).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(canvas.queryByRole("button", { name: "Retry labels" })).not.toBeInTheDocument()
    );
  }
};

export const RejectedSubmit: Story = {
  args: {
    onSubmit: fn(() => Promise.reject(new Error("Offline")))
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Keep this title{Enter}");

    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Task could not be added. Try again."
    );
    await expect(input).toHaveValue("Keep this title");
    await expect(input).toHaveFocus();
    await expect(canvas.getByRole("button", { name: "Add task to Tuesday" })).toBeEnabled();
  }
};

export const LocalCommitDoesNotBlockEditor: Story = {
  args: {
    onSubmit: fn(() => new Promise<void>(() => undefined))
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "A task being saved{Enter}");

    await expect(args.onSubmit).toHaveBeenCalledWith(
      "A task being saved",
      {
        openDetails: false,
        priority: "none",
        plannedMinutes: null,
        listId: null,
        dueDate: null,
        labelIds: [],
        attachments: []
      },
      expect.any(Object)
    );
    await expect(input).toHaveValue("");
    await expect(input).not.toHaveAttribute("readonly");
    await expect(input.closest("form")).not.toHaveAttribute("aria-busy");
    await userEvent.type(input, "A second task");
    await expect(canvas.getByRole("button", { name: "Add task to Tuesday" })).toBeEnabled();
  }
};

export const PendingSuccessKeepsEditorAvailable: Story = {
  args: { onSubmit: pendingSuccessSubmit },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Keep saving this{Enter}");
    await expect(input).not.toHaveAttribute("readonly");
    await expect(input).toHaveValue("");
    await userEvent.type(input, "Next thought");
    await expect(input).toHaveFocus();

    resolvePendingSuccess?.();
    await waitFor(() => expect(input).toHaveValue("Next thought"));
    await waitFor(() => expect(input).toHaveFocus());
    await expect(canvas.getByRole("button", { name: "Add task to Tuesday" })).toBeEnabled();
  }
};

export const PendingFailureRestoresDraft: Story = {
  args: { onSubmit: pendingFailureSubmit },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });

    await userEvent.type(input, "Keep this failed draft{Enter}");
    await expect(input).not.toHaveAttribute("readonly");
    await expect(input).toHaveValue("");
    await expect(input).toHaveFocus();

    rejectPendingFailure?.(new Error("Offline"));
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Task could not be added. Try again."
    );
    await expect(input).toHaveValue("Keep this failed draft");
    await expect(input).toHaveFocus();
    await expect(canvas.getByRole("button", { name: "Add task to Tuesday" })).toBeEnabled();
  }
};

export const ReadOnly: Story = {
  args: { readOnly: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    await expect(input).toBeDisabled();
    await expect(input).not.toHaveAttribute("contenteditable");
    await expect(canvas.queryByRole("button", { name: "Add task to Tuesday" })).toBeNull();
  }
};

export const Narrow: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } }
};

const deviceStorageRefusal = fn(
  async (_title: string, options: { attachments: Array<{ id: string }> }) => {
    throw new TaskAttachmentDraftError(
      TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
      options.attachments.map(({ id }) => id)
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

/** Composer with Track E's feature enabled, and a switch for the device's connection. */
function ConnectivityComposer(props: ComponentProps<typeof TaskComposer>) {
  const [offline, setOffline] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOffline((current) => !current)}>
        {offline ? "Go online" : "Go offline"}
      </button>
      <TaskComposer {...props} attachmentsSavedOnDevice attachmentsOffline={offline} />
    </div>
  );
}

async function pasteFile(input: HTMLElement, file: File) {
  const clipboard = new DataTransfer();
  clipboard.items.add(file);
  await userEvent.click(input);
  await userEvent.paste(clipboard);
}

export const OfflineFilesSavedOnDevice: Story = {
  args: { attachmentsOffline: true, attachmentsSavedOnDevice: true, onSubmit: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    await pasteFile(input, new File(["image-data"], "receipt.png", { type: "image/png" }));

    await expect(canvas.getByText("receipt.png")).toBeVisible();
    await expect(canvas.getByText("Uploads when online")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Attach files" })).toBeEnabled();
    await userEvent.type(input, "File the receipt{Enter}");
    await expect(args.onSubmit).toHaveBeenCalledWith(
      "File the receipt",
      expect.objectContaining({
        attachments: [expect.objectContaining({ kind: "file" })]
      }),
      expect.any(Object)
    );
    await expect(input).toHaveValue("");
    await expect(canvas.queryByText("receipt.png")).not.toBeInTheDocument();
  }
};

/** The feature flag alone changes nothing online: an image URL still becomes a chip (ADR 0024). */
export const OnlineImageUrlWithSavedOnDevice: Story = {
  args: { attachmentsSavedOnDevice: true, onSubmit: fn() },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    await userEvent.click(input);
    await userEvent.paste("https://images.example.test/garden.jpg");

    await expect(input).toHaveValue("");
    await expect(canvas.getByText("images.example.test")).toBeVisible();
    await expect(canvas.queryByText("Needs a connection")).not.toBeInTheDocument();
    await userEvent.type(input, "Review garden photo{Enter}");
    await expect(args.onSubmit).toHaveBeenCalledWith(
      "Review garden photo",
      expect.objectContaining({
        attachments: [expect.objectContaining({ kind: "image_url" })]
      }),
      expect.any(Object)
    );
  }
};

export const OfflineImageUrlStaysText: Story = {
  args: { attachmentsOffline: true, attachmentsSavedOnDevice: true, onSubmit: fn() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    await userEvent.click(input);
    await userEvent.paste("https://images.example.test/garden.jpg");

    // The server fetches image URLs, so offline the link stays in the title text.
    await expect(input).toHaveValue("https://images.example.test/garden.jpg");
    await expect(canvas.queryByText("images.example.test")).not.toBeInTheDocument();
    await expect(
      canvas.getByText(TASK_ATTACHMENT_IMAGE_URL_OFFLINE_MESSAGE, { ignore: VISIBLE_ONLY })
    ).toBeVisible();
    await waitFor(() =>
      expect(canvas.getByRole("status")).toHaveTextContent(
        TASK_ATTACHMENT_IMAGE_URL_OFFLINE_MESSAGE
      )
    );
  }
};

/** The hint describes the link in the title, so it goes when the link does. */
export const OfflineImageUrlHintClearsWithLink: Story = {
  args: { attachmentsOffline: true, attachmentsSavedOnDevice: true, onSubmit: fn() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    await userEvent.click(input);
    await userEvent.paste("https://images.example.test/garden.jpg");
    await expect(
      canvas.getByText(TASK_ATTACHMENT_IMAGE_URL_OFFLINE_MESSAGE, { ignore: VISIBLE_ONLY })
    ).toBeVisible();

    await userEvent.clear(input);
    await userEvent.type(input, "Water the plants");
    await expect(
      canvas.queryByText(TASK_ATTACHMENT_IMAGE_URL_OFFLINE_MESSAGE, { ignore: VISIBLE_ONLY })
    ).not.toBeInTheDocument();
  }
};

/**
 * An image URL staged online is not queued when the device goes offline (ADR 0056 A3): its chip
 * says it needs a connection, and submit stops on that chip until it is removed.
 */
export const OfflineImageUrlDraftWaits: Story = {
  args: { onSubmit: fn() },
  render: (args) => <ConnectivityComposer {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    await userEvent.click(input);
    await userEvent.paste("https://images.example.test/garden.jpg");
    await expect(canvas.getByText("images.example.test")).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Go offline" }));
    await expect(canvas.getByText("Needs a connection")).toBeVisible();
    await expect(canvas.queryByText("Uploads when online")).not.toBeInTheDocument();
    await userEvent.type(input, "Garden{Enter}");

    await expect(args.onSubmit).not.toHaveBeenCalled();
    const remove = canvas.getByRole("button", { name: "Remove images.example.test" });
    await expect(remove).toHaveAccessibleDescription(TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE);
    await waitFor(() =>
      expect(canvas.getByRole("status")).toHaveTextContent(
        TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE
      )
    );
    await expect(input).toHaveValue("Garden");

    remove.focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(canvas.getByRole("button", { name: "Attach files" })).toHaveFocus());
    await userEvent.click(input);
    await userEvent.keyboard("{Enter}");
    await expect(args.onSubmit).toHaveBeenCalledWith(
      "Garden",
      expect.objectContaining({ attachments: [] }),
      expect.any(Object)
    );
  }
};

/** Back online, the waiting chip loses its error and the image URL is added as usual. */
export const ImageUrlDraftAddsWhenOnlineAgain: Story = {
  args: { onSubmit: fn() },
  render: (args) => <ConnectivityComposer {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    await userEvent.click(input);
    await userEvent.paste("https://images.example.test/garden.jpg");
    await userEvent.click(canvas.getByRole("button", { name: "Go offline" }));
    await userEvent.type(input, "Garden{Enter}");
    await expect(
      canvas.getByText(TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE, { ignore: VISIBLE_ONLY })
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Go online" }));
    await expect(
      canvas.queryByText(TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE, { ignore: VISIBLE_ONLY })
    ).not.toBeInTheDocument();
    await userEvent.click(input);
    await userEvent.keyboard("{Enter}");
    await expect(args.onSubmit).toHaveBeenCalledWith(
      "Garden",
      expect.objectContaining({
        attachments: [expect.objectContaining({ kind: "image_url" })]
      }),
      expect.any(Object)
    );
  }
};

export const DeviceStorageRefusalKeepsDraft: Story = {
  args: {
    attachmentsOffline: true,
    attachmentsSavedOnDevice: true,
    onSubmit: deviceStorageRefusal
  },
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    await pasteFile(
      input,
      new File(["video"], "site-walkthrough.mov", { type: "video/quicktime" })
    );
    await userEvent.type(input, "Share the walkthrough{Enter}");

    // The refusal is scoped to the file: the title and file stay, no submit error.
    const reason = await canvas.findByText(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE, {
      ignore: VISIBLE_ONLY
    });
    await expect(reason).toBeVisible();
    // Touch has no hover tooltip, so the whole reason wraps inside the narrow composer.
    await expectFullyShown(reason);
    await expect(input).toHaveValue("Share the walkthrough");
    await expect(input).toHaveFocus();
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(canvas.getByRole("status")).toHaveTextContent(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE)
    );
    const remove = canvas.getByRole("button", { name: "Remove site-walkthrough.mov" });
    await expect(remove).toHaveAccessibleDescription(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE);

    await userEvent.click(remove);
    await expect(
      canvas.queryByText(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE, { ignore: VISIBLE_ONLY })
    ).not.toBeInTheDocument();
    await expect(canvas.getByRole("button", { name: "Add task to Tuesday" })).toBeEnabled();
  }
};

/** Removing the refused file by keyboard leaves focus on the attach button, not the page. */
export const DeviceStorageRefusalKeyboardRemoval: Story = {
  args: {
    attachmentsOffline: true,
    attachmentsSavedOnDevice: true,
    onSubmit: deviceStorageRefusal
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    await pasteFile(
      input,
      new File(["video"], "site-walkthrough.mov", { type: "video/quicktime" })
    );
    await userEvent.type(input, "Share{Enter}");
    await canvas.findByText(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE, { ignore: VISIBLE_ONLY });

    canvas.getByRole("button", { name: "Remove site-walkthrough.mov" }).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(canvas.getByRole("button", { name: "Attach files" })).toHaveFocus());
    await expect(
      canvas.queryByRole("button", { name: "Remove site-walkthrough.mov" })
    ).not.toBeInTheDocument();
  }
};

/** A second identical refusal changes the live region again, so a screen reader repeats it. */
export const DeviceStorageRefusalRepeatsAnnouncement: Story = {
  args: {
    attachmentsOffline: true,
    attachmentsSavedOnDevice: true,
    onSubmit: deviceStorageRefusal
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    await pasteFile(
      input,
      new File(["video"], "site-walkthrough.mov", { type: "video/quicktime" })
    );
    await userEvent.type(input, "Share{Enter}");
    const status = canvas.getByRole("status");
    await waitFor(() => expect(status).toHaveTextContent(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE));

    const texts: string[] = [];
    const observer = new MutationObserver(() => texts.push(status.textContent ?? ""));
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    await userEvent.type(input, "{Enter}");
    await waitFor(() => expect(args.onSubmit).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(texts.at(-1)).toBe(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE));
    observer.disconnect();
    // The region empties first, then the same message arrives as a new announcement.
    await expect(texts).toContain("");
  }
};

/** A submit the story settles later, so the user can start the next task while it waits. */
let settleHeldSubmit: (refuse: boolean) => void = () => undefined;
const heldDeviceStorageRefusal = fn(
  (_title: string, options: { attachments: Array<{ id: string }> }) =>
    new Promise<void>((resolve, reject) => {
      settleHeldSubmit = (refuse) =>
        refuse
          ? reject(
              new TaskAttachmentDraftError(
                TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
                options.attachments.map(({ id }) => id)
              )
            )
          : resolve();
    })
);

/**
 * A refusal that arrives after the user has started the next task keeps that task, and an alert
 * names the one that was not added. Typing does not clear it, and focus stays in the field.
 */
export const DeviceStorageRefusalAfterNextTaskStarted: Story = {
  args: {
    attachmentsOffline: true,
    attachmentsSavedOnDevice: true,
    onSubmit: heldDeviceStorageRefusal
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Add task to Tuesday" });
    await pasteFile(
      input,
      new File(["video"], "site-walkthrough.mov", { type: "video/quicktime" })
    );
    await pasteFile(input, new File(["image-data"], "site-photo.png", { type: "image/png" }));
    const preview = canvasElement.querySelector("img")?.getAttribute("src");
    await expect(preview).toMatch(/^blob:/);
    await userEvent.type(input, "Share the walkthrough{Enter}");
    await expect(input).toHaveValue("");
    await userEvent.type(input, "Book the venue");

    const revoke = spyOn(URL, "revokeObjectURL");
    try {
      settleHeldSubmit(true);
      const alert = await canvas.findByRole("alert");
      await expect(alert).toHaveTextContent(
        `“Share the walkthrough” was not added. ${TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE}.`
      );
      // The refused task's files are not shown again, so their previews are released.
      await expect(revoke).toHaveBeenCalledWith(preview);
    } finally {
      revoke.mockRestore();
    }
    const alert = canvas.getByRole("alert");
    await expect(input).toHaveValue("Book the venue");
    await expect(input).toHaveFocus();
    await expect(canvas.queryByText("site-walkthrough.mov")).not.toBeInTheDocument();
    await expect(canvas.queryByText("site-photo.png")).not.toBeInTheDocument();

    await userEvent.type(input, " for Friday");
    await expect(alert).toBeInTheDocument();
    await userEvent.type(input, "{Enter}");
    await waitFor(() => expect(args.onSubmit).toHaveBeenCalledTimes(2));
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
    settleHeldSubmit(false);
    await waitFor(() => expect(input).toHaveValue(""));
  }
};
