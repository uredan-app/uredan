import { getNeonAuth } from "@uredan/auth/server";
import { type NextRequest, NextResponse } from "next/server";

import { isMockAuthMode } from "@/lib/runtime";

export default async function proxy(request: NextRequest): Promise<Response> {
  if (isMockAuthMode()) return NextResponse.next();

  const redirectResponse = await getNeonAuth().middleware({ loginUrl: "/sign-in" })(request);
  return redirectResponse ?? NextResponse.next();
}

export const config = {
  matcher: ["/planner/:path*", "/settings/:path*"]
};
