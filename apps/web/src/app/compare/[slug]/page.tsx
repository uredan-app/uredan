import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ArrowRight, Check, ExternalLink } from "lucide-react";

import {
  COMPARISON_REVIEWED_LABEL,
  UREDAN_CURRENT_DESCRIPTION,
  UREDAN_CURRENT_LIMITS,
  UREDAN_CURRENT_SUMMARY,
  UREDAN_PRODUCT_UPDATED_AT,
  UREDAN_PRODUCT_UPDATED_LABEL,
  comparisonGroups,
  comparisonSlugs,
  getComparisonGroup,
  getComparisonRecord,
  getCompetitorFaq,
  getCompetitorsForGroup,
  getRelatedCompetitors,
  type ComparisonGroup,
  type CompetitorComparison
} from "@/content/comparisons";
import { buildSeoMetadata, serializeJsonLd } from "@/lib/seo";
import { getAppUrl, getSiteUrl } from "@/lib/site-url";

type ComparisonPageProps = {
  params: Promise<{ slug: string }>;
};

export function generateStaticParams() {
  return comparisonSlugs.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: ComparisonPageProps): Promise<Metadata> {
  const { slug } = await params;
  const record = getComparisonRecord(slug);

  if (!record) notFound();

  if (record.kind === "group") {
    const count = getCompetitorsForGroup(record.group.slug).length;

    return buildSeoMetadata({
      title: `${record.group.name}: compare ${count} Uredan alternatives`,
      description: record.group.description,
      pathname: `/compare/${record.group.slug}`,
      keywords: [
        record.group.name.toLowerCase(),
        `${record.group.name.toLowerCase()} comparison`,
        "Uredan alternatives"
      ]
    });
  }

  return buildSeoMetadata({
    title: `Uredan vs ${record.competitor.name}: daily planner comparison`,
    description: record.competitor.seoDescription,
    pathname: `/compare/${record.competitor.slug}`,
    keywords: [
      `Uredan vs ${record.competitor.name}`,
      `${record.competitor.name} alternative`,
      `${record.competitor.name} comparison`,
      "daily planner app"
    ]
  });
}

