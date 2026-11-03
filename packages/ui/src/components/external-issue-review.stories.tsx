import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { Button } from "./button";
import {
  ExternalIssueReview,
  type ExternalIssueReviewProps,
  type ExternalIssueReviewSnapshot,
  type ExternalIssueReviewValue
} from "./external-issue-review";

const value: ExternalIssueReviewValue = {
  connectionId: "account-1",
  teamId: "team-1",
  projectId: null,
  title: "Review planner interactions",
  description: ""
};
const backlink = "https://app.uredan.test/planner?task=11111111-1111-4111-8111-111111111111";
const snapshot: ExternalIssueReviewSnapshot = {
  accountLabel: "owner@example.test",
  workspaceName: "Synthetic workspace",
  teamName: "Planning (SYN)",
  projectName: null,
  title: value.title,
  exportedDescription: `[Open in Uredan](${backlink})`,
  taskBacklink: backlink,
  defaultStatus: "Backlog",
  defaultVerified: false
};

function Controlled(props: ExternalIssueReviewProps) {
  const [current, setCurrent] = useState(props.value);
  const [review, setReview] = useState(props.review);
  const [status, setStatus] = useState(props.status);
  const [open, setOpen] = useState(true);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className="w-full max-w-xl space-y-3">
      <Button ref={trigger} variant="outline" onClick={() => setOpen(true)}>
        Prepare Linear issue
      </Button>
      {open ? (
        <ExternalIssueReview
          {...props}
          value={current}
          review={review}
          status={status}
          returnFocusRef={trigger}
          onChange={(next) => {
            props.onChange(next);
            setCurrent(next);
            setReview(null);
            setStatus(review ? "stale" : "editing");
          }}
          onPrepare={() => {
            props.onPrepare();
            setReview({
              ...snapshot,
              title: current.title,
              exportedDescription: `${current.description}${current.description ? "\n\n" : ""}[Open in Uredan](${backlink})`
            });
            setStatus("prepared");
          }}
          onIncludeNotes={() => {
            props.onIncludeNotes?.();
            setCurrent({ ...current, description: "Notes selected deliberately." });
            setReview(null);
            setStatus("editing");
          }}
          onCancel={() => {
            props.onCancel();
            setOpen(false);
          }}
          onCreate={() => {
            props.onCreate?.();
            setStatus("publishing");
          }}
        />
      ) : null}
    </div>
  );
}
const meta = {
  title: "Product/ExternalIssueReview",
  component: ExternalIssueReview,
  render: (args) => <Controlled {...args} />,
  args: {
    providerName: "Linear",
    accounts: [
      { id: "account-1", label: "owner@example.test · Synthetic workspace" },
      { id: "account-2", label: "work@example.test · Work workspace" }
    ],
    teams: [
      { id: "team-1", label: "Planning (SYN)" },
      { id: "team-2", label: "Engineering (ENG)" }
    ],
    projects: [{ id: "project-1", label: "Planner improvements" }],
    value,
    review: null,
    status: "editing",
    canPrepare: true,
    canCreate: false,
    workspaceName: "Synthetic workspace",
    canIncludeNotes: true,
    creationBlockedReason:
      "Issue creation is not available yet. You can prepare and edit this review.",
    onChange: fn(),
    onPrepare: fn(),
    onCreate: fn(),
    onCancel: fn(),
    onIncludeNotes: fn(),
    onReloadAccess: fn(),
    onEnablePermission: fn(),
    onSettings: fn()
  }
} satisfies Meta<typeof ExternalIssueReview>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Editing: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText("Issue description")).toHaveValue("");
    await userEvent.click(canvas.getByRole("button", { name: "Include task notes" }));
    await expect(args.onIncludeNotes).toHaveBeenCalledTimes(1);
    await expect(canvas.getByLabelText("Issue description")).toHaveValue(
      "Notes selected deliberately."
    );
    await userEvent.click(canvas.getByRole("button", { name: "Review issue" }));
    await expect(canvas.getByText("Complete issue export")).toBeVisible();
    await expect(canvas.getByText(/Backlog \(not yet verified\)/)).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Create Linear issue" })).toBeDisabled();
    await expect(args.onCreate).not.toHaveBeenCalled();
  }
};
export const Prepared: Story = { args: { review: snapshot, status: "prepared" } };
export const Loading: Story = {
  args: { status: "loading", loadingMessage: "Loading destination choices…" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Create Linear issue" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Cancel" })).toBeEnabled();
    await expect(canvas.getByLabelText("Issue description")).toBeEnabled();
  }
};
export const Empty: Story = {
  args: {
    accounts: [],
    teams: [],
    projects: [],
    value: { ...value, connectionId: "", teamId: "" },
    canPrepare: false
  }
};
export const Error: Story = {
  args: {
    status: "error",
    errorMessage: "This account changed. Reload access; your edits are preserved.",
    value: { ...value, description: "Keep these edited fields." }
  }
};
export const PermissionRequired: Story = {
  args: { permissionRequired: true },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Enable issue creation" })
    );
    await expect(args.onEnablePermission).toHaveBeenCalledTimes(1);
    await expect(args.onCreate).not.toHaveBeenCalled();
  }
};
export const ReadOnly: Story = {
  args: {
    disabled: true,
    disabledReason: "Your planner is read-only. Your edited fields are preserved."
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText("Issue title")).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Review issue" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Cancel" })).toBeEnabled();
  }
};
export const Offline: Story = {
  args: {
    disabled: true,
    disabledReason: "Reconnect to prepare this review. Your edited fields are preserved."
  }
};
export const Stale: Story = {
  args: { status: "stale", value: { ...value, description: "Edited text remains here." } }
};
export const ProjectRequired: Story = {
  args: { allowNoProject: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const project = canvas.getByRole("combobox", { name: "Project" });
    await expect(canvas.getByRole("button", { name: "Review issue" })).toBeDisabled();
    await userEvent.click(project);
    const option = await within(canvasElement.ownerDocument.body).findByRole("option", {
      name: "Planner improvements"
    });
    await userEvent.click(option);
    // The value commits before the animated popup and focus trap close.
    // Verify settled selection/focus before Storybook's accessibility scan.
    await waitFor(() => expect(option).not.toBeVisible());
    await waitFor(() => expect(project).toHaveFocus());
    await expect(canvas.getByRole("button", { name: "Review issue" })).toBeEnabled();
  }
};
export const KeyboardAndFocusReturn: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const title = canvas.getByLabelText("Issue title");
    await expect(title).toHaveFocus();
    await userEvent.click(canvas.getByRole("combobox", { name: "Team" }));
    await waitFor(() =>
      expect(
        within(canvasElement.ownerDocument.body).getByRole("option", { name: "Engineering (ENG)" })
      ).toBeVisible()
    );
    await userEvent.keyboard("{Escape}");
    await expect(canvas.getByLabelText("Issue title")).toBeVisible();
    await expect(args.onCancel).not.toHaveBeenCalled();
    await userEvent.click(title);
    await userEvent.keyboard("{Escape}");
    await expect(args.onCancel).toHaveBeenCalledTimes(1);
    // Cancel returns focus on the next animation frame, after the review unmounts.
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Prepare Linear issue" })).toHaveFocus()
    );
  }
};
export const ProjectSearch: Story = {
  args: {
    projectSearch: "Planner",
    projectHasMore: true,
    onProjectSearchChange: fn(),
    onSearchProjects: fn()
  }
};
export const Narrow: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  decorators: [
    (Story) => (
      <div className="w-[375px] max-w-full p-2">
        <Story />
      </div>
    )
  ],
  args: { review: snapshot, status: "prepared" },
  play: async ({ canvasElement }) => {
    const review = within(canvasElement).getByRole("region", { name: "Review Linear issue" });
    await expect(review.scrollWidth).toBeLessThanOrEqual(review.clientWidth);
    const cancel = within(canvasElement).getByRole("button", { name: "Cancel" });
    await expect(cancel.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
};
export const ReducedMotion: Story = {
  args: { review: snapshot, status: "prepared" }
};

export const UnavailableProject: Story = {
  args: {
    value: { ...value, projectId: "missing" },
    projects: [{ id: "missing", label: "Selected project unavailable", disabled: true }]
  },
  play: async ({ canvasElement, args }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "Review issue" })
    ).toBeDisabled();
    await expect(args.onPrepare).not.toHaveBeenCalled();
  }
};

