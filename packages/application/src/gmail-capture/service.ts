import { permissionDeniedError, readOnlyError, unavailableError } from "../errors";
import {
  gmailAppsScriptCaptureResultSchemaV1,
  parseGmailAppsScriptCaptureRequestV1,
  type GmailAppsScriptCaptureRequestV1,
  type GmailAppsScriptCaptureResultV1
} from "../integrations/gmail/apps-script-capture-v1";
import { assertApplicationPrincipal, type ApplicationPrincipal } from "../principal";
import type { GmailCurrentMessageCaptureApplicationPorts } from "./ports";

export function createGmailCurrentMessageCaptureApplication(
  ports: GmailCurrentMessageCaptureApplicationPorts
) {
  return {
    async capture(
      principal: ApplicationPrincipal,
      input: GmailAppsScriptCaptureRequestV1
    ): Promise<GmailAppsScriptCaptureResultV1> {
      assertApplicationPrincipal(principal);
      if (principal.transport !== "provider" || principal.clientId === null) {
        throw permissionDeniedError();
      }
      principal.requireScope("tasks:write");
      if (!ports.mutations || !ports.entitlements) {
        throw unavailableError("Gmail capture is temporarily unavailable.");
      }
      const now = (ports.clock ?? (() => new Date()))();
      if (Number.isNaN(now.getTime())) {
        throw unavailableError("Gmail capture is temporarily unavailable.");
      }
      if (!(await ports.entitlements.canWrite(principal.subject, now))) {
        throw readOnlyError();
      }
      const request = parseGmailAppsScriptCaptureRequestV1(input);
      return gmailAppsScriptCaptureResultSchemaV1.parse(
        await ports.mutations.commit(principal.subject, {
          connectionId: ports.connectionId,
          request,
          capturedAt: now
        })
      );
    }
  };
}

export type GmailCurrentMessageCaptureApplication = ReturnType<
  typeof createGmailCurrentMessageCaptureApplication
>;
