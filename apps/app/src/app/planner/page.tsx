import { dateOnlySchema } from "@nunc/db";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { PlannerClient } from "@/components/planner-client";
import { loadPlanner, PlannerAuthenticationError } from "@/lib/planner-server";
import { getBillingMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Planner",
  description: "Plan the days ahead and keep everything else in your Braindump."
};

export default async function PlannerPage({
  searchParams
}: {
  searchParams: Promise<{ start?: string | string[] }>;
}) {
  const rawStart = (await searchParams).start;
  const candidate = Array.isArray(rawStart) ? rawStart[0] : rawStart;
  const parsedStart = dateOnlySchema.safeParse(candidate);
  const startDate = parsedStart.success ? parsedStart.data : undefined;

  const payload = await loadPlanner(new Headers(await headers()), startDate).catch((error) => {
    if (error instanceof PlannerAuthenticationError) {
      redirect("/sign-in?returnTo=/planner");
    }
    throw error;
  });

  return (
    <PlannerClient
      initialTasks={payload.tasks}
      initialStartDate={payload.startDate}
      mode={payload.mode}
      billingMode={getBillingMode()}
      entitlement={payload.entitlement}
      user={{
        id: payload.user.id,
        name: payload.user.name,
        email: payload.user.email,
        avatarUrl: payload.user.image,
        timeZone: payload.timezone
      }}
    />
  );
}
