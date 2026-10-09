import policy from "./telemetry-alert-policy.json";
import {
  TELEMETRY_ERROR_CODES,
  TELEMETRY_EVENTS,
  TELEMETRY_OUTCOMES,
  type TelemetryErrorCode,
  type TelemetryEvent,
  type TelemetryOutcome
} from "./telemetry";

/**
 * The checked-in alert contract.
 *
 * Uredan has no in-repository monitoring runtime, so this policy is the
 * reviewed source an operator configures a log-drain monitor from. Keeping it
 * beside the emitter lets a test prove that every alert watches a signal the
 * application actually produces and names an owner and a runbook section.
 */

export const REQUIRED_ALERT_IDS = [
  "authentication-failures",
  "dependency-unavailable",
  "linear-reconciliation-backlog",
  "linear-retention-backlog",
  "missed-cron-run",
  "sustained-rate-limiting",
  "sustained-server-errors",
  "webhook-failures"
] as const;

export type AlertSeverity = "page" | "ticket";

export interface AlertSignal {
  event: TelemetryEvent;
  outcome?: TelemetryOutcome;
  errorCode?: TelemetryErrorCode;
  route?: string;
  /** `*` matches any scheduled job, which is how an absent run is detected. */
  job?: string;
}

export interface TelemetryAlert {
  id: string;
  title: string;
  severity: AlertSeverity;
  signal: AlertSignal;
  condition: string;
  owner: string;
  runbookAnchor: string;
}

export interface TelemetryAlertPolicy {
  version: number;
  runbook: string;
  alerts: TelemetryAlert[];
}

const events = new Set<string>(TELEMETRY_EVENTS);
const outcomes = new Set<string>(TELEMETRY_OUTCOMES);
const errorCodes = new Set<string>(TELEMETRY_ERROR_CODES);

export function telemetryAlertPolicy(): TelemetryAlertPolicy {
  return policy as TelemetryAlertPolicy;
}

/** Returns every reason the checked-in policy is not usable, newest first. */
export function telemetryAlertPolicyViolations(
  candidate: TelemetryAlertPolicy = telemetryAlertPolicy()
): string[] {
  const violations: string[] = [];
  const seen = new Set<string>();

  if (candidate.version !== 1) violations.push("policy version must be 1.");
  if (!candidate.runbook.endsWith(".md")) violations.push("policy must name a runbook document.");

  for (const alert of candidate.alerts) {
    if (seen.has(alert.id)) violations.push(`${alert.id}: duplicate alert ID.`);
    seen.add(alert.id);

    if (alert.severity !== "page" && alert.severity !== "ticket") {
      violations.push(`${alert.id}: severity must be page or ticket.`);
    }
    if (!events.has(alert.signal.event)) {
      violations.push(`${alert.id}: signal must watch an emitted telemetry event.`);
    }
    if (alert.signal.outcome && !outcomes.has(alert.signal.outcome)) {
      violations.push(`${alert.id}: signal outcome is not emitted.`);
    }
    if (alert.signal.errorCode && !errorCodes.has(alert.signal.errorCode)) {
      violations.push(`${alert.id}: signal error code is not emitted.`);
    }
    if (alert.condition.trim().length < 20) {
      violations.push(`${alert.id}: condition must state a threshold and a window.`);
    }
    if (!/^[a-z][a-z0-9-]{2,39}$/.test(alert.owner)) {
      violations.push(`${alert.id}: owner must be a role handle, not a personal contact.`);
    }
    if (!/^#[a-z0-9-]{3,80}$/.test(alert.runbookAnchor)) {
      violations.push(`${alert.id}: runbook anchor must link a runbook section.`);
    }
  }

  for (const id of REQUIRED_ALERT_IDS) {
    if (!seen.has(id)) violations.push(`${id}: required alert is missing.`);
  }

  return violations;
}
