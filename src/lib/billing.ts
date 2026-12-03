// Paid plans through Stripe. The checkout and "Manage billing" are Stripe's own secure
// pages: card and PayPal details are typed there, never into Readily. Turned on with
// NEXT_PUBLIC_PAYMENTS_ENABLED=true once Stripe is set up (see docs/STRIPE.md); until
// then the plan buttons collect a waitlist.
import { getSupabase } from "./supabase";
import type { PaidPlanId } from "./plans";

export const paymentsEnabled = process.env.NEXT_PUBLIC_PAYMENTS_ENABLED === "true";
export type Interval = "month" | "year";

async function call(body: object, needsUrl = true): Promise<{ url?: string; changed?: boolean } & Record<string, unknown>> {
  const sb = await getSupabase();
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Log in first.");
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/+$/, "");
  const res = await fetch(`${base}/functions/v1/billing`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "" },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error("Couldn't reach the payment service. Check your connection and try again.");
  });
  const json = (await res.json().catch(() => ({}))) as { url?: string; changed?: boolean; error?: string } & Record<string, unknown>;
  if (!res.ok || (needsUrl && !json.url)) throw new Error(json.error || (needsUrl ? "The payment page couldn't be opened. Try again in a moment." : "Something went wrong. Try again in a moment."));
  return json;
}

/** Goes to Stripe's checkout for a plan. If the user already pays, switches their plan instead. */
export async function startCheckout(plan: PaidPlanId, interval: Interval): Promise<void> {
  const r = await call({ action: "checkout", plan, interval });
  window.location.href = r.url!;
}

/** Opens Stripe's customer portal: payment method, invoices, switch plan, cancel. */
export async function openPortal(): Promise<void> {
  const r = await call({ action: "portal" });
  window.location.href = r.url!;
}

export type RefundQuote =
  | { eligible: true; amount: number; currency: string; paidAt: string; endsAt: string | null; left: number }
  | { eligible: false; reason: string };

/** What a refund would be right now under the refund policy (half of a monthly payment within 7 days). */
export async function refundQuote(): Promise<RefundQuote> {
  return (await call({ action: "refund-quote" }, false)) as unknown as RefundQuote;
}

/** Asks for that refund. Stripe sends the money back; the plan runs to the end of the month. */
export async function requestRefund(): Promise<{ amount: number; currency: string; endsAt: string | null }> {
  return (await call({ action: "refund" }, false)) as unknown as { amount: number; currency: string; endsAt: string | null };
}

export const money = (cents: number, currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
