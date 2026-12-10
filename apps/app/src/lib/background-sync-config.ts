/**
 * Background Sync for queued Planner changes (ADR 0057 B). Shared by the page, which registers
 * the one-shot tag, and the service worker, which drains the outbox when the browser fires it.
 * This module stays tiny: the worker imports it eagerly, and loads the drain only on a sync event.
 */

/**
 * The rollout switch, off by default (ADR 0057 rollout step 3). While it is off the page never
 * registers the tag and the worker ignores one an earlier build registered.
 */
export const PLANNER_BACKGROUND_SYNC_ENABLED = false;

/** The one-shot Background Sync tag. Registering it again while pending coalesces. */
export const PLANNER_BACKGROUND_SYNC_TAG = "uredan-outbox";
