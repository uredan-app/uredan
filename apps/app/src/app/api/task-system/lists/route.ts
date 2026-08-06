import {
  getReadableBrowserTaskApplication,
  prepareBrowserTaskApplicationMutation
} from "@/lib/task-application-server";
import { createListMutationSchema, taskSystemRouteError } from "@/lib/task-system-server";
import { z } from "zod";

const listQuerySchema = z
  .object({
    archived: z.enum(["true", "false"]).default("false")
  })
  .strict();

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const query = listQuerySchema.parse({
      archived: url.searchParams.get("archived") ?? undefined
    });
    const browser = await getReadableBrowserTaskApplication(request.headers);
    const result = await browser.application.listListsV2(browser.principal, {
      archived: query.archived === "true"
    });
    return Response.json({ lists: result.lists.map(browser.serializeList) });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const input = createListMutationSchema.parse(await request.json());
    const result = await browser.application.createListV2(browser.principal, input);
    return Response.json({ list: browser.serializeList(result.list) }, { status: 201 });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
