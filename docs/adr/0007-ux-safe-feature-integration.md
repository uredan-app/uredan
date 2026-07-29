# ADR 0007: UX-safe feature integration

- Status: Accepted
- Date: 2026-07-28

## Context

A feature can satisfy its isolated acceptance criteria while making the
surrounding product slower, more interruptive, less discoverable, or harder to
recover from. Uredan needs a repeatable way to understand the existing journey,
learn from current product patterns, and review integration tradeoffs before
implementation begins.

## Decision

Every new user-visible feature or material behavior change passes the
repository's UX-safe feature gate in `AGENTS.md` and uses
`.agents/skills/uredan-ux-safe-feature/SKILL.md`.

Before feature code, contributors inspect the current Uredan journey and its
regression surface, research relevant current patterns, compare integration
options, and record a UX impact brief. Materially new workflows compare at
least two relevant products. Narrow extensions may cite and revalidate accepted
Uredan research that directly covers the interaction.

The selected design minimizes disruption to frequent paths and follows Uredan's
progressive-disclosure order: direct or inline interaction, anchored popover or
menu, non-modal inspector, then a modal only for an irreversible or externally
interruptive decision, such as destructive confirmation, billing handoff, or an
explicit conflict that must block continuation. Changes that still require a
recurring step, standard-flow modal, top-level destination, duplicate command,
or relocated capability require an explicit product decision recorded in an
accepted ADR before implementation.

Implementation preserves the brief's responsive, accessibility, state,
recovery, and server-authority decisions. Verification covers both the new
outcome and the existing journey it touches.

## Consequences

- UX research and rejected alternatives become reviewable instead of remaining
  implicit.
- Features begin from existing user journeys and shared patterns rather than
  isolated screens.
- Novel workflows incur a small research cost before implementation.
- Pull requests for user-visible features link a UX impact brief and
  whole-journey regression evidence.
- Pure refactors may skip new research only when they demonstrate no
  user-visible behavior change.
