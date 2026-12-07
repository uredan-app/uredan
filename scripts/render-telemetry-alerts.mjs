import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import policy from "../apps/app/src/lib/telemetry-alert-policy.json" with { type: "json" };

export function renderTelemetryAlerts(crons) {
  if (
    !Array.isArray(crons) ||
    crons.length === 0 ||
    crons.some(
      (cron) =>
        !/^\/api\/cron\/[a-z0-9-]+$/.test(cron?.path) ||
        typeof cron.schedule !== "string" ||
        cron.schedule.trim().length === 0
    )
  ) {
    throw new Error("Provide the non-empty Uredan app cron definitions as a JSON array.");
  }

  const scheduledJobs = crons.map(({ path, schedule }) => ({
    job: path.slice("/api/cron/".length),
    schedule
  }));
  const jobs = new Set(scheduledJobs.map(({ job }) => job));

  return {
    ...policy,
    scheduledJobs,
    alerts: policy.alerts.filter(
      ({ signal }) => !signal.job || signal.job === "*" || jobs.has(signal.job)
    )
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const crons = JSON.parse(readFileSync(0, "utf8"));
  process.stdout.write(`${JSON.stringify(renderTelemetryAlerts(crons), null, 2)}\n`);
}
