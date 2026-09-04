import { expect, test } from "@playwright/test";

import {
  APP_URL,
  expectNoDocumentOverflow,
  isCompactLayout,
  runsInteractionChecks
} from "./helpers";

test.use({ serviceWorkers: "block" });

const IMPORT_APP_URL = process.env.UREDAN_E2E_APP_URL ?? APP_URL;
const batchId = "11111111-1111-4111-8111-111111111111";
const sourceFingerprint = "a".repeat(64);
const previewFingerprint = "b".repeat(64);

const previewBatch = {
  id: batchId,
  source: "uredan_csv",
  sourceFingerprint,
  mappingVersion: "v1",
  previewVersion: 1,
  previewFingerprint,
  taskCount: 1,
  blockingErrorCount: 0,
  status: "preview_ready",
  commitAttempt: null,
  committed: null,
  rollbackAttempt: null
};

test("maps a generic CSV before building the authoritative preview", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");

  await page.route("**/api/task-system/imports", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const request = route.request().postDataJSON() as {
      source: string;
      mappingVersion: string;
      rows: Array<{
        title: string;
        notes: string | null;
        labelNames: string[];
        warnings: Array<{ code: string }>;
      }>;
    };
    expect(request).toMatchObject({
      source: "generic_csv",
      mappingVersion: "v2",
      rows: [
        {
          title: "Plan launch",
          notes: "Keep it calm",
          labelNames: ["focus"],
          warnings: [{ code: "unmapped_columns" }]
        }
      ]
    });
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        batch: {
          ...previewBatch,
          source: "generic_csv",
          mappingVersion: "v2"
        },
        preview: {
          batchId,
          source: "generic_csv",
          sourceFingerprint,
          mappingVersion: "v2",
          timezone: "UTC",
          previewFingerprint,
          rows: [
            {
              status: "valid",
              sourceRow: 1,
              row: request.rows[0],
              list: null,
              labels: [{ kind: "new", name: "focus" }],
              warnings: [
                {
                  code: "unmapped_columns",
                  message: "1 unmapped CSV field has data that will not be imported."
                }
              ]
            }
          ],
          totals: {
            tasks: 1,
            invalidRows: 0,
            completedTasks: 0,
            checklistItems: 0,
            newLists: 0,
            matchedLists: 0,
            newLabels: 1,
            matchedLabels: 0
          },
          hasBlockingErrors: false
        }
      })
    });
  });

  await page.goto(`${IMPORT_APP_URL}/tasks/import`);
  await page.getByLabel("Generic CSV").check();
  await page.getByLabel("CSV file").setInputFiles({
    name: "other-planner.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "What,Details,Context,Private URL",
        "Plan launch,Keep it calm,focus,https://private.test"
      ].join("\n")
    )
  });

  const mapping = page.getByRole("region", { name: "Map CSV columns" });
  await expect(mapping).toBeVisible();
  await mapping.getByLabel("Map what").click();
  await page.getByRole("option", { name: "Title (required)" }).click();
  await mapping.getByRole("button", { name: "Build preview" }).click();

  await expect(page.getByRole("heading", { name: "Review the server preview" })).toBeFocused();
  await expect(page.getByText("1 unmapped CSV field has data")).toBeVisible();
});

test("summarizes an unconfirmed commit and retries with the same import identity", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");

  await page.route("**/api/task-system/imports", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        batch: previewBatch,
        preview: {
          batchId,
          source: "uredan_csv",
          sourceFingerprint,
          mappingVersion: "v1",
          timezone: "UTC",
          previewFingerprint,
          rows: [
            {
              status: "valid",
              sourceRow: 1,
              row: {
                sourceRow: 1,
                sourceId: null,
                title: "Recover this import",
                notes: null,
                listName: null,
                placement: { kind: "none" },
                dueDate: null,
                dueTime: null,
                priority: "none",
                completed: false,
                labelNames: [],
                checklistTitles: [],
                recurrence: null,
                warnings: []
              },
              list: null,
              labels: [],
              warnings: []
            }
          ],
          totals: {
            tasks: 1,
            invalidRows: 0,
            completedTasks: 0,
            checklistItems: 0,
            newLists: 0,
            matchedLists: 0,
            newLabels: 0,
            matchedLabels: 0
          },
          hasBlockingErrors: false
        }
      })
    });
  });

  const commitKeys: string[] = [];
  await page.route(`**/api/task-system/imports/${batchId}/commit`, async (route) => {
    const request = route.request().postDataJSON() as { idempotencyKey: string };
    commitKeys.push(request.idempotencyKey);
    if (commitKeys.length === 1) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "The import service is temporarily unavailable." })
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        batch: {
          ...previewBatch,
          status: "committed",
          commitAttempt: {
            idempotencyKey: request.idempotencyKey,
            fingerprint: "c".repeat(64)
          },
          committed: {
            tasks: [{ taskId: "22222222-2222-4222-8222-222222222222", initialVersion: 1 }],
            createdListIds: [],
            createdLabelIds: []
          }
        }
      })
    });
  });

  await page.goto(`${IMPORT_APP_URL}/tasks/import`);
  await page.getByLabel("CSV file").setInputFiles({
    name: "uredan.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("title\nRecover this import")
  });
  await page.getByRole("button", { name: "Import 1 task" }).click();

  const failure = page.getByRole("region", { name: "Import was not confirmed" });
  await expect(failure.getByRole("heading", { name: "Import was not confirmed" })).toBeFocused();
  await expect(failure).toContainText("Phase");
  await expect(failure).toContainText("Publish preview");
  await expect(failure).toContainText("Source");
  await expect(failure).toContainText("Uredan CSV");
  await expect(failure).toContainText("Batch");
  await expect(failure).toContainText("1 task");
  await expect(failure).toContainText("a partial set cannot appear");

  await failure.getByRole("button", { name: "Retry import" }).click();
  await expect(page.getByRole("heading", { name: "1 task was imported" })).toBeVisible();
  expect(commitKeys).toHaveLength(2);
  expect(commitKeys[1]).toBe(commitKeys[0]);
});

