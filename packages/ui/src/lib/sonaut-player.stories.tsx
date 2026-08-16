import type { Meta, StoryObj } from "@storybook/react-vite";
import { Volume2 } from "lucide-react";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

import { Button } from "../components/button";
import { successCggrg } from "./feedback-sounds";
import { playSound, type SonautPatch } from "./sonaut-player";

type Player = (patch: SonautPatch) => boolean;

function SonautPlayerSmokeTest({ player = playSound }: { player?: Player }) {
  const [status, setStatus] = useState("Ready to test the shared browser audio player.");

  return (
    <div className="min-h-80 bg-background p-8 text-foreground">
      <div className="max-w-md rounded-xl border bg-card p-5 shadow-sm">
        <h1 className="text-lg font-semibold">Sonaut player smoke test</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Plays the task-completed recipe through the low-level shared Web Audio player. Use the
          full sound-feedback story to compare the complete palette.
        </p>
        <Button
          type="button"
          className="mt-4"
          onClick={() =>
            setStatus(
              player(successCggrg)
                ? "Player test completed."
                : "Audio is unavailable in this browser."
            )
          }
        >
          <Volume2 aria-hidden="true" />
          Test player
        </Button>
        <p aria-live="polite" className="mt-4 rounded-lg bg-muted px-3 py-2 text-sm">
          {status}
        </p>
      </div>
    </div>
  );
}

const meta = {
  title: "Brand/Sound feedback/Player smoke test",
  component: SonautPlayerSmokeTest,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true }
  }
} satisfies Meta<typeof SonautPlayerSmokeTest>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Player: Story = {};

export const InteractionState: Story = {
  args: {
    player: () => true
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Test player" }));
    await expect(canvas.getByText("Player test completed.")).toBeVisible();
  }
};
