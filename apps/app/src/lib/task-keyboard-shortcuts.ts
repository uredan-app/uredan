export const PLANNER_TASK_ARIA_KEYSHORTCUTS = ". Shift+F10 E T B Shift+D Control+C Meta+C";

export const TASK_ARIA_KEYSHORTCUTS = ". Shift+F10 E T Control+C Meta+C";

export type TaskKeyboardShortcutAction =
  | "open-actions"
  | "toggle-completion"
  | "move-tomorrow"
  | "move-next-week-backlog"
  | "duplicate"
  | "copy-markdown";

export type TaskKeyboardShortcutEvent = Pick<
  KeyboardEvent,
  "altKey" | "ctrlKey" | "defaultPrevented" | "key" | "metaKey" | "repeat" | "shiftKey"
>;

export function taskKeyboardShortcutAction(
  event: TaskKeyboardShortcutEvent,
  options: { duplicate?: boolean; nextWeekBacklog?: boolean } = {}
): TaskKeyboardShortcutAction | null {
  if (event.defaultPrevented || event.repeat || event.altKey) return null;

  const key = event.key.toLocaleLowerCase();
  const platformModifier = event.metaKey || event.ctrlKey;

  if (key === "f10" && event.shiftKey && !platformModifier) return "open-actions";
  if (key === "." && !event.shiftKey && !platformModifier) return "open-actions";
  if (key === "c" && platformModifier && !event.shiftKey) return "copy-markdown";
  if (platformModifier) return null;
  if (key === "e" && !event.shiftKey) return "toggle-completion";
  if (key === "t" && !event.shiftKey) return "move-tomorrow";
  if (key === "b" && !event.shiftKey && options.nextWeekBacklog) {
    return "move-next-week-backlog";
  }
  if (key === "d" && event.shiftKey && options.duplicate) return "duplicate";
  return null;
}

export function openTaskContextMenuFromKeyboard(trigger: HTMLElement): void {
  const bounds = trigger.getBoundingClientRect();
  trigger.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: bounds.left + Math.min(24, bounds.width / 2),
      clientY: bounds.top + Math.min(24, bounds.height / 2),
      button: 2
    })
  );
}
