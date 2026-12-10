import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { Button } from "../components/button";
import { useLiveAnnouncement } from "./use-live-announcement";

const MESSAGE = "This file is too large to save on this device. Remove it or reconnect.";

function LiveAnnouncementExample() {
  const { announcement, announce, setAnnouncement } = useLiveAnnouncement();
  return (
    <div className="grid gap-3 rounded-md border border-border bg-background p-4 text-sm">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => announce(MESSAGE)}>
          Announce refusal
        </Button>
        <Button type="button" variant="outline" onClick={() => setAnnouncement("Draft cleared.")}>
          Set status
        </Button>
      </div>
      <p className="text-muted-foreground" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}

const meta = {
  title: "Utilities/useLiveAnnouncement",
  component: LiveAnnouncementExample,
  parameters: { layout: "centered" }
} satisfies Meta<typeof LiveAnnouncementExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** The same message twice empties the region in between, so a screen reader repeats it. */
export const RepeatedMessageIsAnnouncedAgain: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const status = canvas.getByRole("status");
    const announceButton = canvas.getByRole("button", { name: "Announce refusal" });

    await userEvent.click(announceButton);
    await waitFor(() => expect(status).toHaveTextContent(MESSAGE));

    const texts: string[] = [];
    const observer = new MutationObserver(() => texts.push(status.textContent ?? ""));
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    await userEvent.click(announceButton);
    await waitFor(() => expect(texts.at(-1)).toBe(MESSAGE));
    observer.disconnect();
    await expect(texts).toContain("");
  }
};

/** A plain status update replaces the text at once and cancels a pending announcement. */
export const SetAnnouncementCancelsPending: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const status = canvas.getByRole("status");

    await userEvent.click(canvas.getByRole("button", { name: "Announce refusal" }));
    await userEvent.click(canvas.getByRole("button", { name: "Set status" }));
    await expect(status).toHaveTextContent("Draft cleared.");
    await new Promise((resolve) => setTimeout(resolve, 150));
    await expect(status).toHaveTextContent("Draft cleared.");
  }
};
