import {
  createPlannerReplica,
  describe,
  expect,
  it,
  jsonResponse,
  options,
  response,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";

/**
 * ADR 0010, 2026-11-08 amendment: a pull without a cursor is served as a
 * snapshot of the owner's active tasks, paged as one revision group at the
 * head and without tombstones. These tests drive the unchanged browser replica
 * against that response shape and prove its existing initial-snapshot path
 * stages the pages, applies them together, and removes tasks the snapshot no
 * longer contains.
 */
const firstId = "00000000-0000-4000-8000-000000000001";
const deletedId = "00000000-0000-4000-8000-000000000002";
const createdId = "00000000-0000-4000-8000-000000000003";

function scriptedFetch(script: (request: PlannerSyncRequest, call: number) => Response) {
  const requests: PlannerSyncRequest[] = [];
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    requests.push(body);
    return script(body, requests.length);
  });
  return { fetch: fetcher as typeof fetch, requests };
}

describe("snapshot bootstrap in the browser replica", () => {
  it("stages paged snapshot pages, applies them together, and drops tasks absent from it", async () => {
    let continuationAvailable = false;
    const transport = scriptedFetch((body) => {
      if (body.cursor === "4") {
        // History below the retention horizon was pruned.
        return new Response(JSON.stringify({ error: "Pruned.", code: "cursor-reset" }), {
          status: 409,
          headers: { "content-type": "application/json" }
        });
      }
      if (body.cursor === null) {
        return jsonResponse(
          response({
            changes: [
              {
                kind: "upsert",
                revision: "6",
                task: task({ title: "Server title", revision: "6" })
              }
            ],
            cursor: "0",
            continuation: { revision: "9", afterTaskId: firstId },
            hasMore: true
          })
        );
      }
      if (!continuationAvailable) {
        return new Response(JSON.stringify({ error: "Unavailable." }), {
          status: 503,
          headers: { "content-type": "application/json" }
        });
      }
      return jsonResponse(
        response({
          changes: [
            {
              kind: "upsert",
              revision: "9",
              task: task({ id: createdId, title: "Created elsewhere", revision: "9" })
            }
          ],
          cursor: "9",
          continuation: null,
          hasMore: false
        })
      );
    });
    const replica = createPlannerReplica(
      options(`replica-snapshot-${crypto.randomUUID()}`, {
        cursor: "4",
        initialTasks: [
          task({ revision: "4" }),
          task({ id: deletedId, title: "Deleted long ago", revision: "2" })
        ],
        fetch: transport.fetch
      })
    );
    await replica.initialize();

    // The second snapshot page fails: nothing from the first page is applied yet.
    await expect(replica.sync()).rejects.toThrow(/unavailable/i);
    expect(transport.requests.map(({ cursor }) => cursor)).toEqual(
      expect.arrayContaining(["4", null, "0"])
    );
    expect(
      replica
        .getSnapshot()
        .tasks.map(({ id, title }) => [id, title])
        .sort()
    ).toEqual([
      [firstId, "Original"],
      [deletedId, "Deleted long ago"]
    ]);

    // The retry resumes from the stored continuation, not from the start.
    continuationAvailable = true;
    const resumedFrom = transport.requests.length;
    await replica.retry();
    expect(transport.requests.slice(resumedFrom)).toEqual([
      expect.objectContaining({
        cursor: "0",
        continuation: { revision: "9", afterTaskId: firstId },
        mutations: []
      })
    ]);
    expect(
      replica
        .getSnapshot()
        .tasks.map(({ id, title }) => [id, title])
        .sort()
    ).toEqual([
      [firstId, "Server title"],
      [createdId, "Created elsewhere"]
    ]);
    expect(replica.getSnapshot().syncError).toBeNull();
    await replica.purge();
    replica.close();
  });

  it("follows a snapshot whose head moved with an ordinary pull", async () => {
    const transport = scriptedFetch((body) =>
      body.cursor === null
        ? jsonResponse(
            response({
              changes: [
                { kind: "upsert", revision: "3", task: task({ revision: "3" }) },
                {
                  kind: "upsert",
                  revision: "5",
                  task: task({ id: deletedId, title: "Deleted while paging", revision: "5" })
                }
              ],
              cursor: "5",
              continuation: null,
              hasMore: true
            })
          )
        : jsonResponse(
            response({
              changes: [{ kind: "delete", revision: "6", taskId: deletedId }],
              cursor: "6",
              hasMore: false
            })
          )
    );
    const replica = createPlannerReplica(
      options(`replica-snapshot-head-${crypto.randomUUID()}`, { fetch: transport.fetch })
    );
    await replica.initialize();

    await replica.sync();

    expect(transport.requests.map(({ cursor, continuation }) => [cursor, continuation])).toEqual([
      [null, null],
      ["5", null]
    ]);
    expect(replica.getSnapshot().tasks.map(({ id }) => id)).toEqual([firstId]);
    await replica.purge();
    replica.close();
  });
});
