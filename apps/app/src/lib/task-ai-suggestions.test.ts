import type * as AiModule from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const aiMocks = vi.hoisted(() => ({
  createGateway: vi.fn(),
  generateText: vi.fn()
}));

vi.mock("@ai-sdk/gateway", () => ({ createGateway: aiMocks.createGateway }));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof AiModule>()),
  generateText: aiMocks.generateText
}));

import { createAiTaskSuggestionPort } from "./task-ai-suggestions";

describe("task AI suggestions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY", "task-suggestion-secret");
    vi.stubEnv("VERCEL_ENV", "preview");
    aiMocks.createGateway.mockReturnValue((model: string) => ({ model }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("uses GPT-6.2 Sol through the separate Gateway key with provider-default privacy controls", async () => {
    aiMocks.generateText.mockResolvedValue({ output: { minutes: 45 } });
    const port = createAiTaskSuggestionPort({ listActiveLabels: vi.fn() });

    await expect(
      port?.generate("owner-private-id", {
        kind: "duration",
        task: { title: "Prepare weekly review", notes: "Collect the open decisions" },
        previousDurations: [{ title: "Prepare monthly review", minutes: 60 }]
      })
    ).resolves.toEqual({ kind: "duration", minutes: 45 });

    expect(aiMocks.createGateway).toHaveBeenCalledWith({ apiKey: "task-suggestion-secret" });
    expect(aiMocks.generateText).toHaveBeenCalledWith(
      expect.objectContaining({
        model: { model: "openai/gpt-6.2-sol" },
        maxOutputTokens: 256,
        maxRetries: 0,
        reasoning: "low",
        timeout: 5_000,
        telemetry: { isEnabled: false },
        providerOptions: {
          gateway: expect.objectContaining({
            only: ["openai"],
            tags: expect.arrayContaining(["feature:task-suggestions", "kind:duration"]),
            user: expect.not.stringContaining("owner-private-id")
          })
        }
      })
    );
    const call = aiMocks.generateText.mock.calls[0]?.[0] as {
      prompt: string;
      providerOptions: { gateway: Record<string, unknown> };
    };
    expect(call.prompt).not.toContain("owner-private-id");
    expect(JSON.parse(call.prompt.replace(/^TASK_DATA\n/, ""))).toEqual({
      kind: "duration",
      task: { title: "Prepare weekly review", notes: "Collect the open decisions" },
      previousDurations: [{ title: "Prepare monthly review", minutes: 60 }]
    });
    expect(call.providerOptions.gateway).not.toHaveProperty("zeroDataRetention");
    expect(call.providerOptions.gateway).not.toHaveProperty("disallowPromptTraining");
  });

  it("serializes the bounded available label catalog into the label suggestion context", async () => {
    aiMocks.generateText.mockResolvedValue({ output: { labelRefs: ["label_2"] } });
    const port = createAiTaskSuggestionPort({ listActiveLabels: vi.fn() });

    await expect(
      port?.generate("owner-private-id", {
        kind: "labels",
        task: { title: "Prepare weekly review", notes: null },
        availableLabels: [
          { ref: "label_1", name: "Planning" },
          { ref: "label_2", name: "Work" }
        ]
      })
    ).resolves.toEqual({ kind: "labels", labelRefs: ["label_2"] });

    const call = aiMocks.generateText.mock.calls[0]?.[0] as {
      prompt: string;
      system: string;
    };
    expect(call.system).toContain("TASK_DATA.availableLabels");
    expect(JSON.parse(call.prompt.replace(/^TASK_DATA\n/, ""))).toEqual({
      kind: "labels",
      task: { title: "Prepare weekly review", notes: null },
      availableLabels: [
        { ref: "label_1", name: "Planning" },
        { ref: "label_2", name: "Work" }
      ]
    });
    expect(call.prompt).not.toContain("owner-private-id");
  });

  it("ignores the retired rollout flag and requires the dedicated key", () => {
    vi.stubEnv("UREDAN_AI_TASK_SUGGESTIONS_ENABLED", "false");
    expect(createAiTaskSuggestionPort({ listActiveLabels: vi.fn() })).toBeDefined();
    vi.stubEnv("UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY", "");
    expect(createAiTaskSuggestionPort({ listActiveLabels: vi.fn() })).toBeUndefined();
    vi.stubEnv("UREDAN_TASK_SUGGESTIONS_AI_GATEWAY_API_KEY", "   ");
    expect(createAiTaskSuggestionPort({ listActiveLabels: vi.fn() })).toBeUndefined();
  });

  it("normalizes provider failures to a content-free unavailable error", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    aiMocks.generateText.mockRejectedValue(new Error("provider prompt details"));
    const port = createAiTaskSuggestionPort({ listActiveLabels: vi.fn() });

    await expect(
      port?.generate("owner-private-id", {
        kind: "grouping_title",
        taskTitles: ["Draft", "Review"]
      })
    ).rejects.toMatchObject({
      code: "UNAVAILABLE",
      message: "AI suggestions are currently unavailable."
    });
    expect(consoleError).toHaveBeenCalledWith("Uredan AI task suggestion request failed", {
      errorType: "Error"
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("provider prompt details");
  });
});