function GroupComparisonPage({ group }: { group: ComparisonGroup }) {
  const appUrl = getAppUrl();
  const siteUrl = getSiteUrl();
  const groupCompetitors = getCompetitorsForGroup(group.slug);
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "Uredan",
            item: siteUrl
          },
          {
            "@type": "ListItem",
            position: 2,
            name: "Comparisons",
            item: `${siteUrl}/compare`
          },
          {
            "@type": "ListItem",
            position: 3,
            name: group.name,
            item: `${siteUrl}/compare/${group.slug}`
          }
        ]
      },
      {
        "@type": "CollectionPage",
        name: `${group.name}: Uredan alternatives`,
        description: group.description,
        url: `${siteUrl}/compare/${group.slug}`,
        dateModified: UREDAN_PRODUCT_UPDATED_AT,
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: groupCompetitors.length,
          itemListElement: groupCompetitors.map((competitor, index) => ({
            "@type": "ListItem",
            position: index + 1,
            name: `Uredan vs ${competitor.name}`,
            url: `${siteUrl}/compare/${competitor.slug}`
          }))
        }
      }
    ]
  };

  return (
    <>
      <script
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
        type="application/ld+json"
      />

      <section className="comparison-detail-hero">
        <div className="site-shell comparison-detail-shell">
          <nav aria-label="Breadcrumb" className="comparison-breadcrumbs">
            <ol>
              <li>
                <Link href="/">Uredan</Link>
              </li>
              <li>
                <Link href="/compare">Comparisons</Link>
              </li>
              <li aria-current="page">{group.name}</li>
            </ol>
          </nav>

          <p className="section-kicker">{group.eyebrow}</p>
          <h1>{group.name} to compare with Uredan.</h1>
          <p className="comparison-detail-hero__lede">{group.introduction}</p>
          <div className="comparison-meta">
            <span>{group.relationship}</span>
            <span>{groupCompetitors.length} products</span>
            <span>Sources reviewed {COMPARISON_REVIEWED_LABEL}</span>
            <span>Uredan updated {UREDAN_PRODUCT_UPDATED_LABEL}</span>
          </div>
        </div>
      </section>

      <section className="comparison-section section--tinted">
        <div className="site-shell comparison-detail-shell">
          <div className="comparison-section-heading">
            <p className="section-kicker">Choose the planning model first</p>
            <h2>Three questions worth answering.</h2>
          </div>
          <div className="comparison-current-note">
            <p className="comparison-label">Uredan today</p>
            <h3>{UREDAN_CURRENT_SUMMARY}</h3>
            <p>{UREDAN_CURRENT_DESCRIPTION}</p>
          </div>
          <div className="decision-grid">
            {group.decisionCriteria.map((criterion) => (
              <article key={criterion.title}>
                <h3>{criterion.title}</h3>
                <p>{criterion.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="comparison-section">
        <div className="site-shell comparison-detail-shell">
          <div className="comparison-section-heading">
            <p className="section-kicker">Head-to-head guides</p>
            <h2>Compare {groupCompetitors.length} approaches.</h2>
            <p>
              Each guide names the tradeoff, the audience fit, and the official source used for the
              comparison.
            </p>
          </div>

          <div className="competitor-list">
            {groupCompetitors.map((competitor, index) => (
              <article className="competitor-list-item" key={competitor.slug}>
                <span aria-hidden="true" className="competitor-list-item__number">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div>
                  <p className="comparison-label">{competitor.relationship}</p>
                  <h3>Uredan vs {competitor.name}</h3>
                  <p>{competitor.bottomLine}</p>
                  <dl>
                    <div>
                      <dt>Best for</dt>
                      <dd>{competitor.bestFor}</dd>
                    </div>
                    <div>
                      <dt>Watch for</dt>
                      <dd>{competitor.watchFor}</dd>
                    </div>
                  </dl>
                </div>
                <Link
                  aria-label={`Read Uredan versus ${competitor.name}`}
                  className="competitor-list-item__link"
                  href={`/compare/${competitor.slug}`}
                >
                  <ArrowRight aria-hidden="true" size={18} />
                </Link>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="comparison-section section--tinted">
        <div className="site-shell comparison-detail-shell comparison-faq-layout">
          <div className="comparison-section-heading">
            <p className="section-kicker">Questions</p>
            <h2>Before you choose.</h2>
          </div>
          <div className="faq-list comparison-faq-list">
            {group.faq.map((item) => (
              <details key={item.question}>
                <summary>{item.question}</summary>
                <p>{item.answer}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="comparison-more-groups">
        <div className="site-shell comparison-detail-shell">
          <p className="section-kicker">Explore another type</p>
          <div className="comparison-pill-links">
            {comparisonGroups
              .filter((candidate) => candidate.slug !== group.slug)
              .map((candidate) => (
                <Link href={`/compare/${candidate.slug}`} key={candidate.slug}>
                  {candidate.name}
                  <ArrowRight aria-hidden="true" size={15} />
                </Link>
              ))}
          </div>
          <div className="comparison-inline-cta">
            <div>
              <h2>Ready for the smaller system?</h2>
              <p>Start free during alpha. No card or time limit is required.</p>
            </div>
            <a className="button button--primary" href={appUrl}>
              Start planning
              <ArrowRight aria-hidden="true" size={17} />
            </a>
          </div>
        </div>
      </section>
    </>
  );
}

function CompetitorComparisonPage({ competitor }: { competitor: CompetitorComparison }) {
  const appUrl = getAppUrl();
  const siteUrl = getSiteUrl();
  const group = getComparisonGroup(competitor.group);
  if (!group) notFound();

  const related = getRelatedCompetitors(competitor);
  const faq = getCompetitorFaq(competitor);
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "Uredan",
            item: siteUrl
          },
          {
            "@type": "ListItem",
            position: 2,
            name: "Comparisons",
            item: `${siteUrl}/compare`
          },
          {
            "@type": "ListItem",
            position: 3,
            name: group.name,
            item: `${siteUrl}/compare/${group.slug}`
          },
          {
            "@type": "ListItem",
            position: 4,
            name: `Uredan vs ${competitor.name}`,
            item: `${siteUrl}/compare/${competitor.slug}`
          }
        ]
      },
      {
        "@type": "WebPage",
        name: `Uredan vs ${competitor.name}: daily planner comparison`,
        description: competitor.seoDescription,
        url: `${siteUrl}/compare/${competitor.slug}`,
        dateModified: UREDAN_PRODUCT_UPDATED_AT,
        citation: competitor.sourceUrl,
        about: [
          {
            "@type": "SoftwareApplication",
            name: "Uredan",
            applicationCategory: "ProductivityApplication",
            url: siteUrl
          },
          {
            "@type": "SoftwareApplication",
            name: competitor.name,
            applicationCategory: "ProductivityApplication",
            url: competitor.officialUrl
          }
        ]
      }
    ]
  };

  return (
    <>
      <script
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
        type="application/ld+json"
      />

      <section className="comparison-detail-hero comparison-detail-hero--competitor">
        <div className="site-shell comparison-detail-shell">
          <nav aria-label="Breadcrumb" className="comparison-breadcrumbs">
            <ol>
              <li>
                <Link href="/">Uredan</Link>
              </li>
              <li>
                <Link href="/compare">Comparisons</Link>
              </li>
              <li>
                <Link href={`/compare/${group.slug}`}>{group.name}</Link>
              </li>
              <li aria-current="page">{competitor.name}</li>
            </ol>
          </nav>

          <p className="section-kicker">{competitor.relationship}</p>
          <h1>Uredan vs {competitor.name}: which planner fits your day?</h1>
          <p className="comparison-detail-hero__lede">{competitor.seoDescription}</p>
          <div className="comparison-meta">
            <span>{group.name}</span>
            <span>Source reviewed {COMPARISON_REVIEWED_LABEL}</span>
            <span>Uredan updated {UREDAN_PRODUCT_UPDATED_LABEL}</span>
            <span>Independent comparison</span>
          </div>
          <div className="comparison-actions">
            <a className="button button--primary" href={appUrl}>
              Try Uredan free
              <ArrowRight aria-hidden="true" size={17} />
            </a>
            <a className="button button--secondary" href={competitor.officialUrl}>
              Visit {competitor.name}
              <ExternalLink aria-hidden="true" size={16} />
            </a>
          </div>
        </div>
      </section>

      <section className="comparison-section comparison-quick-section">
        <div className="site-shell comparison-detail-shell">
          <div className="comparison-quick-answer">
            <p className="section-kicker">The short answer</p>
            <p>{competitor.bottomLine}</p>
          </div>

          <div className="comparison-snapshot-grid">
            <article>
              <p className="comparison-label">Uredan</p>
              <h2>{UREDAN_CURRENT_SUMMARY}</h2>
              <p>{UREDAN_CURRENT_DESCRIPTION}</p>
            </article>
            <article>
              <p className="comparison-label">{competitor.name}</p>
              <h2>{competitor.productFocus}</h2>
              <p>{competitor.summary}</p>
            </article>
          </div>
        </div>
      </section>

      <section className="comparison-section section--tinted">
        <div className="site-shell comparison-detail-shell">
          <div className="comparison-section-heading">
            <p className="section-kicker">Side by side</p>
            <h2>Where the workflows differ.</h2>
            <p>
              This comparison focuses on product behavior that changes how a person plans, not on a
              checklist of every available feature.
            </p>
          </div>

          <div
            aria-label={`Scrollable Uredan and ${competitor.name} comparison`}
            className="comparison-table-wrap"
            role="region"
            tabIndex={0}
          >
            <table>
              <caption className="sr-only">
                Uredan and {competitor.name} workflow comparison
              </caption>
              <thead>
                <tr>
                  <th scope="col">Decision</th>
                  <th scope="col">Uredan</th>
                  <th scope="col">{competitor.name}</th>
                </tr>
              </thead>
              <tbody>
                {competitor.differences.map((difference) => (
                  <tr key={difference.topic}>
                    <th scope="row">{difference.topic}</th>
                    <td>{difference.uredan}</td>
                    <td>{difference.competitor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="comparison-section">
        <div className="site-shell comparison-detail-shell">
          <div className="comparison-section-heading">
            <p className="section-kicker">Fit over feature count</p>
            <h2>Choose the tradeoff you actually want.</h2>
          </div>
          <div className="comparison-choice-grid">
            <article>
              <p className="comparison-label">Choose {competitor.name} when</p>
              <h3>{competitor.bestFor}</h3>
              <ul>
                {competitor.strengths.map((strength) => (
                  <li key={strength}>
                    <Check aria-hidden="true" size={17} />
                    <span>{strength}</span>
                  </li>
                ))}
              </ul>
              <p className="comparison-watch">
                <strong>Consider:</strong> {competitor.watchFor}
              </p>
            </article>
            <article>
              <p className="comparison-label">Choose Uredan when</p>
              <h3>A smaller, directly controlled daily plan is the point.</h3>
              <ul>
                {competitor.uredanStrengths.map((strength) => (
                  <li key={strength}>
                    <Check aria-hidden="true" size={17} />
                    <span>{strength}</span>
                  </li>
                ))}
              </ul>
              <p className="comparison-watch">
                <strong>Consider:</strong> {UREDAN_CURRENT_LIMITS}
              </p>
            </article>
          </div>
        </div>
      </section>

      <section className="comparison-section section--tinted">
        <div className="site-shell comparison-detail-shell comparison-switch-layout">
          <div className="comparison-section-heading">
            <p className="section-kicker">If you switch</p>
            <h2>Move the active plan, not the entire archive.</h2>
            <p>
              Uredan is intentionally smaller, so migration works best when old structure is treated
              as reference rather than recreated field by field.
            </p>
          </div>
          <ol className="comparison-switch-steps">
            {competitor.switchSteps.map((step, index) => (
              <li key={step}>
                <span>{index + 1}</span>
                <p>{step}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="comparison-section">
        <div className="site-shell comparison-detail-shell comparison-faq-layout">
          <div className="comparison-section-heading">
            <p className="section-kicker">Questions</p>
            <h2>Uredan and {competitor.name}.</h2>
          </div>
          <div className="faq-list comparison-faq-list">
            {faq.map((item) => (
              <details key={item.question}>
                <summary>{item.question}</summary>
                <p>{item.answer}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="comparison-source-section section--tinted">
        <div className="site-shell comparison-detail-shell comparison-source">
          <div>
            <p className="section-kicker">Source and methodology</p>
            <h2>Checked against the product’s own material.</h2>
          </div>
          <div>
            <p>
              We reviewed <strong>{competitor.sourceLabel}</strong> on {COMPARISON_REVIEWED_LABEL},
              then refreshed Uredan’s shipped product details on {UREDAN_PRODUCT_UPDATED_LABEL}.
              Pricing and features can change.
            </p>
            <a href={competitor.sourceUrl}>
              Open the official source
              <ExternalLink aria-hidden="true" size={15} />
            </a>
            <p className="comparison-trademark-note">
              This is an independent comparison. {competitor.name} and its marks belong to their
              respective owner. Uredan is not affiliated with or endorsed by {competitor.name}.
            </p>
          </div>
        </div>
      </section>

      <section className="comparison-more-groups">
        <div className="site-shell comparison-detail-shell">
          <p className="section-kicker">Related comparisons</p>
          <div className="comparison-related-grid">
            {related.map((candidate) => (
              <article key={candidate.slug}>
                <p className="comparison-label">{candidate.relationship}</p>
                <h2>Uredan vs {candidate.name}</h2>
                <p>{candidate.bottomLine}</p>
                <Link href={`/compare/${candidate.slug}`}>
                  Compare
                  <ArrowRight aria-hidden="true" size={15} />
                </Link>
              </article>
            ))}
          </div>
          <div className="comparison-inline-cta">
            <div>
              <h2>See whether the quieter model fits.</h2>
              <p>Start free alpha access with no time limit until subscriptions launch.</p>
            </div>
            <a className="button button--primary" href={appUrl}>
              Try Uredan free
              <ArrowRight aria-hidden="true" size={17} />
            </a>
          </div>
        </div>
      </section>
    </>
  );
}

export default async function ComparisonPage({ params }: ComparisonPageProps) {
  const { slug } = await params;
  const record = getComparisonRecord(slug);

  if (!record) notFound();

  return (
    <main className="comparison-main" id="main-content">
      {record.kind === "group" ? (
        <GroupComparisonPage group={record.group} />
      ) : (
        <CompetitorComparisonPage competitor={record.competitor} />
      )}
    </main>
  );
}
