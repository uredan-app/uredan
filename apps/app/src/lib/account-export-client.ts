export type AccountExportDownloadResult =
  | { status: "downloaded"; filename: string }
  | { status: "rate_limited"; message: string }
  | { status: "failed"; message: string };

const FALLBACK_FAILURE = "The export could not be prepared. Try again.";

export function accountExportRateLimitMessage(retryAfter: string | null): string {
  const seconds = Number(retryAfter);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "Too many exports were requested. Try again later.";
  }
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `Too many exports were requested. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

export function accountExportFilenameFromHeader(header: string | null): string {
  const match = header?.match(/filename="(uredan-export-\d{4}-\d{2}-\d{2}\.json)"/);
  return match?.[1] ?? "uredan-export.json";
}

async function failureMessage(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: unknown };
    return typeof payload.error === "string" && payload.error ? payload.error : FALLBACK_FAILURE;
  } catch {
    return FALLBACK_FAILURE;
  }
}

/**
 * Requests the owner's export and saves it through a temporary object URL, so
 * an error or rate limit stays inline instead of downloading an error body.
 */
export async function downloadAccountExport(
  dependencies: {
    fetch?: typeof fetch;
    save?: (blob: Blob, filename: string) => void;
  } = {}
): Promise<AccountExportDownloadResult> {
  const request = dependencies.fetch ?? fetch;
  let response: Response;
  try {
    response = await request("/api/account/export", {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      credentials: "same-origin"
    });
  } catch {
    return { status: "failed", message: FALLBACK_FAILURE };
  }
  if (response.status === 429) {
    return {
      status: "rate_limited",
      message: accountExportRateLimitMessage(response.headers.get("retry-after"))
    };
  }
  if (!response.ok) return { status: "failed", message: await failureMessage(response) };

  const filename = accountExportFilenameFromHeader(response.headers.get("content-disposition"));
  const blob = await response.blob();
  (dependencies.save ?? saveBlob)(blob, filename);
  return { status: "downloaded", filename };
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // Keep the URL alive long enough for every browser to start the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
