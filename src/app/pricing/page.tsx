import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PlanCards } from "@/components/PlanCards";
import { AppOnlyNote } from "@/components/app/AppOnlyNote";
import { IS_APP } from "@/lib/app";
import { SITE } from "@/lib/site";
import { paymentsEnabled } from "@/lib/billing";
import { PAID_TOOLS, PLANS, PLAN_BY_ID, allowance, type Level } from "@/lib/plans";
import { limitLabel } from "@/lib/limits";

export const metadata: Metadata = {
  title: "Pricing – Free, Basic, Pro and Premium Plans",
  description:
    "Readily's 24 everyday file tools are free. Basic, Pro and Premium add pro-quality tools and AI for voice, photos, video and documents.",
  alternates: { canonical: "/pricing/" },
  openGraph: { url: "/pricing/", title: "Readily Pricing – Free, Basic, Pro and Premium Plans" },
};

const LEVELS: { level: Level; name: string; note: string }[] = [
  { level: 1, name: "Basic tools", note: "Most run on your device, so they're unlimited." },
  { level: 2, name: "Pro tools", note: "AI that runs on our servers, paid for with credits." },
  { level: 3, name: "Premium tools", note: "The highest-quality AI voice, video and image engines." },
];

// Jobs people often pay a separate app for, and the Readily plan that covers each.
// "price" is the rounded average of popular apps' pro plans on monthly billing (US),
// checked November 2026. No company is named. Re-check once a year.
const ALTERNATIVES: { job: string; usual: string; price: number; plan: string; href: string }[] = [
  { job: "PDF tools: convert, compress, merge, sign, PDF to Word", usual: "A PDF app", price: 12, plan: "Free, PDF to Word on Basic", href: "/pdf-to-word/" },
  { job: "Transcription with speakers, meeting notes", usual: "A transcription app", price: 17, plan: "Basic", href: "/transcribe/" },
  { job: "Auto captions on videos", usual: "A video editor", price: 20, plan: "Pro", href: "/auto-subtitles/" },
  { job: "Background remover and photo fixes", usual: "A photo or design app", price: 16, plan: "Basic", href: "/remove-background/" },
  { job: "Translate whole documents", usual: "A translation app", price: 10, plan: "Pro", href: "/translate-document/" },
];
const ALT_TOTAL = ALTERNATIVES.reduce((n, a) => n + a.price, 0);

const FAQ = [
  {
    q: "Is Readily really free?",
    a: "Yes. The 24 everyday tools work without an account, without watermarks and without daily limits. They run on your own device, which costs us almost nothing, so they stay free.",
  },
  {
    q: "What are AI credits?",
    a: "Tools that run on our AI servers use credits, and each plan comes with a monthly amount. Simple jobs cost 1 credit, like summarizing a document or transcribing one minute of audio. Heavier jobs cost more, like 30 credits for a minute of best-quality voice cleanup. Tools that run on your device never use credits.",
  },
  {
    q: "Do unused credits roll over?",
    a: "No, credits refresh at the start of each billing month.",
  },
  {
    q: "How do I pay?",
    a: "By card and other common payment methods, monthly or yearly, on Stripe's secure checkout page; Readily never sees your card details. Prices are final prices. You can switch plan from this page, and update your payment method, see invoices or cancel any time from Manage billing on your dashboard.",
  },
  {
    q: "Can I get a refund?",
    a: "For monthly plans, ask within 7 days of a payment and we refund half of it; your plan and credits stay until the end of that month. Each person can do this twice. Yearly plans aren't refunded, but you can cancel any time and keep the plan until the year ends. See the refund policy for details, including your right of withdrawal.",
  },
  {
    q: "How big can my files be?",
    a: "Without an account or on Free: videos and audio up to 2 GB, PDFs and photos up to 250 MB. Basic: videos up to 5 GB, PDFs up to 500 MB, photos up to 400 MB. Pro: videos up to 10 GB, PDFs up to 750 MB, photos up to 500 MB. Premium: videos up to 20 GB, PDFs up to 1 GB, photos up to 750 MB. On a phone, PDFs and photos are limited to 300 MB because phones have less memory. AI tools that run on our servers make videos and audio smaller on your device before sending them, and have their own upload limit.",
  },
  {
    q: "Do AI tools upload my files?",
    a: "The free tools and most Basic tools never upload anything. AI tools that run on our servers need to send the file to process it; we'll always tell you before that happens, and files are deleted after processing.",
  },
  {
    q: "Can I cancel?",
    a: "Yes, any time. You keep your plan until the end of the period you paid for, and the free tools stay free either way.",
  },
];

