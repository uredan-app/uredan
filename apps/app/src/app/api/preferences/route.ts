import {
  colorModes,
  normalizeAppearancePreferences,
  visualThemes,
  type AppearancePreferences
} from "@nunc/brand";
import { createProfileRepository, ianaTimezoneSchema } from "@nunc/db";
import { z } from "zod";

import { assertSameOrigin, routeError } from "@/lib/http";
import { PlannerAuthenticationError } from "@/lib/planner-server";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const colorModeSchema = z.enum(colorModes);
const visualThemeSchema = z.enum(visualThemes);

const preferencesInputSchema = z
  .object({
    timezone: ianaTimezoneSchema.optional(),
    colorMode: colorModeSchema.optional(),
    visualTheme: visualThemeSchema.optional()
  })
  .strict()
  .refine(
    (input) =>
      input.timezone !== undefined ||
      input.colorMode !== undefined ||
      input.visualTheme !== undefined
  );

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

function cookieValue(request: Request, name: string): string | undefined {
  const encodedValue = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
  if (!encodedValue) return undefined;

  try {
    return decodeURIComponent(encodedValue);
  } catch {
    return undefined;
  }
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

function preferencesResponse(request: Request, preferences: CanonicalPreferences): Response {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const headers = new Headers({ "Cache-Control": "no-store" });
  const cookies = [
    ["nunc_timezone", preferences.timezone],
    ["nunc_color_mode", preferences.colorMode],
    ["nunc_visual_theme", preferences.visualTheme]
  ] as const;

  for (const [name, value] of cookies) {
    headers.append(
      "Set-Cookie",
      `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
    );
  }

  return Response.json(preferences, { headers });
}

function mockPreferences(request: Request): CanonicalPreferences {
  return canonicalPreferences({
    timezone: cookieValue(request, "nunc_timezone"),
    colorMode: cookieValue(request, "nunc_color_mode"),
    visualTheme: cookieValue(request, "nunc_visual_theme")
  });
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const mockMode = isMockAuthMode();
    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();

    const body = await request.json().catch(() => undefined);
    const input = preferencesInputSchema.safeParse(body);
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

    const profile = await createProfileRepository().updatePreferences(session.user.id, input.data);
    return preferencesResponse(request, canonicalPreferences(profile));
  } catch (error) {
    return routeError(error);
  }
}
