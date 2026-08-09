import { isSettingsSectionId } from "../settings/settings-sections";

const ACTIVATING_RETURN_PATHS = new Set(["/planner", "/settings"]);

export function safeSignInReturnTo(value: string | string[] | undefined): string {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!candidate?.startsWith("/") || candidate.startsWith("//")) return "/planner";

  const pathname = candidate.split(/[?#]/, 1)[0];
  const settingsSection = pathname?.startsWith("/settings/")
    ? pathname.slice("/settings/".length)
    : null;
  return pathname &&
    (ACTIVATING_RETURN_PATHS.has(pathname) ||
      (settingsSection !== null && isSettingsSectionId(settingsSection)))
    ? candidate
    : "/planner";
}
