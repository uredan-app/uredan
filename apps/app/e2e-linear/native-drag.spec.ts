import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";
import { beginDrag, mount, moveTo, setup, type Host } from "./fixture";
import { linearAvailableIds as f } from "../test-fixtures/linear-available";
import { syntheticSeedId, syntheticListId } from "../test-fixtures/linear-drag/seeds";

test("keeps retained source reads available inside actual Trash task details without restore", async ({
  page
}, testInfo) => {
  const fixture = await setup(page);
  await page.goto("/?host=tasks&seed=row&view=trash&linearEnabled=false");
  await page
    .locator(`[data-task-library-task="${syntheticSeedId}"]`)
    .getByRole("button", { name: "View details for Existing synthetic task", exact: true })
    .click();
  const details = page.locator("[data-task-details-dialog]");
  const source = details.getByRole("region", { name: "Linear sources" });
  await expect(source.getByRole("link")).toHaveAttribute(
    "href",
    "https://linear.app/synthetic/issue/SYN-42"
  );
  await expect(details.getByRole("textbox", { name: "Task", exact: true })).toBeDisabled();
  await expect(source.getByRole("button", { name: "Unlink", exact: true })).toBeDisabled();
  await source.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("tasks-retained-trash-source.png") });
  expect(fixture.sourceReads).toEqual([
    `/api/task-system/tasks/${syntheticSeedId}/external-source/v2`
  ]);
  expect(fixture.captures).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

