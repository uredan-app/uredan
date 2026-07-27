import { createProfileRepository, ianaTimezoneSchema } from "@nunc/db";
import { z } from "zod";

import { assertSameOrigin, routeError } from "@/lib/http";
import { PlannerAuthenticationError } from "@/lib/planner-server";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const preferencesInputSchema = z
  .object({
    timezone: ianaTimezoneSchema
  })
  .strict();

function invalidTimezoneResponse(): Response {
  return Response.json(
    { error: "Enter a valid IANA timezone, such as Europe/Zagreb." },
    {
      status: 400,
      headers: { "Cache-Control": "no-store" }
    }
  );
}

function mockTimezoneResponse(request: Request, timezone: string): Response {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return Response.json(
    { timezone },
    {
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": `nunc_timezone=${encodeURIComponent(timezone)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
      }
    }
  );
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const mockMode = isMockAuthMode();
    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();

    const body = await request.json().catch(() => undefined);
    const input = preferencesInputSchema.safeParse(body);
    if (!input.success) return invalidTimezoneResponse();

    if (mockMode) {
      return mockTimezoneResponse(request, input.data.timezone);
    }

    const profile = await createProfileRepository().updatePreferences(session.user.id, {
      timezone: input.data.timezone
    });
    return Response.json(
      { timezone: profile.timezone },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return routeError(error);
  }
}
