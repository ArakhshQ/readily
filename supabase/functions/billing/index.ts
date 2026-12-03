// Starts a Stripe checkout for a plan, switches an existing subscription to another plan,
// opens Stripe's customer portal (payment method, invoices, cancel), or gives the
// refund the refund policy allows (/refunds/): half of a monthly payment, asked for within
// 7 days of it, at most twice per person. Yearly plans have no refund.
// Deploy: supabase functions deploy billing
import { HttpError, cors, env, json } from "../_shared/http.ts";
import * as db from "../_shared/db.ts";
import { describe, priceFor, stripe, type Interval, type Plan, type Subscription } from "../_shared/stripe.ts";

// Column names are from when payments ran through Paddle; they hold the Stripe ids now.
interface Profile {
  plan: string;
  billing_interval: string | null;
  paddle_customer_id: string | null;
  paddle_subscription_id: string | null;
  subscription_status: string | null;
}

const site = () => env("SITE_URL").replace(/\/+$/, "");

async function portalUrl(profile: Profile): Promise<string> {
  if (!profile.paddle_customer_id) throw new HttpError(400, "You don't have a paid plan yet.");
  const s = await stripe<{ url: string }>("POST", "/billing_portal/sessions", { customer: profile.paddle_customer_id, return_url: `${site()}/dashboard/` });
  return s.url;
}

/** True with a sandbox / test-mode key (sk_test_… or rk_test_…). */
const testMode = () => /^(sk|rk)_test_/.test(Deno.env.get("STRIPE_SECRET_KEY") ?? "");

/** The Stripe customer for this account, made on the first checkout and kept for later ones. */
async function customerFor(userId: string, email: string | undefined, profile: Profile): Promise<string> {
  if (profile.paddle_customer_id) {
    // A customer from the sandbox doesn't exist once Stripe is live (and the other way round).
    const existing = await stripe<{ id: string; deleted?: boolean }>("GET", `/customers/${profile.paddle_customer_id}`).catch((e) => {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    });
    if (existing && !existing.deleted) return existing.id;
  }
  const footer = Deno.env.get("STRIPE_INVOICE_FOOTER");
  const c = await stripe<{ id: string }>("POST", "/customers", {
    email,
    metadata: { user_id: userId },
    ...(footer ? { invoice_settings: { footer } } : {}),
  });
  await db.update("profiles", `id=eq.${userId}`, { paddle_customer_id: c.id });
  return c.id;
}

// ---------------------------------------------------------------- refunds

export const REFUND_DAYS = 7;
export const MAX_REFUNDS = 2;

interface Invoice {
  id: string;
  status: string;
  amount_paid: number;
  currency: string;
  billing_reason: string | null;
  payment_intent: string | null;
  status_transitions?: { paid_at?: number | null };
  created: number;
}

type Quote =
  | { ok: true; invoice: Invoice; amount: number; currency: string; paidAt: string; endsAt: string | null; plan: string; left: number }
  | { ok: false; reason: string; paidAt?: string };

