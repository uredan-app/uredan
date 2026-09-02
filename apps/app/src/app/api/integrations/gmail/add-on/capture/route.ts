import { createGmailIntegrationConnectionRepository } from "@uredan/db";

import {
  createGmailCaptureApplicationPort,
  createGmailCaptureConnectionResolver
} from "@/lib/gmail-capture-application-server";
import { createGmailCaptureService, GmailCaptureServiceError } from "@/lib/gmail-capture-service";
import { gmailCaptureRouteError, handleGmailCaptureRequest } from "@/lib/gmail-capture-route";
import { createGmailAppsScriptIdentityTokenAuthority } from "@/lib/gmail-apps-script-token";
import { createGmailIntegrationService } from "@/lib/gmail-integration-service";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { RateLimitExceededError } from "@/lib/rate-limit";
import {
  annotateRouteTelemetry,
  annotateRouteTelemetryOwner,
  withRouteTelemetry
} from "@/lib/route-telemetry";

/** Concrete provider composition for the accepted Apps Script capture ingress. */
export function createGmailCaptureRouteService(request: Request) {
  const connections = createGmailIntegrationConnectionRepository();
  const connectionResolver = createGmailCaptureConnectionResolver(connections);
  const captureApplication = createGmailCaptureApplicationPort();
  const gmail = createGmailIntegrationService();
  return createGmailCaptureService({
    tokenAuthority: createGmailAppsScriptIdentityTokenAuthority(),
    connections: {
      async resolveConnectedSubject(input) {
        const connection = await connectionResolver.resolveConnectedSubject(input);
        if (connection) {
          annotateRouteTelemetryOwner(connection.ownerId);
          annotateRouteTelemetry({ provider: "gmail" });
        }
        return connection;
      }
    },
    application: {
      async captureCurrentMessage(input) {
        await gmail.assertOwnerDeletionInactive(input.ownerId);
        return captureApplication.captureCurrentMessage(input);
      }
    },
    async enforceOwnerRateLimit(ownerId) {
      try {
        await enforceRateLimit({
          request,
          policy: rateLimitPolicies.gmailMutation,
          ownerId
        });
      } catch (error) {
        if (error instanceof RateLimitExceededError) {
          throw new GmailCaptureServiceError("rate_limited", error.retryAfterSeconds);
        }
        throw error;
      }
    }
  });
}

async function handlePost(request: Request): Promise<Response> {
  try {
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.gmailProviderIngress
    });
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return gmailCaptureRouteError(
        new GmailCaptureServiceError("rate_limited", error.retryAfterSeconds)
      );
    }
    return gmailCaptureRouteError(error);
  }
  return handleGmailCaptureRequest(request, createGmailCaptureRouteService(request));
}

export const POST = withRouteTelemetry(
  { route: "/api/integrations/gmail/add-on/capture", noStore: true },
  handlePost
);
