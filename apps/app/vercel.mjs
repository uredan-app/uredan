// Vercel evaluates this at build time with the target project's environment.
export function appVercelConfig(environment) {
  const crons = [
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

  if (environment.UREDAN_WORK_SOURCES_ENABLED === "true") {
    if (environment.UREDAN_LINEAR_ENABLED === "true") {
      crons.push({ path: "/api/cron/sync-linear-work-sources", schedule: "* * * * *" });
    }

    if (
      environment.UREDAN_AZURE_DEVOPS_ENABLED === "true" &&
      (environment.UREDAN_AZURE_DEVOPS_BOARDS_ENABLED === "true" ||
        environment.UREDAN_AZURE_DEVOPS_REPOS_ENABLED === "true")
    ) {
      crons.push({ path: "/api/cron/sync-azure-devops-work-sources", schedule: "*/2 * * * *" });
    }
  }

  return {
    regions: ["iad1"],
    git: {
      deploymentEnabled: {
        "**": false,
        main: true
      }
    },
    crons
  };
}

export const config = appVercelConfig(process.env);
