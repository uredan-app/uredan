import { checkDatabaseHealth } from "@uredan/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStoreHeaders = {
  "Cache-Control": "no-store"
};

export async function GET(): Promise<Response> {
  try {
    await checkDatabaseHealth();
    return Response.json({ status: "ok" }, { headers: noStoreHeaders });
  } catch {
    return Response.json(
      { status: "unavailable" },
      {
        headers: noStoreHeaders,
        status: 503
      }
    );
  }
}
