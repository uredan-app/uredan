import { expect, test } from "@playwright/test";
import {
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  gotoPlanner,
  isCompactLayout
} from "../helpers";

test.use({ serviceWorkers: "block" });

const eventResponse = {
  projectionEpoch: "1:00000000-0000-4000-8000-000000000401",
  events: [
    {
      id: "00000000-0000-4000-8000-000000000402",
      provider: "google",
      title: "Private calendar fixture",
      visibility: "details",
      availability: "busy",
      plannerDisposition: "visible",
      interval: {
        kind: "timed",
        startsAt: "2026-07-27T10:00:00Z",
        endsAt: "2026-07-27T11:00:00Z",
        sourceTimezone: "UTC"
      },
      source: {
        calendarLabel: "Work",
        calendarColor: "#0B8043",
        accountLabel: "fixture@example.com",
        availableViaAccounts: 1,
        externalUrl: null
      },
      stale: false,
      lastConfirmedAt: "2026-07-27T09:55:00Z"
    }
  ]
};

test("inspects live sync counts and timings while retaining hover, open state, and keyboard focus", async ({
  page
}, testInfo) => {
  test.skip(
    !/(desktop-1280|mobile-375)$/.test(testInfo.project.name),
    "Reference desktop and narrow touch layouts."
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/calendar/events/v3?**", async (route) => {
    await gate;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(eventResponse)
    });
  });
  try {
    await gotoPlanner(page);
    const trigger = page.getByRole("button", { name: /^Sync details/ });
    await expect(trigger).toHaveAttribute("data-visible", "true");
    const before = await trigger.boundingBox();
    if (!isCompactLayout(page)) {
      const timeline = await page
        .getByRole("button", { name: "Timeline", exact: true })
        .boundingBox();
      expect(before!.x + before!.width).toBeLessThanOrEqual(timeline!.x);
      await trigger.hover();
    }
    await trigger.focus();
    await trigger.press("Enter");
    const panel = page.getByRole("dialog", { name: "Sync activity" });
    await expect(panel.getByText("Calendar events", { exact: true })).toBeVisible();
    await expect(panel.getByText(/Today at/)).toBeVisible();
    const elapsed = panel.locator("dd.tabular-nums").first();
    const initial = await elapsed.textContent();
    await expect.poll(() => elapsed.textContent()).not.toBe(initial);
    release();
    await expect(panel.getByText("Completed", { exact: true })).toBeVisible();
    await expect(panel.getByText("Events received", { exact: true })).toBeVisible();
    await expect(panel.getByText("1", { exact: true })).toBeVisible();
    await expect(panel.getByText("Private calendar fixture")).toHaveCount(0);
    const frozen = await elapsed.textContent();
    await page.waitForTimeout(1_400);
    expect(await elapsed.textContent()).toBe(frozen);
    await expect(trigger).toHaveAttribute("data-visible", "true");
    const after = await trigger.boundingBox();
    expect(after?.x).toBe(before?.x);
    await expectNoDocumentOverflow(page);
    await expectNoAxeViolations(page);
    await page.screenshot({ path: testInfo.outputPath("sync-details.png") });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("data-visible", "true");
    if (!isCompactLayout(page)) {
      // Completion remains visible under the pointer after keyboard focus leaves.
      await page.keyboard.press("Tab");
      // WebKit's platform Tab policy can retain button focus; explicitly move
      // focus to the adjacent control to isolate pointer retention.
      await page.getByRole("button", { name: "Timeline", exact: true }).focus();
      await expect(trigger).toHaveAttribute("data-visible", "true");
      await page.mouse.move(0, 600);
      await expect(trigger).toHaveAttribute("data-visible", "false");
      await page.getByRole("button", { name: "Timeline", exact: true }).click();
      await expect(page.getByRole("complementary", { name: /Timeline/ })).toBeVisible();
    } else {
      await page.keyboard.press("Tab");
      await expect(trigger).toHaveAttribute("data-visible", "false");
    }
  } finally {
    release();
  }
});

test("shows a failed refresh truthfully in read-only and reduced-motion Planner", async ({
  page
}, testInfo) => {
  test.skip(
    !/(desktop-1280|mobile-375)$/.test(testInfo.project.name),
    "Reference desktop and narrow touch layouts."
  );
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/calendar/events/v3?**", async (route) => {
    await gate;
    await route.fulfill({ status: 503 });
  });
  try {
    await gotoPlanner(page, { readOnly: true });
    const trigger = page.getByRole("button", { name: /^Sync details/ });
    await expect(trigger.locator("svg")).toHaveCSS("animation-name", "none");
    await expect(trigger).toHaveCSS("transition-property", "none");
    await trigger.click();
    const panel = page.getByRole("dialog", { name: "Sync activity" });
    release();
    await expect(panel.getByText("Couldn’t sync", { exact: true })).toBeVisible();
    await expect(panel.getByText("Completed", { exact: true })).toHaveCount(0);
    await expect(panel.getByText("No data received.")).toBeVisible();
    await expectNoDocumentOverflow(page);
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  } finally {
    release();
  }
});

test("settles an aborted calendar range as cancelled while the next range syncs", async ({
  page
}, testInfo) => {
  test.skip(
    !/(desktop-1280|mobile-375)$/.test(testInfo.project.name),
    "Reference desktop and narrow touch layouts."
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/calendar/events/v3?**", async (route) => {
    await gate;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...eventResponse, events: [] })
    });
  });
  try {
    await gotoPlanner(page);
    const trigger = page.getByRole("button", { name: /^Sync details/ });
    await expect(trigger).toHaveAttribute("data-visible", "true");
    await page.getByRole("button", { name: /Go to next (week|day)/ }).click();
    await trigger.click();
    const panel = page.getByRole("dialog", { name: "Sync activity" });
    await expect(panel.getByText("Cancelled", { exact: true })).toBeVisible();
    await expect(panel.getByText("Completed", { exact: true })).toHaveCount(0);
    release();
    await expect(panel.getByText("Completed", { exact: true })).toBeVisible();
    await expect(panel.getByText("Cancelled", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  } finally {
    release();
  }
});
