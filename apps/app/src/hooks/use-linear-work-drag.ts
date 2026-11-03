"use client";

import type { AzureDevOpsAvailableWorkItem, LinearAvailableWorkItem } from "@uredan/ui";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type RefObject
} from "react";
import type { AvailableWorkDestinationInput } from "./use-available-work";
import type { LinearWorkDropPlacement } from "@/lib/linear-work-drop-destination";

export const LINEAR_WORK_DRAG_TYPE = "application/x-uredan-linear-work-item";
const CONTROLS =
  'a, button, input, textarea, select, label, summary, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [data-no-drag]';
type DraggableWorkItem = LinearAvailableWorkItem | AzureDevOpsAvailableWorkItem;
type Input = {
  host: "planner" | "tasks";
  /** The rendered Available work panel that owns the dragged rows. */
  panelId?: string;
  ownerId: string | null;
  scopeKey: string;
  enabled: boolean;
  root: RefObject<HTMLElement | null>;
  items: readonly DraggableWorkItem[];
  blockedItemIds: readonly string[];
  resolveDestination: (target: Element) => LinearWorkDropPlacement | null;
  capture: (
    item: DraggableWorkItem,
    destination: AvailableWorkDestinationInput
  ) => Promise<unknown>;
  announce: (message: string) => void;
};
type Context = Pick<Input, "ownerId" | "scopeKey" | "host" | "panelId">;
type Candidate = Context & { row: HTMLElement; id: string };
type Session = Candidate & { payload: string; captureHandle: string; title: string };

function sameContext(context: Context, input: Input): boolean {
  return (
    input.enabled &&
    Boolean(input.ownerId) &&
    context.ownerId === input.ownerId &&
    context.host === input.host &&
    context.panelId === input.panelId &&
    context.scopeKey === input.scopeKey
  );
}
function panelId(input: Pick<Input, "host" | "panelId">): string {
  return input.panelId ?? `${input.host}-linear-available-work`;
}
// Linear binds a drag to its signed capture handle; Azure DevOps capture is
// re-fenced by the server from the opaque item identity alone.
function captureToken(item: DraggableWorkItem): string | null {
  return item.provider === "linear"
    ? item.providerState.type === "unknown"
      ? null
      : item.captureHandle
    : item.id;
}
function eligible(input: Input, id: string): DraggableWorkItem | null {
  const item = input.items.find((item) => item.id === id);
  return item && !item.stale && captureToken(item) && !input.blockedItemIds.includes(id)
    ? item
    : null;
}

