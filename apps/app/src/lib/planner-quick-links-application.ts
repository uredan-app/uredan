import type { PlannerQuickLinksOutput } from "@uredan/application";
import type { PlannerQuickLinkId, PlannerQuickLinksAccountState } from "./planner-quick-links";

import { getReadableBrowserTaskApplication } from "./task-application-server";

export function serializePlannerQuickLinksForBrowser(
  result: PlannerQuickLinksOutput
): PlannerQuickLinksAccountState {
  return {
    configured: result.configured,
    preference: {
      ...result.preference,
      items: result.preference.items.map((item) => ({
        ...item,
        id: item.id as PlannerQuickLinkId
      }))
    }
  };
}

export async function getPlannerQuickLinksForBrowser(
  requestHeaders: Headers
): Promise<PlannerQuickLinksAccountState> {
  const browser = await getReadableBrowserTaskApplication(requestHeaders);
  return serializePlannerQuickLinksForBrowser(
    await browser.application.getPlannerQuickLinks(browser.principal, {})
  );
}
