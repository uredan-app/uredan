import {
  advancedTaskSystemRouteError,
  getReadableAdvancedBrowserTaskApplication,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";
import { z } from "zod";

export async function GET(request: Request): Promise<Response> {
  try {
    const browser = await getReadableAdvancedBrowserTaskApplication(request.headers);
    const rawListId = new URL(request.url).searchParams.get("listId");
    const listId = rawListId === null ? null : z.uuid().parse(rawListId);
    const result = await browser.application.listStatusesV2(browser.principal, { listId });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const result = await browser.application.updateStatusCatalogV2(
      browser.principal,
      await readAdvancedTaskJsonObject(request)
    );
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
