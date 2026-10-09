import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  REQUIRED_ALERT_IDS,
  telemetryAlertPolicy,
  telemetryAlertPolicyViolations,
  type TelemetryAlertPolicy
} from "./telemetry-alerts";

const repositoryRoot = fileURLToPath(new URL("../../../../", import.meta.url));

function headingAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>();
  for (const line of markdown.split("\n")) {
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (!heading) continue;
    anchors.add(
      `#${heading[1]
        .toLowerCase()
        .replace(/[^a-z0-9 -]/g, "")
        .trim()
        .replace(/\s+/g, "-")}`
    );
  }
  return anchors;
}

describe("telemetry alert policy", () => {
  const policy = telemetryAlertPolicy();

  it("is internally consistent with the emitted telemetry contract", () => {
    expect(telemetryAlertPolicyViolations()).toEqual([]);
  });

  it("covers every operational failure the observability contract requires", () => {
    expect(policy.alerts.map((alert) => alert.id).sort()).toEqual([...REQUIRED_ALERT_IDS]);
  });

  it("names an owning role and a resolvable runbook section for every alert", () => {
    const runbook = readFileSync(`${repositoryRoot}${policy.runbook}`, "utf8");
    const anchors = headingAnchors(runbook);

    for (const alert of policy.alerts) {
      expect(alert.owner).toBe("uredan-operations");
      expect(anchors.has(alert.runbookAnchor)).toBe(true);
    }
  });

  it("documents every alert in the runbook table", () => {
    const runbook = readFileSync(`${repositoryRoot}${policy.runbook}`, "utf8");

    for (const alert of policy.alerts) {
      expect(runbook).toContain(alert.title);
      expect(runbook).toContain(alert.owner);
    }
  });

  it("rejects an alert without an owner, a threshold, or an emitted signal", () => {
    const broken: TelemetryAlertPolicy = {
      version: 1,
      runbook: "docs/observability.md",
      alerts: [
        {
          id: "sustained-server-errors",
          title: "Broken",
          severity: "page",
          signal: { event: "deployment_started" as never, errorCode: "teapot" as never },
          condition: "too short",
          owner: "person@example.com",
          runbookAnchor: "Runbook"
        }
      ]
    };

    expect(telemetryAlertPolicyViolations(broken)).toEqual([
      "sustained-server-errors: signal must watch an emitted telemetry event.",
      "sustained-server-errors: signal error code is not emitted.",
      "sustained-server-errors: condition must state a threshold and a window.",
      "sustained-server-errors: owner must be a role handle, not a personal contact.",
      "sustained-server-errors: runbook anchor must link a runbook section.",
      "authentication-failures: required alert is missing.",
      "dependency-unavailable: required alert is missing.",
      "linear-reconciliation-backlog: required alert is missing.",
      "linear-retention-backlog: required alert is missing.",
      "missed-cron-run: required alert is missing.",
      "sustained-rate-limiting: required alert is missing.",
      "webhook-failures: required alert is missing."
    ]);
  });
});
