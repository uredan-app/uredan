import { describe, expect, it } from "vitest";
import { appVercelConfig } from "../apps/app/vercel.mjs";
import { renderTelemetryAlerts } from "./render-telemetry-alerts.mjs";

const workSourcesOn = { UREDAN_WORK_SOURCES_ENABLED: "true" };
const linearOn = { UREDAN_LINEAR_ENABLED: "true" };
const azureOn = { UREDAN_AZURE_DEVOPS_ENABLED: "true" };
const boardsOn = { UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "true" };
const reposOn = { UREDAN_AZURE_DEVOPS_REPOS_ENABLED: "true" };

const linear = { path: "/api/cron/sync-linear-work-sources", schedule: "* * * * *" };
const azure = { path: "/api/cron/sync-azure-devops-work-sources", schedule: "*/2 * * * *" };
const defaultCrons = [
  { path: "/api/cron/deliver-reminders", schedule: "* * * * *" },
  { path: "/api/cron/purge-import-previews", schedule: "0 4 * * *" },
  { path: "/api/cron/purge-external-draft-commands", schedule: "35 * * * *" },
  { path: "/api/cron/purge-gmail-oauth-transactions", schedule: "45 * * * *" },
  { path: "/api/cron/purge-slack-oauth-transactions", schedule: "50 * * * *" },
  { path: "/api/cron/purge-task-attachments", schedule: "20 4 * * *" },
  { path: "/api/cron/purge-sync-history", schedule: "25 * * * *" },
  { path: "/api/cron/sync-calendar-integrations", schedule: "* * * * *" },
  { path: "/api/cron/sync-github-work-sources", schedule: "*/5 * * * *" },
  { path: "/api/cron/purge-linear-retention", schedule: "*/5 * * * *" }
];

describe("Vercel work-source schedule rollout", () => {
  it.each([
    { name: "default-off rollout", env: {}, providerCrons: [] },
    { name: "provider gates off", env: workSourcesOn, providerCrons: [] },
    {
      name: "shared platform off",
      env: { ...linearOn, ...azureOn, ...boardsOn, UREDAN_WORK_SOURCES_ENABLED: "false" },
      providerCrons: []
    },
    {
      name: "Linear read rollout",
      env: { ...workSourcesOn, ...linearOn },
      providerCrons: [linear]
    },
    {
      name: "Linear publication flag alone",
      env: { ...workSourcesOn, UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "true" },
      providerCrons: []
    },
    {
      name: "Azure connection administration alone",
      env: { ...workSourcesOn, ...azureOn },
      providerCrons: []
    },
    {
      name: "Azure directions without provider enabled",
      env: { ...workSourcesOn, ...boardsOn, ...reposOn },
      providerCrons: []
    },
    {
      name: "Azure Boards rollout",
      env: { ...workSourcesOn, ...azureOn, ...boardsOn },
      providerCrons: [azure]
    },
    {
      name: "Azure Repos rollout",
      env: { ...workSourcesOn, ...azureOn, ...reposOn },
      providerCrons: [azure]
    },
    {
      name: "both provider rollouts",
      env: { ...workSourcesOn, ...linearOn, ...azureOn, ...boardsOn, ...reposOn },
      providerCrons: [linear, azure]
    }
  ])("registers schedules and alerts for $name", ({ env, providerCrons }) => {
    const config = appVercelConfig(env);
    const { schedules, git, regions } = config;
    const expectedJobs = [...defaultCrons, ...providerCrons].map(({ path, schedule }) => ({
      job: path.split("/").at(-1),
      schedule
    }));
    expect(schedules).toEqual(
      Object.fromEntries(
        expectedJobs.map(({ job, schedule }) => [
          job,
          { path: `/api/cron/${job}`, schedule, requestMethod: "GET" }
        ])
      )
    );
    expect(config).not.toHaveProperty("crons");
    expect(git.deploymentEnabled).toEqual({ "**": false, main: true });
    expect(regions).toEqual(["iad1"]);

    const { alerts, scheduledJobs } = renderTelemetryAlerts(Object.values(schedules));
    expect(scheduledJobs).toEqual(expectedJobs);
    expect(alerts.map(({ id }) => id)).toContain("missed-cron-run");
    expect(alerts.map(({ id }) => id)).toContain("linear-retention-backlog");
    expect(alerts.some(({ id }) => id === "linear-reconciliation-backlog")).toBe(
      providerCrons.includes(linear)
    );
  });

  it("rejects a missing or empty schedule inventory before rendering alert changes", () => {
    expect(() => renderTelemetryAlerts(null)).toThrow(/cron definitions/);
    expect(() => renderTelemetryAlerts([])).toThrow(/cron definitions/);
    expect(() => renderTelemetryAlerts([{ path: "/api/health" }])).toThrow(/cron definitions/);
  });
});