export const UnverifiedCannotCreate: Story = {
  args: { review: snapshot, status: "prepared", canCreate: true },
  play: async ({ canvasElement, args }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "Create Linear issue" })
    ).toBeDisabled();
    await expect(args.onCreate).not.toHaveBeenCalled();
  }
};

export const VerifiedReady: Story = {
  args: { review: { ...snapshot, defaultVerified: true }, status: "prepared", canCreate: true },
  play: async ({ canvasElement, args }) => {
    const create = within(canvasElement).getByRole("button", { name: "Create Linear issue" });
    await expect(create).toBeEnabled();
    await userEvent.click(create);
    await expect(args.onCreate).toHaveBeenCalledTimes(1);
  }
};
export const VerifiedButStale: Story = {
  args: { review: { ...snapshot, defaultVerified: true }, status: "stale", canCreate: true },
  play: async ({ canvasElement, args }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "Create Linear issue" })
    ).toBeDisabled();
    await expect(args.onCreate).not.toHaveBeenCalled();
  }
};
export const VerifiedButPermissionRequired: Story = {
  args: {
    review: { ...snapshot, defaultVerified: true },
    status: "prepared",
    canCreate: true,
    permissionRequired: true
  },
  play: async ({ canvasElement, args }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "Create Linear issue" })
    ).toBeDisabled();
    await expect(args.onCreate).not.toHaveBeenCalled();
  }
};

