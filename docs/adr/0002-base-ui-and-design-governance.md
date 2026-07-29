# ADR 0002: Base UI and design governance

- Status: Accepted
- Date: 2026-07-27

## Context

The product needs a coherent minimalist identity before feature screens and a
reusable component system without diverging primitives.

## Decision

Complete brand assets, tokens, and interface guidance before feature UI. Use
shadcn preset `bKZTObBI`, Base UI, Figtree, Lucide, and the Stone token family.
Radix is prohibited.

Promote a component to `@uredan/ui` when it gains a second production consumer.
Every public UI export has a colocated Storybook story with relevant states,
interaction tests, responsive coverage, and accessibility checks.

## Consequences

- Brand and UX changes are reviewed before being multiplied across screens.
- Shared behavior is visible and testable outside an application.
- CI needs an architecture check for Radix and missing shared stories.
- Exceptions require a superseding ADR, not an unrecorded one-off dependency.
