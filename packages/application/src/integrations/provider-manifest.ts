import { z } from "zod";

export const integrationDirections = [
  "observe",
  "capture_link",
  "prepare_externally",
  "publish_after_review",
  "keep_selected_fields_in_sync"
] as const;

export const integrationDirectionSchema = z.enum(integrationDirections);

const integrationIdentifierSchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/)
  .max(100);
const boundedTextSchema = z.string().trim().min(1).max(500);
const fieldNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_]*)*$/)
  .max(120);
const scopeSchema = z.string().trim().min(1).max(160);
const environmentGateSchema = z.string().regex(/^[A-Z][A-Z0-9_]{2,99}$/);
const pathPatternSchema = z
  .string()
  .trim()
  .min(3)
  .max(500)
  .refine((value) => value.startsWith("^") && value.endsWith("$"), {
    message: "Durable URL path patterns must be anchored."
  })
  .refine((value) => {
    try {
      new RegExp(value);
      return true;
    } catch {
      return false;
    }
  }, "Durable URL path patterns must be valid regular expressions.");

function uniqueValues(values: readonly string[], context: z.RefinementCtx, message: string) {
  if (new Set(values).size !== values.length) {
    context.addIssue({ code: "custom", message });
  }
}

const scopeListSchema = z
  .array(scopeSchema)
  .max(50)
  .superRefine((values, context) => uniqueValues(values, context, "Scopes must be unique."));

const unsupportedDirectionSchema = z.object({ support: z.literal("unsupported") }).strict();

const supportedDirectionSchema = z
  .object({
    support: z.literal("supported"),
    minimumScopes: scopeListSchema,
    escalatedScopes: scopeListSchema,
    providerAccess: z.enum(["read_only", "provider_write"]),
    activation: z.literal("explicit"),
    confirmation: z.enum(["not_required", "explicit_action", "preview_and_confirm"]),
    disableBehavior: z.literal("stop_future_work")
  })
  .strict()
  .superRefine(({ minimumScopes, escalatedScopes }, context) => {
    const minimum = new Set(minimumScopes);
    if (escalatedScopes.some((scope) => minimum.has(scope))) {
      context.addIssue({
        code: "custom",
        message: "Escalated scopes must not repeat minimum scopes.",
        path: ["escalatedScopes"]
      });
    }
  });

export const integrationDirectionSupportSchema = z.discriminatedUnion("support", [
  unsupportedDirectionSchema,
  supportedDirectionSchema
]);

const capabilityDirectionsSchema = z
  .object({
    observe: integrationDirectionSupportSchema,
    capture_link: integrationDirectionSupportSchema,
    prepare_externally: integrationDirectionSupportSchema,
    publish_after_review: integrationDirectionSupportSchema,
    keep_selected_fields_in_sync: integrationDirectionSupportSchema
  })
  .strict()
  .superRefine((directions, context) => {
    for (const direction of ["observe", "capture_link"] as const) {
      const support = directions[direction];
      if (support.support === "supported" && support.escalatedScopes.length > 0) {
        context.addIssue({
          code: "custom",
          message: "Observe and capture directions cannot request escalated permissions.",
          path: [direction, "escalatedScopes"]
        });
      }
      if (support.support === "supported" && support.providerAccess !== "read_only") {
        context.addIssue({
          code: "custom",
          message: "Observe and capture directions require read-only provider access.",
          path: [direction, "providerAccess"]
        });
      }
    }
    if (
      directions.capture_link.support === "supported" &&
      directions.capture_link.confirmation === "not_required"
    ) {
      context.addIssue({
        code: "custom",
        message: "Capture and link requires an explicit owner action.",
        path: ["capture_link", "confirmation"]
      });
    }
    for (const direction of [
      "prepare_externally",
      "publish_after_review",
      "keep_selected_fields_in_sync"
    ] as const) {
      const support = directions[direction];
      if (support.support === "supported" && support.confirmation !== "preview_and_confirm") {
        context.addIssue({
          code: "custom",
          message: "Outbound integration directions require preview and confirmation.",
          path: [direction, "confirmation"]
        });
      }
      if (
        direction !== "prepare_externally" &&
        support.support === "supported" &&
        support.providerAccess !== "provider_write"
      ) {
        context.addIssue({
          code: "custom",
          message: "Publishing and synchronization require provider-write access.",
          path: [direction, "providerAccess"]
        });
      }
    }
  });

