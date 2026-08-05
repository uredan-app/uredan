import type { Metadata } from "next";

import { OfflinePlanner } from "@/components/offline-planner";

export const metadata: Metadata = {
  title: "Offline planner"
};

export default function OfflinePlannerPage() {
  return <OfflinePlanner />;
}
