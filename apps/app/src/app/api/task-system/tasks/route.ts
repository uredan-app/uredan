import {
  canonicalDue,
  canonicalOrganization,
  canonicalPlacement,
  getReadableBrowserTaskApplication,
  prepareBrowserTaskApplicationMutation,
  quickAddTaskMutationSchema,
  taskLibraryQuerySchema,
  taskSystemRouteError
} from "@/lib/task-server";

function structuredQueryFilters(parameters: URLSearchParams): unknown[] {
  const filters: unknown[] = [];
  const query = parameters.get("query")?.trim();
  if (query) filters.push({ field: "search", query });

  const listIds = parameters.getAll("list");
  if (listIds.length > 0) {
    filters.push({
      field: "list",
      operator: "is_any_of",
      ids: listIds,
      ...(parameters.get("includeDescendants") === "1" ? { includeDescendants: true } : {})
    });
  }

  const priorities = parameters.getAll("priority");
  if (priorities.length > 0) {
    filters.push({ field: "priority", values: priorities });
  }

  const placement = parameters.get("placement");
  if (placement) filters.push({ field: "placement", value: placement });

  const dueState = parameters.get("due");
  if (dueState) filters.push({ field: "due_state", value: dueState });

  const labelIds = parameters.getAll("label");
  if (labelIds.length > 0) {
    filters.push({
      field: "label",
      operator: parameters.get("labelMatch") === "all" ? "has_all" : "has_any",
      ids: labelIds
    });
  }

  for (const [field, operatorKey, dateKey, throughKey] of [
    ["planned_date", "plannedOp", "plannedDate", "plannedThrough"],
    ["due_date", "dueDateOp", "dueDate", "dueDateThrough"]
  ] as const) {
    const operator = parameters.get(operatorKey);
    const date = parameters.get(dateKey);
    const through = parameters.get(throughKey);
    if (operator || date || through) {
      filters.push({
        field,
        operator,
        date,
        ...(through ? { through } : {})
      });
    }
  }

  const completion = parameters.get("completion");
  if (completion) filters.push({ field: "completion", value: completion });
  return filters;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const query = taskLibraryQuerySchema.parse({
      view: url.searchParams.get("view") ?? undefined,
      listId: url.searchParams.get("listId") ?? undefined,
      savedViewId: url.searchParams.get("saved") ?? undefined,
      includeDescendants:
        url.searchParams.get("view") === "list" &&
        url.searchParams.get("includeDescendants") === "1"
          ? true
          : undefined,
      filters: structuredQueryFilters(url.searchParams),
      sort: url.searchParams.get("sort") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined
    });
    const browser = await getReadableBrowserTaskApplication(request.headers);
    const result = await browser.application.query(browser.principal, query);
    return Response.json({
      ...result,
      tasks: result.tasks.map(browser.serializeTask)
    });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const input = quickAddTaskMutationSchema.parse(await request.json());
    const result = await browser.application.create(browser.principal, {
      mutationId: input.mutationId,
      title: input.title,
      notes: input.notes,
      plannedMinutes: input.plannedMinutes,
      priority: input.priority,
      organization: canonicalOrganization(input.listId),
      placement: canonicalPlacement(input.plannedDate, input.backlogWeekStart),
      due: canonicalDue(input.dueDate, input.dueTime)
    });
    return Response.json({ task: browser.serializeTask(result.task) }, { status: 201 });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
