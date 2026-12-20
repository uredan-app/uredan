import { ApplicationError } from "@uredan/application";
import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  TaskConflictError,
  TaskListNotFoundError,
  TaskNotFoundError
} from "@uredan/db";

/**
 * The application error MCP reports for an expected repository error: a missing task, List or
 * other owned item is `NOT_FOUND`, and a stale version or other repository conflict is
 * `CONFLICT`. The repository error stays as the `cause`. Messages are fixed and content-free,
 * because a repository message can name an item. Any other error returns null and is left as
 * it is, so MCP still reports it as `INTERNAL` with its safe message.
 */
export function expectedRepositoryApplicationError(error: unknown): ApplicationError | null {
  if (error instanceof TaskListNotFoundError) {
    return new ApplicationError("NOT_FOUND", "The List was not found.", { cause: error });
  }
  if (error instanceof TaskNotFoundError) {
    return new ApplicationError("NOT_FOUND", "The task was not found.", { cause: error });
  }
  if (error instanceof AdvancedEntityNotFoundError) {
    return new ApplicationError("NOT_FOUND", "The requested item was not found.", {
      cause: error
    });
  }
  if (error instanceof TaskConflictError || error instanceof AdvancedEntityConflictError) {
    return new ApplicationError(
      "CONFLICT",
      "The requested item changed while the request was being applied.",
      { cause: error }
    );
  }
  return null;
}

function rethrowExpected(error: unknown): never {
  throw expectedRepositoryApplicationError(error) ?? error;
}

/**
 * MCP's view of a task application: each method reports expected repository errors as
 * `NOT_FOUND` or `CONFLICT` (see `expectedRepositoryApplicationError`). Some advanced ports pass
 * repository errors through raw, which the browser routes map by class; MCP would otherwise
 * report them as `INTERNAL`. Only the MCP adapter uses this, so browser responses and sync, which
 * read the raw class or the `cause`, are unchanged.
 */
export function withExpectedRepositoryErrors<Application extends object>(
  application: Application
): Application {
  return new Proxy(application, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        let result: unknown;
        try {
          result = value.apply(target, args);
        } catch (error) {
          rethrowExpected(error);
        }
        return result instanceof Promise ? result.catch(rethrowExpected) : result;
      };
    }
  });
}
