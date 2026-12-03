import type { Metadata } from "next";
import Link from "next/link";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Refund and Cancellation Policy",
  description: "How to cancel a Readily plan, the half refund on monthly payments within 7 days, why yearly plans aren't refunded, and your right of withdrawal.",
  alternates: { canonical: "/refunds/" },
};

export default function Refunds() {
  return (
    <div className="wrap narrow prose">
      <h1>Refund and Cancellation Policy</h1>
      <p className="updated">Last updated December 3, 2026</p>

      <h2>Cancel any time</h2>
      <p>
        Open your <Link href="/dashboard/">dashboard</Link> and choose &ldquo;Manage billing&rdquo;, then &ldquo;Cancel plan&rdquo;. Your plan
        stays on until the end of the period you&apos;ve paid for, and you won&apos;t be charged again. The free tools keep working either way.
      </p>

      <h2>Monthly plans: half back within 7 days</h2>
      <p>
        If you ask within 7 days of a monthly payment (your first one or a renewal), we refund half of that payment. Your plan and its AI
        credits stay on until the end of that month, and then the plan ends instead of renewing.
      </p>
      <ul>
        <li>Each person can get this refund at most twice, across all their Readily accounts.</li>
        <li>It covers the monthly payment itself, not the extra charged when you switch to a bigger plan mid-month.</li>
        <li>
          Ask with &ldquo;Request a refund&rdquo; on your <Link href="/dashboard/">dashboard</Link>. It shows the amount first, and the money is
          sent back straight away.
        </li>
      </ul>

      <h2>Yearly plans</h2>
      <p>
        Yearly plans aren&apos;t refunded. You can cancel at any time: the plan then stays on until the end of the year you&apos;ve paid for and
        doesn&apos;t renew. Your right of withdrawal below still applies.
      </p>

      <h2>When something goes wrong</h2>
      <p>
        If an AI job fails, its credits are returned automatically. If you were charged by mistake or charged twice, contact us and we&apos;ll
        refund that charge in full.
      </p>

      <h2 id="withdrawal">Right of withdrawal (Widerrufsrecht)</h2>
      <p>
        If you are a consumer, you can withdraw from your contract for a paid plan within 14 days without giving a reason. The 14 days start on
        the day you buy the plan. To withdraw, tell us clearly, for example by email
        {SITE.contactEmail ? (
          <>
            {" "}to <a href={`mailto:${SITE.contactEmail}?subject=Withdrawal`}>{SITE.contactEmail}</a>
          </>
        ) : null}
        {SITE.businessName ? ` or by post to ${SITE.businessName}${SITE.businessAddress.length ? `, ${SITE.businessAddress.join(", ")}` : ""}` : ""}
        . You can use the sample text below, but you don&apos;t have to. Sending your message within the 14 days is enough.
      </p>
      <p>
        <strong>What happens then:</strong> your plan ends, along with its AI credits, and we refund what you paid for it within 14 days of
        receiving your message, to the same card or account you paid with, at no cost to you. Because you asked us to start your plan straight
        away at checkout, we keep an amount in proportion to the part of the plan you had already used when you withdrew.
      </p>
      <p>
        <strong>Sample withdrawal text:</strong> &ldquo;I hereby withdraw from my contract for the Readily [plan name] plan, bought on [date].
        Name: … Address: … Email used for my account: … Date: …&rdquo;
      </p>
      <p>Nothing in this policy takes away this right or any other right the law gives you.</p>

      <h2>How to ask</h2>
      <p>
        For the monthly refund, use &ldquo;Request a refund&rdquo; on your <Link href="/dashboard/">dashboard</Link>. For anything else,{" "}
        {SITE.contactEmail ? (
          <>
            email <a href={`mailto:${SITE.contactEmail}?subject=Refund`}>{SITE.contactEmail}</a> from your account&apos;s email address
          </>
        ) : (
          "reply to your payment receipt email"
        )}
        , and we&apos;ll answer within 2 working days. Refunds go back to the card or account you paid with through our payment provider,
        Stripe, and usually arrive within 5 to 10 days.
      </p>
    </div>
  );
}