test("resumes a server-held committing batch after status restore and reload", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");

  const commitKey = "55555555-5555-4555-8555-555555555555";
  const committingBatch = {
    ...previewBatch,
    status: "committing",
    commitAttempt: {
      idempotencyKey: commitKey,
      fingerprint: "c".repeat(64)
    }
  };
  await page.route(`**/api/task-system/imports/${batchId}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ batch: committingBatch })
    });
  });
  await page.route(`**/api/task-system/imports/${batchId}/commit`, async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      expectedPreviewVersion: 1,
      idempotencyKey: commitKey
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        batch: {
          ...committingBatch,
          status: "committed",
          committed: {
            tasks: [{ taskId: "22222222-2222-4222-8222-222222222222", initialVersion: 1 }],
            createdListIds: [],
            createdLabelIds: []
          }
        }
      })
    });
  });

  await page.goto(`${IMPORT_APP_URL}/tasks/import?batch=${batchId}`);
  await expect(page.getByRole("heading", { name: "Import is still processing" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Import is still processing" })).toBeVisible();

  await page.getByRole("button", { name: "Retry import" }).click();
  await expect(page.getByRole("heading", { name: "1 task was imported" })).toBeVisible();
});

test("keeps Quick Add available on Account and Import routes", async ({ page }, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");

  for (const path of ["/settings", "/tasks/import"]) {
    await page.goto(`${IMPORT_APP_URL}${path}`);
    if (isCompactLayout(page)) {
      await page.getByRole("button", { name: "Create a task" }).click();
    } else {
      await expect(page.getByRole("button", { name: /New task/ })).toHaveAttribute(
        "data-quick-add-shortcut-ready",
        "true"
      );
      await page.keyboard.press("q");
    }
    const quickAdd = page.getByRole("dialog", { name: "Quick Add" });
    await expect(quickAdd).toBeVisible();
    const title = path === "/settings" ? "Account capture" : "Import capture";
    await quickAdd.getByRole("textbox", { name: "Task title" }).fill(title);
    await page
      .locator('[data-slot="quick-add-popup-backdrop"]')
      .click({ position: { x: 1, y: 1 } });
    await expect(quickAdd).toHaveCount(0);
    if (isCompactLayout(page)) {
      await page.getByRole("button", { name: "Create a task" }).click();
    } else {
      await page.keyboard.press("q");
    }
    await expect(quickAdd.getByRole("textbox", { name: "Task title" })).toHaveValue(title);
    await quickAdd.getByRole("button", { name: "Add task" }).click();
    await expect(quickAdd.getByRole("textbox", { name: "Task title" })).toHaveValue("");
    await quickAdd.getByRole("button", { name: "Close Quick Add" }).click();
    await expect(page.getByRole("button", { name: /New task|Create a task/ })).toBeFocused();
  }
});

test("previews, commits, and confirms Undo for an edited imported task", async ({
  page
}, testInfo) => {
  test.skip(!runsInteractionChecks(testInfo), "Runs on the browser/form-factor reference matrix.");

  let rollbackCalls = 0;
  await page.route("**/api/task-system/imports", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const request = route.request().postDataJSON() as {
      source: string;
      mappingVersion: string;
      rows: Array<{ title: string }>;
      sourceFingerprint: string;
    };
    expect(request).toMatchObject({
      source: "uredan_csv",
      mappingVersion: "v1",
      rows: [{ title: "Bring launch notes" }]
    });
    expect(request.sourceFingerprint).toMatch(/^[a-f0-9]{64}$/);
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        batch: previewBatch,
        preview: {
          batchId,
          source: "uredan_csv",
          sourceFingerprint,
          mappingVersion: "v1",
          timezone: "UTC",
          previewFingerprint,
          rows: [
            {
              status: "valid",
              sourceRow: 1,
              row: {
                sourceRow: 1,
                sourceId: "launch-1",
                title: "Bring launch notes",
                notes: null,
                listName: "Launch",
                placement: { kind: "none" },
                dueDate: null,
                dueTime: null,
                priority: "high",
                completed: false,
                labelNames: ["focus"],
                checklistTitles: ["Review"],
                recurrence: null,
                warnings: [
                  {
                    code: "duration_not_mapped",
                    field: "planned_minutes",
                    message: "Duration is not mapped by this import version."
                  }
                ]
              },
              list: { kind: "new", name: "Launch" },
              labels: [{ kind: "new", name: "focus" }],
              warnings: [
                {
                  code: "duration_not_mapped",
                  field: "planned_minutes",
                  message: "Duration is not mapped by this import version."
                }
              ]
            }
          ],
          totals: {
            tasks: 1,
            invalidRows: 0,
            completedTasks: 0,
            checklistItems: 1,
            newLists: 1,
            matchedLists: 0,
            newLabels: 1,
            matchedLabels: 0
          },
          hasBlockingErrors: false
        }
      })
    });
  });
  await page.route(`**/api/task-system/imports/${batchId}/commit`, async (route) => {
    const request = route.request().postDataJSON() as Record<string, unknown>;
    expect(request).not.toHaveProperty("batchId");
    expect(request).toMatchObject({ expectedPreviewVersion: 1 });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        batch: {
          ...previewBatch,
          status: "committed",
          commitAttempt: {
            idempotencyKey: request.idempotencyKey,
            fingerprint: "c".repeat(64)
          },
          committed: {
            tasks: [{ taskId: "22222222-2222-4222-8222-222222222222", initialVersion: 1 }],
            createdListIds: ["33333333-3333-4333-8333-333333333333"],
            createdLabelIds: ["44444444-4444-4444-8444-444444444444"]
          }
        }
      })
    });
  });
  await page.route(`**/api/task-system/imports/${batchId}/rollback`, async (route) => {
    rollbackCalls += 1;
    const request = route.request().postDataJSON() as {
      idempotencyKey: string;
      confirmEditedTasks: boolean;
    };
    const committed = {
      ...previewBatch,
      status: "committed",
      commitAttempt: {
        idempotencyKey: "55555555-5555-4555-8555-555555555555",
        fingerprint: "c".repeat(64)
      },
      committed: {
        tasks: [{ taskId: "22222222-2222-4222-8222-222222222222", initialVersion: 1 }],
        createdListIds: ["33333333-3333-4333-8333-333333333333"],
        createdLabelIds: ["44444444-4444-4444-8444-444444444444"]
      }
    };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: request.confirmEditedTasks
          ? {
              kind: "rolled_back",
              replayed: false,
              batch: {
                ...committed,
                status: "rolled_back",
                rollbackAttempt: {
                  idempotencyKey: request.idempotencyKey,
                  fingerprint: "d".repeat(64)
                }
              }
            }
          : {
              kind: "needs_confirmation",
              batch: committed,
              editedTaskIds: ["22222222-2222-4222-8222-222222222222"]
            }
      })
    });
  });

  await page.goto(`${IMPORT_APP_URL}/tasks/import`);
  await expect(page.getByRole("heading", { name: "Import tasks" })).toBeVisible();
  await page.getByLabel("CSV file").setInputFiles({
    name: "uredan.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "source_id,title,list,priority,labels,checklist,planned_minutes",
        "launch-1,Bring launch notes,Launch,high,focus,Review,30"
      ].join("\n")
    )
  });

  await expect(page.getByRole("heading", { name: "Review the server preview" })).toBeVisible();
  await expect(page.getByText("Tasks ready").locator("..")).toContainText("1");
  await expect(page.getByText("Blocking rows").locator("..")).toContainText("0");
  await expect(page.getByText("Warnings").locator("..")).toContainText("1");
  await expect(page.getByText("Duration is not mapped by this import version.")).toBeVisible();
  await expectNoDocumentOverflow(page);

  await page.getByRole("button", { name: "Import 1 task" }).click();
  await expect(page.getByRole("heading", { name: "1 task was imported" })).toBeVisible();

  await page.getByRole("button", { name: "Undo import" }).click();
  const confirmation = page.getByRole("dialog", { name: "Undo edited imported tasks?" });
  await expect(confirmation).toContainText("1 imported task has changed since import");
  await confirmation.getByRole("button", { name: "Move edited tasks to Trash" }).click();

  await expect(page.getByRole("heading", { name: "Import undone" })).toBeVisible();
  expect(rollbackCalls).toBe(2);
});
