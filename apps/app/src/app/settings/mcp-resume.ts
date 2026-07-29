export const mcpResumeRelayPath = "/auth/mcp?resume=1";

export async function activateSettingsSessionForMcpResume(input: {
  activate: () => Promise<void>;
  isCancelled: () => boolean;
  onActivationError: () => void;
  relay: () => void;
  resumeRequested: boolean;
}): Promise<void> {
  try {
    await input.activate();
  } catch {
    if (!input.isCancelled()) input.onActivationError();
    return;
  }

  if (!input.isCancelled() && input.resumeRequested) input.relay();
}
