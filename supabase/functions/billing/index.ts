// Starts a Stripe checkout for a plan, switches an existing subscription to another plan,
// or opens Stripe's customer portal (payment method, invoices, cancel).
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
            message: `By subscribing, you ask us to start your plan straight away. You can still withdraw within 14 days and then pay only for the part already used (${site()}/refunds/#withdrawal). Renews every ${interval} until you cancel in Manage billing. Terms: ${site()}/terms/`,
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
