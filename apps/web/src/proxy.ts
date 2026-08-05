import { NextResponse, type NextRequest } from "next/server";

import { comparisonSlugs } from "@/content/comparisons";

const comparisonSlugAllowlist = new Set<string>(comparisonSlugs);

export function proxy(request: NextRequest) {
  const slug = request.nextUrl.pathname.slice("/compare/".length);
  if (comparisonSlugAllowlist.has(slug)) return NextResponse.next();

  return NextResponse.rewrite(new URL("/_not-found", request.url), { status: 404 });
}

export const config = {
  matcher: "/compare/:slug"
};