for (const host of ["planner", "tasks"] as const satisfies readonly Host[]) {
  test.describe(`${host} native Linear drag`, () => {
    test("opens the confirmed task by keyboard after switching source and returns focus on Escape", async ({
      page
    }, testInfo) => {
      const fixture = await setup(page);
      await mount(page, host);
      const add = page
        .locator(`#${host}-linear-available-work [data-available-work-item="${f.issue}"]`)
        .locator("button")
        .filter({ hasText: /^Add$/ });
      await add.focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => fixture.reads.length).toBe(1);
      await expect(page.locator("[data-task-details-dialog]")).toHaveCount(0);
      await page.locator('[data-work-source-tab="braindump"]').click();
      const view = page.getByRole("button", { name: "View task", exact: true });
      await view.focus();
      await page.keyboard.press("Enter");
      const details = page.locator("[data-task-details-dialog]");
      await expect(details).toBeVisible();
      await expect(details).toContainText("Canonical captured task");
      await expect(details.locator("[data-task-inspector-close]")).toBeFocused();
      const source = details.getByRole("region", { name: "Linear sources" });
      await expect(source).toContainText("Linear · Issue · Captured from Linear");
      await expect(source).toContainText("owner@example.test · work@example.test");
      await expect(source).toContainText("Last confirmed");
      const sourceLink = source.getByRole("link");
      await expect(sourceLink).toHaveAttribute("href", "https://linear.app/synthetic/issue/SYN-42");
      await expect(sourceLink).toHaveAttribute("target", "_blank");
      await expect(sourceLink).toHaveAttribute("rel", "noreferrer");
      await expect.poll(() => fixture.sourceReads.length).toBe(1);
      await expect(details.locator("[data-task-inspector-close]")).toBeFocused();
      await expect(view).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath(`${host}-confirmed-task-details.png`) });
      await page.keyboard.press("Escape");
      await expect(details).toHaveCount(0);
      await expect(page.locator('[data-work-source-tab="braindump"]')).toBeFocused();
      await expect(page.locator('[data-work-source-tab="braindump"]')).toHaveAttribute(
        "aria-selected",
        "true"
      );
      expect(fixture.captures).toHaveLength(1);
      expect(fixture.reads).toHaveLength(2);
      expect(fixture.unexpected).toEqual([]);
    });
    test("retries a failed retained-source read while ordinary task details stay editable", async ({
      page
    }) => {
      const fixture = await setup(page);
      fixture.state.sourceReadFailure = true;
      await mount(page, host);
      await page
        .locator(`#${host}-linear-available-work [data-available-work-item="${f.issue}"]`)
        .locator("button")
        .filter({ hasText: /^Add$/ })
        .click();
      await page.getByRole("button", { name: "View task", exact: true }).click();
      const details = page.locator("[data-task-details-dialog]");
      await expect(details).toContainText("Task sources could not be loaded. Try again.");
      await expect(details.getByRole("textbox", { name: "Task", exact: true })).toBeEnabled();
      await expect(details.locator("[data-task-inspector-close]")).toBeFocused();
      fixture.state.sourceReadFailure = false;
      const retry = details.getByRole("button", { name: "Try loading sources again" });
      await retry.focus();
      await page.keyboard.press("Enter");
      await expect(
        details.getByRole("region", { name: "Linear sources" }).getByRole("link")
      ).toHaveAttribute("href", "https://linear.app/synthetic/issue/SYN-42");
      expect(fixture.sourceReads).toHaveLength(2);
      expect(fixture.captures).toHaveLength(1);
      expect(fixture.unexpected).toEqual([]);
    });
    test("reads retained disconnected sources with capture disabled and read-only task details", async ({
      page
    }, testInfo) => {
      const fixture = await setup(page);
      fixture.state.sourceDisconnected = true;
      await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
      await page.goto(`/?host=${host}&seed=row&linearEnabled=false&readOnly=true&appearance=dark`);
      await expect(page.locator("html")).toHaveAttribute("data-color-mode", "dark");
      await expect(page.locator('[data-work-source-tab="linear"]')).toHaveCount(0);
      const open = page.getByRole("button", {
        name: "View details for Existing synthetic task",
        exact: true
      });
      await open.click();
      const details = page.locator("[data-task-details-dialog]");
      const source = details.getByRole("region", { name: "Linear sources" });
      await expect(source).toContainText("SYN-42 · Review planner interactions");
      await expect(source).toContainText("Disconnected");
      await expect(source).toContainText("Source link unavailable");
      await expect(source.getByRole("link")).toHaveCount(0);
      await expect(details.getByRole("textbox", { name: "Task", exact: true })).toBeDisabled();
      await source.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath(`${host}-retained-disconnected-source.png`)
      });
      expect(fixture.sourceReads).toEqual([
        `/api/task-system/tasks/${syntheticSeedId}/external-source/v2`
      ]);
      expect(fixture.captures).toEqual([]);
      expect(fixture.unexpected).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(details).toHaveCount(0);
      await expect(open).toBeFocused();
    });
    test("recovers a failed confirmed-task read without sending another capture", async ({
      page
    }) => {
      const fixture = await setup(page);
      fixture.state.readFailure = true;
      await mount(page, host);
      await page
        .locator(`#${host}-linear-available-work [data-available-work-item="${f.issue}"]`)
        .locator("button")
        .filter({ hasText: /^Add$/ })
        .click();
      await expect(
        page.getByText(
          "Capture confirmed. Task details could not be loaded. Use View task to retry."
        )
      ).toBeVisible();
      await expect(page.locator(`[data-available-work-item="${f.issue}"]`)).toHaveCount(0);
      fixture.state.readFailure = false;
      await page.getByRole("button", { name: "View task", exact: true }).click();
      await expect(page.locator("[data-task-details-dialog]")).toContainText(
        "Canonical captured task"
      );
      expect(fixture.reads).toHaveLength(2);
      expect(fixture.captures).toHaveLength(1);
      expect(fixture.unexpected).toEqual([]);
    });
    test("reads an existing association on request without inserting or moving its task", async ({
      page
    }) => {
      const fixture = await setup(page);
      fixture.state.outcome = "already_linked";
      await mount(page, host);
      await page
        .locator(`#${host}-linear-available-work [data-available-work-item="${f.issue}"]`)
        .locator("button")
        .filter({ hasText: /^Add$/ })
        .click();
      await expect(
        page
          .getByText(
            "This Linear item is already linked to a Uredan task. Its placement is unchanged."
          )
          .first()
      ).toBeVisible();
      expect(fixture.reads).toEqual([]);
      await page.getByRole("button", { name: "View task", exact: true }).click();
      await expect(page.locator("[data-task-details-dialog]")).toContainText(
        "Existing linked task"
      );
      await expect(
        page.locator(`[data-task-id="${f.task}"], [data-task-library-task="${f.task}"]`)
      ).toHaveCount(0);
      expect(fixture.reads).toHaveLength(1);
      expect(fixture.captures).toHaveLength(1);
      expect(fixture.unexpected).toEqual([]);
    });
    test("offers the existing Trash route for a trashed association without restoring it", async ({
      page
    }) => {
      const fixture = await setup(page);
      fixture.state.outcome = "already_linked";
      fixture.state.trashed = true;
      await mount(page, host);
      await page
        .locator(`#${host}-linear-available-work [data-available-work-item="${f.issue}"]`)
        .locator("button")
        .filter({ hasText: /^Add$/ })
        .click();
      await page.getByRole("button", { name: "View task", exact: true }).click();
      await expect(page.getByText("The linked task is in Trash.").first()).toBeVisible();
      await expect(page.locator("[data-task-details-dialog]")).toHaveCount(0);
      await expect(
        page.locator(`[data-task-id="${f.task}"], [data-task-library-task="${f.task}"]`)
      ).toHaveCount(0);
      await page.getByRole("button", { name: "View Trash", exact: true }).click();
      await expect.poll(() => fixture.navigations).toEqual(["/tasks/trash"]);
      expect(fixture.captures).toHaveLength(1);
      expect(fixture.reads).toHaveLength(1);
      expect(fixture.unexpected).toEqual([]);
    });
    test("captures once into the rendered host after pickup and hover without writes", async ({
      page
    }, testInfo) => {
      const fixture = await setup(page);
      await mount(page, host);
      await beginDrag(page, host);
      expect(fixture.captures).toEqual([]);
      const target =
        host === "planner"
          ? '[data-work-source-drop-group="2026-10-09"]'
          : "[data-work-source-drop-view]";
      await moveTo(page, target);
      await expect(page.locator(target).first()).toHaveAttribute(
        host === "planner" ? "data-drop-target" : "data-work-source-drop-target",
        "true"
      );
      expect(fixture.captures).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`${host}-linear-drop-cue.png`) });
      await page.mouse.up();
      await expect.poll(() => fixture.captures.length).toBe(1);
      expect(fixture.captures[0]!.destination).toEqual(
        host === "planner"
          ? { kind: "planner_date", plannedDate: "2026-10-09" }
          : { kind: "all_tasks" }
      );
      await expect(
        page.getByText(/^Added Canonical captured task from Linear to .+\.$/)
      ).toBeVisible();
      await expect(page.locator("[data-work-source-drop-destination]")).toHaveCount(0);
      expect(fixture.unexpected).toEqual([]);
    });
    test("drops one project into the explicit Braindump tab in dark reduced-motion mode", async ({
      page
    }, testInfo) => {
      await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
      const fixture = await setup(page);
      await mount(page, host, "&appearance=dark");
      await expect(page.locator("html")).toHaveAttribute("data-color-mode", "dark");
      await beginDrag(page, host, f.project);
      await moveTo(page, '[data-work-source-drop-destination="braindump"]');
      await expect(page.locator('[data-work-source-tab="braindump"]')).toHaveAttribute(
        "data-work-source-drop-target",
        "true"
      );
      await expect(page.locator('[data-work-source-tab="linear"]')).toHaveAttribute(
        "aria-selected",
        "true"
      );
      expect(fixture.captures).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`${host}-linear-braindump-dark-cue.png`) });
      await page.mouse.up();
      await expect.poll(() => fixture.captures.length).toBe(1);
      expect(fixture.captures[0]!).toMatchObject({
        captureHandle: "synthetic.project.handle",
        destination: { kind: "braindump" }
      });
      await page.getByRole("button", { name: "View task", exact: true }).click();
      const source = page.getByRole("region", { name: "Linear sources" });
      await expect(source).toContainText("Linear · Project · Captured from Linear");
      await expect(source.getByRole("link")).toHaveAttribute(
        "href",
        "https://linear.app/synthetic/project/planner-improvements/overview"
      );
      expect(fixture.sourceReads).toHaveLength(1);
      await page.keyboard.press("Escape");
      await expect(page.locator('[data-work-source-tab="linear"]')).toHaveAttribute(
        "aria-selected",
        "true"
      );
      expect(fixture.unexpected).toEqual([]);
    });
    test("cancels on Escape and never captures on later release", async ({ page }) => {
      const fixture = await setup(page);
      await mount(page, host);
      await beginDrag(page, host);
      await page.keyboard.press("Escape");
      await expect(page.locator("[data-work-source-drop-destination]")).toHaveCount(0);
      await page.mouse.up();
      expect(fixture.captures).toEqual([]);
      await expect(
        page.locator(`#${host}-linear-available-work [data-available-work-item="${f.issue}"]`)
      ).toBeVisible();
      expect(fixture.unexpected).toEqual([]);
    });
    test("rejects release outside a rendered destination without a fallback", async ({ page }) => {
      const fixture = await setup(page);
      await mount(page, host);
      await beginDrag(page, host);
      await page.mouse.move(1275, 2, { steps: 12 });
      await page.mouse.move(1274, 3);
      await page.mouse.up();
      await expect(page.locator("[data-work-source-drop-destination]")).toHaveCount(0);
      expect(fixture.captures).toEqual([]);
      expect(fixture.unexpected).toEqual([]);
    });
    test("retries the original drop after a lost response and a source filter change", async ({
      page
    }) => {
      const fixture = await setup(page);
      fixture.state.outcome = "unknown";
      await mount(page, host);
      await beginDrag(page, host);
      await moveTo(page, '[data-work-source-drop-destination="braindump"]');
      await page.mouse.up();
      await expect(
        page.getByRole("button", {
          name: /^Retry capture of Review planner interactions to Braindump$/
        })
      ).toBeVisible();
      expect(fixture.captures).toHaveLength(1);
      const original = fixture.captures[0];
      await page.getByRole("tab", { name: "Projects", exact: true }).click();
      fixture.state.outcome = "already_linked";
      await page
        .getByRole("button", {
          name: /^Retry capture of Review planner interactions to Braindump$/
        })
        .click();
      await expect.poll(() => fixture.captures.length).toBe(2);
      expect(fixture.captures[1]).toEqual(original);
      expect(fixture.captures[1]!.destination).toEqual({ kind: "braindump" });
      expect(fixture.unexpected).toEqual([]);
    });
    test("keeps read-only sources visible and never enables drag or capture", async ({ page }) => {
      const fixture = await setup(page);
      await mount(page, host, "&readOnly=true");
      await expect(
        page.locator(`#${host}-linear-available-work [data-available-work-item="${f.issue}"]`)
      ).toHaveAttribute("draggable", "false");
      await expect(
        page
          .locator(`#${host}-linear-available-work [data-available-work-item="${f.issue}"]`)
          .locator("button")
          .filter({ hasText: /^Add$/ })
      ).toBeDisabled();
      expect(fixture.captures).toEqual([]);
      expect(fixture.unexpected).toEqual([]);
    });
  });
}

