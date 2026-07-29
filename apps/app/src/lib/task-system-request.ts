type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export class TaskSystemRequestError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly payload: Readonly<JsonObject>;
  readonly serverMessage: string | null;
  readonly expectedVersion: number | null;
  readonly currentVersion: number | null;
  readonly currentTask: Readonly<JsonObject> | null;

  constructor(response: Response, payload: unknown, fallback: string) {
    const details = isJsonObject(payload) ? payload : {};
    const serverMessage = optionalString(details.error);
    super(serverMessage ?? fallback);
    this.name = "TaskSystemRequestError";
    this.status = response.status;
    this.code = optionalString(details.code);
    this.payload = details;
    this.serverMessage = serverMessage;
    this.expectedVersion = optionalNumber(details.expectedVersion);
    this.currentVersion = optionalNumber(details.currentVersion);
    this.currentTask = isJsonObject(details.task) ? details.task : null;
  }
}

export async function readTaskSystemJson<T>(
  response: Response,
  fallback = "The task request could not be completed."
): Promise<T> {
  const payload = (await response.json().catch(() => null)) as unknown;
  if (!response.ok || payload === null) {
    throw new TaskSystemRequestError(response, payload, fallback);
  }
  return payload as T;
}

export function isTaskSystemConflict(error: unknown): error is TaskSystemRequestError {
  return error instanceof TaskSystemRequestError && error.status === 409;
}

export function taskSystemConflictMessage(
  error: unknown,
  options: { draftPreserved?: boolean } = {}
): string | null {
  if (!isTaskSystemConflict(error)) return null;
  if (error.code === "recurrence_undo_conflict") {
    return "Undo is no longer available because the generated occurrence changed. The current occurrence was preserved.";
  }
  return options.draftPreserved
    ? "This task changed elsewhere. The latest version is now loaded; your draft is still here. Review it and save again."
    : "This item changed elsewhere. The latest version is being loaded. Review it and try again.";
}

export function taskSystemConflictTask<T extends object>(error: unknown): Readonly<T> | null {
  return isTaskSystemConflict(error) && error.currentTask
    ? (error.currentTask as Readonly<T>)
    : null;
}
