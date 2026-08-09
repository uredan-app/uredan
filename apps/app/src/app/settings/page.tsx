import { redirect } from "next/navigation";

import { settingsSectionPath } from "./settings-sections";

type SettingsIndexPageProps = {
  searchParams: Promise<{ resumeMcp?: string | string[] }>;
};

export default async function SettingsIndexPage({ searchParams }: SettingsIndexPageProps) {
  const rawResumeMcp = (await searchParams).resumeMcp;
  const resumeMcp = (Array.isArray(rawResumeMcp) ? rawResumeMcp[0] : rawResumeMcp) === "1";
  redirect(
    resumeMcp ? `${settingsSectionPath("ai-access")}?resumeMcp=1` : settingsSectionPath("profile")
  );
}
