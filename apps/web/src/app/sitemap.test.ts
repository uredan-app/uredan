import { afterEach, describe, expect, it } from "vitest";

import { comparisonGroups, competitors } from "@/content/comparisons";

import sitemap from "./sitemap";

const previousWebUrl = process.env.NEXT_PUBLIC_WEB_URL;

afterEach(() => {
  if (previousWebUrl === undefined) {
    delete process.env.NEXT_PUBLIC_WEB_URL;
  } else {
    process.env.NEXT_PUBLIC_WEB_URL = previousWebUrl;
  }
});

describe("website sitemap", () => {
  it("lists every canonical comparison URL exactly once", () => {
    process.env.NEXT_PUBLIC_WEB_URL = "https://uredan.example/";
    const entries = sitemap();
    const urls = entries.map(({ url }) => url);
    const expectedComparisonUrls = [
      "https://uredan.example/compare",
      ...comparisonGroups.map(({ slug }) => `https://uredan.example/compare/${slug}`),
      ...competitors.map(({ slug }) => `https://uredan.example/compare/${slug}`)
    ];

    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toEqual(expect.arrayContaining(expectedComparisonUrls));
    expect(urls.filter((url) => url.includes("/compare"))).toHaveLength(
      expectedComparisonUrls.length
    );

    for (const entry of entries.filter(({ url }) => url.includes("/compare"))) {
      expect(entry.lastModified).toEqual(new Date("2026-08-09T00:00:00.000Z"));
    }

    expect(entries.find(({ url }) => url === "https://uredan.example")).toMatchObject({
      lastModified: new Date("2026-08-09T00:00:00.000Z"),
      priority: 1
    });

    expect(urls.filter((url) => url === "https://uredan.example/ai")).toHaveLength(1);
    expect(entries.find(({ url }) => url.endsWith("/ai"))).toMatchObject({
      lastModified: new Date("2026-09-01T00:00:00.000Z"),
      priority: 0.8
    });

    expect(urls.filter((url) => url === "https://uredan.example/support")).toHaveLength(1);
    expect(entries.find(({ url }) => url.endsWith("/support"))).toMatchObject({
      lastModified: new Date("2026-09-01T00:00:00.000Z"),
      priority: 0.5
    });

    expect(entries.find(({ url }) => url.endsWith("/privacy"))).toMatchObject({
      lastModified: new Date("2026-09-01T00:00:00.000Z")
    });

    for (const path of ["/terms", "/refunds"]) {
      expect(entries.find(({ url }) => url.endsWith(path))).toMatchObject({
        lastModified: new Date("2026-08-25T00:00:00.000Z")
      });
    }
  });
});
