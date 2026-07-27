const LOCAL_APP_URL = "http://localhost:3000";
const LOCAL_SITE_URL = "http://localhost:3001";

function normalizeUrl(value: string | undefined, fallback: string) {
  try {
    const url = new URL(value ?? fallback);
    return url.toString().replace(/\/$/, "");
  } catch {
    return fallback;
  }
}

export function getAppUrl() {
  return normalizeUrl(process.env.NEXT_PUBLIC_APP_URL, LOCAL_APP_URL);
}

export function getSiteUrl() {
  return normalizeUrl(process.env.NEXT_PUBLIC_WEB_URL, LOCAL_SITE_URL);
}
