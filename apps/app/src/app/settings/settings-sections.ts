export const settingsSectionIds = [
  "profile",
  "planning",
  "statuses",
  "appearance",
  "notifications",
  "integrations",
  "subscription",
  "ai-access",
  "account"
] as const;

export type SettingsSectionId = (typeof settingsSectionIds)[number];

export const settingsSectionLabels: Record<SettingsSectionId, string> = {
  profile: "Profile",
  planning: "Planning",
  statuses: "Statuses",
  appearance: "Appearance",
  notifications: "Notifications",
  integrations: "Integrations",
  subscription: "Subscription",
  "ai-access": "AI access",
  account: "Account"
};

export function isSettingsSectionId(value: string): value is SettingsSectionId {
  return settingsSectionIds.includes(value as SettingsSectionId);
}

export function settingsSectionPath(section: SettingsSectionId): `/settings/${SettingsSectionId}` {
  return `/settings/${section}`;
}
