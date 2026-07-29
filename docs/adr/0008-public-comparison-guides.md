# ADR 0008: Public comparison guides

- Status: Accepted
- Date: 2026-07-28

## Context

Prospective Uredan users need to understand whether its quiet, manual
daily-planning model fits them better than direct planners, general task
managers, calendar schedulers, or configurable workspaces. The product decision
is to publish competitor and category comparisons to answer that question and
increase organic-search visibility.

Publishing isolated search pages without a clear website entry point would make
the content difficult to discover and risk creating thin, disconnected pages.
Adding comparison content must not interrupt the existing homepage-to-trial
journey or imply that Uredan includes capabilities outside the MVP contract.

## Decision

Add a public comparison destination to `apps/web`:

- `/compare` is the index for the complete, reviewed comparison catalog;
- `/compare/<type>` explains each planning model and links its alternatives;
- `/compare/<competitor>` provides a balanced, source-linked decision guide;
- desktop primary navigation gains one `Compare` link, and the existing product
  footer gains one `Compare planners` link;
- the existing compact header remains unchanged, so mobile visitors reach the
  catalog through search, direct links, or the footer;
- all routes are statically generated from one typed registry and included in
  the sitemap;
- every competitor guide states its review date, links a first-party source,
  distinguishes fit from feature count, and avoids volatile pricing claims.

The comparison destination is a public marketing and decision-support surface.
It does not add product features, collect user data, or change the authenticated
planner, trial, billing, or task journeys.

## Consequences

- The website gains one optional desktop navigation stop and 25 internally
  linked comparison routes.
- The existing homepage section and trial-entry paths retain their step count
  and behavior.
- Comparison claims require periodic first-party review before their reviewed
  date changes.
- Content tests, metadata tests, sitemap coverage, accessibility checks, and
  desktop/mobile browser checks become part of the comparison publishing
  contract.
- Future comparison additions use the registry and existing route templates
  instead of introducing disconnected pages or new navigation destinations.
