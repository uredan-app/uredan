"use client";

import { useSyncExternalStore } from "react";

export const ASSISTANT_HANDOFF_MESSAGES_STORAGE_KEY = "uredan_assistant_handoff_messages";
export const ASSISTANT_HANDOFF_MESSAGE_MAX_LENGTH = 2_000;
const ASSISTANT_HANDOFF_MESSAGES_EVENT = "uredan:assistant-handoff-messages";

export type AssistantHandoffMessages = {
  prefix: string;
  suffix: string;
};

const emptyMessages: AssistantHandoffMessages = { prefix: "", suffix: "" };

function clampMessage(value: string): string {
  return value.replaceAll("\r\n", "\n").trim().slice(0, ASSISTANT_HANDOFF_MESSAGE_MAX_LENGTH);
}

export function normalizeAssistantHandoffMessages(
  value: Partial<AssistantHandoffMessages> | null | undefined
): AssistantHandoffMessages {
  return {
    prefix: clampMessage(typeof value?.prefix === "string" ? value.prefix : ""),
    suffix: clampMessage(typeof value?.suffix === "string" ? value.suffix : "")
  };
}

function readStoredMessages(): AssistantHandoffMessages {
  if (typeof window === "undefined") return emptyMessages;
  try {
    const raw = window.localStorage.getItem(ASSISTANT_HANDOFF_MESSAGES_STORAGE_KEY);
    if (!raw) return emptyMessages;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return emptyMessages;
    return normalizeAssistantHandoffMessages(parsed as Partial<AssistantHandoffMessages>);
  } catch {
    return emptyMessages;
  }
}

export function assistantHandoffMessages(): AssistantHandoffMessages {
  return readStoredMessages();
}

export function setAssistantHandoffMessages(
  messages: Partial<AssistantHandoffMessages>
): AssistantHandoffMessages {
  const next = normalizeAssistantHandoffMessages(messages);
  if (typeof window === "undefined") return next;
  try {
    window.localStorage.setItem(ASSISTANT_HANDOFF_MESSAGES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    return next;
  }
  window.dispatchEvent(new Event(ASSISTANT_HANDOFF_MESSAGES_EVENT));
  return next;
}

export function subscribeToAssistantHandoffMessages(onStoreChange: () => void): () => void {
  const handleStorage = (event: StorageEvent) => {
    if (event.key === ASSISTANT_HANDOFF_MESSAGES_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(ASSISTANT_HANDOFF_MESSAGES_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(ASSISTANT_HANDOFF_MESSAGES_EVENT, onStoreChange);
  };
}

export function useAssistantHandoffMessages(): AssistantHandoffMessages {
  return useSyncExternalStore(
    subscribeToAssistantHandoffMessages,
    assistantHandoffMessages,
    () => emptyMessages
  );
}