const shortDate = (unix: number) => new Date(unix * 1000).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Whether this account can have a refund now, and how much. Nothing changes here. */
async function refundQuote(userId: string, email: string | undefined, profile: Profile, active: boolean, now = Date.now()): Promise<Quote> {
  if (!active || !profile.paddle_subscription_id) return { ok: false, reason: "You don't have a paid plan to refund." };

  // Counted by account and by email, so a new account with the same email doesn't start over.
  const refunds = (q: string) =>
    db.select<{ id: string }>("refunds", q).catch((e) => {
      console.error("refunds table", e instanceof Error ? e.message : e);
      throw new HttpError(503, "Refunds can't be made automatically yet. Email us and we'll do it by hand.");
    });
  const mine = await refunds(`select=id&user_id=eq.${userId}`);
  const byEmail = email ? await refunds(`select=id&email=eq.${encodeURIComponent(email.toLowerCase())}`) : [];
  const used = new Set([...mine, ...byEmail].map((r) => r.id)).size;
  if (used >= MAX_REFUNDS) return { ok: false, reason: `You've already had ${MAX_REFUNDS} refunds, the most we give per person.` };

  const sub = await stripe<Subscription>("GET", `/subscriptions/${profile.paddle_subscription_id}`);
  const d = describe(sub);
  if (d.interval === "year") {
    return {
      ok: false,
      reason: "Yearly plans can't be refunded. You can cancel in Manage billing: your plan then stays on until the end of the year you've paid for and doesn't renew.",
    };
  }
  if (d.interval !== "month") return { ok: false, reason: "This plan can't be refunded here. Email us and we'll look at it." };

  // The payment for the current month: the first one or a renewal, not a plan-switch top-up.
  const list = await stripe<{ data: Invoice[] }>("GET", `/invoices?subscription=${encodeURIComponent(sub.id)}&status=paid&limit=10`);
  const inv = (list.data ?? [])
    .filter((i) => i.status === "paid" && i.amount_paid > 0 && (i.billing_reason === "subscription_create" || i.billing_reason === "subscription_cycle"))
    .sort((a, b) => (b.status_transitions?.paid_at ?? b.created) - (a.status_transitions?.paid_at ?? a.created))[0];
  if (!inv) return { ok: false, reason: "We couldn't find a payment to refund. Email us and we'll look at it." };
  const paid = inv.status_transitions?.paid_at ?? inv.created;
  if (now / 1000 - paid > REFUND_DAYS * 86400) {
    return { ok: false, reason: `Refunds can be asked for within ${REFUND_DAYS} days of a monthly payment. Your last payment was on ${shortDate(paid)}.`, paidAt: new Date(paid * 1000).toISOString() };
  }
  const done = await db.select<{ id: string }>("refunds", `select=id&invoice_id=eq.${encodeURIComponent(inv.id)}`);
  if (done.length) return { ok: false, reason: "This payment has already been refunded." };
  if (!inv.payment_intent) return { ok: false, reason: "This payment can't be refunded automatically. Email us and we'll sort it out." };

  return {
    ok: true,
    invoice: inv,
    amount: Math.round(inv.amount_paid / 2),
    currency: inv.currency,
    paidAt: new Date(paid * 1000).toISOString(),
    endsAt: d.periodEnd,
    plan: d.plan ?? profile.plan,
    left: MAX_REFUNDS - used,
  };
}

