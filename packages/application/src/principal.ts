import { z } from "zod";

import { ApplicationError, permissionDeniedError } from "./errors";
import { applicationScopeSchema, applicationScopes, type ApplicationScope } from "./schemas";

const trustedPrincipalInputSchema = z
  .object({
    subject: z.uuid(),
    transport: z.enum(["browser", "mcp"]),
    clientId: z.string().trim().min(1).max(512).nullable().optional().default(null),
    scopes: z.array(applicationScopeSchema).min(1)
  })
  .strict()
  .superRefine(({ transport, clientId }, context) => {
    if (transport === "mcp" && clientId === null) {
      context.addIssue({
        code: "custom",
        message: "An MCP principal requires a verified OAuth client ID.",
        path: ["clientId"]
      });
    }
    if (transport === "browser" && clientId !== null) {
      context.addIssue({
        code: "custom",
        message: "A browser principal cannot carry an OAuth client ID.",
        path: ["clientId"]
      });
    }
  });

export interface TrustedApplicationPrincipalInput {
  subject: string;
  transport: "browser" | "mcp";
  clientId?: string | null;
  scopes: readonly ApplicationScope[];
}

export const taskScopeSchema = applicationScopeSchema.extract([
  "tasks:read",
  "tasks:write",
  "tasks:delete"
]);

export type TaskScope = z.output<typeof taskScopeSchema>;

/**
 * Runtime-branded authority created only after Neon-session or OAuth/grant
 * validation. Capability input schemas never accept this identity.
 */
export class ApplicationPrincipal {
  readonly #scopeSet: ReadonlySet<ApplicationScope>;

  private constructor(
    readonly subject: string,
    readonly transport: "browser" | "mcp",
    readonly clientId: string | null,
    readonly scopes: readonly ApplicationScope[]
  ) {
    this.#scopeSet = new Set(scopes);
    Object.freeze(this.scopes);
    Object.freeze(this);
  }

  get ownerId(): string {
    return this.subject;
  }

  get source(): "browser" | "mcp" {
    return this.transport;
  }

  static fromTrustedAuth(input: TrustedApplicationPrincipalInput): ApplicationPrincipal {
    const parsed = trustedPrincipalInputSchema.parse(input);
    return new ApplicationPrincipal(parsed.subject, parsed.transport, parsed.clientId, [
      ...new Set(parsed.scopes)
    ]);
  }

  hasScope(scope: ApplicationScope): boolean {
    return this.#scopeSet.has(scope);
  }

  requireScope(scope: ApplicationScope): void {
    if (!this.hasScope(scope)) throw permissionDeniedError();
  }
}

export function createTrustedApplicationPrincipal(
  input: TrustedApplicationPrincipalInput
): ApplicationPrincipal {
  return ApplicationPrincipal.fromTrustedAuth(input);
}

export function createTrustedBrowserPrincipal(subject: string): ApplicationPrincipal {
  return ApplicationPrincipal.fromTrustedAuth({
    subject,
    transport: "browser",
    scopes: applicationScopes
  });
}

/**
 * Compatibility name for the browser task application. The trusted principal
 * still comes only from the server-validated session boundary.
 */
export const createBrowserPrincipal = createTrustedBrowserPrincipal;

export function createMcpPrincipal(
  subject: string,
  scopes: readonly TaskScope[],
  clientId: string
): ApplicationPrincipal {
  return createTrustedApplicationPrincipal({
    subject,
    transport: "mcp",
    clientId,
    scopes
  });
}

export function requireTaskScope(principal: ApplicationPrincipal, scope: TaskScope): void {
  principal.requireScope(scope);
}

export function assertApplicationPrincipal(value: unknown): asserts value is ApplicationPrincipal {
  if (!(value instanceof ApplicationPrincipal)) {
    throw new ApplicationError(
      "AUTHENTICATION_REQUIRED",
      "A trusted authenticated principal is required."
    );
  }
}
