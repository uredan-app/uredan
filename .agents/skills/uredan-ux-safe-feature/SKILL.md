---
name: uredan-ux-safe-feature
description: Research and design how a new or materially changed user-facing Uredan feature fits existing journeys before implementation, minimizing interruption and preventing UX regressions. Use for new features, changed flows, navigation, commands, forms, settings, auth or billing states, and server or data changes that alter loading, empty, error, read-only, or recovery behavior.
---

# Uredan UX-safe feature

Integrate a feature into the user's existing mental model instead of attaching
an isolated screen or control. Complete the UX investigation before writing
feature code, then preserve its decisions through implementation and
verification.

## 1. Frame the feature

1. Read `AGENTS.md`, `docs/design/product-ui-guidelines.md`,
   `docs/design/brand-guidelines.md`, and the relevant accepted ADRs.
2. State the user outcome, target user, expected frequency, entry point, and
   success condition.
3. Identify which existing journey the feature extends and which adjacent
   journeys must remain unchanged.
4. Check the Product contract in `AGENTS.md`. Stop for an explicit product
   decision or accepted ADR when the request expands that contract.

## 2. Inspect the existing experience

- Trace the current journey in code, shared components, stories, and end-to-end
  tests.
- Run the product when practical and inspect the affected path on desktop and
  at 375 px mobile width. Include keyboard-only use for interactive changes.
- Record the current number of steps, focus transitions, persistent context,
  and escape or recovery path.
- Inventory loading, empty, error, disabled, read-only, optimistic rollback,
  destructive, and permission or entitlement states affected by the feature.
- Identify existing Uredan primitives and interaction patterns that can carry the
  behavior without a new surface.

## 3. Investigate relevant patterns

- For a materially new workflow, inspect at least two relevant current products
  using their live UI, official documentation, or primary help material.
- Prefer direct evidence over listicles or remembered behavior. Record source
  links and the review date. State access limitations when the live UI is not
  available.
- Compare behavior, information hierarchy, interruption cost, discoverability,
  reversibility, and mobile or keyboard treatment. Do not copy branding,
  wording, or ornamental details.
- When accepted Uredan research already covers the exact interaction, verify that
  it is still applicable, cite it, and explain why additional external
  research would not change the decision.
- Treat competitor patterns as evidence, not requirements. Reject patterns
  that conflict with Uredan's product contract or design language.

## 4. Choose the least disruptive integration

Compare credible options against the current journey. Prefer, in order:

1. Direct manipulation or an inline control.
2. An anchored popover or menu.
3. A non-modal inspector or contextual panel.
4. A modal only for an irreversible or externally interruptive decision, such
   as destructive confirmation, billing handoff, or an explicit conflict that
   must block continuation.

Keep frequent actions at the point of use. Do not add a top-level destination,
permanent navigation item, wizard step, confirmation, or duplicate control when
an existing surface can carry the feature. Preserve context and offer Undo for
reversible actions where practical.

Stop before implementation and obtain explicit product direction recorded in
an accepted ADR when the best option would materially change a primary journey,
add a recurring step, introduce a new modal or top-level destination, duplicate,
hide, or relocate an existing capability, or leave a high-impact product
tradeoff unresolved.

## 5. Write the UX impact brief

Write a reviewable brief before feature code. Use this compact structure:

```markdown
# <Feature> UX impact

## User outcome and frequency

## Existing journey and regression surface

## Current pattern evidence

## Options and rejected alternatives

## Recommended integration and before/after steps

## State, responsive, accessibility, and data contract

## Verification plan
```

For a materially new workflow, add the brief to
`docs/research/<feature>-ux.md`. For a narrow extension of an accepted pattern,
update the existing research or design document and include the same evidence.
Do not create a redundant document merely to satisfy the format.

The brief must make these decisions explicit:

- entry, completion, cancellation, and focus-return behavior;
- the step-count delta for the standard flow;
- desktop, mobile, keyboard, touch, and reduced-motion behavior;
- loading, empty, error, disabled, read-only, rollback, and destructive states;
- data ownership and server-authoritative behavior when relevant;
- what existing behavior might regress and how it will be tested.

## 6. Implement from the decision

1. Update design guidance or add an ADR before code when the interaction
   contract changes.
2. Model reusable behavior in `packages/ui` and add its Storybook coverage.
3. Compose the feature without bypassing package boundaries or server
   authority.
4. Add focused unit, interaction, accessibility, and end-to-end coverage for
   both the new path and the existing journey it touches.
5. Keep implementation aligned with the brief. Update the brief when evidence
   changes the decision rather than allowing undocumented drift.

## 7. Verify the whole journey

- Exercise the complete user outcome, not only the new control.
- Re-run the old standard flow and compare its steps, focus, context, and error
  recovery with the recorded baseline.
- Verify desktop and 375 px mobile layouts, keyboard and pointer operation,
  accessibility, reduced motion, and relevant read-only or failure paths.
- Inspect screenshots or the rendered interface when layout or hierarchy
  changed.
- Report the research evidence, chosen tradeoff, regression coverage, and any
  unresolved risk in the handoff or pull request.

Do not call a user-visible feature complete when its happy path works but the
surrounding journey became slower, more interruptive, less discoverable, or
less recoverable.
