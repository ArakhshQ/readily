// Stripe tells Readily about payments here. This is the only place a plan changes.
// Every notification is checked against STRIPE_WEBHOOK_SECRET before anything happens.
// Deploy without the login check (Stripe signs its requests instead):
//   supabase functions deploy stripe-webhook --no-verify-jwt
import { HttpError, env } from "../_shared/http.ts";
import * as db from "../_shared/db.ts";
import { describe, stripe, verifySignature, type Subscription } from "../_shared/stripe.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Event {
  id: string;
  type: string;
  created: number;
  data: { object: Record<string, unknown> };
}

/** The Readily account a subscription belongs to: from the checkout, or a known Stripe customer. */
async function userFor(sub: Subscription): Promise<string | null> {
  const fromCheckout = String(sub.metadata?.user_id ?? "");
  if (UUID.test(fromCheckout)) {
    const [p] = await db.select<{ id: string }>("profiles", `select=id&id=eq.${fromCheckout}`);
    if (p) return p.id;
  }
  if (sub.customer) {
    const [p] = await db.select<{ id: string }>("profiles", `select=id&paddle_customer_id=eq.${encodeURIComponent(sub.customer)}`);
    if (p) return p.id;
  }
  return null;
}

async function apply(sub: Subscription, newPeriod: boolean) {
  const user = await userFor(sub);
  if (!user) {
    console.error(`No Readily account for Stripe subscription ${sub.id}`);
    return;
  }
  const d = describe(sub);
  if (!d.plan) {
    console.error(`Subscription ${sub.id} uses a price that isn't one of Readily's plans; ignored.`);
    return;
  }
  // The database function's name is from the Paddle days; it works the same for Stripe.
  const result = await db.rpc<string>("apply_paddle_subscription", {
    p_user: user,
    p_plan: d.plan,
    p_interval: d.interval,
    p_status: d.status,
    p_period_end: d.periodEnd,
    p_customer: sub.customer ?? null,
    p_subscription: sub.id,
    p_cancel_at_end: d.cancelAtEnd,
    p_new_period: newPeriod,
    p_event_at: new Date().toISOString(),
  });
  if (result !== "applied") console.log(`Subscription ${sub.id}: ${result}, not applied`);
}

/** Stripe can send notifications out of order, so the subscription is always read fresh. */
const fresh = (id: string) => stripe<Subscription>("GET", `/subscriptions/${id}`);

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });
  const raw = await req.text();
  const ok = await verifySignature(raw, req.headers.get("stripe-signature") ?? "", env("STRIPE_WEBHOOK_SECRET"));
  if (!ok) return new Response("bad signature", { status: 400 });
  const event = JSON.parse(raw) as Event;
  if (!event.id || !event.type) return new Response("not an event", { status: 400 });

  // Each notification is applied once, even if Stripe sends it again. Only a "this event is
  // already saved" answer means it was handled; any other database problem returns an error
  // so Stripe tries again later instead of the event being lost.
  try {
    await db.insert("billing_events", { id: event.id, type: event.type });
  } catch (e) {
    if (e instanceof HttpError && e.status === 409) return new Response("already handled", { status: 200 });
    console.error(e);
    return new Response("database unavailable, retry", { status: 503 });
  }

  try {
    const obj = event.data.object;
    if (event.type.startsWith("customer.subscription.")) {
      // created: a new plan starts with its full allowance. Other updates keep the credits
      // unless the plan itself changed (handled in the database).
      const sub = event.type === "customer.subscription.deleted" ? (obj as unknown as Subscription) : await fresh(String(obj.id));
      await apply(sub, event.type === "customer.subscription.created");
    } else if (event.type === "invoice.paid") {
      // A renewal was paid: refill the credits. (The first invoice is covered by "created".)
      const inv = obj as { billing_reason?: string; subscription?: string | null };
      if (inv.billing_reason === "subscription_cycle" && inv.subscription) {
        await apply(await fresh(inv.subscription), true);
      }
    }
  } catch (e) {
    // Let Stripe retry: forget the event so the retry is processed.
    await db.remove("billing_events", `id=eq.${encodeURIComponent(event.id)}`).catch(() => {});
    console.error(e);
    return new Response("error", { status: 500 });
  }
  return new Response("ok", { status: 200 });
});
