## Summary

<!-- What user or system behavior changes, and why? -->

## Validation

- [ ] `pnpm format:check`
- [ ] `pnpm check:architecture`
- [ ] `pnpm lint`
- [ ] `pnpm typecheck`
- [ ] Relevant unit/integration tests
- [ ] Relevant builds
- [ ] Storybook interaction/accessibility tests, if UI changed
- [ ] Desktop and 375px mobile evidence, if UI changed
- [ ] Pointer, touch, keyboard, and move-menu behavior, if task movement changed

## Design system

- [ ] Brand/UI guidance existed before feature UI implementation
- [ ] Uses preset `bKZTObBI`, Base UI, and Nunc tokens
- [ ] Adds no Radix dependency or import
- [ ] Every new `@nunc/ui` export has a colocated story
- [ ] A component with a second production consumer moved to `@nunc/ui`

## Data, auth, and billing

- [ ] No schema change
- [ ] Schema change includes reviewed, additive migration and rollout notes
- [ ] Owner is derived from a server session and every query is owner-scoped
- [ ] Subscription access depends on signed webhook state, not a redirect
- [ ] Logs and screenshots contain no sensitive or customer content

## Rollout

<!-- Preview URLs, migration ordering, flags, risks, and rollback/forward-fix. -->