test("uses an explicit Braindump drop from an ambiguous Tasks view", async ({ page }) => {
  const fixture = await setup(page);
  await mount(page, "tasks", "&view=upcoming");
  await expect(page.locator("[data-work-source-drop-view]")).toHaveCount(0);
  await beginDrag(page, "tasks");
  await moveTo(page, '[data-work-source-drop-destination="braindump"]');
  await page.mouse.up();
  await expect.poll(() => fixture.captures.length).toBe(1);
  expect(fixture.captures[0]!.destination).toEqual({ kind: "braindump" });
  expect(fixture.unexpected).toEqual([]);
});

for (const [view, destination] of [
  ["today", { kind: "today" }],
  ["important", { kind: "important" }],
  [`list:${syntheticListId}`, { kind: "list", listId: syntheticListId }]
] as const) {
  test(`drops into the exact writable Tasks ${view} destination`, async ({ page }) => {
    const fixture = await setup(page);
    await mount(page, "tasks", `&view=${view}`);
    await expect(page.locator("[data-work-source-drop-view]")).toBeVisible();
    await beginDrag(page, "tasks");
    await moveTo(page, "[data-work-source-drop-view]");
    await expect(page.locator("[data-work-source-drop-view]")).toHaveAttribute(
      "data-work-source-drop-target",
      "true"
    );
    await page.mouse.up();
    await expect.poll(() => fixture.captures.length).toBe(1);
    expect(fixture.captures[0]!.destination).toEqual(destination);
    expect(fixture.unexpected).toEqual([]);
  });
}

