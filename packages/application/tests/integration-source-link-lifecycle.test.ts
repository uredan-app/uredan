import { describe, expect, it } from "vitest";

import {
  IntegrationSourceLinkLifecycleError,
  listActiveIntegrationSourceLinksForTask,
  parseIntegrationSourceLinkLifecycleSnapshot,
  planIntegrationSourceLinkLifecycleChange,
  type IntegrationSourceIdentity,
  type IntegrationSourceLink,
  type IntegrationSourceLinkLifecycleChange,
  type IntegrationSourceLinkLifecycleSnapshot,
  type IntegrationSourceResourceLifecycle
} from "../src/integrations/source-link-lifecycle";

const firstInstant = "2026-08-24T08:00:00.000Z";
const secondInstant = "2026-08-24T09:00:00.000Z";
const thirdInstant = "2026-08-24T10:00:00.000Z";
const postgresIntegerMaximum = 2_147_483_647;
const ids = {
  activeLink: "00000000-0000-4000-8000-000000000001",
  anotherLink: "00000000-0000-4000-8000-000000000002",
  detachedLink: "00000000-0000-4000-8000-000000000003",
  discardedLinkC: "00000000-0000-4000-8000-000000000004",
  discardedNewLinkId: "00000000-0000-4000-8000-000000000005",
  historyLink: "00000000-0000-4000-8000-000000000006",
  linkA: "00000000-0000-4000-8000-000000000007",
  linkAttachedEarlier: "00000000-0000-4000-8000-000000000008",
  linkAttachedLater: "00000000-0000-4000-8000-000000000009",
  linkB: "00000000-0000-4000-8000-000000000010",
  linkC: "00000000-0000-4000-8000-000000000011",
  linkCreated: "00000000-0000-4000-8000-000000000012",
  linkExisting: "00000000-0000-4000-8000-000000000013",
  linkIssue: "00000000-0000-4000-8000-000000000014",
  linkNew: "00000000-0000-4000-8000-000000000015",
  linkPullRequest: "00000000-0000-4000-8000-000000000016",
  newerActive: "00000000-0000-4000-8000-000000000017",
  reservedLink: "00000000-0000-4000-8000-000000000018",
  taskA: "00000000-0000-4000-8000-000000000019",
  taskB: "00000000-0000-4000-8000-000000000020",
  taskC: "00000000-0000-4000-8000-000000000021",
  taskMutated: "00000000-0000-4000-8000-000000000022",
  taskOld: "00000000-0000-4000-8000-000000000023",
  taskX: "00000000-0000-4000-8000-000000000024",
  unusedLink: "00000000-0000-4000-8000-000000000025"
} as const;
const indexedLinkIds = [
  "00000000-0000-4000-8000-000000000026",
  "00000000-0000-4000-8000-000000000027",
  "00000000-0000-4000-8000-000000000028",
  "00000000-0000-4000-8000-000000000029",
  "00000000-0000-4000-8000-000000000030"
] as const;
const issueIdentity: IntegrationSourceIdentity = {
  provider: "github",
  providerInstanceId: "github.com",
  resourceType: "issue",
  immutableResourceId: "I_issue"
};
const pullRequestIdentity: IntegrationSourceIdentity = {
  provider: "github",
  providerInstanceId: "github.com",
  resourceType: "pull_request",
  immutableResourceId: "I_pull_request"
};

function resource(
  identity: IntegrationSourceIdentity,
  input: Partial<IntegrationSourceResourceLifecycle> = {}
): IntegrationSourceResourceLifecycle {
  return {
    identity,
    state: "available",
    version: 1,
    updatedAt: firstInstant,
    tombstonedAt: null,
    tombstoneReason: null,
    ...input
  };
}

function link(
  linkId: string,
  taskId: string,
  identity: IntegrationSourceIdentity,
  input: Partial<IntegrationSourceLink> = {}
): IntegrationSourceLink {
  return {
    linkId,
    taskId,
    identity,
    state: "active",
    relationshipMode: "attached",
    directionPolicyVersion: "fixture-read-only-v1",
    version: 1,
    createdAt: firstInstant,
    updatedAt: firstInstant,
    detachedAt: null,
    detachedReason: null,
    ...input
  };
}

function snapshot(
  resources: readonly IntegrationSourceResourceLifecycle[] = [resource(issueIdentity)],
  links: readonly IntegrationSourceLink[] = [],
  version = 1
): IntegrationSourceLinkLifecycleSnapshot {
  return { version, resources, links };
}

function attachChange(
  identity: IntegrationSourceIdentity,
  input: Partial<Extract<IntegrationSourceLinkLifecycleChange, { kind: "attach" }>> = {}
): Extract<IntegrationSourceLinkLifecycleChange, { kind: "attach" }> {
  return {
    kind: "attach",
    expectedSnapshotVersion: 1,
    changedAt: secondInstant,
    linkId: ids.linkNew,
    taskId: ids.taskA,
    identity,
    expectedResourceVersion: 1,
    relationshipMode: "attached",
    directionPolicyVersion: "fixture-read-only-v1",
    ...input
  };
}

