# `@uredan/application`

Server-only, transport-neutral Uredan application use cases.

The package owns public validation, authorization scopes, entitlement
enforcement, local-day rollover orchestration, stable domain errors, and
semantic ordering. It does not import Next.js, React, an HTTP transport, or a
database implementation.

Adapters construct an `ApplicationPrincipal` only after their own
authentication boundary succeeds, then implement the ports in `src/ports.ts`.
Task write ports must preserve the database repository's owner lock,
transaction, revision, change-record, and tombstone behavior. In particular,
`reorderExact` receives the complete ordered contents of every affected list;
it is not permission to introduce a best-effort or unversioned write path.

`src/capability-registry.json` is the executable parity manifest. TypeScript
validates it and binds every MCP mapping to canonical Zod input and output
schemas. Repository checks can read the same JSON without a TypeScript runner.

The default task-list view is resolved only after loading the persisted
timezone: local Today through Today + 6, together with Braindump. Explicit
ranges contain 1–31 inclusive local days. The paginated `all` filter must be
requested explicitly.
