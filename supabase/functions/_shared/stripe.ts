// Stripe: takes the payments for Readily's plans. The business is the seller; Stripe
// moves the money and Stripe Tax watches the tax limits. Plain HTTP, no SDK.
// Secrets (saved by the "Set up Stripe" GitHub workflow):
//   STRIPE_SECRET_KEY              restricted key (rk_live_…) or secret key (sk_live_…)
//   STRIPE_WEBHOOK_SECRET          signs Stripe's notifications to stripe-webhook (whsec_…)
//   STRIPE_PRICE_<PLAN>_<INTERVAL> e.g. STRIPE_PRICE_PRO_YEAR=price_…
//   STRIPE_AUTOMATIC_TAX           "true" once Stripe Tax is switched on
//   STRIPE_INVOICE_FOOTER          optional line on every invoice (small-business note)
import { HttpError, env } from "./http.ts";

const API = "https://api.stripe.com/v1";
// Pinned so Stripe's answers keep the shape this code reads (current_period_end on the subscription).
export const STRIPE_VERSION = "2024-06-20";

export const PLANS = ["basic", "pro", "premium"] as const;
export const INTERVALS = ["month", "year"] as const;
export type Plan = (typeof PLANS)[number];
export type Interval = (typeof INTERVALS)[number];

function encode(obj: Record<string, unknown>, prefix = "", out: string[] = []): string[] {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) =>
        item !== null && typeof item === "object"
          ? encode(item as Record<string, unknown>, `${key}[${i}]`, out)
          : out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`),
      );
    } else if (typeof v === "object") encode(v as Record<string, unknown>, key, out);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out;
}
/** Stripe takes form fields like line_items[0][price]=… */
export const formBody = (obj: Record<string, unknown>) => encode(obj).join("&");

export async function stripe<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: Record<string, unknown>,
  opts: { idempotencyKey?: string } = {},
): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env("STRIPE_SECRET_KEY")}`,
      "Stripe-Version": STRIPE_VERSION,
      ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      // Sent again with the same key, Stripe returns the first answer instead of acting twice.
      ...(opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : {}),
    },
    body: body ? formBody(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) {
    console.error("stripe", method, path, res.status, data?.error?.message ?? "");
    if (res.status === 403 || /required permissions/i.test(data?.error?.message ?? "")) {
      throw new HttpError(503, "The payment service isn't set up for this yet.");
    }
    throw new HttpError(res.status === 404 ? 404 : 502, `The payment service said: ${data?.error?.message ?? `error ${res.status}`}`);
  }
  return data as T;
}

export function priceFor(plan: Plan, interval: Interval): string {
  const id = Deno.env.get(`STRIPE_PRICE_${plan.toUpperCase()}_${interval.toUpperCase()}`);
  if (!id) throw new HttpError(503, "Paid plans aren't set up yet. Please try again later.");
  return id;
}

/** Which Readily plan a Stripe price belongs to (only our own six prices count). */
export function planForPrice(priceId: string | undefined): { plan: Plan; interval: Interval } | null {
  if (!priceId) return null;
  for (const plan of PLANS) {
    for (const interval of INTERVALS) {
      if (Deno.env.get(`STRIPE_PRICE_${plan.toUpperCase()}_${interval.toUpperCase()}`) === priceId) return { plan, interval };
    }
  }
  return null;
}

/** Checks the Stripe-Signature header ("t=…,v1=…"): HMAC-SHA256 of "t.rawBody". */
export async function verifySignature(raw: string, header: string, secret: string, toleranceSec = 300, now = Date.now()): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = parts.find(([k]) => k === "t")?.[1];
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!t || !/^\d+$/.test(t) || !sigs.length) return false;
  if (Math.abs(now / 1000 - Number(t)) > toleranceSec) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${raw}`)));
  const expected = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  return sigs.some((s) => timingSafeEqual(s, expected));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export interface Subscription {
  id: string;
  status: string;
  customer: string;
  cancel_at_period_end?: boolean;
  cancel_at?: number | null;
  current_period_end?: number | null;
  metadata?: Record<string, string> | null;
  items?: { data?: { id?: string; price?: { id?: string }; current_period_end?: number }[] };
}

export function describe(sub: Subscription) {
  const item = sub.items?.data?.[0];
  const match = planForPrice(item?.price?.id);
  const end = sub.current_period_end ?? item?.current_period_end ?? null;
  return {
    plan: match?.plan ?? null,
    interval: match?.interval ?? null,
    status: sub.status,
    periodEnd: end ? new Date(end * 1000).toISOString() : null,
    cancelAtEnd: Boolean(sub.cancel_at_period_end || sub.cancel_at),
    itemId: item?.id ?? null,
  };
}
