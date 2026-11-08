import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";
const isVercelProduction = process.env.VERCEL_ENV === "production";
export const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://uier.io${isProduction ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline' https://uier.io",
  "img-src 'self' data: blob: https://uier.io https://uierimages95586b273e.blob.core.windows.net",
  "font-src 'self' data: https://uier.io",
  "connect-src 'self' https://uier.io wss://uier.io https://uierimages95586b273e.blob.core.windows.net",
  "frame-src https://uier.io",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  ...(isVercelProduction ? ["upgrade-insecure-requests"] : [])
].join("; ");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ["@uredan/brand", "@uredan/ui"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          ...(isVercelProduction
            ? [
                {
                  key: "Strict-Transport-Security",
                  value: "max-age=63072000; includeSubDomains; preload"
                }
              ]
            : [])
        ]
      }
    ];
  }
};

export default nextConfig;
