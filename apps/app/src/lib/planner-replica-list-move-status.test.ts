import {
  describe,
  expect,
  it,
  vi,
  createPlannerReplica,
  task,
  options,
  response,
  jsonResponse,
  type PlannerSyncRequest
} from "./planner-replica-test-support";

const WORK = "00000000-0000-4000-8000-0000000000b1";
const HOME = "00000000-0000-4000-8000-0000000000b2";

const status = (id: string, name: string, category: "not_started" | "in_progress") => ({
  id,
  name,
  colorToken: "stone" as const,
  category,
  isDefault: category === "not_started",
  position: category === "not_started" ? 0 : 1
});
const workTodo = status("00000000-0000-4000-8000-0000000000c1", "To do", "not_started");
const workDoing = status("00000000-0000-4000-8000-0000000000c2", "Doing", "in_progress");
const homeIdea = status("00000000-0000-4000-8000-0000000000d1", "Idea", "not_started");
const homeBusy = status("00000000-0000-4000-8000-0000000000d2", "Busy", "in_progress");

describe("a replica List move and the task's status", () => {
  it("clears the old List's status until the server's row brings the new List's", async () => {
    const databaseName = `replica-list-move-status-${crypto.randomUUID()}`;
    let online = false;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      const move = request.mutations[0]!;
      // The server shows the new List's default for the moved task.
      const canonical = task({
        listId: HOME,
        status: homeIdea,
        statusOptions: [homeIdea, homeBusy],
        version: 1,
        revision: "2"
      });
      return jsonResponse(
        response({
          results: [{ mutationId: move.mutationId, status: "applied", revision: "2" }],
          changes: [{ kind: "upsert", revision: "2", task: canonical }],
          cursor: "2"
        })
      );
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [
          task({ listId: WORK, status: workDoing, statusOptions: [workTodo, workDoing] })
        ],
        fetch: fetcher as typeof fetch,
        online: () => online
      })
    );
    await replica.initialize();

    await replica.assignList(task().id, HOME, 2);

    const moved = replica.getSnapshot().tasks[0]!;
    expect(moved.listId).toBe(HOME);
    // What Home shows for the task is the server's to say: its workflow, its Statuses setting,
    // and any selection the task kept there.
    expect(moved.status).toBeUndefined();
    expect(moved.statusOptions).toBeUndefined();

    online = true;
    const synced = await replica.sync();

    expect(fetcher).toHaveBeenCalledOnce();
    expect(synced).toMatchObject({
      pendingCount: 0,
      tasks: [{ listId: HOME, status: homeIdea, statusOptions: [homeIdea, homeBusy] }]
    });
    await replica.purge();
    replica.close();
  });

  it("keeps the status when the task stays in its List", async () => {
    const databaseName = `replica-list-same-status-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [
          task({ listId: WORK, status: workDoing, statusOptions: [workTodo, workDoing] })
        ],
        online: () => false
      })
    );
    await replica.initialize();

    await replica.assignList(task().id, WORK, 2);

    expect(replica.getSnapshot().tasks[0]).toMatchObject({
      listId: WORK,
      status: workDoing,
      statusOptions: [workTodo, workDoing]
    });
    await replica.purge();
    replica.close();
  });
});
