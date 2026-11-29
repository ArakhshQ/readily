import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Lock, ToolGlyph } from "@/components/Icons";
import { ToolArea } from "@/components/ToolArea";
import { SITE } from "@/lib/site";
import { IS_APP } from "@/lib/app";
import { guideFor } from "@/lib/guides";
import { CATEGORIES, TOOLS, TOOL_BY_SLUG, type ToolSlug } from "@/lib/tools";

export const dynamicParams = false;

const PLAN_PRICE: Record<number, string> = { 1: "4.99", 2: "11.99", 3: "29.99" };

const SERVER_NOTE: Partial<Record<string, string>> = {
  pdf: "Only the document's text is sent to Readily's AI, processed privately and never used for training.",
  text: "Your text is processed privately by Readily's AI and never used for training.",
  any: "To plan, only your request and file names go to the AI. Free steps run on your device; only AI steps upload a file.",
};

export function generateStaticParams() {
  return TOOLS.map((t) => ({ slug: t.slug }));
}

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const tool = TOOL_BY_SLUG[slug as ToolSlug];
  if (!tool) return {};
  return {
    title: { absolute: tool.seoTitle },
    description: tool.seoDescription,
    keywords: tool.keywords,
    alternates: { canonical: `/${tool.slug}/` },
    openGraph: {
      title: tool.seoTitle,
      description: tool.seoDescription,
      url: `/${tool.slug}/`,
      images: [{ url: `/og/${tool.slug}.png`, width: 1200, height: 630, alt: tool.title }],
    },
    twitter: { card: "summary_large_image", title: tool.seoTitle, description: tool.seoDescription, images: [`/og/${tool.slug}.png`] },
  };
}

export default async function ToolPage({ params }: Params) {
  const { slug } = await params;
  const tool = TOOL_BY_SLUG[slug as ToolSlug];
  if (!tool) notFound();
  const cat = CATEGORIES.find((c) => c.id === tool.category)!;
  const guide = guideFor(tool.slug);
  const faq = [...tool.faq, ...(guide?.faq ?? [])];

  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: `${tool.name} | ${SITE.name}`,
      url: `${SITE.url}/${tool.slug}/`,
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Any (runs in the browser)",
      offers: tool.level
        ? { "@type": "Offer", price: PLAN_PRICE[tool.level], priceCurrency: "USD", description: "Monthly plan; one free try with a free account" }
        : { "@type": "Offer", price: "0", priceCurrency: "USD" },
      description: tool.seoDescription,
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: SITE.name, item: `${SITE.url}/` },
        { "@type": "ListItem", position: 2, name: cat.name, item: `${SITE.url}${cat.path}` },
        { "@type": "ListItem", position: 3, name: tool.name, item: `${SITE.url}/${tool.slug}/` },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    },
  ];

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <div className="wrap narrow">
        <div className="tool-head">
          <nav className="crumbs" aria-label="Breadcrumb">
            <Link href="/">Readily</Link> / <Link href={cat.path}>{cat.name}</Link>
          </nav>
          <h1>{tool.title}</h1>
          <p className="promise">{tool.promise}</p>
          {tool.engine === "server" ? (
            <p className="local-badge server-badge">
              <Lock size={16} />
              {SERVER_NOTE[tool.input] ?? "Processed privately on Readily's AI servers and deleted within 24 hours. Never used for training."}
            </p>
          ) : (
            <p className="local-badge">
              <Lock size={16} />
              Works on your device. Your files are never uploaded.
            </p>
          )}
        </div>

        <ToolArea slug={tool.slug} />

        {guide && !IS_APP && (
          <article className="guide" aria-label={`About ${tool.name}`}>
            <section className="guide-steps" aria-labelledby="howto-h">
              <h2 id="howto-h">{guide.howTo}</h2>
              <ol>
                {guide.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </section>
            {guide.sections.map((sec) => (
              <section className="guide-part" key={sec.h}>
                <h2>{sec.h}</h2>
                {sec.p.map((para) => (
                  <p key={para}>{para}</p>
                ))}
                {sec.list && (
                  <ul>
                    {sec.list.map((li) => (
                      <li key={li}>{li}</li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </article>
        )}

        <section className="section" style={{ paddingBottom: 0 }} aria-labelledby="faq-h">
          <h2 id="faq-h">Questions</h2>
          <div className="faq">
            {faq.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="section" style={{ paddingBottom: 0 }} aria-labelledby="rel-h">
          <h2 id="rel-h">Often used next</h2>
          <div className="related">
            {tool.related.map((s) => {
              const t = TOOL_BY_SLUG[s];
              return (
                <Link key={s} href={`/${s}/`}>
                  <span className="tool-glyph">
                    <ToolGlyph slug={s} />
                  </span>
                  <span>
                    <strong>{t.name}</strong>
                    <span>{t.short}</span>
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      </div>
    </>
  );
}
