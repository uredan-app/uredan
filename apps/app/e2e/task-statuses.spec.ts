import { expect, test } from "@playwright/test";

import {
  APP_URL,
  expandPlannerCompletedSection,
  gotoPlanner,
  installSoundFeedbackProbe,
  plannerTask,
  runsInteractionChecks,
  soundFeedbackOscillatorCount
} from "./helpers";

test.use({ serviceWorkers: "block" });

test("changes task Status from the task card with a full touch target", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  const verifiesDesktopSound = testInfo.project.name.endsWith("desktop-1280");
  if (verifiesDesktopSound) {
    await installSoundFeedbackProbe(page);
  }
  await gotoPlanner(page);

  const task = plannerTask(page, "demo-focus", "2026-07-27");
  const trigger = task.getByRole("button", {
    name: "Status for Shape the day before it shapes you: New"
  });
  await expect(trigger).toBeVisible();
  const target = await trigger.boundingBox();
  expect(target).not.toBeNull();
  expect(target!.height).toBeGreaterThanOrEqual(testInfo.project.name.includes("mobile") ? 44 : 32);

  await trigger.click();
  const picker = page.locator('[data-slot="popover-content"]').filter({
    has: page.getByText("Complete statuses finish the task.")
  });
  await expect(picker).toBeVisible();
  await picker.getByRole("button", { name: "Doing" }).click();
  await expect(
    task.getByRole("button", {
      name: "Status for Shape the day before it shapes you: Doing"
    })
  ).toBeVisible();

  if (verifiesDesktopSound) {
    await task
      .getByRole("button", { name: "Status for Shape the day before it shapes you: Doing" })
      .click();
    await picker.getByRole("button", { name: "Done" }).click();
    await expandPlannerCompletedSection(page, "2026-07-27", 1);
    await expect(
      task.getByRole("button", { name: "Reopen: Shape the day before it shapes you" })
    ).toBeVisible();
    await expect.poll(() => soundFeedbackOscillatorCount(page)).toBe(2);
  }
});

test("edits global statuses and enables a custom List workflow in Settings", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");
  await page.goto(`${APP_URL}/settings/statuses`);
  await expect(page.getByRole("heading", { name: "Statuses" })).toBeVisible();
  await expect(page.getByLabel("Name for New")).toHaveValue("New");
  await expect(page.getByLabel("Name for Doing")).toHaveValue("Doing");
  await page.getByLabel("Name for Doing").fill("In progress");
  await page.getByRole("button", { name: "Save statuses" }).click();
  await expect(page.getByText("Global statuses saved.", { exact: true })).toBeVisible();
  const globalEnablement = page.getByRole("checkbox", {
    name: "Enable statuses for global tasks"
  });
  const globalDefaultAssignment = page.getByRole("checkbox", {
    name: "Assign the default status automatically"
  });
  await expect(globalEnablement).not.toBeChecked();
  await expect(globalDefaultAssignment).toBeDisabled();
  await globalEnablement.click();
  await expect(page.getByText("Statuses enabled for global tasks.", { exact: true })).toBeVisible();
  await expect(globalDefaultAssignment).toBeEnabled();
  await globalDefaultAssignment.click();
  await expect(globalDefaultAssignment).toBeChecked();

  await page.getByLabel("Status set").click();
  await expect(page.getByText("Lists", { exact: true })).toBeVisible();
  await page.getByRole("option", { name: "Work" }).click();
  await page.getByRole("checkbox", { name: "Enable statuses for this List" }).click();
  await expect(
    page.getByRole("checkbox", { name: "Assign the default status automatically" })
  ).not.toBeChecked();
  await expect(page.getByText("Using global statuses.")).toBeVisible();
  await expect(page.getByLabel("Name for In progress")).toHaveValue("In progress");
  await page.getByRole("button", { name: "Use custom statuses" }).click();
  await expect(page.getByText("Using a private status set for this List.")).toBeVisible();
  await page.getByLabel("Name for In progress").fill("In review");
  await page.getByRole("button", { name: "Save statuses" }).click();
  await expect(page.getByText("Work statuses saved.", { exact: true })).toBeVisible();

  await page.getByLabel("Status set").click();
  await page.getByRole("option", { name: "Global statuses" }).click();
  await expect(page.getByLabel("Name for In progress")).toHaveValue("In progress");
});
