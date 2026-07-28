"use client";

import { dateInTimeZone } from "@/lib/zoned-date";
import {
  loadLatestPlannerReplicaBootstrap,
  type PlannerReplicaBootstrapSnapshot
} from "@/lib/planner-replica";
import { Logo } from "@nunc/brand";
import { useEffect, useState } from "react";

import { PlannerClient } from "./planner-client";

type OfflinePlannerState =
  | { phase: "loading" }
  | { phase: "unavailable" }
  | { phase: "ready"; snapshot: PlannerReplicaBootstrapSnapshot };

function requestedStartDate(today: string): string {
  const candidate = new URLSearchParams(window.location.search).get("start");
  if (!candidate || !/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return today;
  const parsed = new Date(`${candidate}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate
    ? candidate
    : today;
}

function OfflinePlannerStatus({ title, description }: { title: string; description: string }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-stone-50 pb-[max(2rem,env(safe-area-inset-bottom))] pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pt-[max(2rem,env(safe-area-inset-top))] text-stone-900">
      <section className="w-full max-w-sm rounded-xl border border-stone-200 bg-white p-8">
        <Logo appearance="day" size={40} title="Nunc" variant="mark" />
        <h1 className="mt-6 text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-3 text-sm leading-6 text-stone-500">{description}</p>
        <a
          className="mt-6 inline-flex min-h-11 items-center justify-center rounded-lg bg-stone-900 px-4 py-3 text-sm font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-stone-500 focus-visible:ring-offset-2"
          href="/planner"
        >
          Try again
        </a>
      </section>
    </main>
  );
}

export function OfflinePlanner() {
  const [state, setState] = useState<OfflinePlannerState>({ phase: "loading" });

  useEffect(() => {
    let cancelled = false;
    void loadLatestPlannerReplicaBootstrap()
      .then((snapshot) => {
        if (!cancelled) {
          setState(snapshot ? { phase: "ready", snapshot } : { phase: "unavailable" });
        }
      })
      .catch(() => {
        if (!cancelled) setState({ phase: "unavailable" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.phase === "loading") {
    return (
      <OfflinePlannerStatus
        title="Opening your saved planner…"
        description="Nunc is loading the planner stored on this device."
      />
    );
  }

  if (state.phase === "unavailable") {
    return (
      <OfflinePlannerStatus
        title="Your saved planner isn’t available."
        description="Connect once and open the planner before using Nunc offline on this device."
      />
    );
  }

  const { bootstrap, entitlement, ownerId } = state.snapshot;
  const today = dateInTimeZone(new Date(), bootstrap.user.timeZone);
  const startDate = requestedStartDate(today);
  return (
    <PlannerClient
      key={`${ownerId}:${bootstrap.user.timeZone}:${today}:offline`}
      initialTasks={[]}
      initialStartDate={startDate}
      initialToday={today}
      offlineAccessEndsAt={bootstrap.offlineAccessEndsAt}
      mode={bootstrap.mode}
      offlineEnabled
      offlineRestore
      billingMode={bootstrap.billingMode}
      entitlement={entitlement}
      user={bootstrap.user}
    />
  );
}
