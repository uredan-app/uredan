import { expect, test } from "@playwright/test";

import {
  WEB_METADATA_URL,
  WEB_URL,
  expectNoAxeViolations,
  expectNoDocumentOverflow,
  runsQualityReferenceChecks
} from "./helpers";

test("comparison hub, group, and representative guides reflect the current product", async ({
  page
}, testInfo) => {
  test.skip(
    !runsQualityReferenceChecks(testInfo),
    "Runs once per browser engine across mobile and desktop references."
  );

  const hubResponse = await page.goto(`${WEB_URL}/compare`, { waitUntil: "domcontentloaded" });
  expect(hubResponse?.ok()).toBe(true);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Compare Uredan with 20 ways to plan your work."
    })
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Read the comparison" })).toHaveCount(20);
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: "Day-first planning, with a complete personal task system behind it."
    })
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Plan the day" })).toBeVisible();
  await expect(page.getByText(/Uredan product details updated November 8, 2026/)).toBeVisible();
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page);

  await page.goto(`${WEB_URL}/compare/task-management-apps`, {
    waitUntil: "domcontentloaded"
  });
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Task management apps to compare with Uredan."
    })
  ).toBeVisible();
  const currentUredanNote = page.locator(".comparison-current-note");
  await expect(currentUredanNote.getByText("Uredan today")).toBeVisible();
  await expect(
    currentUredanNote.getByText(
      /recurrence, timezone-aware reminders with opt-in background browser notifications, checklists/
    )
  ).toBeVisible();
  await expect(page.getByText("Uredan updated November 8, 2026")).toBeVisible();
  await expect(page.getByText(/There is no time limit/i)).toBeVisible();
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page);

  await page.goto(`${WEB_URL}/compare/ellie`, { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Uredan vs Ellie: which planner fits your day?"
    })
  ).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    `${WEB_METADATA_URL}/compare/ellie`
  );
  await expect(
    page.getByRole("table", { name: "Uredan and Ellie workflow comparison" })
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the official source" })).toHaveAttribute(
    "href",
    "https://ellieplanner.com/"
  );

  const jsonLd = await page.locator('script[type="application/ld+json"]').textContent();
  expect(() => JSON.parse(jsonLd ?? "")).not.toThrow();
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page);

  await page.goto(`${WEB_URL}/compare/todoist`, { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Uredan vs Todoist: which planner fits your day?"
    })
  ).toBeVisible();
  await expect(
    page.getByText(/Export active Todoist tasks as CSV and preview them/i)
  ).toBeVisible();
  await expect(page.getByText(/Lists, labels, due dates and times, recurrence/)).toBeVisible();

  const table = page.getByRole("table", { name: "Uredan and Todoist workflow comparison" });
  await expect(table).toBeVisible();
  const tableWrap = table.locator("..");
  const tableWidth = await tableWrap.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth
  }));
  if ((page.viewportSize()?.width ?? 0) <= 375) {
    expect(tableWidth.scrollWidth).toBeGreaterThan(tableWidth.clientWidth);
  } else {
    expect(tableWidth.scrollWidth).toBeLessThanOrEqual(tableWidth.clientWidth);
  }
  await expectNoDocumentOverflow(page);
  await expectNoAxeViolations(page);

  for (const representative of [
    {
      name: "Motion",
      slug: "motion",
      uredanCopy: "Duration estimates plus optional fixed starts in a manual day timeline."
    },
    {
      name: "Notion",
      slug: "notion",
      uredanCopy: "Tasks with notes, checklists, private attachments, and planning fields."
    }
  ]) {
    await page.goto(`${WEB_URL}/compare/${representative.slug}`, {
      waitUntil: "domcontentloaded"
    });
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: `Uredan vs ${representative.name}: which planner fits your day?`
      })
    ).toBeVisible();
    await expect(
      page.getByRole("table", {
        name: `Uredan and ${representative.name} workflow comparison`
      })
    ).toBeVisible();
    await expect(page.getByText(representative.uredanCopy, { exact: true })).toBeVisible();
    await expectNoDocumentOverflow(page);
  }
});

test("unknown comparison slugs return a real 404", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One engine and viewport are enough to verify the static route allowlist."
  );

  const response = await page.goto(`${WEB_URL}/compare/not-a-real-product`);
  expect(response?.status()).toBe(404);
});
