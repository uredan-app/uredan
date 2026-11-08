import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";
const isVercelProduction = process.env.VERCEL_ENV === "production";

/**
 * Identifies this build to the service worker. Registering `/sw.js?build=<id>`
 * installs a new worker and offline-shell cache on every deploy, even when the
 * worker script itself is byte-identical. These are platform-provided values,
 * not provisioned Uredan variables; local builds share the stable `local` ID.
 */
export function resolveServiceWorkerBuildId(environment: NodeJS.ProcessEnv): string {
  for (const candidate of [
    environment.VERCEL_DEPLOYMENT_ID,
    environment.VERCEL_GIT_COMMIT_SHA,
    environment.GITHUB_SHA
  ]) {
    const value = candidate?.trim();
    if (value && /^[A-Za-z0-9._-]{1,80}$/.test(value)) return value;
  }
  return "local";
}

export const serviceWorkerBuildId = resolveServiceWorkerBuildId(process.env);
export const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://uier.io${isProduction ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline' https://uier.io",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https://uier.io",
  "connect-src 'self' https://vercel.com https://uier.io wss://uier.io https://uierimages95586b273e.blob.core.windows.net",
  "frame-src https://uier.io",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self' https://accounts.google.com https://github.com",
  ...(isVercelProduction ? ["upgrade-insecure-requests"] : [])
].join("; ");

const nextConfig: NextConfig = {
  // Skew Protection is a Vercel project setting. When it is enabled, Vercel injects
  // NEXT_DEPLOYMENT_ID itself, and a hard-coded `deploymentId` that disagrees with
  // it fails the build. See docs/deployment.md.
  env: {
    uredanServiceWorkerBuildId: serviceWorkerBuildId
  },
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: [
    "@uredan/application",
    "@uredan/auth",
    "@uredan/brand",
    "@uredan/db",
    "@uredan/mcp",
    "@uredan/ui"
  ],
  async redirects() {
    return [
      { source: "/settings/subscription", destination: "/settings/profile", permanent: false }
    ];
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate"
          },
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8"
          },
          {
            key: "Service-Worker-Allowed",
            value: "/"
          },
          {
            key: "X-Uredan-Build",
            value: serviceWorkerBuildId
          }
        ]
      },
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()"
          },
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