test("drops before the actual rendered Planner row and shows its insertion cue", async ({
  page
}) => {
  const fixture = await setup(page);
  await mount(page, "planner", "&seed=row");
  const row = page
    .locator('[data-slot="planner-task-row"]')
    .filter({ has: page.locator(`[data-task-id="${syntheticSeedId}"]`) });
  await expect(row).toBeVisible();
  const add = page
    .locator(`#planner-linear-available-work [data-available-work-item="${f.issue}"]`)
    .locator("button")
    .filter({ hasText: /^Add$/ });
  const originalDefault = await add.getAttribute("aria-label");
  expect(originalDefault).not.toBeNull();
  await beginDrag(page, "planner");
  // The leading date follows rail scrolling. It changes the Add default but
  // cannot invalidate a native drop that resolves its own rendered task anchor.
  const originalLeft = await page.locator("[data-planner-scroll-container]").evaluate((rail) => {
    const left = rail.scrollLeft;
    rail.scrollBy({ left: 320, behavior: "instant" });
    return left;
  });
  await expect(add).not.toHaveAttribute("aria-label", originalDefault!);
  await expect(page.locator('[data-work-source-drop-destination="braindump"]')).toBeVisible();
  await page.locator("[data-planner-scroll-container]").evaluate((rail, left) => {
    rail.scrollTo({ left, behavior: "instant" });
  }, originalLeft);
  await expect(row).toBeVisible();
  await moveTo(page, `[data-task-id="${syntheticSeedId}"]`, { x: 3, y: 8 });
  await expect(row).toHaveAttribute("data-work-source-insertion", "true");
  expect(fixture.captures).toEqual([]);
  await page.mouse.up();
  await expect.poll(() => fixture.captures.length).toBe(1);
  expect(fixture.captures[0]!.destination).toEqual({
    kind: "planner_date",
    plannedDate: "2026-10-09",
    beforeTaskId: syntheticSeedId
  });
  expect(fixture.unexpected).toEqual([]);
});

