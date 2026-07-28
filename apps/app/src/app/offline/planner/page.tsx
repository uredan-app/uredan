import type { Metadata } from "next";

import { OfflinePlanner } from "@/components/offline-planner";

export const metadata: Metadata = {
  title: "Offline planner"
};
export const dynamic = "force-static";

export default function OfflinePlannerPage() {
  return <OfflinePlanner />;
}
