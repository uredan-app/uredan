import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bell, CircleAlert, CircleCheck, Square, TriangleAlert, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { Button } from "../components/button";
import {
  FEEDBACK_SOUND_SEQUENCE_INTERVAL_MS,
  feedbackSounds,
  playSound,
  type FeedbackSoundDefinition,
  type FeedbackSoundId,
  type SonautPatch
} from "./feedback-sounds";

type SoundPlayer = (patch: SonautPatch) => boolean;

type FeedbackSoundGalleryProps = {
  player?: SoundPlayer;
  sequenceIntervalMs?: number;
};

const soundIcons = {
  standard: Bell,
  warning: TriangleAlert,
  error: CircleAlert,
  "task-completed": CircleCheck
} as const satisfies Record<FeedbackSoundId, typeof Bell>;

function FeedbackSoundGallery({
  player = playSound,
  sequenceIntervalMs = FEEDBACK_SOUND_SEQUENCE_INTERVAL_MS
}: FeedbackSoundGalleryProps) {
  const timersRef = useRef<number[]>([]);
  const [activeSoundId, setActiveSoundId] = useState<FeedbackSoundId | null>(null);
  const [sequenceRunning, setSequenceRunning] = useState(false);
  const [status, setStatus] = useState(
    "Ready. Play one sound or use the sequence to compare the complete palette."
  );

  const clearSequenceTimers = useCallback(() => {
    for (const timer of timersRef.current) window.clearTimeout(timer);
    timersRef.current = [];
  }, []);

  useEffect(() => clearSequenceTimers, [clearSequenceTimers]);

  const emitSound = useCallback(
    (sound: FeedbackSoundDefinition, sequencePosition?: number): boolean => {
      try {
        if (!player(sound.patch)) {
          setStatus("Audio is unavailable in this browser. The sound palette was not played.");
          return false;
        }
      } catch {
        setStatus("Audio is unavailable in this browser. The sound palette was not played.");
        return false;
      }

      setStatus(
        sequencePosition === undefined
          ? `Played ${sound.label}.`
          : `Playing ${sequencePosition} of ${feedbackSounds.length}: ${sound.label}.`
      );
      return true;
    },
    [player]
  );

  function finishSequence(message: string) {
    clearSequenceTimers();
    setActiveSoundId(null);
    setSequenceRunning(false);
    setStatus(message);
  }

  function playIndividual(sound: FeedbackSoundDefinition) {
    setActiveSoundId(sound.id);
    emitSound(sound);
    setActiveSoundId(null);
  }

  function playAllSounds() {
    clearSequenceTimers();
    const firstSound = feedbackSounds[0];
    setSequenceRunning(true);
    setActiveSoundId(firstSound.id);
    if (!emitSound(firstSound, 1)) {
      finishSequence("Audio is unavailable in this browser. The sound palette was not played.");
      return;
    }

    for (let index = 1; index < feedbackSounds.length; index += 1) {
      const sound = feedbackSounds[index]!;
      timersRef.current.push(
        window.setTimeout(() => {
          setActiveSoundId(sound.id);
          if (!emitSound(sound, index + 1)) {
            finishSequence("Audio is unavailable in this browser. The sequence stopped.");
          }
        }, sequenceIntervalMs * index)
      );
    }

    timersRef.current.push(
      window.setTimeout(() => {
        finishSequence(`Sequence complete. Played all ${feedbackSounds.length} sounds.`);
      }, sequenceIntervalMs * feedbackSounds.length)
    );
  }

  return (
    <main className="min-h-screen bg-background px-4 py-10 text-foreground sm:px-8 sm:py-14">
      <div className="mx-auto max-w-5xl">
        <header className="max-w-3xl">
          <div className="mb-4 flex size-11 items-center justify-center rounded-full border bg-card shadow-sm">
            <Volume2 aria-hidden="true" className="size-5" />
          </div>
          <p className="text-sm font-medium text-muted-foreground">Uredan sound palette</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">Sound feedback</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground sm:text-base">
            Hear every production sound from the same Sonaut recipes used by the app. Use your
            normal system volume and compare the full sequence in a quiet environment.
          </p>
        </header>

        <section aria-labelledby="sequence-heading" className="mt-8 rounded-xl border bg-card p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id="sequence-heading" className="text-base font-semibold">
                Compare the full sequence
              </h2>
              <p className="mt-1 text-sm leading-5 text-muted-foreground">
                Standard, warning, error, then task completed—with a short pause between each.
              </p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="button" disabled={sequenceRunning} onClick={playAllSounds}>
                <Volume2 aria-hidden="true" />
                Play all sounds
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!sequenceRunning}
                onClick={() => finishSequence("Sequence stopped.")}
              >
                <Square aria-hidden="true" />
                Stop sequence
              </Button>
            </div>
          </div>
          <p
            aria-atomic="true"
            aria-live="polite"
            className="mt-4 rounded-lg bg-muted px-3 py-2 text-sm"
            data-feedback-sound-status=""
          >
            {status}
          </p>
        </section>

        <ol className="mt-5 grid gap-4 md:grid-cols-2">
          {feedbackSounds.map((sound, index) => {
            const Icon = soundIcons[sound.id];
            const active = sound.id === activeSoundId;
            return (
              <li
                key={sound.id}
                className="flex min-h-56 flex-col rounded-xl border bg-card p-5 shadow-sm data-[active=true]:border-ring data-[active=true]:ring-2 data-[active=true]:ring-ring/25"
                data-active={active}
                data-feedback-sound={sound.id}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
                      <Icon aria-hidden="true" className="size-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-muted-foreground">
                        {index + 1} of {feedbackSounds.length}
                      </p>
                      <h2 className="text-base font-semibold">{sound.label}</h2>
                    </div>
                  </div>
                  <code className="shrink-0 rounded bg-muted px-2 py-1 text-xs text-muted-foreground">
                    {sound.recipeId}
                  </code>
                </div>
                <p className="mt-4 text-sm leading-6 text-muted-foreground">{sound.usage}</p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-auto w-full"
                  disabled={sequenceRunning}
                  onClick={() => playIndividual(sound)}
                >
                  <Volume2 aria-hidden="true" />
                  Play {sound.label.toLowerCase()}
                </Button>
              </li>
            );
          })}
        </ol>

        <p className="mt-5 text-xs leading-5 text-muted-foreground">
          This review page bypasses the app preference so the palette is always available here. It
          does not change your production sound setting.
        </p>
      </div>
    </main>
  );
}