const capabilityFieldSchema = z
  .object({
    field: fieldNameSchema,
    authority: z.enum(["provider", "uredan"]),
    directions: z
      .array(integrationDirectionSchema)
      .min(1)
      .max(integrationDirections.length)
      .superRefine((values, context) =>
        uniqueValues(values, context, "Field directions must be unique.")
      )
  })
  .strict();

const integrationCapabilitySchema = z
  .object({
    id: integrationIdentifierSchema,
    resourceTypes: z
      .array(integrationIdentifierSchema)
      .min(1)
      .max(25)
      .superRefine((values, context) =>
        uniqueValues(values, context, "Capability resource types must be unique.")
      ),
    directions: capabilityDirectionsSchema,
    fields: z.array(capabilityFieldSchema).min(1).max(100)
  })
  .strict()
  .superRefine(({ directions, fields }, context) => {
    uniqueValues(
      fields.map(({ field }) => field),
      context,
      "Capability fields must be unique."
    );
    for (const [fieldIndex, field] of fields.entries()) {
      for (const direction of field.directions) {
        if (directions[direction].support === "unsupported") {
          context.addIssue({
            code: "custom",
            message: "A field cannot reference an unsupported direction.",
            path: ["fields", fieldIndex, "directions"]
          });
        }
      }
    }
  });

const providerExceptionSchema = z
  .object({
    cardinality: z.literal("provider_exception"),
    adr: z.string().regex(/^docs\/adr\/\d{4}[-a-z0-9]*\.md(?:#[-a-z0-9]+)?$/),
    reason: boundedTextSchema
  })
  .strict();

const httpsOriginSchema = z.url().refine((value) => {
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    url.origin === value &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  );
}, "Expected a credential-free HTTPS origin.");

const durableUrlSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("canonical_https"),
      allowedOrigins: z
        .array(httpsOriginSchema)
        .min(1)
        .max(20)
        .superRefine((values, context) =>
          uniqueValues(values, context, "Durable URL origins must be unique.")
        ),
      maximumLength: z.number().int().min(1).max(8_192),
      pathRules: z
        .array(
          z
            .object({
              resourceType: integrationIdentifierSchema,
              pattern: pathPatternSchema
            })
            .strict()
        )
        .min(1)
        .max(100)
        .superRefine((rules, context) =>
          uniqueValues(
            rules.map(({ resourceType, pattern }) => `${resourceType}\u0000${pattern}`),
            context,
            "Durable URL path rules must be unique."
          )
        ),
      query: z.enum(["forbidden", "allowlisted", "provider_generated"]),
      allowedQueryKeys: z
        .array(integrationIdentifierSchema)
        .max(20)
        .superRefine((values, context) =>
          uniqueValues(values, context, "Durable URL query keys must be unique.")
        )
    })
    .strict()
    .superRefine(({ query, allowedQueryKeys }, context) => {
      if (query === "forbidden" && allowedQueryKeys.length > 0) {
        context.addIssue({
          code: "custom",
          message: "Forbidden URL queries cannot declare allowed keys.",
          path: ["allowedQueryKeys"]
        });
      }
      if (query === "allowlisted" && allowedQueryKeys.length === 0) {
        context.addIssue({
          code: "custom",
          message: "Allowlisted URL queries require at least one allowed key.",
          path: ["allowedQueryKeys"]
        });
      }
      if (query === "provider_generated" && allowedQueryKeys.length > 0) {
        context.addIssue({
          code: "custom",
          message: "Provider-generated URL queries cannot declare a local allowlist.",
          path: ["allowedQueryKeys"]
        });
      }
    }),
  z.object({ kind: z.literal("unavailable"), reason: boundedTextSchema }).strict()
]);

const sourceObservationSchema = z.discriminatedUnion("support", [
  z.object({ support: z.literal("unsupported") }).strict(),
  z
    .object({
      support: z.literal("supported"),
      direction: z.literal("observe"),
      authority: z.literal("provider_refetch")
    })
    .strict()
]);

