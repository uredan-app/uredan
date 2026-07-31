import { normalizeAppearancePreferences, type AppearancePreferences } from "@uredan/brand";
import {
  ianaTimezoneSchema,
  preferencesUpdateInputSchema,
  type Preferences
} from "@uredan/application";

import { applicationRouteError, getBrowserApplicationRuntime } from "@/lib/application-server";
import { assertSameOrigin, routeError } from "@/lib/http";
import { PlannerAuthenticationError } from "@/lib/planner-server";
import {
  appendPreferenceCookieCleanup,
  readPreferenceCookieHeader
} from "@/lib/preference-cookies";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type CanonicalPreferences = AppearancePreferences & {
  timezone: string;
};

function invalidPreferencesResponse(): Response {
  return Response.json(
    {
      error: "Enter a valid IANA timezone or choose a supported color mode and visual theme."
    },
    {
      status: 400,
      headers: { "Cache-Control": "no-store" }
    }
  );
}

function canonicalPreferences(input: {
  timezone?: unknown;
  colorMode?: unknown;
  visualTheme?: unknown;
}): CanonicalPreferences {
  const timezone = ianaTimezoneSchema.safeParse(input.timezone);

  return {
    timezone: timezone.success ? timezone.data : "UTC",
    ...normalizeAppearancePreferences(input)
  };
}

function preferencesResponse(request: Request, preferences: Preferences): Response {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const headers = new Headers({ "Cache-Control": "no-store" });
  const cookies = [
    ["uredan_timezone", preferences.timezone],
    ["uredan_color_mode", preferences.colorMode],
    ["uredan_visual_theme", preferences.visualTheme]
  ] as const;

  for (const [name, value] of cookies) {
    headers.append(
      "Set-Cookie",
      `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
    );
  }
  appendPreferenceCookieCleanup(headers, request.url);

  return Response.json(preferences, { headers });
}

function mockPreferences(request: Request): CanonicalPreferences {
  const cookieHeader = request.headers.get("cookie");
  return canonicalPreferences({
    timezone: readPreferenceCookieHeader(cookieHeader, "timezone"),
    colorMode: readPreferenceCookieHeader(cookieHeader, "colorMode"),
    visualTheme: readPreferenceCookieHeader(cookieHeader, "visualTheme")
  });
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const mockMode = isMockAuthMode();
    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();

    const body = await request.json().catch(() => undefined);
    const input = preferencesUpdateInputSchema.safeParse(body);
    if (!input.success) return invalidPreferencesResponse();

    if (mockMode) {
      return preferencesResponse(
        request,
        canonicalPreferences({
          ...mockPreferences(request),
          ...input.data
        })
      );
    }

    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.accountPreferenceMutation,
      ownerId: session.user.id
    });
    const runtime = await getBrowserApplicationRuntime(request.headers);
    const result = await runtime.application.updatePreferences(runtime.principal, input.data);
    return preferencesResponse(request, result.preferences);
  } catch (error) {
    return applicationRouteError(error) ?? routeError(error);
  }
}
