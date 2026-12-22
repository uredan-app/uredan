import { expect, test, type Page } from "@playwright/test";

import { gotoPlanner, plannerTaskDetails, runsInteractionChecks } from "../helpers";

test.use({ serviceWorkers: "block" });

type RenderCounts = { commits: number; keydownListeners: number };
type CountingWindow = Window & typeof globalThis & { __uredanRenderCounts: RenderCounts };

/**
 * Counts React commits through the hook React DevTools uses, which production builds call too, and
 * how often the page adds a document `keydown` listener, as Planner does for its task shortcuts.
 */
async function countRenders(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const counts: RenderCounts = { commits: 0, keydownListeners: 0 };
    (window as CountingWindow).__uredanRenderCounts = counts;
    Object.defineProperty(window, "__REACT_DEVTOOLS_GLOBAL_HOOK__", {
      configurable: true,
      value: {
        supportsFiber: true,
        renderers: new Map(),
        inject: () => 1,
        checkDCE: () => undefined,
        onScheduleFiberRoot: () => undefined,
        onCommitFiberUnmount: () => undefined,
        onPostCommitFiberRoot: () => undefined,
        onCommitFiberRoot: () => {
          counts.commits += 1;
        }
      }
    });
    const addEventListener = document.addEventListener.bind(document);
    document.addEventListener = ((
      type: string,
      listener: EventListener,
      options?: AddEventListenerOptions
    ) => {
      if (type === "keydown") counts.keydownListeners += 1;
      addEventListener(type, listener, options);
    }) as typeof document.addEventListener;
  });
}

/** The counts once the page has committed nothing for half a second. */
async function settledCounts(page: Page): Promise<RenderCounts> {
  const read = () => page.evaluate(() => ({ ...(window as CountingWindow).__uredanRenderCounts }));
  let counts = await read();
  await expect
    .poll(
      async () => {
        const before = counts.commits;
        await page.waitForTimeout(500);
        counts = await read();
        return counts.commits - before;
      },
      { message: "Planner keeps rendering with nothing happening.", intervals: [0] }
    )
    .toBe(0);
  return counts;
}

test("settles after a small number of renders on load, and on opening and closing task details", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Render counts run at the reference sizes.");
  await countRenders(page);
  await gotoPlanner(page);
  const loaded = await settledCounts(page);
  // About 30 commits and 8 listeners on 2026-12-22. An effect that adds its listener after every
  // render made that 24 listeners.
  expect(loaded.commits).toBeLessThan(60);
  expect(loaded.keydownListeners).toBeLessThan(16);

  await plannerTaskDetails(page, "demo-focus", "Shape the day before it shapes you").click();
  const inspector = page.getByRole("dialog", {
    name: "Task details for Shape the day before it shapes you"
  });
  await expect(inspector).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(inspector).toBeHidden();
  const closed = await settledCounts(page);
  // About 25 commits on a phone and 15 on a desktop.
  expect(closed.commits - loaded.commits).toBeLessThan(50);
});
