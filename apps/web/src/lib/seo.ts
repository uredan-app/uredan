import type { Metadata } from "next";

type SeoMetadataInput = {
  title: string;
  description: string;
  pathname: string;
  keywords?: readonly string[];
};

export function buildSeoMetadata({
  title,
  description,
  pathname,
  keywords = []
}: SeoMetadataInput): Metadata {
  const socialTitle = `${title} · Nunc`;

  return {
    title,
    description,
    keywords: [...keywords],
    alternates: {
      canonical: pathname
    },
    openGraph: {
      type: "website",
      locale: "en_US",
      siteName: "Nunc",
      title: socialTitle,
      description,
      url: pathname,
      images: [
        {
          url: "/opengraph-image",
          width: 1200,
          height: 630,
          alt: "Nunc daily planner"
        }
      ]
    },
    twitter: {
      card: "summary_large_image",
      title: socialTitle,
      description,
      images: ["/opengraph-image"]
    }
  };
}

export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}
