import { expect, test } from "@playwright/test";

import { gotoPlanner, plannerTask, plannerTaskDetails, plannerTaskInspector } from "../helpers";

test("refreshes an open peer tab after a task change without moving its focus", async ({
  context,
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop browser reference proves the shared-replica tab journey."
  );

  await gotoPlanner(page);
  const peer = await context.newPage();

  try {
    await gotoPlanner(peer);

    const peerTask = plannerTask(peer, "demo-focus", "2026-07-27");
    const peerDetails = plannerTaskDetails(
      peer,
      "demo-focus",
      "Shape the day before it shapes you",
      "2026-07-27"
    );
    await peerDetails.focus();
    await expect(peerTask.locator(":focus")).toHaveCount(1);

    await plannerTaskDetails(
      page,
      "demo-focus",
      "Shape the day before it shapes you",
      "2026-07-27"
    ).click();
    const inspector = plannerTaskInspector(page);
    const title = inspector.getByRole("textbox", { name: "Task", exact: true });
    await title.fill("Shape the cross-device plan");
    await title.press("Enter");
    await expect(inspector.getByText("Saved", { exact: true })).toBeVisible();

    await expect(
      plannerTaskDetails(peer, "demo-focus", "Shape the cross-device plan", "2026-07-27")
    ).toBeVisible();
    await expect(peerTask.locator(":focus")).toHaveCount(1);
    await expect(peer).toHaveURL(/\/planner\?start=2026-07-27$/);
  } finally {
    await peer.close();
  }
});
