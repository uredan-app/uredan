import { describe, expect, it, vi } from "vitest";

import {
  accountExportFilenameFromHeader,
  accountExportRateLimitMessage,
  downloadAccountExport
} from "./account-export-client";

describe("account export download", () => {
  it("saves the server document under its dated filename", async () => {
    const save = vi.fn();
    const fetchExport = vi.fn(
      async () =>
        new Response('{"format":"uredan.account-export"}', {
          headers: {
            "content-disposition": 'attachment; filename="uredan-export-2026-11-03.json"'
          }
        })
    );

    await expect(downloadAccountExport({ fetch: fetchExport, save })).resolves.toEqual({
      status: "downloaded",
      filename: "uredan-export-2026-11-03.json"
    });
    expect(fetchExport).toHaveBeenCalledWith(
      "/api/account/export",
      expect.objectContaining({ method: "GET", cache: "no-store", credentials: "same-origin" })
    );
    expect(save).toHaveBeenCalledWith(expect.any(Blob), "uredan-export-2026-11-03.json");
  });

  it("keeps a rate limit inline and never saves an error body", async () => {
    const save = vi.fn();
    const result = await downloadAccountExport({
      fetch: async () =>
        Response.json({ error: "Too many" }, { status: 429, headers: { "retry-after": "1800" } }),
      save
    });

    expect(result).toEqual({
      status: "rate_limited",
      message: "Too many exports were requested. Try again in 30 minutes."
    });
    expect(save).not.toHaveBeenCalled();
  });

  it("reports server and network failures without saving", async () => {
    const save = vi.fn();

    await expect(
      downloadAccountExport({
        fetch: async () => Response.json({ error: "Sign in to continue." }, { status: 401 }),
        save
      })
    ).resolves.toEqual({ status: "failed", message: "Sign in to continue." });
    await expect(
      downloadAccountExport({
        fetch: async () => {
          throw new TypeError("offline");
        },
        save
      })
    ).resolves.toEqual({
      status: "failed",
      message: "The export could not be prepared. Try again."
    });
    expect(save).not.toHaveBeenCalled();
  });

  it("formats retry hints and only accepts the expected filename shape", () => {
    expect(accountExportRateLimitMessage("30")).toBe(
      "Too many exports were requested. Try again in 1 minute."
    );
    expect(accountExportRateLimitMessage(null)).toBe(
      "Too many exports were requested. Try again later."
    );
    expect(accountExportFilenameFromHeader('attachment; filename="../../etc/passwd"')).toBe(
      "uredan-export.json"
    );
  });
});