/** Pays the refund back through Stripe and lets the plan run to the end of the month. */
async function giveRefund(userId: string, email: string | undefined, profile: Profile, active: boolean) {
  const q = await refundQuote(userId, email, profile, active);
  if (!q.ok) throw new HttpError(409, q.reason);

  // Claimed in the database first (one row per payment), so a double click can't pay twice.
  let row: { id: string };
  try {
    row = await db.insert<{ id: string }>("refunds", {
      user_id: userId,
      email: email?.toLowerCase() ?? null,
      invoice_id: q.invoice.id,
      amount: q.amount,
      currency: q.currency,
      plan: q.plan,
      status: "pending",
    });
  } catch (e) {
    if (e instanceof HttpError && e.status === 409) throw new HttpError(409, "This payment has already been refunded.");
    throw e;
  }

  let refund: { id: string; status?: string };
  try {
    refund = await stripe<{ id: string; status?: string }>(
      "POST",
      "/refunds",
      {
        payment_intent: q.invoice.payment_intent,
        amount: q.amount,
        reason: "requested_by_customer",
        metadata: { user_id: userId, invoice_id: q.invoice.id, policy: "half-monthly" },
      },
      { idempotencyKey: `readily-refund-${q.invoice.id}` },
    );
  } catch (e) {
    await db.remove("refunds", `id=eq.${row.id}`).catch(() => {});
    if (e instanceof HttpError && e.status === 503) {
      throw new HttpError(503, "Refunds can't be made automatically yet. Email us and we'll do it by hand.");
    }
    throw e;
  }
  await db.update("refunds", `id=eq.${row.id}`, { status: "succeeded", stripe_refund_id: refund.id });

  // The plan and its credits stay until the end of the month, then it stops. The webhook
  // updates the account from Stripe's notification.
  let endsAt = q.endsAt;
  try {
    const sub = await stripe<Subscription>("POST", `/subscriptions/${profile.paddle_subscription_id}`, { cancel_at_period_end: true });
    endsAt = describe(sub).periodEnd ?? endsAt;
    await db.update("profiles", `id=eq.${userId}`, { cancel_at_period_end: true });
  } catch (e) {
    console.error("refund: couldn't stop the renewal", e instanceof Error ? e.message : e);
  }
  return { refunded: true, amount: q.amount, currency: q.currency, endsAt };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const user = await db.userFromRequest(req);
    const body = (await req.json().catch(() => ({}))) as { action?: string; plan?: string; interval?: string };
    const [profile] = await db.select<Profile>("profiles", `select=plan,billing_interval,paddle_customer_id,paddle_subscription_id,subscription_status&id=eq.${user.id}`);
    if (!profile) throw new HttpError(403, "Your account isn't ready yet. Log out and in again.");
    const active = Boolean(profile.paddle_subscription_id) && ["active", "trialing", "past_due"].includes(profile.subscription_status ?? "");

    // While Stripe is in sandbox mode, only the testers' accounts can check out, so nobody
    // can get a plan with a test card.
    if (testMode()) {
      const testers = (Deno.env.get("STRIPE_TEST_EMAILS") ?? "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
      if (!user.email || !testers.includes(user.email.toLowerCase())) {
        throw new HttpError(403, "Paid plans are being tested and open soon.");
      }
    }

    if (body.action === "portal") return json(req, { url: await portalUrl(profile) });

    if (body.action === "refund-quote") {
      const q = await refundQuote(user.id, user.email, profile, active);
      return json(
        req,
        q.ok
          ? { eligible: true, amount: q.amount, currency: q.currency, paidAt: q.paidAt, endsAt: q.endsAt, left: q.left }
          : { eligible: false, reason: q.reason },
      );
    }
    if (body.action === "refund") return json(req, await giveRefund(user.id, user.email, profile, active));

    if (body.action === "checkout") {
      const plan = String(body.plan ?? "") as Plan;
      const interval: Interval = body.interval === "year" ? "year" : "month";
      if (!["basic", "pro", "premium"].includes(plan)) throw new HttpError(400, "Pick a plan.");
      const price = priceFor(plan, interval);

      if (active) {
        // Already paying: switch the existing subscription. Stripe charges or credits the
        // difference straight away; the webhook then switches the plan here.
        if (profile.plan === plan && (profile.billing_interval ?? "month") === interval) {
          return json(req, { url: await portalUrl(profile) });
        }
        if (profile.subscription_status === "past_due") {
          throw new HttpError(409, "Your last payment didn't go through. Update your payment method in Manage billing first, then change plan.");
        }
        const sub = await stripe<Subscription>("GET", `/subscriptions/${profile.paddle_subscription_id}`);
        const itemId = describe(sub).itemId;
        if (!itemId) throw new HttpError(502, "Your subscription couldn't be read. Try Manage billing instead.");
        await stripe("POST", `/subscriptions/${sub.id}`, {
          items: [{ id: itemId, price }],
          proration_behavior: "always_invoice",
          // If the difference can't be charged, the switch doesn't happen.
          payment_behavior: "pending_if_incomplete",
        });
        return json(req, { changed: true, url: `${site()}/billing/?welcome=${plan}` });
      }

      // Stripe's own checkout page. Which plan a payment turns on is decided later from the
      // price Stripe reports, never from the browser.
      const customer = await customerFor(user.id, user.email, profile);
      const tax = Deno.env.get("STRIPE_AUTOMATIC_TAX") === "true";
      const session = await stripe<{ url: string }>("POST", "/checkout/sessions", {
        mode: "subscription",
        customer,
        client_reference_id: user.id,
        line_items: [{ price, quantity: 1 }],
        metadata: { user_id: user.id, plan, interval },
        subscription_data: { metadata: { user_id: user.id } },
        allow_promotion_codes: true,
        billing_address_collection: "auto",
        ...(tax ? { automatic_tax: { enabled: true }, customer_update: { address: "auto", name: "auto" } } : {}),
        custom_text: {
          // Consumers' 14-day withdrawal right: they ask for the plan to start now, so a withdrawal
          // costs only the part already used (see /refunds/#withdrawal).
          submit: {
            message: `By subscribing, you ask us to start your plan straight away. You can still withdraw within 14 days and then pay only for the part already used (${site()}/refunds/#withdrawal). ${
              interval === "year"
                ? "Yearly plans aren't refunded otherwise."
                : `Refund policy: ask within ${REFUND_DAYS} days of a monthly payment and we refund half of it (at most ${MAX_REFUNDS} times per person).`
            } Renews every ${interval} until you cancel in Manage billing. Terms and refunds: ${site()}/terms/ and ${site()}/refunds/`,
          },
        },
        success_url: `${site()}/billing/?welcome=${plan}`,
        cancel_url: `${site()}/pricing/?canceled=1`,
      });
      return json(req, { url: session.url });
    }
    throw new HttpError(400, "Unknown action.");
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return json(req, { error: e instanceof Error ? e.message : "Something went wrong." }, status);
  }
});
