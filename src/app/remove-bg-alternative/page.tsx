import type { Metadata } from "next";
import Link from "next/link";
import { Lock, ToolGlyph } from "@/components/Icons";
import { ToolArea } from "@/components/ToolArea";
import { SITE } from "@/lib/site";
import { TOOL_BY_SLUG } from "@/lib/tools";

// For people who used remove.bg's website, which closed on December 1, 2026. Facts only:
// no claims about remove.bg or Canva, no price comparison, and a clear "not affiliated" line.
const TITLE = "remove.bg Alternative: Remove Backgrounds in Your Browser";
const DESCRIPTION =
  "remove.bg's website closed on December 1, 2026. Remove backgrounds from photos right here instead: transparent PNG or white JPG, many photos at once, nothing uploaded.";
const PATH = "/remove-bg-alternative/";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: ["remove.bg alternative", "remove bg alternative", "remove.bg closed", "remove.bg shutting down", "background remover", "remove background", "transparent png"],
  alternates: { canonical: PATH },
  openGraph: { title: TITLE, description: DESCRIPTION, url: PATH, images: [{ url: "/og/remove-background.png", width: 1200, height: 630, alt: "Remove background" }] },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: ["/og/remove-background.png"] },
};

const FAQ = [
  {
    q: "What happened to remove.bg?",
    a: "remove.bg announced that its standalone website would close on December 1, 2026 and that its background removal would move into Canva. If you use Canva, you can keep using it there. If you just want a quick cutout without a design app, this page does the job.",
  },
  {
    q: "Is Readily part of remove.bg or Canva?",
    a: "No. Readily is an independent website and isn't affiliated with remove.bg, Kaleido or Canva. Those names belong to their owners.",
  },
  {
    q: "Is it free?",
    a: "With a free Readily account you can try it once. Unlimited use comes with the Basic plan ($4.99 a month or $49 a year), which also includes the other Basic tools and 200 AI credits a month. There are no per-image credits.",
  },
  {
    q: "Is my photo uploaded?",
    a: "No. The AI model runs in your browser, on your device, so your photos never leave it.",
  },
  {
    q: "Can I remove the background from many photos at once?",
    a: "Yes. Add as many photos as you like and download them all as one ZIP.",
  },
  {
    q: "Is there an API?",
    a: "Not yet. Readily is made for doing it by hand in the browser. If you need an API for many thousands of images, a dedicated API service is a better fit.",
  },
];

export default function RemoveBgAlternative() {
  const tool = TOOL_BY_SLUG["remove-background"];
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: TITLE,
      url: `${SITE.url}${PATH}`,
      description: DESCRIPTION,
      dateModified: "2026-12-02",
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQ.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    },
  ];
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <div className="wrap narrow">
        <div className="tool-head">
          <nav className="crumbs" aria-label="Breadcrumb">
            <Link href="/">Readily</Link> / <Link href="/image-tools/">Image tools</Link>
          </nav>
          <h1>A remove.bg alternative that works in your browser</h1>
          <p className="promise">
            remove.bg closed its website on December 1, 2026. Drop your photos below and get the same kind of cutout: a transparent PNG, or a white
            or coloured background.
          </p>
          <p className="local-badge">
            <Lock size={16} />
            Works on your device. Your photos are never uploaded.
          </p>
        </div>

        <ToolArea slug="remove-background" />

        <article className="guide" aria-label="Switching from remove.bg">
          <section className="guide-steps" aria-labelledby="switch-h">
            <h2 id="switch-h">How to switch in a minute</h2>
            <ol>
              <li>Drop one photo, or a whole folder of them, into the box above.</li>
              <li>Pick the background: transparent PNG, white JPG, or any colour.</li>
              <li>Press Remove background and download the result, or all of them as a ZIP.</li>
              <li>Bookmark this page for next time. A free account gives you one free try; Basic makes it unlimited.</li>
            </ol>
          </section>
          <section className="guide-part">
            <h2>What you can do here</h2>
            <ul>
              <li>Cut out people, pets and products, at the photo&apos;s own size</li>
              <li>Transparent PNG for designs, white JPG for shops and marketplaces, or a brand colour</li>
              <li>Many photos in one go, downloaded as a ZIP</li>
              <li>
                Put a product on a new, realistic background with <Link href="/product-photo-backgrounds/">AI product backgrounds</Link>
              </li>
              <li>
                Remove the background from a video with the <Link href="/video-background-remover/">video background remover</Link>
              </li>
              <li>
                Then <Link href="/resize-image/">resize</Link>, <Link href="/crop-image/">crop</Link> or{" "}
                <Link href="/compress-image/">compress</Link> it for the place you&apos;re posting it
              </li>
            </ul>
          </section>
          <section className="guide-part">
            <h2>Private by design</h2>
            <p>
              The background remover runs in your browser. Your photos stay on your device, which also means there&apos;s no upload to wait for and
              nothing stored on a server.
            </p>
          </section>
        </article>

        <section className="section" style={{ paddingBottom: 0 }} aria-labelledby="faq-h">
          <h2 id="faq-h">Questions</h2>
          <div className="faq">
            {FAQ.map((f) => (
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
            {(["product-photo-backgrounds", "upscale-image", "compress-image"] as const).map((s) => {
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
        <p className="hint" style={{ marginTop: 24 }}>
          {tool.name} by {SITE.name}. remove.bg, Kaleido and Canva are trademarks of their owners; {SITE.name} isn&apos;t affiliated with them.
        </p>
      </div>
    </>
  );
}
