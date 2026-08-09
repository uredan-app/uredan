import type { Metadata } from "next";
import Link from "next/link";

import { ArrowRight, CheckCircle2 } from "lucide-react";

import {
  COMPARISON_REVIEWED_LABEL,
  UREDAN_PRODUCT_UPDATED_AT,
  UREDAN_PRODUCT_UPDATED_LABEL,
  comparisonGroups,
  competitors,
  getCompetitorsForGroup,
  uredanCurrentCapabilities
} from "@/content/comparisons";
import { buildSeoMetadata, serializeJsonLd } from "@/lib/seo";
import { getAppUrl, getSiteUrl } from "@/lib/site-url";

const description =
  "Compare Uredan with 20 daily planners, task managers, calendar schedulers, and workspace tools using balanced, source-checked decision guides.";

export const metadata: Metadata = buildSeoMetadata({
  title: "Daily planner app comparisons",
  description,
  pathname: "/compare",
  keywords: [
    "daily planner comparison",
    "planner app alternatives",
    "task manager comparison",
    "Uredan alternatives"
  ]
});

export default function ComparePage() {
  const appUrl = getAppUrl();
  const siteUrl = getSiteUrl();
  const directCount = competitors.filter(
    ({ relationship }) => relationship === "Direct alternative"
  ).length;
  const indirectCount = competitors.length - directCount;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Uredan daily planner app comparisons",
    description,
    url: `${siteUrl}/compare`,
    dateModified: UREDAN_PRODUCT_UPDATED_AT,
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: competitors.length,
      itemListElement: competitors.map((competitor, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: `Uredan vs ${competitor.name}`,
        url: `${siteUrl}/compare/${competitor.slug}`
      }))
    }
  };

  return (
    <main className="comparison-main" id="main-content">
      <script
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
        type="application/ld+json"
      />

      <section className="comparison-hero">
        <div className="site-shell comparison-hero__inner">
          <p className="section-kicker">Independent planner comparisons</p>
          <h1>Compare Uredan with 20 ways to plan your work.</h1>
          <p className="comparison-hero__lede">
            The useful question is not which app has the longest feature list. It is which planning
            model asks you to maintain the right amount of structure. Start with a type, then open a
            balanced head-to-head guide.
          </p>

          <dl className="comparison-stats" aria-label="Comparison catalog summary">
            <div>
              <dt>Direct</dt>
              <dd>{directCount}</dd>
            </div>
            <div>
              <dt>Adjacent and indirect</dt>
              <dd>{indirectCount}</dd>
            </div>
            <div>
              <dt>Planning types</dt>
              <dd>{comparisonGroups.length}</dd>
            </div>
            <div>
              <dt>Uredan updated</dt>
              <dd>{UREDAN_PRODUCT_UPDATED_LABEL}</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="comparison-method-section section--tinted">
        <div className="site-shell comparison-method">
          <div>
            <p className="section-kicker">How to use these guides</p>
            <h2>Compare the workflow, not the marketing category.</h2>
          </div>
          <ol>
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>Pick the group that matches the way you already think about work.</span>
            </li>
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>Read who each product fits before comparing individual capabilities.</span>
            </li>
            <li>
              <CheckCircle2 aria-hidden="true" size={19} />
              <span>Verify important details at the official source linked on every page.</span>
            </li>
          </ol>
        </div>
      </section>

      <section className="comparison-product-section">
        <div className="site-shell comparison-product-profile">
          <div className="comparison-section-heading">
            <p className="section-kicker">Uredan today</p>
            <h2>Day-first planning, with a complete personal task system behind it.</h2>
            <p>
              Uredan has grown since these guides launched. The Planner remains the center, while
              the task library now carries the organization, recovery, and deeper task details that
              should stay out of the daily canvas.
            </p>
          </div>
          <div className="comparison-product-grid">
            {uredanCurrentCapabilities.map((capability) => (
              <article key={capability.title}>
                <h3>{capability.title}</h3>
                <p>{capability.description}</p>
              </article>
            ))}
          </div>
          <p className="comparison-product-profile__date">
            Uredan product details updated {UREDAN_PRODUCT_UPDATED_LABEL}. Competitor sources last
            reviewed {COMPARISON_REVIEWED_LABEL}.
          </p>
        </div>
      </section>

      <div className="site-shell comparison-catalog">
        {comparisonGroups.map((group) => {
          const groupCompetitors = getCompetitorsForGroup(group.slug);

          return (
            <section
              aria-labelledby={`${group.slug}-heading`}
              className="comparison-group"
              key={group.slug}
            >
              <header className="comparison-group__header">
                <div>
                  <p className="section-kicker">{group.eyebrow}</p>
                  <h2 id={`${group.slug}-heading`}>{group.name}</h2>
                  <p>{group.introduction}</p>
                </div>
                <Link className="text-cta" href={`/compare/${group.slug}`}>
                  Compare all {groupCompetitors.length}
                  <ArrowRight aria-hidden="true" size={16} />
                </Link>
              </header>

              <div className="competitor-card-grid">
                {groupCompetitors.map((competitor) => (
                  <article className="competitor-card" key={competitor.slug}>
                    <p className="comparison-label">{competitor.relationship}</p>
                    <h3>Uredan vs {competitor.name}</h3>
                    <p>{competitor.summary}</p>
                    <dl>
                      <div>
                        <dt>Best for</dt>
                        <dd>{competitor.bestFor}</dd>
                      </div>
                    </dl>
                    <Link className="competitor-card__link" href={`/compare/${competitor.slug}`}>
                      Read the comparison
                      <ArrowRight aria-hidden="true" size={15} />
                    </Link>
                  </article>
                ))}
              </div>
            </section>
          );
        })}
      </div>

      <section className="comparison-disclosure">
        <div className="site-shell comparison-disclosure__inner">
          <div>
            <p className="section-kicker">Methodology</p>
            <h2>Source-checked and deliberately independent.</h2>
          </div>
          <div>
            <p>
              We classify products by the planning job they perform, review their official product
              or help pages, and compare the resulting workflow with Uredan’s current product. We do
              not use affiliate rankings, scraped star ratings, or pretend that more features always
              means a better fit.
            </p>
            <p>
              Product details change. Every guide names its official source and review date so you
              can confirm any decision-critical capability before switching.
            </p>
          </div>
        </div>
      </section>

      <section className="final-cta comparison-final-cta">
        <div className="site-shell final-cta__inner">
          <h2>Prefer the quieter planning model?</h2>
          <p>Start free during alpha with no card and no time limit until subscriptions launch.</p>
          <a className="button button--primary" href={appUrl}>
            Start planning
            <ArrowRight aria-hidden="true" size={17} />
          </a>
        </div>
      </section>
    </main>
  );
}
