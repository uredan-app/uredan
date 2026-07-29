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
      expect(entry.lastModified).toEqual(new Date("2026-07-28T00:00:00.000Z"));
    }
  });
});
