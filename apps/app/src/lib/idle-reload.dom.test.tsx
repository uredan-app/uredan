// @vitest-environment happy-dom

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetTitle
} from "@uredan/ui";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hasBlockingSurface } from "./idle-reload";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("idle reload guard with the real @uredan/ui surfaces", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0);
      return 1;
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.querySelectorAll("[data-base-ui-portal]").forEach((portal) => portal.remove());
    vi.restoreAllMocks();
  });

  async function render(node: ReactNode) {
    await act(async () => root.render(node));
  }

  it("blocks while a Dialog is open and releases once it closes", async () => {
    const dialog = (open: boolean) => (
      <Dialog open={open}>
        <DialogContent>
          <DialogTitle>Review queued changes</DialogTitle>
          <DialogDescription>Saved versions differ.</DialogDescription>
        </DialogContent>
      </Dialog>
    );
    await render(dialog(true));
    const popup = document.querySelector('[data-slot="dialog-content"]');
    expect(popup?.getAttribute("role")).toBe("dialog");
    expect(popup?.hasAttribute("aria-modal")).toBe(false);
    expect(hasBlockingSurface(document)).toBe(true);

    await render(dialog(false));
    await vi.waitFor(() => expect(hasBlockingSurface(document)).toBe(false));
  });

  it("blocks while an alert dialog is open", async () => {
    await render(
      <Dialog open>
        <DialogContent role="alertdialog">
          <DialogTitle>Remove this List?</DialogTitle>
          <DialogDescription>2 tasks will have no List.</DialogDescription>
        </DialogContent>
      </Dialog>
    );
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(hasBlockingSurface(document)).toBe(true);
  });

  it("blocks while a Sheet is open", async () => {
    await render(
      <Sheet open>
        <SheetContent>
          <SheetTitle>Settings</SheetTitle>
        </SheetContent>
      </Sheet>
    );
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(hasBlockingSurface(document)).toBe(true);
  });

  it("does not block on an open popover, which can stay open on hover", async () => {
    await render(
      <Popover open>
        <PopoverTrigger>Task progress</PopoverTrigger>
        <PopoverContent>
          <PopoverTitle>Task progress</PopoverTitle>
        </PopoverContent>
      </Popover>
    );
    const popup = document.querySelector('[data-slot="popover-content"]');
    expect(popup?.getAttribute("role")).toBe("dialog");
    expect(hasBlockingSurface(document)).toBe(false);
  });
});