const sourceCommandSchema = z.discriminatedUnion("support", [
  z.object({ support: z.literal("unsupported") }).strict(),
  z
    .object({
      support: z.literal("supported"),
      direction: z.enum([
        "prepare_externally",
        "publish_after_review",
        "keep_selected_fields_in_sync"
      ]),
      confirmation: z.literal("preview_and_confirm"),
      idempotency: z.literal("required"),
      conflictBehavior: z.literal("stop_and_review")
    })
    .strict()
]);

const sourceOperationSchema = z
  .object({
    observation: sourceObservationSchema,
    command: sourceCommandSchema
  })
  .strict();

const deliveryMechanismSchema = z.enum(["webhook", "polling", "manual_refresh"]);

export const integrationProviderManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    provider: integrationIdentifierSchema,
    manifestVersion: z.number().int().positive(),
    displayName: z.string().trim().min(1).max(100),
    surfaces: z
      .array(
        z.enum([
          "calendar",
          "work",
          "mail",
          "knowledge",
          "ai_assistant",
          "messaging",
          "social",
          "payments"
        ])
      )
      .min(1)
      .max(8)
      .superRefine((values, context) =>
        uniqueValues(values, context, "Provider surfaces must be unique.")
      ),
    gates: z
      .object({
        platform: environmentGateSchema,
        provider: environmentGateSchema,
        disableSemantics: z.literal("stop_future_work_preserve_local_tasks")
      })
      .strict()
      .refine(({ platform, provider }) => platform !== provider, {
        message: "Platform and provider gates must be independent."
      }),
    accountIdentity: z
      .object({
        issuerBasis: boundedTextSchema,
        tenantBasis: boundedTextSchema.nullable(),
        immutableSubjectBasis: boundedTextSchema,
        emailIsIdentity: z.literal(false),
        displayNameIsIdentity: z.literal(false)
      })
      .strict(),
    connections: z.discriminatedUnion("cardinality", [
      z.object({ cardinality: z.literal("zero_to_many") }).strict(),
      providerExceptionSchema
    ]),
    resourceIdentity: z
      .object({
        providerInstanceBasis: boundedTextSchema,
        immutableResourceIdBasis: boundedTextSchema,
        connectionIndependent: z.literal(true),
        contentIsIdentity: z.literal(false)
      })
      .strict(),
    durableUrl: durableUrlSchema,
    selectableResources: z
      .array(
        z
          .object({
            type: integrationIdentifierSchema,
            cardinality: z.enum(["one", "many"]),
            lifecycleScope: z.literal("connection")
          })
          .strict()
      )
      .max(25),
    displayLabels: z
      .object({
        account: z
          .object({
            maximumLength: z.number().int().min(1).max(1_000),
            fallback: z.string().trim().min(1).max(100),
            untrustedPlainText: z.literal(true)
          })
          .strict(),
        resource: z
          .object({
            maximumLength: z.number().int().min(1).max(1_000),
            fallback: z.string().trim().min(1).max(100),
            untrustedPlainText: z.literal(true)
          })
          .strict()
      })
      .strict(),
    limits: z
      .object({
        connectionsPerOwner: z.number().int().positive().max(1_000).nullable(),
        selectableResourcesPerConnection: z.number().int().positive().max(100_000).nullable(),
        itemsPerSynchronization: z.number().int().positive().max(1_000_000).nullable()
      })
      .strict(),
    recovery: z
      .object({
        cursorExpiry: z.enum(["full_refetch", "restart_pagination", "not_applicable"]),
        watchExpiry: z.enum(["renew_and_reconcile", "not_applicable"]),
        maximumBackoffSeconds: z.number().int().positive().max(604_800),
        circuitBreakAfterFailures: z.number().int().positive().max(100),
        degradedModes: z
          .array(
            z.enum(["last_confirmed_read_only", "manual_refresh", "reconnect", "polling_fallback"])
          )
          .min(1)
          .max(4)
          .superRefine((values, context) =>
            uniqueValues(values, context, "Degraded modes must be unique.")
          )
      })
      .strict(),
    capabilities: z.array(integrationCapabilitySchema).min(1).max(100),
    delivery: z
      .object({
        inbound: z
          .object({
            mechanisms: z
              .array(deliveryMechanismSchema)
              .min(1)
              .max(3)
              .superRefine((values, context) =>
                uniqueValues(values, context, "Delivery mechanisms must be unique.")
              ),
            webhookVerification: z.enum(["signed", "channel_token", "not_applicable"]),
            deliveryIdentity: z.enum([
              "provider_delivery_id",
              "derived_hint_identity",
              "not_applicable"
            ]),
            cursor: z.enum(["opaque", "provider", "not_applicable"]),
            eventsAreHints: z.literal(true),
            authoritativeRefetch: z.literal(true),
            replaySafe: z.literal(true),
            outOfOrderSafe: z.literal(true),
            rateLimitBehavior: z.literal("provider_backoff"),
            retryBehavior: z.literal("bounded_backoff")
          })
          .strict()
          .superRefine(({ mechanisms, webhookVerification, deliveryIdentity }, context) => {
            const webhooks = mechanisms.includes("webhook");
            if (
              webhooks !== (webhookVerification !== "not_applicable") ||
              webhooks !== (deliveryIdentity !== "not_applicable")
            ) {
              context.addIssue({
                code: "custom",
                message:
                  "Webhook providers require explicit verification and deduplication; other providers do not."
              });
            }
          }),
        outbound: z
          .object({
            idempotency: z.enum(["required", "not_applicable"]),
            conflictBehavior: z.enum(["stop_and_review", "not_applicable"]),
            defaultEnabled: z.literal(false)
          })
          .strict()
      })
      .strict(),
    lifecycle: z
      .object({
        create: sourceOperationSchema,
        update: sourceOperationSchema,
        completeClose: sourceOperationSchema,
        reopen: sourceOperationSchema,
        transfer: sourceOperationSchema,
        delete: sourceOperationSchema,
        archive: sourceOperationSchema,
        disconnect: z
          .object({
            localCleanup: z.literal("always"),
            remoteRevocation: z.literal("best_effort"),
            mutatesSourceItems: z.literal(false),
            preservesLocalTasks: z.literal(true)
          })
          .strict()
      })
      .strict(),
    health: z
      .object({
        scope: z.literal("connection_and_resource"),
        connectionIsolation: z.literal(true),
        localTaskAvailability: z.literal("preserved"),
        coreStates: z
          .array(z.enum(["healthy", "degraded", "reauthorization_required", "revoked"]))
          .min(4)
          .max(4)
          .superRefine((values, context) => {
            uniqueValues(values, context, "Core health states must be unique.");
            if (values.length === 4 && new Set(values).size === 4) return;
            context.addIssue({ code: "custom", message: "Every core health state is required." });
          }),
        granularStates: z
          .array(
            z.enum([
              "connecting",
              "syncing",
              "stale",
              "paused",
              "needs_attention",
              "permission_required",
              "disconnected"
            ])
          )
          .min(1)
          .max(7)
          .superRefine((values, context) =>
            uniqueValues(values, context, "Granular health states must be unique.")
          )
      })
      .strict(),
    privacy: z
      .object({
        rawPayloadRetention: z.literal("none"),
        tokenLogging: z.literal(false),
        taskContentLogging: z.literal(false),
        providerContentLogging: z.literal(false),
        observability: z
          .array(z.enum(["state", "counts", "latency", "failure_code"]))
          .min(1)
          .max(4)
          .superRefine((values, context) =>
            uniqueValues(values, context, "Observability signals must be unique.")
          ),
        unlinkedProjectionRetentionDays: z.number().int().positive().max(365).nullable(),
        deliveryReceiptRetentionDays: z.number().int().positive().max(365).nullable()
      })
      .strict()
  })
  .strict()
  .superRefine(
    ({ capabilities, selectableResources, durableUrl, delivery, lifecycle }, context) => {
      uniqueValues(
        capabilities.map(({ id }) => id),
        context,
        "Provider capability IDs must be unique."
      );
      uniqueValues(
        selectableResources.map(({ type }) => type),
        context,
        "Selectable resource types must be unique."
      );

      const linkedResourceTypes = new Set(
        capabilities.flatMap(({ directions, resourceTypes }) =>
          directions.capture_link.support === "supported" ? resourceTypes : []
        )
      );
      if (durableUrl.kind === "canonical_https") {
        const ruledResourceTypes = new Set(
          durableUrl.pathRules.map(({ resourceType }) => resourceType)
        );
        for (const resourceType of ruledResourceTypes) {
          if (!linkedResourceTypes.has(resourceType)) {
            context.addIssue({
              code: "custom",
              message: "A durable URL path rule must reference a linked resource type.",
              path: ["durableUrl", "pathRules"]
            });
          }
        }
        for (const resourceType of linkedResourceTypes) {
          if (!ruledResourceTypes.has(resourceType)) {
            context.addIssue({
              code: "custom",
              message: "Every linked resource type requires a durable URL path rule.",
              path: ["durableUrl", "pathRules"]
            });
          }
        }
      }

      const observes = capabilities.some(
        ({ directions }) => directions.observe.support === "supported"
      );
      const supportedOutboundDirections = new Set(
        capabilities.flatMap(({ directions }) =>
          (
            ["prepare_externally", "publish_after_review", "keep_selected_fields_in_sync"] as const
          ).filter((direction) => directions[direction].support === "supported")
        )
      );
      for (const [operation, support] of Object.entries(lifecycle)) {
        if (!("observation" in support)) continue;
        if (support.observation.support === "supported" && !observes) {
          context.addIssue({
            code: "custom",
            message: "An observed lifecycle operation requires a supported observe direction.",
            path: ["lifecycle", operation, "observation"]
          });
        }
        if (
          support.command.support === "supported" &&
          !supportedOutboundDirections.has(support.command.direction)
        ) {
          context.addIssue({
            code: "custom",
            message: "A commanded lifecycle operation requires a supported outbound direction.",
            path: ["lifecycle", operation, "command"]
          });
        }
      }
      const hasOutbound = supportedOutboundDirections.size > 0;
      if (
        hasOutbound !== (delivery.outbound.idempotency === "required") ||
        hasOutbound !== (delivery.outbound.conflictBehavior === "stop_and_review")
      ) {
        context.addIssue({
          code: "custom",
          message: "Outbound support requires idempotency and stop-and-review conflicts.",
          path: ["delivery", "outbound"]
        });
      }
    }
  );

