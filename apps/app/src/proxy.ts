import { getNeonAuth } from "@uredan/auth/server";
import { type NextRequest, NextResponse } from "next/server";

import { isMockAuthMode } from "@/lib/runtime";
import { migratePreferenceCookies } from "@/lib/preference-cookies";

export default async function proxy(request: NextRequest): Promise<Response> {
  if (isMockAuthMode()) return migratePreferenceCookies(request, NextResponse.next());

  const redirectResponse = await getNeonAuth().middleware({ loginUrl: "/sign-in" })(request);
  return migratePreferenceCookies(request, redirectResponse ?? NextResponse.next());
}

export const config = {
  matcher: ["/planner/:path*", "/settings/:path*"]
};
