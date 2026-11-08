// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { clearReplicaForSessionEnd } from "@/lib/planner-replica/session";
import { ReplicaDatabase } from "@/lib/planner-replica/storage";
import { createPlannerReplica, options, ownerId } from "@/lib/planner-replica-test-support";

const mocks = vi.hoisted(() => ({ prepare: vi.fn(), recover: vi.fn(), activate: vi.fn() }));
vi.mock("@/lib/planner-replica", async (original) => ({
  ...(await original<typeof import("@/lib/planner-replica")>()),
  preparePlannerReplicaForSessionEnd: mocks.prepare,
  recoverPlannerReplicaSession: mocks.recover,
  activatePlannerReplicaSession: mocks.activate
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/authenticated-product-shell", () => ({
  ProductShellActions: () => null,
  useProductShellAccount: () => undefined
}));
vi.mock("@/components/theme-runtime", () => ({
  ThemePreferenceSync: () => null,
  useThemeRuntime: () => ({ commitAppearance: vi.fn(), previewAppearance: vi.fn() })
}));

import { SettingsClient, type SettingsClientProps } from "./settings-client";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const binding = "a".repeat(64);
const props: SettingsClientProps = {
  activeSection: "account",
  appearance: { colorMode: "system", visualTheme: "neutral" },
  user: { id: ownerId, name: "Owner", email: "owner@example.test" },
  replicaSessionBinding: binding,
  timezone: "Europe/Zagreb",
  workingHours: { startMinutes: 540, endMinutes: 1020 },
  planningIncrementMinutes: 15,
  dailyCapacityMinutes: 480,
  automaticDurationEnabled: true,
  statusSettings: null,
  quickAdd: {
    mode: "mock",
    canWrite: true,
    today: "2026-11-08",
    offlineReplicaOwnerId: ownerId,
    offlineReplicaSessionBinding: binding
  }
};
function button(label: string) {
  const result = [...document.body.querySelectorAll("button")].find(
    (x) => x.textContent?.trim() === label
  );
  expect(result).toBeDefined();
  return result!;
}

describe("Account deletion preserves pending device work", () => {
  let container: HTMLDivElement;
  let root: Root;
  let database: ReplicaDatabase;
  let assign: ReturnType<typeof vi.spyOn>;
  let fetcher: ReturnType<typeof vi.fn>;
  beforeEach(async () => {
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const name = `settings-deletion-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(options(name, { initialTasks: [], online: () => false }));
    await replica.initialize();
    await replica.create({
      title: "Only on this device",
      plannedDate: null,
      backlogWeekStart: null
    });
    replica.close();
    database = new ReplicaDatabase(name, indexedDB, IDBKeyRange);
    await database.open();
    mocks.prepare.mockImplementation((owner, input) =>
      clearReplicaForSessionEnd(database, owner, input.discardPending, input.sessionBinding)
    );
    mocks.recover.mockResolvedValue(undefined);
    mocks.activate.mockResolvedValue(undefined);
    fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetcher);
    assign = vi.spyOn(window.location, "assign").mockImplementation(() => undefined);
    await act(async () => root.render(<SettingsClient {...props} />));
    await act(async () => button("Delete my account").click());
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.querySelectorAll("[data-base-ui-portal]").forEach((x) => x.remove());
    await database.delete();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  async function snapshot() {
    return {
      tasks: await database.tasks.toArray(),
      outbox: await database.outbox.toArray(),
      conflicts: await database.conflicts.toArray(),
      meta: await database.meta.toArray()
    };
  }

  it.each(["outbox", "conflict"])(
    "keeps the real %s and task data and sends no DELETE",
    async (kind) => {
      if (kind === "conflict") {
        const [queued] = await database.outbox.toArray();
        const [task] = await database.tasks.toArray();
        await database.conflicts.put({
          ownerId,
          mutationId: queued!.mutationId,
          taskId: queued!.taskId,
          mutation: queued!.mutation,
          status: "conflict",
          reason: "changed",
          fields: ["title"],
          taskTitle: "Only on this device",
          localTask: task!.task,
          serverTask: null,
          createdAt: queued!.createdAt,
          queuedRecord: queued!
        });
        await database.outbox.clear();
      }
      const before = await snapshot();
      await act(async () => button("Delete permanently").click());
      expect(mocks.prepare).toHaveBeenCalledWith(ownerId, {
        discardPending: false,
        sessionBinding: binding
      });
      expect(await snapshot()).toEqual(before);
      expect(fetcher).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
      expect(mocks.recover).not.toHaveBeenCalled();
      expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
        "sync, review, or copy saved device changes"
      );
      expect(button("Delete permanently").disabled).toBe(false);
      await act(async () => button("Keep account").click());
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement).toBe(button("Delete my account"));
    }
  );

  it("keeps the synced fence-before-DELETE order and success navigation", async () => {
    await database.outbox.clear();
    fetcher.mockImplementation(async () => {
      expect(await database.tasks.count()).toBe(0);
      expect((await database.meta.get(ownerId))?.sessionEnding).toBe(true);
      return new Response(null, { status: 204 });
    });
    await act(async () => {
      button("Delete permanently").click();
      await vi.waitFor(() => expect(assign).toHaveBeenCalled());
    });
    expect(fetcher).toHaveBeenCalledWith(
      "/api/account",
      expect.objectContaining({ method: "DELETE", body: JSON.stringify({ scopeToken: binding }) })
    );
    expect(assign).toHaveBeenCalledWith("/sign-in?deleted=1");
  });

  it("retains existing verified recovery after a definite synced server failure", async () => {
    await database.outbox.clear();
    fetcher.mockResolvedValue(
      Response.json({ error: "Sign in again before deleting." }, { status: 403 })
    );
    await act(async () => {
      button("Delete permanently").click();
      await vi.waitFor(() => expect(mocks.recover).toHaveBeenCalled());
    });
    expect(mocks.recover).toHaveBeenCalledWith(ownerId, binding);
    expect(assign).not.toHaveBeenCalled();
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      "open the planner online to restore server data"
    );
    expect(button("Delete permanently").disabled).toBe(false);
  });
});