export const integrationProviderCapabilitySelectionSchema = z
  .object({
    capabilityId: integrationIdentifierSchema,
    resourceType: integrationIdentifierSchema,
    direction: integrationDirectionSchema,
    selectedFields: z.array(fieldNameSchema).max(100).optional().default([])
  })
  .strict()
  .superRefine(({ direction, selectedFields }, context) => {
    uniqueValues(selectedFields, context, "Selected fields must be unique.");
    if (direction === "keep_selected_fields_in_sync" && selectedFields.length === 0) {
      context.addIssue({
        code: "custom",
        message: "Selected-field synchronization requires at least one field.",
        path: ["selectedFields"]
      });
    }
    if (direction !== "keep_selected_fields_in_sync" && selectedFields.length > 0) {
      context.addIssue({
        code: "custom",
        message: "Only selected-field synchronization accepts selected fields.",
        path: ["selectedFields"]
      });
    }
  });

export const integrationProviderPolicySchema = z
  .object({
    provider: integrationIdentifierSchema,
    manifestVersion: z.number().int().positive(),
    grantedScopes: scopeListSchema,
    enabledCapabilities: z.array(integrationProviderCapabilitySelectionSchema).max(100)
  })
  .strict()
  .superRefine(({ enabledCapabilities }, context) =>
    uniqueValues(
      enabledCapabilities.map(
        ({ capabilityId, resourceType, direction }) =>
          `${capabilityId}\u0000${resourceType}\u0000${direction}`
      ),
      context,
      "Enabled provider capability directions must be unique."
    )
  );

