# Application capability ownership and v1 lifecycle

Status: accepted architecture contract

- Owner: [@AleksandarDev](https://github.com/AleksandarDev), matching the repository
  default CODEOWNER.
- Decision date: 2026-08-23.
- Review trigger: any proposal to add a capability to the original service, change an
  original input/output or semantic contract, deprecate an original adapter, or remove a
  compatibility export. Review is also required when a successor has met every retirement
  gate below; meeting a metric never removes a contract automatically.

This document records the zero-product-behavior decision for issue #286. It does not
deprecate, disable, widen, or remove a browser or MCP contract.

## Ownership rule

| Boundary                                                                            | Ownership                                                                                                            | Rule for new work                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/application/src/service.ts`, `schemas.ts`, and `capability-registry.json` | Original stable browser/MCP v1 task and preference contracts plus the accepted weekly-review presentation exemption. | Treat this as a frozen compatibility surface. Fix security or correctness defects without widening schemas or semantics. Do not add a task capability here.                                                                                                                                 |
| `packages/application/src/tasks/service.ts` and `tasks/schemas.ts`                  | Public provider-neutral task application facade and core task capabilities declared in `capability-manifest.json`.   | Put every new or materially changed task capability here, with a versioned manifest contract, or compose a narrower internal use case through this facade.                                                                                                                                  |
| `packages/application/src/tasks/advanced/application.ts` and `tasks/advanced/*`     | Internal advanced-task composition, validation, scope, and idempotency seams used by `createTaskApplication`.        | Add narrow domain logic to the responsible module, then expose it through `TaskApplication`. Browser and MCP transports must not construct a parallel advanced facade or call persistence directly. The existing root export remains for compatibility, not as a second transport boundary. |

The desired convergence is shared internal use cases behind multiple stable adapters. Facade
consolidation is an implementation refactor. Public contract retirement is a separate product
and migration decision. These three outcomes are not interchangeable.

## Decision table for a capability change

| Change                                                                                                               | Required path                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Internal refactor or defect fix that preserves an original contract byte-for-byte and semantically                   | Keep the original registry, schema, browser adapter, MCP tool, scope, and errors stable. Prefer delegating to a shared internal use case, but retain the compatibility facade.                                                     |
| New authenticated user-data or workflow capability                                                                   | Add a dotted capability ID, versioned schemas, browser entrypoint, MCP tool and least-privilege scope to `capability-manifest.json`; implement it through `TaskApplication` or the applicable provider-neutral application facade. |
| Material change to an original v1 input, output, scope, error, ordering, rollover, entitlement, or deletion behavior | Add a versioned manifest capability and tool. Never add a field, enum value, relaxed validation, or new meaning to the v1 schema in place.                                                                                         |
| Presentation, sign-in, billing, account-administration, or internal-operations exemption                             | Record the narrowly allowed exemption and accepted ADR in the manifest. An exemption does not authorize a new legacy-service method.                                                                                               |
| Removal or disabling of an original route, tool, schema, export, or registry entry                                   | Stop. Open a separate migration/removal issue and obtain an accepted ADR plus explicit owner approval after every retirement gate in this document is met.                                                                         |

`pnpm mcp:check` enforces this boundary with an independent fingerprint of the complete original
registry and an allowlist of original service methods. A new `tasks.*` ID also receives a
targeted failure even when its browser and MCP mappings are otherwise valid.

## Original capability inventory

The original registry remains the source of truth for these exact contracts:

| Capability              | Registered browser adapter        | Current first-party browser use                                                                                     | MCP consumer or exemption                  | Classification      | Intended successor                                      |
| ----------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------- | ------------------------------------------------------- |
| `tasks.list`            | `/api/tasks` GET                  | GET now calls `TaskApplication.list`; exact-reorder PUT still reads through legacy `listTasks`.                     | `tasks_list` / `tasks:read`                | Compatibility-only  | `tasks.list_v2`                                         |
| `tasks.get`             | `/api/tasks/[taskId]` GET         | The registered GET calls legacy `getTask` directly.                                                                 | `tasks_get` / `tasks:read`                 | Compatibility-only  | `tasks.get_v2`                                          |
| `tasks.create`          | `/api/tasks` POST                 | The registered POST plus calendar-event and available-work task creation call legacy `createTask`.                  | `tasks_create` / `tasks:write`             | Compatibility-only  | `tasks.create_v3`                                       |
| `tasks.update`          | `/api/tasks/[taskId]` PATCH       | No direct browser call remains; PATCH uses the distinct unregistered `updateTaskAtomically` compatibility mechanic. | `tasks_update` / `tasks:write`             | Compatibility-only  | `tasks.update_v2`                                       |
| `tasks.set_completion`  | `/api/tasks/[taskId]` PATCH       | The registered PATCH calls legacy `setTaskCompleted` directly.                                                      | `tasks_set_completed` / `tasks:write`      | Compatibility-only  | `tasks.set_completion_v2`                               |
| `tasks.move`            | `/api/tasks/[taskId]` PATCH       | PATCH calls legacy `moveTask`; exact-reorder PUT may also call it through `applyBrowserExactReorder`.               | `tasks_move` / `tasks:write`               | Compatibility-only  | `tasks.move_v2`                                         |
| `tasks.reorder`         | `/api/tasks/reorder` PUT          | The registered PUT calls legacy `reorderTask` through `applyBrowserExactReorder`.                                   | `tasks_reorder` / `tasks:write`            | Compatibility-only  | `tasks.reorder_v2`                                      |
| `tasks.delete`          | `/api/tasks/[taskId]` DELETE      | The registered DELETE calls legacy `deleteTask` directly.                                                           | `tasks_delete` / `tasks:delete`            | Compatibility-only  | `tasks.delete_v2`                                       |
| `preferences.read`      | Settings server page              | Settings calls legacy `getPreferences` directly.                                                                    | `preferences_get` / `preferences:read`     | Stable indefinitely | None required; this is the current preference contract. |
| `preferences.update`    | `/api/preferences` PATCH          | The registered PATCH calls legacy `updatePreferences` directly.                                                     | `preferences_update` / `preferences:write` | Stable indefinitely | None required; this is the current preference contract. |
| `weeklyreview.status`   | Weekly-review presentation helper | The helper calls legacy `getWeeklyReviewStatus` directly.                                                           | ADR 0021 presentation exemption            | Stable indefinitely | None required while the accepted presentation remains.  |
| `weeklyreview.complete` | `/api/weekly-review` POST         | The registered POST calls legacy `completeWeeklyReview` directly.                                                   | ADR 0021 presentation exemption            | Stable indefinitely | None required while the accepted presentation remains.  |

The service also exposes two compatibility mechanics that are not independent registered
capabilities:

- `execute` dispatches only the registry entries above. It cannot be used to smuggle a new
  capability around the registry or manifest.
- `updateTaskAtomically` preserves the original browser PATCH transaction that can change
  content and placement together. Its classification is **lacking a successor**: it is
  compatibility-only and currently has no single manifest replacement. It cannot be retired
  until a separately reviewed browser migration provides equivalent atomic behavior and
  rollback; it must not become an MCP tool in place.

## Current consumer inventory

### Browser and server assembly

- `apps/app/src/lib/application-server.ts` constructs `UredanApplicationService`, adapts the
  task/profile repositories, maps legacy task projections, and supplies the exact-reorder
  compatibility helper.
- `apps/app/src/app/api/tasks/route.ts`,
  `apps/app/src/app/api/tasks/[taskId]/route.ts`, and
  `apps/app/src/app/api/tasks/reorder/route.ts` retain the registered HTTP adapter paths. Their
  current application calls are intentionally mixed during migration: list GET uses
  `TaskApplication.list`, detail PATCH uses `updateTaskAtomically`, and exact reorder composes
  legacy list/move/reorder methods. A registry path is not evidence that every verb still calls
  its named v1 use case.
- `apps/app/src/components/planner/planner-core.tsx` is the current first-party browser caller
  of the original task read route. `capability-manifest.json` also names
  `apps/app/src/app/api/tasks/route.ts` as the browser entrypoint for `tasks.list_v2`, so a
  future migration must distinguish the operation contract from the shared path.
- `apps/app/src/app/settings/settings-page.tsx` and
  `apps/app/src/app/api/preferences/route.ts` consume the original preference service.
- `apps/app/src/lib/weekly-review-application.ts` and
  `apps/app/src/app/api/weekly-review/route.ts` consume the exempt weekly-review methods.
- `apps/app/src/lib/mcp-server.ts` composes the same original service for the MCP adapter.

### MCP adapter

- `packages/mcp/src/tools.ts` consumes `mcpCapabilityRegistrations`,
  `UredanApplicationService`, the stable schema bindings, and `application.execute` to
  register and invoke the ten original MCP tools.
- `packages/mcp/src/handler.ts` and `apps/app/src/lib/mcp-server.ts` preserve the stable tool
  set through the transport and authenticated runtime; neither owns application semantics.
- `scripts/check-plugins.mjs` consumes both registries to verify that the packaged MCP client
  surface has not drifted from the registered original and manifest tools.

### Public package exports

`@uredan/application` currently publishes the original surface through all four package
entrypoints; a future facade refactor must preserve them until retirement is approved:

- Root service and registry exports: `createApplicationService`,
  `UredanApplicationService`, `CapabilityInputMap`, `CapabilityOutputMap`, `capabilityIds`,
  `capabilityRegistry`, `capabilitySchemaBindings`, `mcpCapabilityRegistrations`,
  `CapabilityId`, `CapabilityRegistry`, `CapabilityRegistryEntry`, and
  `McpCapabilityRegistration`.
- Root port exports: `ApplicationAccessRecord`, `ApplicationAccountPort`, `ApplicationPorts`,
  `ApplicationPreferenceRecord`, `ApplicationServiceOptions`, `ApplicationTaskListQuery`,
  `ApplicationTaskPage`, `ApplicationTaskPort`, `ApplicationTaskRecord`, `ExactTaskList`, and
  `ResolvedTaskListFilter`.
- Root and `@uredan/application/schemas` validation exports:
  `applicationScopes`, `applicationScopeSchema`, `backlogWeekStartSchema`, `colorModeSchema`,
  `dateOnlySchema`, `ianaTimezoneSchema`, `localPlannerContextSchema`, `opaqueCursorSchema`,
  `preferencesGetInputSchema`, `preferencesOutputSchema`, `preferencesSchema`,
  `preferencesUpdateInputSchema`, `weeklyReviewCompleteInputSchema`,
  `weeklyReviewCompleteOutputSchema`, `weeklyReviewStatusInputSchema`,
  `weeklyReviewStatusOutputSchema`, `taskAtomicUpdateInputSchema`, `taskCreateInputSchema`,
  `taskDeleteInputSchema`, `taskDeleteOutputSchema`, `taskGetInputSchema`,
  `taskGetOutputSchema`, `taskMoveInputSchema`, `taskMutationOutputSchema`,
  `taskPlacementSchema`, `taskPrioritySchema`, `taskReorderInputSchema`, `taskSchema`,
  `tasksListInputSchema`, `tasksListOutputSchema`, `taskSetCompletedInputSchema`,
  `taskUpdateInputSchema`, and `visualThemeSchema`.
- The same schema entrypoints export `ApplicationScope`,
  `NormalizedPreferencesUpdateInput`, `NormalizedTaskAtomicUpdateInput`,
  `NormalizedTaskCreateInput`, `NormalizedTaskMoveInput`, `NormalizedTaskReorderInput`,
  `NormalizedTasksListInput`, `NormalizedTaskUpdateInput`, `Preferences`,
  `PreferencesGetInput`, `PreferencesOutput`, `PreferencesUpdateInput`,
  `WeeklyReviewCompleteInput`, `WeeklyReviewCompleteOutput`, `WeeklyReviewStatusInput`,
  `WeeklyReviewStatusOutput`, `Task`, `TaskAtomicUpdateInput`, `TaskCreateInput`,
  `TaskDeleteInput`, `TaskDeleteOutput`, `TaskGetInput`, `TaskGetOutput`, `TaskMoveInput`,
  `TaskMutationOutput`, `TaskPlacement`, `TaskPriority`, `TaskReorderInput`, `TasksListInput`,
  `TasksListOutput`, `TaskSetCompletedInput`, and `TaskUpdateInput`.
- `@uredan/application/capability-registry` exposes the executable registry and schema
  bindings; `@uredan/application/capability-registry.json` exposes the unchanged raw v1
  registry document.

The source-only helpers `insertAtAnchors`, `localDate`, and `samePlacement` are not package
entrypoints. They remain implementation details covered by the original service tests.

### Characterization and contract tests

- `packages/application/tests/service.test.ts`, `schemas.test.ts`, and
  `capabilities.test.ts` cover service semantics, strict schemas, registry completeness, and
  tool/schema bindings.
- `packages/mcp/tests/tools.test.ts` and `protocol.test.ts` cover original tool registration,
  invocation, errors, structured output, and protocol-visible schemas.
- `apps/app/src/lib/application-server.test.ts` and `mcp-server.test.ts` cover repository-port
  and runtime composition.
- `apps/app/src/app/api/tasks/route.test.ts`,
  `apps/app/src/app/api/tasks/[taskId]/route.test.ts`,
  `apps/app/src/app/api/tasks/reorder/route.test.ts`,
  `apps/app/src/app/api/tasks/rate-limit.test.ts`, and
  `apps/app/src/app/api/tasks/live-postgres.integration.test.ts` cover the original HTTP and
  database paths.
- `apps/app/src/app/api/preferences/route.test.ts` and
  `apps/app/src/app/api/weekly-review/route.test.ts` cover the remaining original browser
  mutations.
- `apps/app/src/lib/http.test.ts` retains route-host handling for `/api/tasks`, while
  `packages/db/tests/mcp-audit-events.test.ts` retains the original `tasks_list` tool name in
  the content-free audit contract.
- `scripts/mcp-check.test.mjs` and `scripts/check-mcp.test.mjs` cover the registry/manifest
  ownership and parity rules.
- `scripts/ci-impact.test.mjs` and `apps/app/package.json` keep original route and live-database
  coverage in the required CI lanes. `scripts/release-production.mjs` uses the original task
  read path for unauthenticated production smoke checks.

### Documentation and process consumers

- `AGENTS.md`, ADR 0012, `docs/mcp.md`, and `packages/application/README.md` define the
  provider-neutral boundary and strict v1 promise.
- `docs/research/weekly-backlog-ux.md`, `offline-quick-add-ux.md`, and
  `labels-saved-views-ux.md` retain historical decisions that name original tools; they do
  not authorize extending those tools.
- `docs/plugin-marketplaces.md` and `.github/pull_request_template.md` rely on stable v1,
  versioned successor, and browser/MCP parity rules.

## Retirement gates for compatibility-only contracts

No compatibility-only contract is currently deprecated, and this decision approves no
migration or removal issue. A future accepted migration must meet every gate for each exact
route/tool/export it proposes to retire:

1. **Replacement parity.** Characterization tests prove owner isolation, strict schemas,
   stable errors, saved-timezone rollover, ordering, entitlement behavior, idempotency,
   conflict handling, tombstones, and delete scope against the intended successor. Browser
   and MCP adapters call the same provider-neutral use case.
2. **First-party and known-client migration.** No first-party browser route, runtime, test,
   package, plugin, or setup document depends on the retired contract. Every identifiable
   active client has a documented successor path. Unknown clients remain protected by the
   support window and aggregate-use threshold.
3. **Privacy-safe usage threshold.** After first-party migration, production aggregate
   counters contain zero successful calls to the exact legacy browser operation and MCP tool
   for 90 consecutive days. Counts may use tool/operation and day only; the decision does not
   authorize task content, arguments, results, owner IDs, raw client IDs, or network
   addresses in telemetry.
4. **Support window.** The zero-use interval starts only after a public deprecation notice and
   successor documentation have been available for at least 180 calendar days and through at
   least two protected production releases. A later observed call restarts the 90-day
   interval.
5. **Rollback.** The removal plan first disables registration or routing behind a reversible
   compatibility gate while retaining the implementation, schemas, registry entry, and data
   behavior for at least one protected production release and 30 days. Any valid legacy call
   or parity regression re-enables the exact contract. Physical deletion is a later release;
   data or migration rollback is never improvised.
6. **Explicit approval.** `@AleksandarDev` approves a dedicated migration/removal issue and an
   accepted ADR that names the exact contracts, evidence window, release sequence, rollback
   owner, and forward-fix boundary. Passing checks or reaching zero calls is evidence, not
   approval.

Stable-indefinitely entries have no retirement clock. A contract classified as lacking a
successor, including `updateTaskAtomically`, must first gain an accepted versioned replacement
and complete replacement parity before its support window can begin.

## Verification

Run these checks for any application capability or lifecycle-policy change:

```sh
pnpm mcp:check
pnpm check:architecture
pnpm --filter @uredan/application test
pnpm --filter @uredan/mcp test
pnpm --filter @uredan/app test
```

The first command verifies an independent canonical fingerprint of all 12 original registry
entries, the exact original `UredanApplicationService` method set, and manifest ownership of new
task capabilities. It does not prove production OAuth, client migration, usage thresholds, or
retirement approval.
