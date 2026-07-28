const ACTIVATING_RETURN_PATHS = new Set(["/planner", "/settings"]);

export function safeSignInReturnTo(value: string | string[] | undefined): string {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!candidate?.startsWith("/") || candidate.startsWith("//")) return "/planner";

  const pathname = candidate.split(/[?#]/, 1)[0];
  return pathname && ACTIVATING_RETURN_PATHS.has(pathname) ? candidate : "/planner";
}
