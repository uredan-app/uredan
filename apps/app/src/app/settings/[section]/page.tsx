import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import SettingsLoading from "../loading";
import { SettingsRoutePage } from "../settings-page";
import {
  isSettingsSectionId,
  settingsSectionIds,
  settingsSectionLabels
} from "../settings-sections";

type SettingsSectionPageProps = {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ resumeMcp?: string | string[] }>;
};

export function generateStaticParams() {
  return settingsSectionIds.map((section) => ({ section }));
}

export async function generateMetadata({ params }: SettingsSectionPageProps): Promise<Metadata> {
  const { section } = await params;
  if (!isSettingsSectionId(section)) return {};
  return { title: `${settingsSectionLabels[section]} settings` };
}

export default function SettingsSectionPage(props: SettingsSectionPageProps) {
  return (
    <Suspense fallback={<SettingsLoading />}>
      <SettingsSectionPageContent {...props} />
    </Suspense>
  );
}

async function SettingsSectionPageContent({ params, searchParams }: SettingsSectionPageProps) {
  const { section } = await params;
  if (!isSettingsSectionId(section)) notFound();
  return <SettingsRoutePage activeSection={section} searchParams={searchParams} />;
}