test("retains Tasks default order for a native drop on an existing row", async ({ page }) => {
  const fixture = await setup(page);
  await mount(page, "tasks", "&seed=row");
  const row = page.locator(`[data-task-library-task="${syntheticSeedId}"]`);
  await expect(row).toBeVisible();
  await beginDrag(page, "tasks");
  await moveTo(page, `[data-task-library-task="${syntheticSeedId}"]`, { x: 3, y: 8 });
  await expect(page.locator("[data-work-source-drop-view]")).toHaveAttribute(
    "data-work-source-drop-target",
    "true"
  );
  await expect(row).not.toHaveAttribute("data-work-source-insertion", "true");
  await page.mouse.up();
  await expect.poll(() => fixture.captures.length).toBe(1);
  expect(fixture.captures[0]!.destination).toEqual({ kind: "all_tasks" });
  expect(fixture.unexpected).toEqual([]);
});

test("drops into a materialized writable weekly backlog", async ({ page }) => {
  const fixture = await setup(page);
  await mount(page, "planner", "&seed=backlog");
  await page
    .getByRole("button", { name: "Show Backlog for week of October 5, 2026", exact: true })
    .click();
  await expect(page.locator('[data-work-source-drop-group="backlog:2026-10-05"]')).toBeVisible();
  await beginDrag(page, "planner");
  await moveTo(page, '[data-work-source-drop-group="backlog:2026-10-05"]');
  await expect(page.locator('[data-work-source-drop-group="backlog:2026-10-05"]')).toHaveAttribute(
    "data-drop-target",
    "true"
  );
  await page.mouse.up();
  await expect.poll(() => fixture.captures.length).toBe(1);
  expect(fixture.captures[0]!.destination).toEqual({
    kind: "weekly_backlog",
    backlogWeekStart: "2026-10-05"
  });
  expect(fixture.unexpected).toEqual([]);
});

