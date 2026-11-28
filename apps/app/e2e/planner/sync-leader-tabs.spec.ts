import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { WEEKLY_REVIEW_MOCK_COOKIE_NAME } from "../../src/lib/weekly-review";
import { APP_URL, plannerComposer } from "../helpers";

const MOCK_USER_ID = "uredan-local-user";
const PLANNER_PATH = "/planner?start=2026-07-27";
const SCOPE_TOKEN = "a".repeat(64);

type SyncServer = {
  /** Every `/api/sync` request, with the number of mutations it uploaded. */
  requests: number[];
  /** Decides how an upload from a page is answered; the default applies it. */
  upload?: (page: Page) => "apply" | "hold" | "unavailable";
  /** Uploads held open, as a slow network would. */
  held: number;
};

/**
 * Serves the mock planner with its live replica adapter and a fixture sync server, so the tabs
 * elect a sync leader exactly as signed-in tabs do.
 */
async function serveLiveSync(context: BrowserContext): Promise<SyncServer> {
  const server: SyncServer = { requests: [], held: 0 };
  await context.route(
    (url) => url.pathname === "/planner" && !url.searchParams.has("_rsc"),
    async (route) => {
      const response = await route.fetch();
      const body = (await response.text())
        .replaceAll('\\"mode\\":\\"mock\\"', '\\"mode\\":\\"live\\"')
        .replaceAll('\\"syncScopeToken\\":null', `\\"syncScopeToken\\":\\"${SCOPE_TOKEN}\\"`);
      await route.fulfill({ response, body });
    }
  );
  await context.route("**/api/sync/session", (route) =>
    route.fulfill({ json: { ownerId: MOCK_USER_ID } })
  );
  let revision = 0;
  await context.route("**/api/sync", async (route) => {
    const request = route.request().postDataJSON() as { mutations: Array<{ mutationId: string }> };
    server.requests.push(request.mutations.length);
    const decision =
      request.mutations.length > 0
        ? (server.upload?.(route.request().frame().page()) ?? "apply")
        : "apply";
    if (decision === "hold") {
      server.held += 1;
      // Never answered: the tab closes while it waits.
      return;
    }
    if (decision === "unavailable") {
      await route.fulfill({ status: 503, json: { error: "Unavailable" } });
      return;
    }
    const results = request.mutations.map(({ mutationId }) => {
      revision += 1;
      return { mutationId, status: "applied", revision: String(revision) };
    });
    await route.fulfill({
      json: {
        schemaVersion: 1,
        results,
        changes: [],
        cursor: String(revision),
        continuation: null,
        hasMore: false,
        serverNow: new Date().toISOString(),
        entitlement: { state: "active", canWrite: true, writeEndsAt: null }
      }
    });
  });
  return server;
}

async function openPlanner(page: Page) {
  await page.goto(`${APP_URL}${PLANNER_PATH}`);
  await expect(page.locator('[data-planner-ready="true"]')).toBeVisible();
}

/** Waits until no sync request has arrived for a while. */
async function syncQuiet(server: SyncServer) {
  let seen = -1;
  await expect
    .poll(
      () => {
        const quiet = server.requests.length === seen;
        seen = server.requests.length;
        return quiet;
      },
      { intervals: [750], timeout: 15_000 }
    )
    .toBe(true);
}

async function captureInBraindump(page: Page, title: string) {
  const capture = plannerComposer(page, "braindump").getByRole("textbox", {
    name: "Add task to Braindump"
  });
  await capture.fill(title);
  await capture.press("Enter");
  await expect(capture).toHaveValue("");
}

function braindumpTask(page: Page, title: string) {
  return page
    .getByRole("complementary", { name: "Braindump" })
    .getByRole("button", { name: `View details for ${title}`, exact: true });
}

test("three open tabs send one sync request per edit, and another tab leads after the leader closes", async ({
  context,
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop browser reference proves the cross-tab sync leader journey."
  );
  const server = await serveLiveSync(context);
  await context.addCookies([
    { name: WEEKLY_REVIEW_MOCK_COOKIE_NAME, value: "2026-07-27", url: APP_URL }
  ]);
  const second = await context.newPage();
  const third = await context.newPage();
  try {
    await openPlanner(page);
    await openPlanner(second);
    await openPlanner(third);
    await syncQuiet(server);

    // One edit in one tab: one upload, and the other tabs show it without syncing themselves.
    server.requests.length = 0;
    await captureInBraindump(page, "Captured in the first tab");
    for (const peer of [second, third]) {
      await expect(braindumpTask(peer, "Captured in the first tab")).toBeVisible();
    }
    await syncQuiet(server);
    expect(server.requests).toEqual([1]);

    // The first tab opened first and leads; closing it hands leadership to another tab.
    await page.close();
    server.requests.length = 0;
    await captureInBraindump(second, "Captured after failover");
    await expect(braindumpTask(third, "Captured after failover")).toBeVisible();
    await syncQuiet(server);
    expect(server.requests.filter((mutations) => mutations > 0)).toEqual([1]);
    expect(server.requests.length).toBeLessThanOrEqual(2);
  } finally {
    await second.close();
    await third.close();
  }
});

test("a tab that takes over from a leader closed mid-sync shows its own sync state", async ({
  context,
  page
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "chromium-desktop-1280",
    "One desktop browser reference proves the cross-tab sync leader journey."
  );
  const server = await serveLiveSync(context);
  await context.addCookies([
    { name: WEEKLY_REVIEW_MOCK_COOKIE_NAME, value: "2026-07-27", url: APP_URL }
  ]);
  const second = await context.newPage();
  try {
    await openPlanner(page);
    await openPlanner(second);
    await syncQuiet(server);

    // The first tab leads; its upload is still in flight when it closes. The tab that takes
    // over uploads the same change and the server is unavailable for it.
    server.upload = (source) => (source === second ? "unavailable" : "hold");
    await captureInBraindump(page, "Uploading when the leader closes");
    await expect.poll(() => server.held).toBe(1);
    await expect(braindumpTask(second, "Uploading when the leader closes")).toBeVisible();
    await page.close();

    // A stuck "syncing" state would hide this notice for good.
    await expect(second.getByText("1 change could not sync yet")).toBeVisible({
      timeout: 15_000
    });
  } finally {
    await second.close();
  }
});