const meta = {
  title: "Brand/Sound feedback",
  component: FeedbackSoundGallery,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true }
  }
} satisfies Meta<typeof FeedbackSoundGallery>;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllSounds: Story = {};

export const InteractionStates: Story = {
  args: { player: fn(() => true), sequenceIntervalMs: 100 },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const status = canvasElement.querySelector<HTMLElement>("[data-feedback-sound-status]")!;
    const playAll = canvas.getByRole("button", { name: "Play all sounds" });
    const stop = canvas.getByRole("button", { name: "Stop sequence" });

    await expect(canvas.getAllByRole("listitem")).toHaveLength(feedbackSounds.length);
    await userEvent.click(canvas.getByRole("button", { name: "Play standard notification" }));
    await expect(status).toHaveTextContent("Played Standard notification.");
    await userEvent.click(playAll);
    await expect(playAll).toBeDisabled();
    await expect(stop).toBeEnabled();
    await expect(canvas.getByRole("button", { name: "Play warning" })).toBeDisabled();
    await waitFor(() => expect(status).toHaveTextContent("Sequence complete."), {
      timeout: 2_000
    });
    await expect(args.player).toHaveBeenCalledTimes(feedbackSounds.length + 1);
    await expect(args.player).toHaveBeenNthCalledWith(1, feedbackSounds[0].patch);
    for (const [index, sound] of feedbackSounds.entries()) {
      await expect(args.player).toHaveBeenNthCalledWith(index + 2, sound.patch);
    }
    await expect(playAll).toBeEnabled();
    await expect(stop).toBeDisabled();
  }
};

export const StoppedSequence: Story = {
  render: () => <FeedbackSoundGallery player={() => true} sequenceIntervalMs={100} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Play all sounds" }));
    await userEvent.click(canvas.getByRole("button", { name: "Stop sequence" }));
    await expect(canvasElement.querySelector("[data-feedback-sound-status]")).toHaveTextContent(
      "Sequence stopped."
    );
    await expect(canvas.getByRole("button", { name: "Play all sounds" })).toBeEnabled();
  }
};

export const AudioUnavailable: Story = {
  args: {
    player: () => false
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Play error" }));
    await expect(canvasElement.querySelector("[data-feedback-sound-status]")).toHaveTextContent(
      "Audio is unavailable in this browser."
    );
  }
};

export const NarrowViewport: Story = {
  parameters: {
    viewport: { defaultViewport: "mobile1" }
  }
};