/** A native gesture is presentation intent; only the existing capture use case can create a task. */
export function useLinearWorkDrag(input: Input) {
  const current = useRef(input);
  const candidate = useRef<Candidate | null>(null);
  const session = useRef<Session | null>(null);
  const hover = useRef<LinearWorkDropPlacement | null>(null);
  const [active, setActive] = useState(false);
  const [destination, setDestination] = useState<LinearWorkDropPlacement | null>(null);

  const clear = useCallback((message: string | null = null, returnFocus = false) => {
    const previous = session.current;
    session.current = null;
    candidate.current = null;
    hover.current = null;
    setActive(false);
    setDestination(null);
    if (!previous) return;
    if (message) current.current.announce(message);
    if (returnFocus && document.activeElement === document.body) {
      const root = current.current.root.current;
      const row = previous.row.isConnected && root?.contains(previous.row) ? previous.row : null;
      (
        row?.querySelector<HTMLElement>("a[href], button:not(:disabled)") ??
        root?.querySelector<HTMLElement>(`#${panelId(current.current)} input[type="search"]`)
      )?.focus();
    }
  }, []);

  const validSession = useCallback(() => {
    const value = session.current;
    const input = current.current;
    const item = value ? eligible(input, value.id) : null;
    return value &&
      sameContext(value, input) &&
      value.row.isConnected &&
      input.root.current?.contains(value.row) &&
      item &&
      captureToken(item) === value.captureHandle
      ? { value, item }
      : null;
  }, []);

  useLayoutEffect(() => {
    current.current = input;
    if (candidate.current && !sameContext(candidate.current, input)) candidate.current = null;
    if (session.current && !validSession())
      clear("Drag canceled. The source or destination changed.", true);
  }, [input, clear, validSession]);

  useEffect(() => {
    if (!input.enabled) return;
    const pointerDown = (event: PointerEvent) => {
      if (session.current) clear("Drag canceled.", true);
      candidate.current = null;
      const input = current.current;
      const target = event.target instanceof Element ? event.target : null;
      const row = target?.closest<HTMLElement>("[data-available-work-item]");
      const id = row?.dataset.availableWorkItem;
      if (
        !input.enabled ||
        !input.ownerId ||
        event.button !== 0 ||
        event.pointerType === "touch" ||
        !target ||
        target.closest(CONTROLS) ||
        !row ||
        !id ||
        !input.root.current?.contains(row) ||
        !row.closest(`#${panelId(input)}`) ||
        !eligible(input, id)
      )
        return;
      candidate.current = {
        row,
        id,
        host: input.host,
        panelId: input.panelId,
        ownerId: input.ownerId,
        scopeKey: input.scopeKey
      };
    };
    const dragOver = (event: globalThis.DragEvent) => {
      const operation = validSession();
      if (!operation && session.current) clear("Drag canceled. The source changed.", true);
      if (!operation || !event.dataTransfer?.types.includes(LINEAR_WORK_DRAG_TYPE)) return;
      const target = event.target instanceof Element ? event.target : null;
      const next =
        target && current.current.root.current?.contains(target)
          ? current.current.resolveDestination(target)
          : null;
      event.dataTransfer.dropEffect = next ? "copy" : "none";
      if (next) event.preventDefault();
      if (JSON.stringify(hover.current) === JSON.stringify(next)) return;
      const previous = hover.current;
      hover.current = next;
      setDestination(next);
      if (next && next.key !== previous?.key)
        current.current.announce(`Drop ${operation.value.title} into ${next.label}.`);
    };
    const drop = (event: globalThis.DragEvent) => {
      const operation = validSession();
      if (!operation && session.current) clear("Drag canceled. The source changed.", true);
      if (!operation || !event.dataTransfer?.types.includes(LINEAR_WORK_DRAG_TYPE)) return;
      const target = event.target instanceof Element ? event.target : null;
      const placement =
        target && current.current.root.current?.contains(target)
          ? current.current.resolveDestination(target)
          : null;
      if (
        !placement ||
        event.dataTransfer.getData(LINEAR_WORK_DRAG_TYPE) !== operation.value.payload
      ) {
        clear("Drag canceled. Choose a valid destination or use Add to….", true);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const dispatch = current.current;
      clear();
      dispatch.announce(`Adding ${operation.value.title} to ${placement.label}.`);
      void Promise.resolve()
        .then(() => dispatch.capture(operation.item, placement.destination))
        .catch(() => {
          dispatch.announce("This item could not be captured. Retry from Available work.");
        });
    };
    const cancel = () => clear("Drag canceled.", true);
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !session.current) return;
      // Preserve the browser's native cancellation while shielding host/picker handlers.
      event.stopImmediatePropagation();
      cancel();
    };
    document.addEventListener("pointerdown", pointerDown, true);
    document.addEventListener("dragover", dragOver);
    document.addEventListener("drop", drop);
    document.addEventListener("dragend", cancel);
    document.addEventListener("keydown", onEscape, true);
    window.addEventListener("blur", cancel);
    window.addEventListener("offline", cancel);
    return () => {
      document.removeEventListener("pointerdown", pointerDown, true);
      document.removeEventListener("dragover", dragOver);
      document.removeEventListener("drop", drop);
      document.removeEventListener("dragend", cancel);
      document.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("offline", cancel);
      clear();
    };
  }, [input.enabled, clear, validSession]);

  const start = useCallback(
    (item: DraggableWorkItem, event: DragEvent<HTMLElement>) => {
      const input = current.current;
      const press = candidate.current;
      const available = eligible(input, item.id);
      if (
        !press ||
        !sameContext(press, input) ||
        press.id !== item.id ||
        press.row !== event.currentTarget ||
        event.currentTarget.dataset.availableWorkItem !== item.id ||
        !input.root.current?.contains(press.row) ||
        !available ||
        session.current
      ) {
        event.preventDefault();
        return;
      }
      const payload = JSON.stringify({
        version: 1,
        provider: item.provider,
        itemId: item.id,
        sessionId: crypto.randomUUID()
      });
      try {
        event.dataTransfer.setData(LINEAR_WORK_DRAG_TYPE, payload);
        event.dataTransfer.effectAllowed = "copy";
      } catch {
        event.preventDefault();
        clear();
        return;
      }
      session.current = {
        ...press,
        payload,
        captureHandle: captureToken(available)!,
        title: available.title
      };
      setActive(true);
      input.announce(`Picked up ${available.title}. Choose a destination.`);
    },
    [clear]
  );

  return { active, destination, start };
}
