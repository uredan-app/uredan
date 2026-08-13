import { readTaskSystemJson } from "@/lib/task-system-request";

export function readPlannerJson<T>(response: Response): Promise<T> {
  return readTaskSystemJson<T>(response, "The request could not be completed.");
}

export function readTaskLibraryJson<T>(response: Response): Promise<T> {
  return readTaskSystemJson<T>(response, "The task request could not be completed.");
}

export function readTaskPropertyJson<T>(response: Response): Promise<T> {
  return readTaskSystemJson<T>(response, "The task property request could not be completed.");
}