function expectPlanningError(
  callback: () => unknown,
  code: IntegrationSourceLinkLifecycleError["code"]
): void {
  try {
    callback();
    throw new Error("Expected lifecycle planning to fail.");
  } catch (error) {
    expect(error).toBeInstanceOf(IntegrationSourceLinkLifecycleError);
    expect(error).toMatchObject({
      code,
      message: "Integration source-link lifecycle planning failed."
    });
  }
}

function expectDeepFrozen(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  expect(Object.isFrozen(value)).toBe(true);
  for (const nested of Object.values(value as Record<string, unknown>)) {
    expectDeepFrozen(nested);
  }
}

describe("integration source-link lifecycle planning", () => {
  it("parses one owner-scoped content-free snapshot into canonical frozen order", () => {
    const input = {
      version: 4,
      resources: [resource(pullRequestIdentity), resource(issueIdentity)],
      links: [
        link(ids.linkAttachedLater, ids.taskA, pullRequestIdentity, {
          createdAt: "2026-08-24T12:00:00+02:00",
          updatedAt: "2026-08-24T12:00:00+02:00"
        }),
        link(ids.linkAttachedEarlier, ids.taskA, issueIdentity, {
          createdAt: "2026-08-24T09:30:00+02:00",
          updatedAt: "2026-08-24T09:30:00+02:00"
        }),
        link(ids.linkCreated, ids.taskA, issueIdentity, {
          state: "detached",
          relationshipMode: "created_from",
          createdAt: "2026-08-24T13:00:00+02:00",
          updatedAt: "2026-08-24T14:00:00+02:00",
          detachedAt: "2026-08-24T14:00:00+02:00",
          detachedReason: "owner_unlinked"
        })
      ]
    };

    const parsed = parseIntegrationSourceLinkLifecycleSnapshot(input);
    const parsedFromReverseOrder = parseIntegrationSourceLinkLifecycleSnapshot({
      ...input,
      resources: [...input.resources].reverse(),
      links: [...input.links].reverse()
    });

    expect(parsed.resources.map(({ identity }) => identity.resourceType)).toEqual([
      "issue",
      "pull_request"
    ]);
    expect(parsed.links.map(({ linkId }) => linkId)).toEqual([
      ids.linkCreated,
      ids.linkAttachedEarlier,
      ids.linkAttachedLater
    ]);
    expect(parsed.links[0]?.createdAt).toBe("2026-08-24T11:00:00.000Z");
    expect(parsedFromReverseOrder).toEqual(parsed);
    expectDeepFrozen(parsed);
    expect(parsed).not.toBe(input);
    expect(parsed.resources).not.toBe(input.resources);
    expect(parsed.links[0]).not.toBe(input.links[0]);

    input.version = 99;
    (input.links[0] as { taskId: string }).taskId = ids.taskMutated;
    expect(parsed.version).toBe(4);
    expect(parsed.links.some(({ taskId }) => taskId === ids.taskMutated)).toBe(false);
    expect(JSON.stringify(parsed)).not.toMatch(/ownerId|principal|https?:|title|transport/u);
  });

  it("rejects unknown owner, content, transport, and malformed lifecycle fields with static errors", () => {
    const valid = snapshot();
    const invalidSnapshots = [
      { ...valid, ownerId: "owner-secret" },
      {
        ...valid,
        resources: [{ ...valid.resources[0], title: "private task title" }]
      },
      {
        ...valid,
        links: [
          link(ids.linkA, ids.taskA, issueIdentity, { externalUrl: "https://secret" } as never)
        ]
      },
      {
        ...valid,
        resources: [resource(issueIdentity, { transport: "browser" } as never)]
      },
      { ...valid, version: 0 },
      {
        ...valid,
        resources: [
          resource(issueIdentity, {
            state: "tombstoned",
            tombstonedAt: null,
            tombstoneReason: null
          })
        ]
      },
      {
        ...valid,
        resources: [
          resource(issueIdentity, {
            state: "tombstoned",
            updatedAt: secondInstant,
            tombstonedAt: thirdInstant,
            tombstoneReason: "provider_deleted"
          })
        ]
      },
      {
        ...valid,
        links: [
          link(ids.linkA, ids.taskA, issueIdentity, {
            state: "detached",
            updatedAt: secondInstant,
            detachedAt: thirdInstant,
            detachedReason: "owner_unlinked"
          })
        ]
      },
      {
        ...valid,
        links: [link("not-a-uuid", ids.taskA, issueIdentity)]
      },
      {
        ...valid,
        resources: [
          resource(issueIdentity, {
            state: "tombstoned",
            updatedAt: secondInstant,
            tombstonedAt: secondInstant,
            tombstoneReason: "private_provider_payload" as never
          })
        ]
      },
      {
        ...valid,
        links: [
          link(ids.linkA, ids.taskA, issueIdentity, {
            state: "detached",
            updatedAt: secondInstant,
            detachedAt: secondInstant,
            detachedReason: "private_task_title" as never
          })
        ]
      }
    ];
    for (const invalid of invalidSnapshots) {
      expectPlanningError(
        () => parseIntegrationSourceLinkLifecycleSnapshot(invalid),
        "invalid_snapshot"
      );
    }

    for (const invalidIdentity of [
      { ...issueIdentity, providerInstanceId: "provider\u0000private" },
      { ...issueIdentity, immutableResourceId: "resource\u007fprivate" },
      { ...issueIdentity, immutableResourceId: "\ud800" },
      { ...issueIdentity, immutableResourceId: "\udc00" }
    ]) {
      expectPlanningError(
        () =>
          parseIntegrationSourceLinkLifecycleSnapshot(snapshot([resource(invalidIdentity)], [])),
        "invalid_snapshot"
      );
      expectPlanningError(
        () => planIntegrationSourceLinkLifecycleChange(snapshot(), attachChange(invalidIdentity)),
        "invalid_change"
      );
    }

    const privateValue = "private-provider-payload";
    const invalidChange = {
      ...attachChange(issueIdentity),
      ownerId: privateValue,
      idempotencyKey: privateValue,
      url: `https://${privateValue}`,
      title: privateValue,
      transport: "mcp"
    };
    try {
      planIntegrationSourceLinkLifecycleChange(valid, invalidChange as never);
      throw new Error("Expected invalid change.");
    } catch (error) {
      expect(error).toMatchObject({
        code: "invalid_change",
        message: "Integration source-link lifecycle planning failed."
      });
      expect(String(error)).not.toContain(privateValue);
    }

    for (const invalidReasonChange of [
      {
        kind: "detach",
        expectedSnapshotVersion: 1,
        changedAt: secondInstant,
        linkId: ids.linkA,
        expectedLinkVersion: 1,
        detachedReason: privateValue
      },
      {
        kind: "detach",
        expectedSnapshotVersion: 1,
        changedAt: secondInstant,
        linkId: ids.linkA,
        expectedLinkVersion: 1,
        detachedReason: "relinked"
      },
      {
        kind: "tombstone",
        expectedSnapshotVersion: 1,
        changedAt: secondInstant,
        identity: issueIdentity,
        expectedResourceVersion: 1,
        tombstoneReason: privateValue
      }
    ]) {
      expectPlanningError(
        () => planIntegrationSourceLinkLifecycleChange(valid, invalidReasonChange as never),
        "invalid_change"
      );
    }
    expectPlanningError(
      () =>
        planIntegrationSourceLinkLifecycleChange(
          valid,
          attachChange(issueIdentity, { linkId: "not-a-uuid", taskId: "not-a-uuid" })
        ),
      "invalid_change"
    );
  });

  it("attaches many exact identities to one task and converges on matching same-task state", () => {
    const initial = snapshot([resource(issueIdentity), resource(pullRequestIdentity)]);
    const firstPlan = planIntegrationSourceLinkLifecycleChange(
      initial,
      attachChange(issueIdentity, {
        linkId: ids.linkIssue,
        relationshipMode: "attached"
      })
    );
    expect(firstPlan).toMatchObject({
      outcome: "changed",
      basedOnSnapshotVersion: 1,
      candidateSnapshot: { version: 2 },
      linkMutations: [{ kind: "create", link: { linkId: ids.linkIssue, version: 1 } }],
      resourceMutations: []
    });
    if (firstPlan.outcome !== "changed") throw new Error("Expected changed plan.");
    const exactReplayWithoutReceipt = planIntegrationSourceLinkLifecycleChange(
      firstPlan.candidateSnapshot,
      attachChange(issueIdentity, {
        linkId: ids.linkIssue,
        relationshipMode: "attached"
      })
    );
    expect(exactReplayWithoutReceipt).toMatchObject({
      outcome: "blocked",
      reasonCode: "snapshot_version_conflict",
      candidateSnapshot: null
    });

    const secondPlan = planIntegrationSourceLinkLifecycleChange(
      firstPlan.candidateSnapshot,
      attachChange(pullRequestIdentity, {
        expectedSnapshotVersion: 2,
        linkId: ids.linkPullRequest,
        relationshipMode: "created_from",
        changedAt: thirdInstant
      })
    );
    expect(secondPlan).toMatchObject({
      outcome: "changed",
      candidateSnapshot: { version: 3 }
    });
    if (secondPlan.outcome !== "changed") throw new Error("Expected changed plan.");
    expect(
      listActiveIntegrationSourceLinksForTask(secondPlan.candidateSnapshot, ids.taskA).map(
        ({ linkId }) => linkId
      )
    ).toEqual([ids.linkPullRequest, ids.linkIssue]);

    const convergent = planIntegrationSourceLinkLifecycleChange(
      secondPlan.candidateSnapshot,
      attachChange(issueIdentity, {
        expectedSnapshotVersion: 3,
        linkId: ids.discardedNewLinkId,
        taskId: ids.taskA
      })
    );
    expect(convergent).toEqual({
      outcome: "unchanged",
      changeKind: "attach",
      basedOnSnapshotVersion: 3,
      candidateSnapshot: null,
      linkMutations: [],
      resourceMutations: []
    });
    expectDeepFrozen(convergent);

    const mismatchedAttachProvenance = [
      attachChange(issueIdentity, {
        expectedSnapshotVersion: 3,
        linkId: ids.discardedNewLinkId,
        taskId: ids.taskA,
        relationshipMode: "created_from"
      }),
      attachChange(issueIdentity, {
        expectedSnapshotVersion: 3,
        linkId: ids.linkIssue,
        taskId: ids.taskA,
        directionPolicyVersion: "fixture-read-only-v2"
      })
    ];
    for (const change of mismatchedAttachProvenance) {
      expect(
        planIntegrationSourceLinkLifecycleChange(secondPlan.candidateSnapshot, change)
      ).toMatchObject({
        outcome: "blocked",
        reasonCode: "link_provenance_conflict",
        candidateSnapshot: null
      });
    }
  });

  it("binds snapshot and resource versions and blocks identity or link-ID collisions without a candidate", () => {
    const current = snapshot(
      [resource(issueIdentity), resource(pullRequestIdentity)],
      [link(ids.linkExisting, ids.taskA, issueIdentity)],
      7
    );
    const cases = [
      {
        change: attachChange(issueIdentity, {
          expectedSnapshotVersion: 6,
          expectedResourceVersion: 1,
          taskId: ids.taskB
        }),
        reasonCode: "snapshot_version_conflict"
      },
      {
        change: attachChange(issueIdentity, {
          expectedSnapshotVersion: 7,
          expectedResourceVersion: 2,
          taskId: ids.taskB
        }),
        reasonCode: "resource_version_conflict"
      },
      {
        change: attachChange(issueIdentity, {
          expectedSnapshotVersion: 7,
          taskId: ids.taskB
        }),
        reasonCode: "identity_already_linked"
      },
      {
        change: attachChange(pullRequestIdentity, {
          expectedSnapshotVersion: 7,
          linkId: ids.linkExisting
        }),
        reasonCode: "link_id_conflict"
      }
    ] as const;

    for (const testCase of cases) {
      const plan = planIntegrationSourceLinkLifecycleChange(current, testCase.change);
      expect(plan).toMatchObject({
        outcome: "blocked",
        reasonCode: testCase.reasonCode,
        candidateSnapshot: null,
        linkMutations: [],
        resourceMutations: []
      });
      expectDeepFrozen(plan);
    }
  });

  it("treats provider, instance, resource type, and immutable ID as the full exact identity", () => {
    const identities: IntegrationSourceIdentity[] = [
      issueIdentity,
      { ...issueIdentity, provider: "fixture" },
      { ...issueIdentity, providerInstanceId: "github.enterprise.example" },
      { ...issueIdentity, resourceType: "pull_request" },
      { ...issueIdentity, immutableResourceId: "I_other" }
    ];
    let current = snapshot(
      identities.map((identity) => resource(identity)),
      [],
      1
    );
    for (const [index, identity] of identities.entries()) {
      const plan = planIntegrationSourceLinkLifecycleChange(
        current,
        attachChange(identity, {
          expectedSnapshotVersion: current.version,
          linkId: indexedLinkIds[index]!,
          taskId: ids.taskA
        })
      );
      if (plan.outcome !== "changed") throw new Error("Expected exact identity attachment.");
      current = plan.candidateSnapshot;
    }
    expect(listActiveIntegrationSourceLinksForTask(current, ids.taskA)).toHaveLength(5);
  });

  it("detaches one exact version atomically while retaining immutable provenance", () => {
    const original = link(ids.linkA, ids.taskA, issueIdentity, {
      relationshipMode: "created_from",
      directionPolicyVersion: "policy-v7",
      version: 4
    });
    const current = snapshot([resource(issueIdentity)], [original], 9);
    const change: IntegrationSourceLinkLifecycleChange = {
      kind: "detach",
      expectedSnapshotVersion: 9,
      changedAt: secondInstant,
      linkId: ids.linkA,
      expectedLinkVersion: 4,
      detachedReason: "owner_unlinked"
    };
    const changeBefore = structuredClone(change);

    const plan = planIntegrationSourceLinkLifecycleChange(current, change);

    expect(change).toEqual(changeBefore);
    expect(plan).toMatchObject({
      outcome: "changed",
      candidateSnapshot: {
        version: 10,
        links: [
          {
            linkId: ids.linkA,
            taskId: ids.taskA,
            identity: issueIdentity,
            state: "detached",
            relationshipMode: "created_from",
            directionPolicyVersion: "policy-v7",
            version: 5,
            detachedAt: secondInstant,
            detachedReason: "owner_unlinked"
          }
        ]
      },
      linkMutations: [{ kind: "update", expectedVersion: 4 }],
      resourceMutations: []
    });
    if (plan.outcome !== "changed") throw new Error("Expected changed plan.");
    expect(listActiveIntegrationSourceLinksForTask(plan.candidateSnapshot, ids.taskA)).toEqual([]);

    const repeat = planIntegrationSourceLinkLifecycleChange(plan.candidateSnapshot, {
      ...change,
      expectedSnapshotVersion: 10,
      expectedLinkVersion: 5,
      changedAt: thirdInstant
    });
    expect(repeat.outcome).toBe("unchanged");
    expect(repeat.candidateSnapshot).toBeNull();

    const stale = planIntegrationSourceLinkLifecycleChange(current, {
      ...change,
      expectedLinkVersion: 3
    });
    expect(stale).toMatchObject({
      outcome: "blocked",
      reasonCode: "link_version_conflict",
      candidateSnapshot: null
    });
  });

  it("plans relink as one indivisible detach-and-create candidate and prevents ABA", () => {
    const original = link(ids.linkA, ids.taskA, issueIdentity, { version: 3 });
    const current = snapshot([resource(issueIdentity, { version: 5 })], [original], 11);
    const relink: Extract<IntegrationSourceLinkLifecycleChange, { kind: "relink" }> = {
      kind: "relink",
      expectedSnapshotVersion: 11,
      changedAt: secondInstant,
      sourceLinkId: ids.linkA,
      expectedSourceLinkVersion: 3,
      expectedResourceVersion: 5,
      newLinkId: ids.linkB,
      targetTaskId: ids.taskB,
      relationshipMode: "attached",
      directionPolicyVersion: "policy-v8"
    };

    const plan = planIntegrationSourceLinkLifecycleChange(current, relink);

    expect(plan).toMatchObject({
      outcome: "changed",
      basedOnSnapshotVersion: 11,
      candidateSnapshot: { version: 12 },
      linkMutations: [
        { kind: "update", expectedVersion: 3, link: { linkId: ids.linkA, version: 4 } },
        { kind: "create", link: { linkId: ids.linkB, version: 1 } }
      ]
    });
    if (plan.outcome !== "changed") throw new Error("Expected changed plan.");
    expect(plan.candidateSnapshot.links).toMatchObject([
      { linkId: ids.linkA, taskId: ids.taskA, state: "detached", detachedReason: "relinked" },
      { linkId: ids.linkB, taskId: ids.taskB, state: "active", detachedReason: null }
    ]);
    expect(
      plan.candidateSnapshot.links.filter(
        (item) => item.state === "active" && item.identity.immutableResourceId === "I_issue"
      )
    ).toHaveLength(1);

    const sameTarget = planIntegrationSourceLinkLifecycleChange(plan.candidateSnapshot, {
      ...relink,
      expectedSnapshotVersion: 12,
      changedAt: thirdInstant,
      sourceLinkId: ids.linkB,
      expectedSourceLinkVersion: 1,
      newLinkId: ids.discardedLinkC,
      targetTaskId: ids.taskB
    });
    expect(sameTarget).toMatchObject({
      outcome: "unchanged",
      candidateSnapshot: null,
      linkMutations: []
    });
    const sameTargetWithCurrentId = planIntegrationSourceLinkLifecycleChange(
      plan.candidateSnapshot,
      {
        ...relink,
        expectedSnapshotVersion: 12,
        changedAt: thirdInstant,
        sourceLinkId: ids.linkB,
        expectedSourceLinkVersion: 1,
        newLinkId: ids.linkB,
        targetTaskId: ids.taskB
      }
    );
    expect(sameTargetWithCurrentId.outcome).toBe("unchanged");
    const mismatchedRelinkProvenance = [
      {
        ...relink,
        expectedSnapshotVersion: 12,
        changedAt: thirdInstant,
        sourceLinkId: ids.linkB,
        expectedSourceLinkVersion: 1,
        newLinkId: ids.discardedLinkC,
        targetTaskId: ids.taskB,
        relationshipMode: "created_from" as const
      },
      {
        ...relink,
        expectedSnapshotVersion: 12,
        changedAt: thirdInstant,
        sourceLinkId: ids.linkB,
        expectedSourceLinkVersion: 1,
        newLinkId: ids.linkB,
        targetTaskId: ids.taskB,
        directionPolicyVersion: "policy-v9"
      }
    ];
    for (const change of mismatchedRelinkProvenance) {
      expect(
        planIntegrationSourceLinkLifecycleChange(plan.candidateSnapshot, change)
      ).toMatchObject({
        outcome: "blocked",
        reasonCode: "link_provenance_conflict",
        candidateSnapshot: null
      });
    }
    const sameTargetWithReusedHistoryId = planIntegrationSourceLinkLifecycleChange(
      plan.candidateSnapshot,
      {
        ...relink,
        expectedSnapshotVersion: 12,
        changedAt: thirdInstant,
        sourceLinkId: ids.linkB,
        expectedSourceLinkVersion: 1,
        newLinkId: ids.linkA,
        targetTaskId: ids.taskB
      }
    );
    expect(sameTargetWithReusedHistoryId).toMatchObject({
      outcome: "blocked",
      reasonCode: "link_id_conflict",
      candidateSnapshot: null
    });

    const staleSnapshot = planIntegrationSourceLinkLifecycleChange(plan.candidateSnapshot, {
      ...relink,
      expectedSnapshotVersion: 11,
      sourceLinkId: ids.linkB,
      expectedSourceLinkVersion: 1
    });
    expect(staleSnapshot).toMatchObject({
      outcome: "blocked",
      reasonCode: "snapshot_version_conflict",
      candidateSnapshot: null
    });
    const staleLink = planIntegrationSourceLinkLifecycleChange(plan.candidateSnapshot, {
      ...relink,
      expectedSnapshotVersion: 12,
      sourceLinkId: ids.linkA,
      expectedSourceLinkVersion: 3,
      newLinkId: ids.linkC
    });
    expect(staleLink).toMatchObject({
      outcome: "blocked",
      reasonCode: "link_version_conflict",
      candidateSnapshot: null
    });
    const reusedHistoryId = planIntegrationSourceLinkLifecycleChange(plan.candidateSnapshot, {
      ...relink,
      expectedSnapshotVersion: 12,
      sourceLinkId: ids.linkA,
      expectedSourceLinkVersion: 4,
      newLinkId: ids.linkA,
      targetTaskId: ids.taskC
    });
    expect(reusedHistoryId).toMatchObject({
      outcome: "blocked",
      reasonCode: "link_id_conflict",
      candidateSnapshot: null
    });
  });

  it("blocks a reused relink ID and a newer active task without exposing source content", () => {
    const detached = link(ids.historyLink, ids.taskA, issueIdentity, {
      state: "detached",
      version: 2,
      updatedAt: secondInstant,
      detachedAt: secondInstant,
      detachedReason: "owner_unlinked"
    });
    const unrelated = link(ids.reservedLink, ids.taskX, pullRequestIdentity);
    const current = snapshot(
      [resource(issueIdentity), resource(pullRequestIdentity)],
      [detached, unrelated],
      6
    );
    const base: Extract<IntegrationSourceLinkLifecycleChange, { kind: "relink" }> = {
      kind: "relink",
      expectedSnapshotVersion: 6,
      changedAt: thirdInstant,
      sourceLinkId: ids.historyLink,
      expectedSourceLinkVersion: 2,
      expectedResourceVersion: 1,
      newLinkId: ids.reservedLink,
      targetTaskId: ids.taskB,
      relationshipMode: "attached",
      directionPolicyVersion: "policy-v2"
    };
    expect(planIntegrationSourceLinkLifecycleChange(current, base)).toMatchObject({
      outcome: "blocked",
      reasonCode: "link_id_conflict",
      candidateSnapshot: null
    });

    const withNewerActive = snapshot(
      [resource(issueIdentity)],
      [detached, link(ids.newerActive, ids.taskC, issueIdentity)],
      6
    );
    const blocked = planIntegrationSourceLinkLifecycleChange(withNewerActive, {
      ...base,
      newLinkId: ids.unusedLink
    });
    expect(blocked).toEqual({
      outcome: "blocked",
      changeKind: "relink",
      basedOnSnapshotVersion: 6,
      reasonCode: "identity_already_linked",
      candidateSnapshot: null,
      linkMutations: [],
      resourceMutations: []
    });
    expect(JSON.stringify(blocked)).not.toContain(issueIdentity.immutableResourceId);
    expect(JSON.stringify(blocked)).not.toContain(ids.taskC);
  });

  it("tombstones and restores the resource separately without detaching or relinking tasks", () => {
    const active = link(ids.activeLink, ids.taskA, issueIdentity);
    const history = link(ids.detachedLink, ids.taskOld, issueIdentity, {
      state: "detached",
      version: 2,
      updatedAt: secondInstant,
      detachedAt: secondInstant,
      detachedReason: "owner_unlinked"
    });
    const current = snapshot([resource(issueIdentity, { version: 8 })], [active, history], 20);
    const tombstone = planIntegrationSourceLinkLifecycleChange(current, {
      kind: "tombstone",
      expectedSnapshotVersion: 20,
      changedAt: secondInstant,
      identity: issueIdentity,
      expectedResourceVersion: 8,
      tombstoneReason: "provider_deleted"
    });
    expect(tombstone).toMatchObject({
      outcome: "changed",
      candidateSnapshot: {
        version: 21,
        resources: [
          {
            state: "tombstoned",
            version: 9,
            tombstonedAt: secondInstant,
            tombstoneReason: "provider_deleted"
          }
        ]
      },
      linkMutations: [],
      resourceMutations: [{ kind: "update", expectedVersion: 8 }]
    });
    if (tombstone.outcome !== "changed") throw new Error("Expected tombstone.");
    expect(tombstone.candidateSnapshot.links).toEqual(
      parseIntegrationSourceLinkLifecycleSnapshot(current).links
    );
    expect(
      listActiveIntegrationSourceLinksForTask(tombstone.candidateSnapshot, ids.taskA)
    ).toHaveLength(1);

    const repeatedTombstone = planIntegrationSourceLinkLifecycleChange(
      tombstone.candidateSnapshot,
      {
        kind: "tombstone",
        expectedSnapshotVersion: 21,
        changedAt: thirdInstant,
        identity: issueIdentity,
        expectedResourceVersion: 9,
        tombstoneReason: "provider_deleted"
      }
    );
    expect(repeatedTombstone).toMatchObject({
      outcome: "unchanged",
      candidateSnapshot: null
    });

    const updatedTombstoneReason = planIntegrationSourceLinkLifecycleChange(
      tombstone.candidateSnapshot,
      {
        kind: "tombstone",
        expectedSnapshotVersion: 21,
        changedAt: thirdInstant,
        identity: issueIdentity,
        expectedResourceVersion: 9,
        tombstoneReason: "permission_lost"
      }
    );
    expect(updatedTombstoneReason).toMatchObject({
      outcome: "changed",
      candidateSnapshot: {
        version: 22,
        resources: [
          {
            state: "tombstoned",
            version: 10,
            updatedAt: thirdInstant,
            tombstonedAt: secondInstant,
            tombstoneReason: "permission_lost"
          }
        ]
      },
      resourceMutations: [{ kind: "update", expectedVersion: 9 }]
    });

    const attachWhileTombstoned = planIntegrationSourceLinkLifecycleChange(
      tombstone.candidateSnapshot,
      attachChange(issueIdentity, {
        expectedSnapshotVersion: 21,
        expectedResourceVersion: 9,
        linkId: ids.anotherLink,
        taskId: ids.taskB
      })
    );
    expect(attachWhileTombstoned).toMatchObject({
      outcome: "blocked",
      reasonCode: "identity_already_linked",
      candidateSnapshot: null
    });

    const restore = planIntegrationSourceLinkLifecycleChange(tombstone.candidateSnapshot, {
      kind: "restore",
      expectedSnapshotVersion: 21,
      changedAt: thirdInstant,
      identity: issueIdentity,
      expectedResourceVersion: 9
    });
    expect(restore).toMatchObject({
      outcome: "changed",
      candidateSnapshot: {
        version: 22,
        resources: [
          {
            state: "available",
            version: 10,
            tombstonedAt: null,
            tombstoneReason: null
          }
        ]
      },
      linkMutations: [],
      resourceMutations: [{ kind: "update", expectedVersion: 9 }]
    });
    if (restore.outcome !== "changed") throw new Error("Expected restore.");
    expect(restore.candidateSnapshot.links).toEqual(tombstone.candidateSnapshot.links);
    expect(
      restore.candidateSnapshot.links.find(({ linkId }) => linkId === ids.detachedLink)
    ).toMatchObject({ state: "detached", detachedReason: "owner_unlinked", version: 2 });

    const repeatedRestore = planIntegrationSourceLinkLifecycleChange(restore.candidateSnapshot, {
      kind: "restore",
      expectedSnapshotVersion: 22,
      changedAt: thirdInstant,
      identity: issueIdentity,
      expectedResourceVersion: 10
    });
    expect(repeatedRestore.outcome).toBe("unchanged");
    expect(repeatedRestore.candidateSnapshot).toBeNull();
  });

  it("requires every affected exact version and reports stale resource changes without candidates", () => {
    const current = snapshot([resource(issueIdentity, { version: 3 })], [], 5);
    for (const change of [
      {
        kind: "tombstone",
        expectedSnapshotVersion: 4,
        changedAt: secondInstant,
        identity: issueIdentity,
        expectedResourceVersion: 3,
        tombstoneReason: "provider_deleted"
      },
      {
        kind: "tombstone",
        expectedSnapshotVersion: 5,
        changedAt: secondInstant,
        identity: issueIdentity,
        expectedResourceVersion: 2,
        tombstoneReason: "provider_deleted"
      }
    ] as const) {
      const plan = planIntegrationSourceLinkLifecycleChange(current, change);
      expect(plan.outcome).toBe("blocked");
      expect(plan.candidateSnapshot).toBeNull();
      expect(plan.linkMutations).toEqual([]);
      expect(plan.resourceMutations).toEqual([]);
    }
  });

  it("blocks timestamp regression for every entity a change would create or update", () => {
    const updatedResource = resource(issueIdentity, { updatedAt: secondInstant });
    const attach = planIntegrationSourceLinkLifecycleChange(
      snapshot([updatedResource], [], 2),
      attachChange(issueIdentity, {
        expectedSnapshotVersion: 2,
        changedAt: firstInstant
      })
    );
    expect(attach).toMatchObject({
      outcome: "blocked",
      reasonCode: "change_time_conflict",
      candidateSnapshot: null
    });

    const updatedLink = link(ids.linkA, ids.taskA, issueIdentity, {
      updatedAt: secondInstant
    });
    const detach = planIntegrationSourceLinkLifecycleChange(
      snapshot([resource(issueIdentity)], [updatedLink], 2),
      {
        kind: "detach",
        expectedSnapshotVersion: 2,
        changedAt: firstInstant,
        linkId: ids.linkA,
        expectedLinkVersion: 1,
        detachedReason: "owner_unlinked"
      }
    );
    expect(detach).toMatchObject({
      outcome: "blocked",
      reasonCode: "change_time_conflict",
      candidateSnapshot: null
    });

    const tombstone = planIntegrationSourceLinkLifecycleChange(snapshot([updatedResource], [], 2), {
      kind: "tombstone",
      expectedSnapshotVersion: 2,
      changedAt: firstInstant,
      identity: issueIdentity,
      expectedResourceVersion: 1,
      tombstoneReason: "provider_deleted"
    });
    expect(tombstone).toMatchObject({
      outcome: "blocked",
      reasonCode: "change_time_conflict",
      candidateSnapshot: null
    });
  });

  it("fails closed on version overflow and never returns mutable caller-owned values", () => {
    const maximal = snapshot([resource(issueIdentity)], [], postgresIntegerMaximum);
    expectPlanningError(
      () =>
        planIntegrationSourceLinkLifecycleChange(
          maximal,
          attachChange(issueIdentity, {
            expectedSnapshotVersion: postgresIntegerMaximum
          })
        ),
      "version_overflow"
    );

    const maximalResource = snapshot(
      [resource(issueIdentity, { version: postgresIntegerMaximum })],
      [],
      1
    );
    expectPlanningError(
      () =>
        planIntegrationSourceLinkLifecycleChange(maximalResource, {
          kind: "tombstone",
          expectedSnapshotVersion: 1,
          changedAt: secondInstant,
          identity: issueIdentity,
          expectedResourceVersion: postgresIntegerMaximum,
          tombstoneReason: "provider_deleted"
        }),
      "version_overflow"
    );

    expectPlanningError(
      () =>
        parseIntegrationSourceLinkLifecycleSnapshot(
          snapshot([resource(issueIdentity)], [], postgresIntegerMaximum + 1)
        ),
      "invalid_snapshot"
    );
    expectPlanningError(
      () =>
        planIntegrationSourceLinkLifecycleChange(snapshot(), {
          ...attachChange(issueIdentity),
          expectedSnapshotVersion: postgresIntegerMaximum + 1
        }),
      "invalid_change"
    );

    expectPlanningError(
      () =>
        planIntegrationSourceLinkLifecycleChange(snapshot(), {
          ...attachChange(issueIdentity),
          expectedResourceVersion: 0
        } as never),
      "invalid_change"
    );
    expectPlanningError(
      () => listActiveIntegrationSourceLinksForTask(snapshot(), "private task / invalid"),
      "invalid_task_id"
    );

    const changed = planIntegrationSourceLinkLifecycleChange(
      snapshot(),
      attachChange(issueIdentity)
    );
    expectDeepFrozen(changed);
    if (changed.outcome !== "changed") throw new Error("Expected changed plan.");
    expect(changed.candidateSnapshot.links[0]).not.toBe(issueIdentity);
    expect(changed.candidateSnapshot.links[0]?.identity).not.toBe(issueIdentity);
    expect(changed.candidateSnapshot.links.every((item) => !(item instanceof Date))).toBe(true);
    expect(changed.candidateSnapshot.links.every((item) => !(item instanceof Map))).toBe(true);
    expect(changed.candidateSnapshot.links.every((item) => !(item instanceof Set))).toBe(true);
  });
});
