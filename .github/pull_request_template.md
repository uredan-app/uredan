## Summary

<!-- What user or system behavior changes, and why? -->

## UX impact

<!-- Select exactly one. -->

- [ ] UX-impacting change: complete the checklist below
- [ ] No user-visible behavior change: name the affected journey and link
      regression evidence

For UX-impacting changes:

- [ ] Existing journey, step delta, and adjacent regression surface inspected
- [ ] Current comparable patterns researched, or accepted Uredan research
      revalidated
- [ ] Chosen integration uses the least disruptive suitable surface
- [ ] Applicable responsive, keyboard, touch, focus, failure, rollback, and
      read-only behavior defined
- [ ] UX impact brief and whole-journey verification evidence linked

## Validation

- [ ] `pnpm format:check`
- [ ] `pnpm check:architecture`
- [ ] `pnpm mcp:check`
- [ ] `pnpm lint`
- [ ] `pnpm typecheck`
- [ ] Relevant unit/integration tests
- [ ] Relevant builds
- [ ] Storybook interaction/accessibility tests, if UI changed
- [ ] Desktop and 375px mobile evidence, if UI changed
- [ ] Pointer, touch, keyboard, and move-menu behavior, if task movement changed

## Design system

- [ ] Brand/UI guidance existed before feature UI implementation
- [ ] Uses preset `bKZTObBI`, Base UI, and Uredan tokens
- [ ] Adds no Radix dependency or import
- [ ] Every new `@uredan/ui` export has a colocated story
- [ ] A component with a second production consumer moved to `@uredan/ui`

## Capability parity

- [ ] No authenticated user-data or workflow capability changed
- [ ] Changed capabilities have versioned `@uredan/application` schemas
- [ ] Capability registry includes browser and MCP mappings and least-privilege
      scopes
- [ ] Browser and MCP adapters use the same application policy and contract
      tests
- [ ] Any exemption uses an allowed category and links an accepted ADR

## Data, auth, and billing

- [ ] No schema change
- [ ] Schema change includes reviewed, additive migration and rollout notes
- [ ] Owner is derived from a server session and every query is owner-scoped
- [ ] Subscription access depends on signed webhook state, not a redirect
- [ ] Logs and screenshots contain no sensitive or customer content

## Capability parity

<!-- List stable capability IDs affected by this change, or write "None". -->

Affected capability IDs:

- [ ] Each affected authenticated user-data/workflow capability has equivalent
      browser and MCP coverage
- [ ] Any exemption uses an allowed category and records a narrow reason
- [ ] Canonical input/output schemas, domain errors, ownership, entitlement,
      timezone, ordering, and sync semantics are shared
- [ ] MCP logs, audit events, errors, fixtures, and snapshots contain no task
      content, credentials, raw arguments/results, or provider payloads

## Rollout

<!-- Preview URLs, migration ordering, flags, risks, and rollback/forward-fix. -->
