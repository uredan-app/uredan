export type PlannerListCursor = {
  startDate: string;
  days: number;
  offset: number;
  taskId?: string;
  version?: number;
};

export class PlannerListCursorError extends Error {
  constructor() {
    super("The task cursor is invalid for this planner range.");
    this.name = "PlannerListCursorError";
  }
}

export function encodePlannerListCursor(cursor: PlannerListCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodePlannerListCursor(
  value: string | undefined,
  expected: Pick<PlannerListCursor, "startDate" | "days">
): Pick<PlannerListCursor, "offset" | "taskId" | "version"> | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8")
    ) as Partial<PlannerListCursor>;
    const hasTaskId = parsed.taskId !== undefined;
    const hasVersion = parsed.version !== undefined;
    if (
      parsed.startDate !== expected.startDate ||
      parsed.days !== expected.days ||
      !Number.isSafeInteger(parsed.offset) ||
      (parsed.offset ?? -1) < 0 ||
      hasTaskId !== hasVersion ||
      (hasTaskId &&
        (typeof parsed.taskId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            parsed.taskId
          ) ||
          !Number.isSafeInteger(parsed.version) ||
          (parsed.version ?? -1) < 0))
    ) {
      throw new PlannerListCursorError();
    }
    return {
      offset: parsed.offset!,
      ...(hasTaskId ? { taskId: parsed.taskId!, version: parsed.version! } : {})
    };
  } catch (error) {
    if (error instanceof PlannerListCursorError) throw error;
    throw new PlannerListCursorError();
  }
}