for (const host of ["planner", "tasks"] as const satisfies readonly Host[]) {
  test.describe(`${host} local Linear Unlink`, () => {
    async function openCaptured(page: import("@playwright/test").Page) {
      const fixture = await setup(page);
      await page.clock.install();
      await mount(page, host);
      await page
        .locator(`#${host}-linear-available-work [data-available-work-item="${f.issue}"]`)
        .locator("button")
        .filter({ hasText: /^Add$/ })
        .click();
      await page.getByRole("button", { name: "View task", exact: true }).click();
      const details = page.locator("[data-task-details-dialog]");
      await expect(
        details.getByRole("region", { name: "Linear sources" }).getByRole("link")
      ).toBeVisible();
      return {
        fixture,
        details,
        unlink: details.getByRole("button", { name: "Unlink", exact: true })
      };
    }
    async function confirm(page: import("@playwright/test").Page) {
      await page.getByRole("button", { name: "Unlink", exact: true }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Unlink task", exact: true })
        .click();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
    }
    test("keeps linked and nested Escape return focus without closing task details", async ({
      page
    }) => {
      const { fixture, details, unlink } = await openCaptured(page);
      await unlink.focus();
      await page.keyboard.press("Enter");
      const review = page.getByRole("alertdialog");
      await expect(review.getByRole("button", { name: "Keep linked", exact: true })).toBeFocused();
      // Contrast uses settled colors rather than the entrance transition's blend.
      await expect(review).toHaveCSS("opacity", "1");
      const accessibility = await new AxeBuilder({ page })
        .include('[role="alertdialog"]')
        .exclude("[data-base-ui-focus-guard]")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(accessibility.violations).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(review).toHaveCount(0);
      await expect(details).toBeVisible();
      await expect(unlink).toBeFocused();
      await unlink.click();
      await review.getByRole("button", { name: "Keep linked", exact: true }).click();
      await expect(unlink).toBeFocused();
      await page.clock.fastForward(6_000);
      expect(fixture.detaches).toEqual([]);
      expect(fixture.unexpected).toEqual([]);
    });
    test("Undo restores the exact source, focuses Unlink and preserves edited notes", async ({
      page
    }, testInfo) => {
      const { fixture, details, unlink } = await openCaptured(page);
      await confirm(page);
      await expect(details.locator("[data-task-inspector-completion]")).toBeFocused();
      await expect(details.getByRole("link")).toHaveCount(0);
      const notes = details.getByRole("textbox", { name: "Notes", exact: true });
      await notes.fill("Notes typed while the source unlink is pending");
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(unlink).toBeFocused();
      await expect(notes).toHaveText("Notes typed while the source unlink is pending");
      await expect(
        details.getByRole("region", { name: "Linear sources" }).getByRole("link")
      ).toBeVisible();
      await page.clock.fastForward(6_000);
      await page.screenshot({ path: testInfo.outputPath(`${host}-source-unlink-undo.png`) });
      expect(fixture.detaches).toEqual([]);
      expect(fixture.captures).toHaveLength(1);
      expect(fixture.unexpected).toEqual([]);
    });
    test("confirmed detach releases captured work, keeps task and reconciles the source read", async ({
      page
    }) => {
      const { fixture, details } = await openCaptured(page);
      await confirm(page);
      await page.clock.fastForward(6_000);
      await expect.poll(() => fixture.detaches.length).toBe(1);
      await expect(details.getByRole("region", { name: "Linear sources" })).toHaveCount(0);
      await expect(details.getByRole("textbox", { name: "Task", exact: true })).toHaveValue(
        "Canonical captured task"
      );
      await page.keyboard.press("Escape");
      await expect(
        page.locator(`#${host}-linear-available-work [data-available-work-item="${f.issue}"]`)
      ).toBeVisible();
      expect(fixture.detaches[0]).toMatchObject({
        taskId: f.task,
        linkId: f.link,
        expectedLinkVersion: 1
      });
      if (host === "planner") {
        await page
          .getByRole("button", { name: "View details for Canonical captured task", exact: true })
          .click();
        const notes = details.getByRole("textbox", { name: "Notes", exact: true });
        await notes.fill("Saved after canonical source removal");
        await details.getByRole("textbox", { name: "Task", exact: true }).focus();
        await expect.poll(() => fixture.updates.length).toBe(1);
        expect(fixture.updates[0]?.expectedVersion).toBe(2);
      }
      expect(fixture.captures).toHaveLength(1);
      expect(fixture.unexpected).toEqual([]);
    });
    test("preserves Undo when details close, reopen and the same owner changes host", async ({
      page
    }) => {
      const { fixture, details } = await openCaptured(page);
      await confirm(page);
      await page.keyboard.press("Escape");
      await expect(details).toHaveCount(0);
      const next = host === "planner" ? "tasks" : "planner";
      await page.evaluate(async (target) => {
        const payload = await fetch("/api/task-system/tasks?view=all").then((response) =>
          response.json()
        );
        window.dispatchEvent(
          new CustomEvent("synthetic-host-route", {
            detail: { host: target, tasks: payload.tasks }
          })
        );
      }, next);
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(details).toHaveCount(0);
      await page.locator('[data-work-source-tab="braindump"]').click();
      await page
        .getByRole("button", { name: "View details for Canonical captured task", exact: true })
        .click();
      await expect(
        details.getByRole("region", { name: "Linear sources" }).getByRole("link")
      ).toBeVisible();
      await page.clock.fastForward(6_000);
      expect(fixture.detaches).toEqual([]);
      expect(fixture.unexpected).toEqual([]);
    });
    test("keeps the original uncertain intent after rejection and settles its receipt replay", async ({
      page
    }, testInfo) => {
      const { fixture, details } = await openCaptured(page);
      fixture.state.unlinkOutcome = "unknown";
      await confirm(page);
      await page.clock.fastForward(6_000);
      await expect(details).toContainText("Unlink result not confirmed");
      await expect(details.getByRole("button", { name: "Unlink", exact: true })).toBeDisabled();
      await expect(
        details.getByRole("region", { name: "Linear sources" }).getByRole("link")
      ).toHaveCount(0);
      fixture.state.unlinkOutcome = "rejected";
      await details.getByRole("button", { name: "Check original unlink", exact: true }).click();
      await expect.poll(() => fixture.detaches.length).toBe(2);
      await expect(details).toContainText("Unlink result not confirmed");
      fixture.state.unlinkOutcome = "lost_ack";
      await details.getByRole("button", { name: "Check original unlink", exact: true }).click();
      await expect.poll(() => fixture.detaches.length).toBe(3);
      await expect(
        details.getByRole("button", { name: "Check original unlink", exact: true })
      ).toBeEnabled();
      await page.screenshot({ path: testInfo.outputPath(`${host}-source-unlink-unknown.png`) });
      await details.getByRole("button", { name: "Check original unlink", exact: true }).click();
      await expect(details.getByRole("region", { name: "Linear sources" })).toHaveCount(0);
      expect(fixture.detaches).toHaveLength(4);
      expect(
        fixture.detaches.every(
          (intent) => JSON.stringify(intent) === JSON.stringify(fixture.detaches[0])
        )
      ).toBe(true);
      expect(fixture.captures).toHaveLength(1);
      expect(fixture.unexpected).toEqual([]);
    });
    test("known rejection restores fresh source authority without taking draft focus", async ({
      page
    }) => {
      const { fixture, details } = await openCaptured(page);
      fixture.state.unlinkOutcome = "rejected";
      await confirm(page);
      const notes = details.getByRole("textbox", { name: "Notes", exact: true });
      await notes.fill("Draft kept after rejection");
      fixture.state.sourceVersion = 2;
      await page.clock.fastForward(6_000);
      await expect(details.getByRole("button", { name: "Unlink", exact: true })).toBeEnabled();
      await expect(notes).toBeFocused();
      await expect(notes).toHaveText("Draft kept after rejection");
      fixture.state.unlinkOutcome = "confirmed";
      await confirm(page);
      await page.clock.fastForward(6_000);
      await expect.poll(() => fixture.detaches.length).toBe(2);
      expect(fixture.detaches[1]?.expectedLinkVersion).toBe(2);
      expect(fixture.detaches[1]?.idempotencyKey).not.toBe(fixture.detaches[0]?.idempotencyKey);
      expect(fixture.unexpected).toEqual([]);
    });
    test("a failed follow-up read never repeats a confirmed detach", async ({ page }) => {
      const { fixture, details } = await openCaptured(page);
      await confirm(page);
      fixture.state.sourceReadFailure = true;
      await page.clock.fastForward(6_000);
      await expect(details).toContainText("Task sources could not be loaded");
      fixture.state.sourceReadFailure = false;
      await details.getByRole("button", { name: "Try loading sources again", exact: true }).click();
      await expect(details.getByRole("region", { name: "Linear sources" })).toHaveCount(0);
      expect(fixture.detaches).toHaveLength(1);
      expect(fixture.unexpected).toEqual([]);
    });
    test("disconnect and disabled capture still allow local removal", async ({ page }) => {
      const fixture = await setup(page);
      await page.clock.install();
      fixture.state.sourceDisconnected = true;
      await page.goto(`/?host=${host}&seed=row&linearEnabled=false`);
      await page
        .getByRole("button", { name: "View details for Existing synthetic task", exact: true })
        .click();
      const details = page.locator("[data-task-details-dialog]");
      await expect(details).toContainText("Disconnected");
      await confirm(page);
      await page.clock.fastForward(6_000);
      await expect(details.getByRole("region", { name: "Linear sources" })).toHaveCount(0);
      expect(fixture.detaches).toHaveLength(1);
      expect(fixture.captures).toEqual([]);
      expect(fixture.unexpected).toEqual([]);
    });
    test("known offline before dispatch cancels queued work and leaves the source", async ({
      page,
      context
    }) => {
      const { fixture, details } = await openCaptured(page);
      await confirm(page);
      await context.setOffline(true);
      await page.clock.fastForward(6_000);
      await expect(details).toContainText("Review planner interactions");
      await expect(details.getByRole("button", { name: "Unlink", exact: true })).toBeDisabled();
      expect(fixture.detaches).toEqual([]);
      await context.setOffline(false);
      await expect(details.getByRole("button", { name: "Unlink", exact: true })).toBeEnabled();
      expect(fixture.unexpected).toEqual([]);
    });
  });
}
