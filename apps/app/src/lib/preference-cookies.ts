export const PREFERENCE_COOKIE_NAMES = {
  timezone: { canonical: "uredan_timezone", transitional: "nunc_timezone" },
  colorMode: { canonical: "uredan_color_mode", transitional: "nunc_color_mode" },
  visualTheme: { canonical: "uredan_visual_theme", transitional: "nunc_visual_theme" }
} as const;

export type PreferenceCookieKind = keyof typeof PREFERENCE_COOKIE_NAMES;

type CookieStoreGetter = (name: string) => { value: string } | undefined;

function decodedCookie(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function cookieHeaderValue(cookieHeader: string | null, name: string): string | undefined {
  return cookieHeader
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

function validPreferenceCookie(kind: PreferenceCookieKind, value: string): boolean {
  if (kind === "colorMode") return ["system", "light", "dark"].includes(value);
  if (kind === "visualTheme") {
    return ["neutral", "ocean", "violet", "aurora", "ember", "time"].includes(value);
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

export function readPreferenceCookieHeader(
  cookieHeader: string | null,
  kind: PreferenceCookieKind
): string | undefined {
  const names = PREFERENCE_COOKIE_NAMES[kind];
  return decodedCookie(
    cookieHeaderValue(cookieHeader, names.canonical) ??
      cookieHeaderValue(cookieHeader, names.transitional)
  );
}

export function readPreferenceCookieStore(
  get: CookieStoreGetter,
  kind: PreferenceCookieKind
): string | undefined {
  const names = PREFERENCE_COOKIE_NAMES[kind];
  return decodedCookie(get(names.canonical)?.value ?? get(names.transitional)?.value);
}

function cookieAttributes(requestUrl: string, maxAge: number): string {
  const secure = new URL(requestUrl).protocol === "https:" ? "; Secure" : "";
  return `Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`;
}

export function appendPreferenceCookieCleanup(headers: Headers, requestUrl: string): void {
  for (const { transitional } of Object.values(PREFERENCE_COOKIE_NAMES)) {
    headers.append("Set-Cookie", `${transitional}=; ${cookieAttributes(requestUrl, 0)}`);
  }
}

export function migratePreferenceCookies(request: Request, response: Response): Response {
  const headers = new Headers(response.headers);
  const cookieHeader = request.headers.get("cookie");

  for (const [kind, names] of Object.entries(PREFERENCE_COOKIE_NAMES) as Array<
    [PreferenceCookieKind, (typeof PREFERENCE_COOKIE_NAMES)[PreferenceCookieKind]]
  >) {
    const canonicalValue = cookieHeaderValue(cookieHeader, names.canonical);
    const transitionalValue = cookieHeaderValue(cookieHeader, names.transitional);
    if (transitionalValue === undefined) continue;

    const decoded = decodedCookie(transitionalValue);
    if (canonicalValue === undefined && decoded && validPreferenceCookie(kind, decoded)) {
      headers.append(
        "Set-Cookie",
        `${names.canonical}=${encodeURIComponent(decoded)}; ${cookieAttributes(request.url, 31536000)}`
      );
    }
    headers.append("Set-Cookie", `${names.transitional}=; ${cookieAttributes(request.url, 0)}`);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}
