import { expect, type Locator, type Page } from "@playwright/test";

export const taskCardInteractiveSelector =
  'a[href], button:not([data-task-card-details]), input, textarea, select, summary, [role="button"], [role="link"], [contenteditable="true"]';

export async function waitForStableDragGeometry(target: Locator): Promise<void> {
  await expect
    .poll(() =>
      target.evaluate(async (element) => {
        const geometry = () => {
          const bounds = element.getBoundingClientRect();
          return [bounds.left, bounds.top, bounds.width, bounds.height].join(":");
        };
        const before = geometry();
        // Let the drag adapter observe layout changes before moving the pointer.
        for (let frame = 0; frame < 3; frame += 1) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        return before === geometry();
      })
    )
    .toBe(true);
}

export async function emptyDesktopPlannerPoint(page: Page): Promise<{ x: number; y: number }> {
  const point = await page.evaluate(() => {
    const excludedSelector =
      'a, button, input, textarea, select, summary, label, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [data-task-id], [data-planner-left-rail]';
    const columns = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-planner-pan-surface] [data-slot="day-column-content"]'
      )
    );

    for (const column of columns) {
      const rect = column.getBoundingClientRect();
      if (rect.right <= 0 || rect.left >= window.innerWidth || rect.height < 80) continue;
      const x = Math.max(rect.left + 16, Math.min(rect.right - 24, rect.left + rect.width / 2));
      for (let y = rect.bottom - 24; y > rect.top + 64; y -= 32) {
        const target = document.elementFromPoint(x, y);
        if (target?.closest("[data-planner-pan-surface]") && !target.closest(excludedSelector)) {
          return { x, y };
        }
      }
    }

    return null;
  });

  expect(point).not.toBeNull();
  return point!;
}

export async function nonInteractiveTaskCardPoint(
  page: Page,
  task: Locator
): Promise<{ x: number; y: number }> {
  const card = task.locator('[data-slot="task-card"]');
  const box = await card.boundingBox();
  expect(box).not.toBeNull();

  const point = {
    x: box!.x + box!.width - 4,
    y: box!.y + box!.height / 2
  };
  const hit = await page.evaluate(
    ({ x, y, interactiveSelector }) => {
      const element = document.elementFromPoint(x, y);
      return {
        insideTaskCard: Boolean(element?.closest('[data-slot="task-card"]')),
        interactive: Boolean(element?.closest(interactiveSelector))
      };
    },
    { ...point, interactiveSelector: taskCardInteractiveSelector }
  );

  expect(hit.insideTaskCard).toBe(true);
  expect(hit.interactive).toBe(false);
  return point;
}

export async function swipe(locator: Locator, deltaX: number, deltaY = 0): Promise<void> {
  const start = { x: 240, y: 320 };
  await locator.dispatchEvent("pointerdown", {
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    clientX: start.x,
    clientY: start.y
  });
  await locator.dispatchEvent("pointerup", {
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    clientX: start.x + deltaX,
    clientY: start.y + deltaY
  });
}
