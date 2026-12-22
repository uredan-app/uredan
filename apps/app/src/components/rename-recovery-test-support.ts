import { act } from "react";
import { expect, vi } from "vitest";

import type { PlannerReplica } from "@/lib/planner-replica";

export function pendingFailure() {
  let reject!: (reason: Error) => void;
  const promise = new Promise<never>((_, fail) => {
    reject = fail;
  });
  return { promise, reject };
}

export function linkedAlert(field: HTMLElement) {
  const alert = document.getElementById(field.getAttribute("aria-describedby") ?? "");
  expect(alert?.getAttribute("role")).toBe("alert");
  return alert!.textContent;
}

// Fail at the local write boundary. A later sync conflict has its own recovery UI.
export async function checkRenameRecovery(replica: PlannerReplica, input: HTMLInputElement) {
  const form = input.closest("form")!;
  const save = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const retry = pendingFailure();
  const write = vi
    .spyOn(replica, "write")
    .mockRejectedValueOnce(new Error("First save failed."))
    .mockReturnValueOnce(retry.promise);
  const edit = (name: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const submit = () =>
    act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

  await edit("Draft");
  await submit();
  await act(async () => {
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1), { timeout: 5000 });
  });
  expect(input.value).toBe("Draft");
  expect(input.disabled).toBe(false);
  expect(linkedAlert(input)).toContain("First save failed.");
  expect(save.textContent).toContain("Retry save");

  await edit("Revised");
  await submit();
  await act(async () => {
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2), { timeout: 5000 });
  });
  expect(input.disabled).toBe(true);
  expect(save.disabled).toBe(true);
  expect(save.textContent).toContain("Saving");
  expect(save.getAttribute("aria-live")).toBe("polite");
  expect(input.hasAttribute("aria-describedby")).toBe(false);
  expect(document.body.textContent).not.toContain("First save failed.");
  await act(async () => {
    form.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(form.isConnected).toBe(true);
  await submit();
  expect(write).toHaveBeenCalledTimes(2);

  await act(async () => retry.reject(new Error("Second save failed.")));
  expect(linkedAlert(input)).toContain("Second save failed.");
  expect(input.value).toBe("Revised");
  expect(save.disabled).toBe(false);
  write.mockRestore();
  await submit();
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      expect(form.isConnected).toBe(false);
    },
    { timeout: 10000 }
  );
}