export default function Pricing() {
  if (IS_APP) return <AppOnlyNote />;
  const paid = PLANS.filter((p) => p.id !== "free");
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: SITE.name,
    url: `${SITE.url}/`,
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Any (runs in the browser)",
    offers: PLANS.map((p) => ({
      "@type": "Offer",
      name: p.name,
      price: p.price.replace("$", ""),
      priceCurrency: "USD",
      description: p.tagline,
      ...(p.id !== "free" ? { priceSpecification: { "@type": "UnitPriceSpecification", price: p.price.replace("$", ""), priceCurrency: "USD", unitCode: "MON" } } : {}),
    })),
  };
  return (
    <div className="wrap pricing">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <div className="pricing-head">
        <h1>Everyday Tools Are Free. Pay for Pro Results.</h1>
        <p>
          All 24 everyday tools stay free for everyone. Plans add higher-quality tools and AI for voice, photos, video and documents.
        </p>
        {!paymentsEnabled && <p className="pricing-soon">Paid plans open soon. Join a waitlist, or sign up free to try every Basic and Pro tool once.</p>}
      </div>

      <Suspense fallback={<div className="plans plans-4" style={{ minHeight: 600 }} />}>
        <PlanCards />
      </Suspense>

      <section className="section" aria-labelledby="alt-h">
        <h2 id="alt-h">One subscription instead of five</h2>
        <p className="compare-intro">
          These jobs usually mean a separate app and a separate subscription for each, about ${ALT_TOTAL} a month together. Readily
          Pro covers all five for {PLAN_BY_ID.pro.price} a month, and the everyday tools stay free.
        </p>
        <div className="compare-scroll">
          <table className="compare alt-table">
            <thead>
              <tr>
                <th scope="col">The job</th>
                <th scope="col">Usually needs</th>
                <th scope="col">Typical pro plan</th>
                <th scope="col" className="col-hi">On Readily</th>
              </tr>
            </thead>
            <tbody>
              {ALTERNATIVES.map((a) => (
                <tr key={a.job}>
                  <th scope="row">
                    <Link href={a.href}>{a.job}</Link>
                  </th>
                  <td>{a.usual}</td>
                  <td>about ${a.price}/mo</td>
                  <td>{a.plan}</td>
                </tr>
              ))}
              <tr className="alt-total">
                <th scope="row">All five</th>
                <td>5 subscriptions</td>
                <td>about ${ALT_TOTAL}/mo</td>
                <td>
                  <strong>{PLAN_BY_ID.pro.price}/mo</strong> with Pro
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="alt-note">
          Typical prices are the average of popular apps&apos; pro plans on monthly billing in the US, rounded, as of November 2026.
          They vary by country and are lower with yearly billing. Apps that do one job often include more of it; Readily&apos;s AI tools
          share one monthly pool of credits, so it suits people who need a bit of everything.
        </p>
      </section>

      <section className="section" aria-labelledby="compare-h">
        <h2 id="compare-h">Every tool, plan by plan</h2>
        <p className="compare-intro">
          Numbers show how much one month&apos;s credits buy if you spend them all on that tool. Credits mix and match, so you can use a
          little of everything.
        </p>
        <div className="compare-scroll">
          <table className="compare">
            <thead>
              <tr>
                <th scope="col">Tool</th>
                <th scope="col">Free account</th>
                {paid.map((p) => (
                  <th key={p.id} scope="col" className={p.highlight ? "col-hi" : undefined}>
                    {p.name}
                    <span>{p.price}/mo</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">
                  24 everyday tools
                  <span>Merge, compress, convert, sign, trim and more</span>
                </th>
                <td>Unlimited</td>
                {paid.map((p) => (
                  <td key={p.id}>Unlimited</td>
                ))}
              </tr>
              <tr>
                <th scope="row">AI credits</th>
                <td>{PLAN_BY_ID.free.credits} once</td>
                {paid.map((p) => (
                  <td key={p.id}>{`${p.credits.toLocaleString("en-US")}\u00a0/mo`}</td>
                ))}
              </tr>
              {LEVELS.map((g) => (
                <LevelRows key={g.level} level={g.level} name={g.name} note={g.note} />
              ))}
              <tr className="compare-group">
                <th scope="rowgroup" colSpan={5}>
                  Your account
                </th>
              </tr>
              {(
                [
                  ["media", "Biggest video or audio file"],
                  ["document", "Biggest PDF or other file"],
                  ["image", "Biggest photo"],
                ] as const
              ).map(([k, label]) => (
                <tr key={k}>
                  <th scope="row">{label}</th>
                  <td>{limitLabel(PLAN_BY_ID.free.fileLimits[k])}</td>
                  {paid.map((p) => (
                    <td key={p.id}>{limitLabel(p.fileLimits[k])}</td>
                  ))}
                </tr>
              ))}
              <tr>
                <th scope="row">History</th>
                <td>30 days</td>
                {paid.map((p) => (
                  <td key={p.id}>Forever</td>
                ))}
              </tr>
              <tr>
                <th scope="row">Saved files</th>
                <td>20 MB</td>
                {paid.map((p) => (
                  <td key={p.id}>{Math.round(p.storageBytes / 1024 ** 3)} GB</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="section" aria-labelledby="pfaq" style={{ paddingTop: 0, paddingBottom: 0 }}>
        <div className="narrow-col">
          <h2 id="pfaq">Questions about plans</h2>
          <div className="faq">
            {FAQ.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

function LevelRows({ level, name, note }: { level: Level; name: string; note: string }) {
  const tools = PAID_TOOLS.filter((t) => t.level === level);
  return (
    <>
      <tr className="compare-group">
        <th scope="rowgroup" colSpan={5}>
          {name} <span>{note}</span>
        </th>
      </tr>
      {tools.map((t) => (
        <tr key={t.name}>
          <th scope="row">
            {t.name}
            <span>{t.what}</span>
            {t.credits > 0 && (
              <span className="compare-cost">
                {t.credits} {t.credits === 1 ? "credit" : "credits"} per {t.unit}
              </span>
            )}
          </th>
          {PLANS.map((p) => {
            const a = allowance(t, p);
            return (
              <td key={p.id} className={a === "—" ? "compare-no" : undefined}>
                {a === "—" ? <span aria-label="Not included">—</span> : a}
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}