export const ConfiguredDefaultReady: Story = {
  args: {
    review: { ...snapshot, defaultStatus: "Todo" },
    status: "prepared",
    canCreate: true,
    defaultStatusPolicy: "configured",
    creationBlockedReason: undefined
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Todo (Linear default)")).toBeVisible();
    await expect(canvas.queryByText(/not yet verified/)).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Create Linear issue" }));
    await expect(args.onCreate).toHaveBeenCalledTimes(1);
    await expect(canvas.getByLabelText("Issue title")).toBeDisabled();
    await expect(canvas.getByLabelText("Issue description")).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Sending Linear issue…" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Close review" })).toBeEnabled();
    await expect(canvas.getByText(/Closing this review keeps its result/)).toBeVisible();
  }
};

export const ConfiguredDefaultWithoutPublisher: Story = {
  args: {
    review: snapshot,
    status: "prepared",
    defaultStatusPolicy: "configured",
    canCreate: false
  },
  play: async ({ canvasElement, args }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "Create Linear issue" })
    ).toBeDisabled();
    await expect(args.onCreate).not.toHaveBeenCalled();
  }
};

export const Publishing: Story = {
  args: {
    review: snapshot,
    status: "publishing",
    defaultStatusPolicy: "configured",
    publicationStarted: true,
    creationBlockedReason: undefined
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText("Issue title")).toBeDisabled();
    await expect(canvas.getByRole("combobox", { name: "Account" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Include task notes" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Review issue" })).toBeDisabled();
    await userEvent.click(canvas.getByRole("button", { name: "Close review" }));
    await expect(args.onCancel).toHaveBeenCalledTimes(1);
    await expect(args.onCreate).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Prepare Linear issue" })).toHaveFocus()
    );
  }
};

export const UncertainCloseWithKeyboard: Story = {
  args: {
    review: snapshot,
    status: "prepared",
    defaultStatusPolicy: "configured",
    publicationStarted: true,
    disabled: true,
    disabledReason: "Checking the task's issue creation result.",
    creationBlockedReason: undefined
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    canvas.getByRole("button", { name: "Close review" }).focus();
    await userEvent.keyboard("{Escape}");
    await expect(args.onCreate).not.toHaveBeenCalled();
    await expect(args.onCancel).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Prepare Linear issue" })).toHaveFocus()
    );
  }
};

export const ConfiguredDefaultPermissionRequired: Story = {
  ...ConfiguredDefaultReady,
  args: { ...ConfiguredDefaultReady.args, permissionRequired: true },
  play: async ({ canvasElement, args }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "Create Linear issue" })
    ).toBeDisabled();
    await expect(args.onCreate).not.toHaveBeenCalled();
  }
};

export const NarrowPublishing: Story = {
  ...Narrow,
  args: { ...Publishing.args },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const review = canvas.getByRole("region", { name: "Review Linear issue" });
    await expect(review.scrollWidth).toBeLessThanOrEqual(review.clientWidth);
    await expect(
      canvas.getByRole("button", { name: "Close review" }).getBoundingClientRect().height
    ).toBeGreaterThanOrEqual(44);
    await expect(canvas.getByRole("button", { name: "Sending Linear issue…" })).toBeDisabled();
  }
};
