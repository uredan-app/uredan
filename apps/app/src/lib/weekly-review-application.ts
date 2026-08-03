import { createTrustedBrowserPrincipal } from "@uredan/application";

import { createApplicationServerRuntime } from "./application-server";

export async function getWeeklyReviewStatusForPlanner(
  requestHeaders: Headers,
  ownerId: string
): Promise<string | null> {
  const runtime = createApplicationServerRuntime(requestHeaders);
  const status = await runtime.application.getWeeklyReviewStatus(
    createTrustedBrowserPrincipal(ownerId)
  );
  return status.completedWeekStart;
}
