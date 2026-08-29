import type { MetadataRoute } from "next";

import { UREDAN_PRODUCT_UPDATED_AT, comparisonGroups, competitors } from "@/content/comparisons";
import { getSiteUrl } from "@/lib/site-url";

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getSiteUrl();
  const productLastModified = new Date(`${UREDAN_PRODUCT_UPDATED_AT}T00:00:00.000Z`);
  const comparisonLastModified = new Date(`${UREDAN_PRODUCT_UPDATED_AT}T00:00:00.000Z`);
  const aiLastModified = new Date("2026-08-29T00:00:00.000Z");
  const legalPolicyLastModified = new Date("2026-08-25T00:00:00.000Z");
  const supportLastModified = new Date("2026-08-29T00:00:00.000Z");
  const privacyLastModified = new Date("2026-08-29T00:00:00.000Z");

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
      lastModified: aiLastModified,
      changeFrequency: "monthly",
      priority: 0.8
    },
    ...comparisonGroups.map((group) => ({
      url: `${siteUrl}/compare/${group.slug}`,
      lastModified: comparisonLastModified,
      changeFrequency: "monthly" as const,
      priority: 0.7
    })),
    ...competitors.map((competitor) => ({
      url: `${siteUrl}/compare/${competitor.slug}`,
      lastModified: comparisonLastModified,
      changeFrequency: "monthly" as const,
      priority: 0.6
    })),
    {
      url: `${siteUrl}/terms`,
      lastModified: legalPolicyLastModified,
      changeFrequency: "monthly",
      priority: 0.3
    },
    {
      url: `${siteUrl}/privacy`,
      lastModified: privacyLastModified,
      changeFrequency: "monthly",
      priority: 0.4
    },
    {
      url: `${siteUrl}/support`,
      lastModified: supportLastModified,
      changeFrequency: "monthly",
      priority: 0.5
    },
    {
      url: `${siteUrl}/subscription-cancellation`,
      lastModified: productLastModified,
      changeFrequency: "monthly",
      priority: 0.4
    },
    {
      url: `${siteUrl}/refunds`,
      lastModified: legalPolicyLastModified,
      changeFrequency: "monthly",
      priority: 0.3
    }
  ];
}
