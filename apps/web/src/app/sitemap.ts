import type { MetadataRoute } from "next";

import { COMPARISON_REVIEWED_AT, comparisonGroups, competitors } from "@/content/comparisons";
import { getSiteUrl } from "@/lib/site-url";

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getSiteUrl();
  const productLastModified = new Date("2026-07-31T00:00:00.000Z");
  const comparisonLastModified = new Date(`${COMPARISON_REVIEWED_AT}T00:00:00.000Z`);

  return [
    {
      url: siteUrl,
      lastModified: productLastModified,
      changeFrequency: "weekly",
      priority: 1
    },
    {
      url: `${siteUrl}/compare`,
      lastModified: comparisonLastModified,
      changeFrequency: "monthly",
      priority: 0.8
    },
    {
      url: `${siteUrl}/ai`,
      lastModified: productLastModified,
      changeFrequency: "monthly",
      priority: 0.8
    },
    ...comparisonGroups.map((group) => ({
      url: `${siteUrl}/compare/${group.slug}`,
      lastModified: new Date(`${group.reviewedAt}T00:00:00.000Z`),
      changeFrequency: "monthly" as const,
      priority: 0.7
    })),
    ...competitors.map((competitor) => ({
      url: `${siteUrl}/compare/${competitor.slug}`,
      lastModified: new Date(`${competitor.reviewedAt}T00:00:00.000Z`),
      changeFrequency: "monthly" as const,
      priority: 0.6
    })),
    {
      url: `${siteUrl}/terms`,
      lastModified: productLastModified,
      changeFrequency: "monthly",
      priority: 0.3
    },
    {
      url: `${siteUrl}/privacy`,
      lastModified: productLastModified,
      changeFrequency: "monthly",
      priority: 0.4
    },
    {
      url: `${siteUrl}/subscription-cancellation`,
      lastModified: productLastModified,
      changeFrequency: "monthly",
      priority: 0.4
    },
    {
      url: `${siteUrl}/refunds`,
      lastModified: productLastModified,
      changeFrequency: "monthly",
      priority: 0.3
    }
  ];
}
