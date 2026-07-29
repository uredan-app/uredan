import { prepareBrowserTaskApplicationMutation } from "@/lib/task-application-server";
import {
  listMutationSchema,
  removeListMutationSchema,
  taskSystemRouteError
} from "@/lib/task-system-server";
import { z } from "zod";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ listId: string }>;
};

export async function PATCH(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const input = listMutationSchema.parse(await request.json());
    const { listId: rawListId } = await routeContext.params;
    const listId = z.uuid().parse(rawListId);
    const result =
      input.action === "rename"
        ? await browser.application.updateList(browser.principal, {
            mutationId: input.mutationId,
            listId,
            expectedVersion: input.expectedVersion,
            name: input.name
          })
        : input.action === "archive"
          ? await browser.application.archiveList(browser.principal, {
              mutationId: input.mutationId,
              listId,
              expectedVersion: input.expectedVersion
            })
          : await browser.application.restoreList(browser.principal, {
              mutationId: input.mutationId,
              listId,
              expectedVersion: input.expectedVersion
            });
    return Response.json({ list: browser.serializeList(result.list) });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}

export async function DELETE(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const input = removeListMutationSchema.parse(await request.json());
    const { listId: rawListId } = await routeContext.params;
    const listId = z.uuid().parse(rawListId);
    return Response.json(
      await browser.application.removeList(browser.principal, {
        ...input,
        listId
      })
    );
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
