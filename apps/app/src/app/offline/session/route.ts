import { withRouteTelemetry } from "@/lib/route-telemetry";
import { getViewerSession } from "@/lib/runtime";

/**
 * Lets a cached Planner or Tasks shell confirm, while the browser is online, that the
 * signed-in account still owns the device-local replica before showing it. The shell
 * served after a navigation timeout otherwise bypasses the server session check
 * that a live page load performs. Returns only the caller's own ID and is never
 * cached; the service worker does not intercept it.
 */
export const GET = withRouteTelemetry(
  { route: "/offline/session", noStore: true, quietSuccess: true },
  async (request: Request) => {
    const session = await getViewerSession(request.headers);
    if (!session) return Response.json({ ownerId: null }, { status: 401 });
    return Response.json({ ownerId: session.user.id });
  }
);