const integrationProviderUrlInputSchema = z
  .object({
    resourceType: integrationIdentifierSchema,
    url: z.url().max(8_192)
  })
  .strict();

export type IntegrationDirection = z.output<typeof integrationDirectionSchema>;
export type IntegrationProviderManifest = z.output<typeof integrationProviderManifestSchema>;
export type IntegrationProviderCapabilitySelection = z.output<
  typeof integrationProviderCapabilitySelectionSchema
>;
export type IntegrationProviderPolicy = z.output<typeof integrationProviderPolicySchema>;
export type ReadonlyIntegrationProviderManifest = DeepReadonly<IntegrationProviderManifest>;

type DeepReadonly<Value> = Value extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : Value extends object
    ? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
    : Value;

function deepFreeze<Value>(value: Value): DeepReadonly<Value> {
  if (value !== null && typeof value === "object") {
    for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value as DeepReadonly<Value>;
}

export class IntegrationProviderPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntegrationProviderPolicyError";
  }
}

export class IntegrationProviderUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntegrationProviderUrlError";
  }
}

export function parseIntegrationProviderManifest(
  input: unknown
): ReadonlyIntegrationProviderManifest {
  return deepFreeze(integrationProviderManifestSchema.parse(input));
}

export function assertIntegrationProviderUrl(
  manifestInput: ReadonlyIntegrationProviderManifest,
  input: unknown
): string {
  const manifest = integrationProviderManifestSchema.parse(manifestInput);
  const candidate = integrationProviderUrlInputSchema.parse(input);
  if (manifest.durableUrl.kind === "unavailable") {
    throw new IntegrationProviderUrlError("This provider does not expose durable source URLs.");
  }
  if (candidate.url.length > manifest.durableUrl.maximumLength) {
    throw new IntegrationProviderUrlError("Provider source URL exceeds the declared limit.");
  }

  const url = new URL(candidate.url);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !manifest.durableUrl.allowedOrigins.includes(url.origin)
  ) {
    throw new IntegrationProviderUrlError("Provider source URL is outside the declared origin.");
  }
  const acceptedPath = manifest.durableUrl.pathRules.some(
    ({ resourceType, pattern }) =>
      resourceType === candidate.resourceType && new RegExp(pattern).test(url.pathname)
  );
  if (!acceptedPath) {
    throw new IntegrationProviderUrlError(
      "Provider source URL does not match the declared resource path."
    );
  }
  if (manifest.durableUrl.query === "forbidden" && url.search) {
    throw new IntegrationProviderUrlError("Provider source URL does not permit a query.");
  }
  if (manifest.durableUrl.query === "allowlisted") {
    const allowed = new Set(manifest.durableUrl.allowedQueryKeys);
    for (const key of url.searchParams.keys()) {
      if (!allowed.has(key)) {
        throw new IntegrationProviderUrlError(
          "Provider source URL contains an undeclared query key."
        );
      }
    }
  }
  return url.toString();
}

