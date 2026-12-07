import { createHmac } from "node:crypto";

import { createWorkSourceRepository } from "@uredan/db";
import { after } from "next/server";
import { z } from "zod";

import { signalDueWork } from "@/lib/due-work-wakeup";
import { verifyGithubWebhookSignature } from "@/lib/github-work-source-provider";
import {
  createGithubWorkSourceService,
  githubInstallationIdentityHashes
} from "@/lib/github-work-source-service";
import { noStoreGithubResponse } from "@/lib/github-integration-route";
import { withRouteTelemetry } from "@/lib/route-telemetry";
import { resolveWorkSourceConfig } from "@/lib/work-source-config";
import { workSourceIdentityHashes } from "@/lib/work-source-secret-envelope";

export const maxDuration = 60;

const supportedActions: Readonly<Record<string, ReadonlySet<string>>> = {
  issues: new Set([
    "assigned",
    "closed",
    "deleted",
    "edited",
    "opened",
    "reopened",
    "transferred",
    "unassigned"
  ]),
  pull_request: new Set([
    "assigned",
    "closed",
    "converted_to_draft",
    "edited",
    "opened",
    "ready_for_review",
    "reopened",
    "review_request_removed",
    "review_requested",
    "unassigned"
  ]),
  installation: new Set(["created", "deleted", "new_permissions_accepted", "suspend", "unsuspend"]),
  installation_repositories: new Set(["added", "removed"]),
  github_app_authorization: new Set(["revoked"]),
  discussion: new Set([
    "answered",
    "closed",
    "created",
    "deleted",
    "edited",
    "reopened",
    "transferred",
    "unanswered"
  ])
};
const deliveryHeader = z.string().regex(/^[0-9a-f-]{36}$/i);
const eventHeader = z.string().regex(/^[a-z_]{1,50}$/);
const webhookPayloadSchema = z
  .object({
    action: z
      .string()
      .regex(/^[a-z_]{1,50}$/)
      .optional(),
    hook: z.object({ app_id: z.number().int().positive() }).passthrough().optional(),
    installation: z
      .object({ id: z.number().int().positive(), app_id: z.number().int().positive().optional() })
      .passthrough()
      .optional(),
    sender: z.object({ id: z.number().int().positive() }).passthrough().optional()
  })
  .passthrough();

async function boundedBody(request: Request): Promise<Buffer> {
  const declared = request.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > 1_048_576)) {
    throw new Error("Invalid webhook size.");
  }
  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length < 2 || bytes.length > 1_048_576) throw new Error("Invalid webhook size.");
  return bytes;
}

async function handleRequest(request: Request): Promise<Response> {
  try {
    const config = resolveWorkSourceConfig();
    if (config.github?.mode !== "live") return new Response(null, { status: 404 });
    const body = await boundedBody(request);
    if (
      !verifyGithubWebhookSignature(
        body,
        request.headers.get("x-hub-signature-256"),
        config.github.webhookSecret
      )
    ) {
      return noStoreGithubResponse(Response.json({ error: "Invalid signature." }, { status: 401 }));
    }
    const delivery = deliveryHeader.parse(request.headers.get("x-github-delivery"));
    const event = eventHeader.parse(request.headers.get("x-github-event"));
    const parsed = webhookPayloadSchema.parse(JSON.parse(body.toString("utf8")));
    const action = parsed.action ?? "none";
    const payloadAppId = parsed.hook?.app_id ?? parsed.installation?.app_id;
    if (payloadAppId && String(payloadAppId) !== config.github.appId) {
      return noStoreGithubResponse(
        Response.json({ error: "Invalid GitHub App." }, { status: 400 })
      );
    }
    const outcome = supportedActions[event]?.has(action) ? "accepted" : "ignored";
    const deliveryHash = createHmac("sha256", config.github.webhookSecret)
      .update("uredan-github-delivery-v1\0")
      .update(delivery)
      .digest("hex");
    const repository = createWorkSourceRepository();
    const urgent =
      event === "installation" ||
      event === "installation_repositories" ||
      event === "github_app_authorization";
    const target =
      outcome !== "accepted"
        ? undefined
        : event === "github_app_authorization"
          ? parsed.sender && {
              kind: "authorization" as const,
              subjectHashes: workSourceIdentityHashes(
                String(parsed.sender.id),
                config.secrets!.identityKeys
              )
            }
          : parsed.installation && {
              kind: "installation" as const,
              installationId: String(parsed.installation.id),
              installationHashes: githubInstallationIdentityHashes(
                String(parsed.installation.id),
                config
              ).map(({ hash }) => hash)
            };
    const intake = await repository
      .recordWebhookDelivery({
        deliveryHash,
        event,
        action,
        outcome,
        target,
        urgent
      })
      .catch(() => null);
    if (!intake) {
      return noStoreGithubResponse(
        Response.json({ error: "GitHub webhook persistence unavailable." }, { status: 503 })
      );
    }
    const { recorded, queued, urgentTargets: targets } = intake;
    if (queued) {
      // Only a new or promoted durable hint advances the wakeup. An urgent
      // refresh can start independently of the Blob write.
      after(() => signalDueWork("sync-github-work-sources", new Date()));
    }
    if (targets.length > 0) {
      after(async () => {
        const service = createGithubWorkSourceService(repository);
        const targetsByOwner = new Map<string, Array<{ ownerId: string; connectionId: string }>>();
        for (const target of targets) {
          const ownerTargets = targetsByOwner.get(target.ownerId) ?? [];
          ownerTargets.push(target);
          targetsByOwner.set(target.ownerId, ownerTargets);
        }
        await Promise.allSettled(
          [...targetsByOwner.values()].map(async (ownerTargets) => {
            for (const target of ownerTargets) {
              try {
                if (!(await repository.claimUrgentWebhookRefreshTarget(target))) continue;
                await service.refresh(target.ownerId, target.connectionId, {
                  background: true,
                  claimed: true
                });
              } catch {
                // Refresh persists its own privacy-safe status and retry state;
                // one connection must not starve the owner's later targets.
              }
            }
          })
        );
      });
    }
    return noStoreGithubResponse(
      new Response(null, { status: outcome === "accepted" && recorded ? 202 : 204 })
    );
  } catch {
    return noStoreGithubResponse(Response.json({ error: "Invalid webhook." }, { status: 400 }));
  }
}

export const POST = withRouteTelemetry(
  { route: "/api/integrations/github/webhook", noStore: true },
  handleRequest
);
