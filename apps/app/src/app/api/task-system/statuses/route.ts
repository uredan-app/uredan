import { annotateRouteTelemetryOwner, withRouteTelemetry } from "@/lib/route-telemetry";
import {
  advancedTaskSystemRouteError,
  getReadableAdvancedBrowserTaskApplication,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/task-server";
import { z } from "zod";

export async function GET(request: Request): Promise<Response> {
  try {
    const browser = await getReadableAdvancedBrowserTaskApplication(request.headers);
    const rawListId = new URL(request.url).searchParams.get("listId");
    const listId = rawListId === null ? null : z.uuid().parse(rawListId);
    const result = await browser.application.listStatusesV3(browser.principal, { listId });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

/**
 * Saving a workflow refreshes every task it affects inside the owner's sync lock, about 0.1 ms per
 * task, so each save records its status and duration (`docs/deployment.md`, `set-status`). The
 * record carries only the allowlisted route fields: never the workflow or its statuses.
 */
export const PATCH = withRouteTelemetry(
  { route: "/api/task-system/statuses" },
  async (request: Request): Promise<Response> => {
    try {
      const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
      annotateRouteTelemetryOwner(browser.principal.ownerId);
      const result = await browser.application.updateStatusCatalogV3(
        browser.principal,
        await readAdvancedTaskJsonObject(request)
      );
      return Response.json(result);
    } catch (error) {
      return advancedTaskSystemRouteError(error);
    }
  }
);