export function assertIntegrationProviderPolicy(
  manifestInput: ReadonlyIntegrationProviderManifest,
  policyInput: unknown
): IntegrationProviderPolicy {
  const manifest = integrationProviderManifestSchema.parse(manifestInput);
  const policy = integrationProviderPolicySchema.parse(policyInput);
  if (
    policy.provider !== manifest.provider ||
    policy.manifestVersion !== manifest.manifestVersion
  ) {
    throw new IntegrationProviderPolicyError("Provider policy does not match the exact manifest.");
  }

  const grantedScopes = new Set(policy.grantedScopes);
  const declaredScopes = new Set(
    manifest.capabilities.flatMap(({ directions }) =>
      integrationDirections.flatMap((direction) => {
        const support = directions[direction];
        return support.support === "supported"
          ? [...support.minimumScopes, ...support.escalatedScopes]
          : [];
      })
    )
  );
  for (const scope of grantedScopes) {
    if (!declaredScopes.has(scope)) {
      throw new IntegrationProviderPolicyError(
        "Provider policy contains an undeclared permission."
      );
    }
  }
  for (const enabled of policy.enabledCapabilities) {
    const capability = manifest.capabilities.find(({ id }) => id === enabled.capabilityId);
    if (!capability || !capability.resourceTypes.includes(enabled.resourceType)) {
      throw new IntegrationProviderPolicyError(
        `Provider capability ${enabled.capabilityId} does not support ${enabled.resourceType}.`
      );
    }
    const support = capability.directions[enabled.direction];
    if (support.support === "unsupported") {
      throw new IntegrationProviderPolicyError(
        `Provider capability ${enabled.capabilityId} does not support ${enabled.direction}.`
      );
    }
    for (const scope of [...support.minimumScopes, ...support.escalatedScopes]) {
      if (!grantedScopes.has(scope)) {
        throw new IntegrationProviderPolicyError(
          `Provider capability ${enabled.capabilityId} is missing a declared permission.`
        );
      }
    }
    for (const field of enabled.selectedFields) {
      const policyField = capability.fields.find((candidate) => candidate.field === field);
      if (!policyField?.directions.includes(enabled.direction)) {
        throw new IntegrationProviderPolicyError(
          `Provider capability ${enabled.capabilityId} does not support the selected field.`
        );
      }
    }
  }
  return policy;
}
