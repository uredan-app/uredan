import {
  compileGmailDraftCreateRequestV1,
  type ExternalDraftProviderAdapter
} from "@uredan/application";
import { z } from "zod";

import {
  createGmailIntegrationService,
  GmailIntegrationServiceError,
  type GmailIntegrationService
} from "./gmail-integration-service";
import { boundedResponseJson } from "./bounded-response-body";

const RESPONSE_LIMIT_BYTES = 64 * 1024;
const responseSchema = z
  .object({
    id: z.string().trim().min(1).max(512),
    message: z
      .object({
        id: z.string().trim().min(1).max(512).optional(),
        threadId: z.string().trim().min(1).max(512).optional()
      })
      .passthrough()
      .optional()
  })
  .passthrough();

export function createGmailDraftProviderAdapter(
  options: {
    gmail?: GmailIntegrationService;
    fetchProvider?: typeof fetch;
  } = {}
): ExternalDraftProviderAdapter {
  const gmail = options.gmail ?? createGmailIntegrationService();
  const fetchProvider = options.fetchProvider ?? fetch;
  return {
    async createDraft(input) {
      let access;
      try {
        access = await gmail.draftAccess(input.ownerId, input.connectionId);
      } catch (error) {
        // No provider request has started, so this remains safely retryable.
        if (error instanceof GmailIntegrationServiceError && error.code === "permission_required") {
          return { kind: "permission_required" };
        }
        return { kind: "rejected_before_creation" };
      }
      if (access.grantRevision !== input.connectionGrantRevision) {
        return { kind: "rejected_before_creation" };
      }
      const request = compileGmailDraftCreateRequestV1({
        accessToken: access.accessToken,
        reviewedFields: input.fields,
        providerContext: input.providerContext
      });
      let response: Response;
      try {
        response = await fetchProvider(request.url, {
          method: request.method,
          headers: request.headers,
          body: request.body,
          cache: request.cache,
          redirect: request.redirect,
          signal: AbortSignal.timeout(10_000)
        });
      } catch {
        return { kind: "creation_uncertain" };
      }
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          return { kind: "permission_required" };
        }
        // Gmail documents 400 as an unfulfilled client error and 404 as a
        // missing resource. Other statuses do not prove that a POST had no
        // provider-side effect, so the no-redispatch fence remains terminal.
        if (response.status === 400 || response.status === 404) {
          return { kind: "rejected_before_creation" };
        }
        return { kind: "creation_uncertain" };
      }
      try {
        const parsed = responseSchema.parse(
          await boundedResponseJson(response, RESPONSE_LIMIT_BYTES)
        );
        return {
          kind: "provider_acknowledged",
          providerDraftId: parsed.id,
          // No Gmail draft URL is guessed. A provider action can be added only
          // after the same account-aware live conformance required by ADR 0048.
          externalUrl: null
        };
      } catch {
        return { kind: "creation_uncertain" };
      }
    }
  };
}
