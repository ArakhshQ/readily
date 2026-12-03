import { assert, assertEquals } from "./assert.ts";
import { loadFunction, reset, setEnv, state } from "./mock.ts";
import { describe, formBody, planForPrice, verifySignature } from "../_shared/stripe.ts";

setEnv();
const billing = await loadFunction("../billing/index.ts");
const webhook = await loadFunction("../stripe-webhook/index.ts");

const UA = "11111111-1111-4111-8111-111111111111";
const UB = "22222222-2222-4222-8222-222222222222";

async function call(uid: string, body: Record<string, unknown>) {
  const res = await billing(new Request("https://fn.test/billing", { method: "POST", headers: { authorization: `Bearer ${uid}` }, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}
async function sign(payload: string, secret: string, ts: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${payload}`)));
  return [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}
let n = 0;
async function hook(type: string, object: Record<string, unknown>, opts: { secret?: string; id?: string; ts?: number } = {}) {
  const payload = JSON.stringify({ id: opts.id ?? `evt_${++n}`, type, created: Math.floor(Date.now() / 1000), data: { object } });
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const sig = await sign(payload, opts.secret ?? "whsec_secret", ts);
  const res = await webhook(new Request("https://fn.test/hook", { method: "POST", headers: { "stripe-signature": `t=${ts},v1=${sig}` }, body: payload }));
  return res.status;
}
const end = Math.floor(Date.parse("2026-12-16T00:00:00Z") / 1000);
const sub = (over: Record<string, unknown> = {}, price = "price_pro_m") => ({
  id: "sub_1",
  object: "subscription",
  status: "active",
  customer: "cus_1",
  cancel_at_period_end: false,
  cancel_at: null,
  current_period_end: end,
  items: { data: [{ id: "si_1", price: { id: price } }] },
  metadata: { user_id: UA },
  ...over,
});
/** The webhook reads subscriptions fresh from Stripe, so tests put them there. */
const live = (s: Record<string, unknown>) => {
  state.subscriptions.set(String(s.id), s);
  return s;
};
const user = (id: string, extra: Record<string, unknown> = {}) =>
  state.profiles.push({ id, plan: "free", credits: 20, paddle_customer_id: null, paddle_subscription_id: null, subscription_status: null, billing_event_at: null, ...extra });

Deno.test("Stripe signatures", async () => {
  const ts = Math.floor(Date.now() / 1000);
  const body = '{"id":"evt_1"}';
  const good = await sign(body, "whsec_x", ts);
  assert(await verifySignature(body, `t=${ts},v1=${good}`, "whsec_x"));
  assert(await verifySignature(body, `t=${ts},v1=bad,v1=${good},v0=old`, "whsec_x"), "any v1 may match (secret rotation)");
  assert(!(await verifySignature(body, `t=${ts},v1=${good}`, "whsec_other")), "wrong secret");
  assert(!(await verifySignature(body + " ", `t=${ts},v1=${good}`, "whsec_x")), "changed body");
  assert(!(await verifySignature(body, `t=${ts - 600},v1=${await sign(body, "whsec_x", ts - 600)}`, "whsec_x")), "too old");
  assert(!(await verifySignature(body, "", "whsec_x")));
  assert(!(await verifySignature(body, `t=${ts},v1=${good}`, "")), "no secret configured");
});

Deno.test("only Readily's own prices map to plans; form encoding", () => {
  assertEquals(planForPrice("price_pro_y"), { plan: "pro", interval: "year" });
  assertEquals(planForPrice("price_other"), null);
  assertEquals(planForPrice(undefined), null);
  const d = describe(sub({ cancel_at_period_end: true }, "price_basic_m") as never);
  assertEquals(d, { plan: "basic", interval: "month", status: "active", periodEnd: "2026-12-16T00:00:00.000Z", cancelAtEnd: true, itemId: "si_1" });
  // Newer Stripe answers keep the period end on the item.
  const d2 = describe({ id: "s", status: "active", customer: "c", items: { data: [{ id: "si", price: { id: "price_pro_m" }, current_period_end: end }] } });
  assertEquals(d2.periodEnd, "2026-12-16T00:00:00.000Z");
  assertEquals(decodeURIComponent(formBody({ line_items: [{ price: "p", quantity: 1 }], metadata: { a: "b" }, x: undefined })), "line_items[0][price]=p&line_items[0][quantity]=1&metadata[a]=b");
});

Deno.test("checkout: Stripe page with the right price, a customer for the account, tax and the withdrawal note", async () => {
  reset();
  user(`user-${UA}`);
  const r = await call(`user-${UA}`, { action: "checkout", plan: "pro", interval: "year", price: "price_fake" });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(r.body.url, "https://checkout.stripe.test/cs_1");
  const cust = state.stripeBodies.find((b) => b.path === "/customers")!;
  assertEquals(cust.body["email"], `user-${UA}@example.com`);
  assertEquals(cust.body["metadata[user_id]"], `user-${UA}`);
  assert(cust.body["invoice_settings[footer]"].includes("§ 19 UStG"));
  assertEquals(state.profiles[0].paddle_customer_id, "cus_new", "the customer is remembered");
  const cs = state.stripeBodies.find((b) => b.path === "/checkout/sessions")!.body;
  assertEquals(cs["mode"], "subscription");
  assertEquals(cs["line_items[0][price]"], "price_pro_y", "the price comes from the server, not the browser");
  assertEquals(cs["customer"], "cus_new");
  assertEquals(cs["subscription_data[metadata][user_id]"], `user-${UA}`);
  assertEquals(cs["automatic_tax[enabled]"], "true");
  assertEquals(cs["customer_update[address]"], "auto");
  assert(cs["custom_text[submit][message]"].includes("withdraw within 14 days"));
  assertEquals(cs["success_url"], "https://readily.test/billing/?welcome=pro");
  assertEquals(cs["cancel_url"], "https://readily.test/pricing/?canceled=1");
  // A second checkout reuses the customer.
  state.stripeBodies = [];
  await call(`user-${UA}`, { action: "checkout", plan: "basic", interval: "month" });
  assertEquals(state.stripeBodies.filter((b) => b.path === "/customers").length, 0);
  assertEquals((await call(`user-${UA}`, { action: "checkout", plan: "gold" })).status, 400);
  assertEquals((await call("nobody", { action: "checkout", plan: "pro" })).status, 401);
});

Deno.test("checkout without Stripe Tax switched on leaves tax out", async () => {
  reset();
  Deno.env.set("STRIPE_AUTOMATIC_TAX", "false");
  try {
    user(`user-${UA}`);
    await call(`user-${UA}`, { action: "checkout", plan: "basic", interval: "month" });
    const cs = state.stripeBodies.find((b) => b.path === "/checkout/sessions")!.body;
    assertEquals(cs["automatic_tax[enabled]"], undefined);
  } finally {
    Deno.env.set("STRIPE_AUTOMATIC_TAX", "true");
  }
});

Deno.test("already subscribed: another plan switches the subscription; the same plan opens the portal", async () => {
  reset();
  user(`user-${UA}`, { plan: "basic", billing_interval: "month", paddle_customer_id: "cus_1", paddle_subscription_id: "sub_1", subscription_status: "active" });
  live(sub({}, "price_basic_m"));
  const r = await call(`user-${UA}`, { action: "checkout", plan: "premium", interval: "year" });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(r.body.changed, true);
  assertEquals(r.body.url, "https://readily.test/billing/?welcome=premium");
  const up = state.stripeBodies.find((b) => b.method === "POST" && b.path === "/subscriptions/sub_1")!.body;
  assertEquals(up["items[0][id]"], "si_1");
  assertEquals(up["items[0][price]"], "price_prem_y");
  assertEquals(up["proration_behavior"], "always_invoice");
  assertEquals(up["payment_behavior"], "pending_if_incomplete");
  assertEquals(state.profiles[0].plan, "basic", "the plan only changes when Stripe confirms it");
  const same = await call(`user-${UA}`, { action: "checkout", plan: "basic", interval: "month" });
  assertEquals(same.body.url, "https://billing.stripe.test/cus_1");
  const p = await call(`user-${UA}`, { action: "portal" });
  assertEquals(p.body.url, "https://billing.stripe.test/cus_1");
  state.profiles[0].subscription_status = "past_due";
  assertEquals((await call(`user-${UA}`, { action: "checkout", plan: "pro", interval: "month" })).status, 409);
});

Deno.test("portal without a paid plan explains why", async () => {
  reset();
  user(`user-${UA}`);
  const p = await call(`user-${UA}`, { action: "portal" });
  assertEquals(p.status, 400);
  assert(String(p.body.error).includes("paid plan"));
});

Deno.test("webhook: wrong secret, old timestamp and missing signature are rejected", async () => {
  reset();
  user(UA);
  live(sub());
  assertEquals(await hook("customer.subscription.created", sub(), { secret: "wrong" }), 400);
  assertEquals(await hook("customer.subscription.created", sub(), { ts: Math.floor(Date.now() / 1000) - 3600 }), 400);
  assertEquals((await webhook(new Request("https://fn.test/hook", { method: "POST", body: "{}" }))).status, 400);
  assertEquals(state.profiles[0].plan, "free", "nothing changed");
});

Deno.test("webhook: a new subscription turns on the plan and its credits, once", async () => {
  reset();
  user(UA);
  live(sub());
  assertEquals(await hook("customer.subscription.created", sub(), { id: "evt_same" }), 200);
  assertEquals(state.profiles[0].plan, "pro");
  assertEquals(state.profiles[0].credits, 700);
  assertEquals(state.profiles[0].paddle_customer_id, "cus_1");
  assertEquals(state.profiles[0].current_period_end, "2026-12-16T00:00:00.000Z");
  state.profiles[0].credits = 5;
  assertEquals(await hook("customer.subscription.created", sub(), { id: "evt_same" }), 200); // sent again by Stripe
  assertEquals(state.profiles[0].credits, 5, "not applied twice");
});

Deno.test("webhook: notifications out of order still end with what Stripe has now", async () => {
  reset();
  user(UA);
  // "created" arrives saying incomplete, but by now the payment went through.
  live(sub());
  assertEquals(await hook("customer.subscription.created", sub({ status: "incomplete" })), 200);
  assertEquals(state.profiles[0].plan, "pro");
});

Deno.test("webhook: a price that isn't one of ours, or an unknown user, changes nothing", async () => {
  reset();
  user(UA);
  live(sub({}, "price_someone_else"));
  assertEquals(await hook("customer.subscription.created", sub()), 200);
  assertEquals(state.profiles[0].plan, "free");
  live(sub({ metadata: { user_id: UB }, customer: "cus_unknown" }));
  assertEquals(await hook("customer.subscription.created", sub()), 200);
  assertEquals(state.profiles[0].plan, "free");
});

Deno.test("webhook: renewal refills credits; failed renewal keeps the plan; cancel ends it", async () => {
  reset();
  user(UA, { plan: "premium", credits: 3, paddle_customer_id: "cus_1", paddle_subscription_id: "sub_1", subscription_status: "active" });
  live(sub({}, "price_prem_m"));
  assertEquals(await hook("invoice.paid", { id: "in_1", billing_reason: "subscription_cycle", subscription: "sub_1" }), 200);
  assertEquals(state.profiles[0].credits, 2000);
  // The first invoice doesn't refill again (subscription.created did that).
  state.profiles[0].credits = 10;
  assertEquals(await hook("invoice.paid", { id: "in_2", billing_reason: "subscription_create", subscription: "sub_1" }), 200);
  assertEquals(state.profiles[0].credits, 10);
  live(sub({ status: "past_due" }, "price_prem_m"));
  assertEquals(await hook("customer.subscription.updated", sub()), 200);
  assertEquals(state.profiles[0].plan, "premium", "Stripe is retrying the card");
  live(sub({ cancel_at_period_end: true }, "price_prem_m"));
  assertEquals(await hook("customer.subscription.updated", sub()), 200);
  assertEquals(state.profiles[0].cancel_at_period_end, true);
  // "deleted" carries the final subscription itself.
  assertEquals(await hook("customer.subscription.deleted", sub({ status: "canceled" }, "price_prem_m")), 200);
  assertEquals(state.profiles[0].plan, "free");
  assertEquals(state.profiles[0].credits, 0);
});

Deno.test("webhook: a server error lets Stripe retry the same notification", async () => {
  reset();
  user(UA, { plan: "pro", paddle_subscription_id: "sub_9", subscription_status: "active" });
  // The renewal's subscription can't be read (not in the mock), so the handler fails...
  assertEquals(await hook("invoice.paid", { id: "in_9", billing_reason: "subscription_cycle", subscription: "sub_9" }, { id: "evt_retry" }), 500);
  assertEquals(state.billing_events.length, 0, "forgotten so the retry runs");
  // ...and succeeds when Stripe retries.
  live(sub({ id: "sub_9" }));
  assertEquals(await hook("invoice.paid", { id: "in_9", billing_reason: "subscription_cycle", subscription: "sub_9" }, { id: "evt_retry" }), 200);
  assertEquals(state.profiles[0].credits, 700);
});

Deno.test("webhook: switching plans mid-month adds only the extra credits for the days left", async () => {
  reset();
  const in15 = new Date(Date.now() + 15 * 86400e3).toISOString();
  user(UA, { plan: "basic", credits: 150, credits_refresh_at: in15, paddle_customer_id: "cus_1", paddle_subscription_id: "sub_1", subscription_status: "active" });
  live(sub({}, "price_prem_m"));
  assertEquals(await hook("customer.subscription.updated", sub()), 200);
  assertEquals(state.profiles[0].plan, "premium");
  assertEquals(state.profiles[0].credits, 1050);
  live(sub({}, "price_basic_m"));
  assertEquals(await hook("customer.subscription.updated", sub()), 200);
  assertEquals(state.profiles[0].credits, 200, "a downgrade never adds credits");
});

Deno.test("webhook: a database outage asks Stripe to retry; a repeat is acknowledged once saved", async () => {
  reset();
  user(UA);
  live(sub());
  state.dbDown = true;
  assertEquals(await hook("customer.subscription.created", sub(), { id: "evt_outage" }), 503);
  assertEquals(state.billing_events.length, 0);
  state.dbDown = false;
  assertEquals(await hook("customer.subscription.created", sub(), { id: "evt_outage" }), 200);
  assertEquals(state.profiles[0].plan, "pro");
  assertEquals(await hook("customer.subscription.created", sub(), { id: "evt_outage" }), 200, "the duplicate is acknowledged");
});

Deno.test("sandbox mode: only the testers can check out", async () => {
  reset();
  Deno.env.set("STRIPE_SECRET_KEY", "rk_test_sandbox");
  Deno.env.set("STRIPE_TEST_EMAILS", `Tester@Example.com, user-${UB}@example.com`);
  try {
    user(`user-${UA}`);
    user(`user-${UB}`);
    const no = await call(`user-${UA}`, { action: "checkout", plan: "basic", interval: "month" });
    assertEquals(no.status, 403);
    assert(String(no.body.error).includes("open soon"));
    assertEquals(state.stripeBodies.length, 0, "nothing reached Stripe");
    const yes = await call(`user-${UB}`, { action: "checkout", plan: "basic", interval: "month" });
    assertEquals(yes.status, 200, JSON.stringify(yes.body));
  } finally {
    Deno.env.set("STRIPE_SECRET_KEY", "rk_live_test");
    Deno.env.delete("STRIPE_TEST_EMAILS");
  }
});

Deno.test("a customer left over from the sandbox is replaced by a new one", async () => {
  reset();
  user(`user-${UA}`, { paddle_customer_id: "cus_gone" });
  const r = await call(`user-${UA}`, { action: "checkout", plan: "pro", interval: "month" });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(state.profiles[0].paddle_customer_id, "cus_new");
  assertEquals(state.stripeBodies.find((b) => b.path === "/checkout/sessions")!.body["customer"], "cus_new");
});

// ---------------------------------------------------------------- refunds
const nowS = () => Math.floor(Date.now() / 1000);
function paying(over: Record<string, unknown> = {}, price = "price_basic_m") {
  reset();
  user(`user-${UA}`, { plan: "basic", credits: 150, paddle_customer_id: "cus_1", paddle_subscription_id: "sub_1", subscription_status: "active", billing_interval: "month", ...over });
  live(sub({}, price));
}
const invoice = (over: Record<string, unknown> = {}) =>
  state.invoices.push({ id: `in_${state.invoices.length + 1}`, subscription: "sub_1", status: "paid", amount_paid: 499, currency: "usd", billing_reason: "subscription_cycle", payment_intent: `pi_${state.invoices.length + 1}`, status_transitions: { paid_at: nowS() - 2 * 86400 }, created: nowS() - 2 * 86400, ...over });

Deno.test("refund: half of a monthly payment within 7 days; the plan runs to the end of the month", async () => {
  paying();
  invoice();
  const q = await call(`user-${UA}`, { action: "refund-quote" });
  assertEquals(q.body.eligible, true, JSON.stringify(q.body));
  assertEquals(q.body.amount, 250);
  assertEquals(q.body.left, 2);
  const r = await call(`user-${UA}`, { action: "refund" });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(r.body.amount, 250);
  const re = state.stripeBodies.find((b) => b.path === "/refunds")!;
  assertEquals(re.body.payment_intent, "pi_1");
  assertEquals(re.body.amount, "250");
  assert(state.stripeHeaders.some((h) => h["idempotency-key"] === "readily-refund-in_1"), "sent with an idempotency key");
  assertEquals(state.refunds.length, 1);
  assertEquals(state.refunds[0].status, "succeeded");
  assertEquals(state.refunds[0].email, `user-${UA}@example.com`);
  const stop = state.stripeBodies.find((b) => b.path === "/subscriptions/sub_1" && b.method === "POST")!;
  assertEquals(stop.body.cancel_at_period_end, "true", "won't renew");
  const p = state.profiles[0];
  assertEquals(p.plan, "basic", "plan stays for the month");
  assertEquals(p.credits, 150, "credits stay for the month");
  assertEquals(p.cancel_at_period_end, true);
  // Same payment again: refused, nothing more sent to Stripe.
  const again = await call(`user-${UA}`, { action: "refund" });
  assertEquals(again.status, 409);
  assert(String(again.body.error).includes("already been refunded"));
  assertEquals(state.stripeBodies.filter((b) => b.path === "/refunds").length, 1);
});

Deno.test("refund: not after 7 days, not for yearly plans, not for plan-switch charges", async () => {
  paying();
  invoice({ status_transitions: { paid_at: nowS() - 8 * 86400 }, created: nowS() - 8 * 86400 });
  let q = await call(`user-${UA}`, { action: "refund-quote" });
  assertEquals(q.body.eligible, false);
  assert(String(q.body.reason).includes("within 7 days"), q.body.reason);
  const r = await call(`user-${UA}`, { action: "refund" });
  assertEquals(r.status, 409);
  assertEquals(state.stripeBodies.filter((b) => b.path === "/refunds").length, 0);

  paying({ billing_interval: "year" }, "price_basic_y");
  invoice({ amount_paid: 4900 });
  q = await call(`user-${UA}`, { action: "refund-quote" });
  assertEquals(q.body.eligible, false);
  assert(String(q.body.reason).includes("Yearly plans can't be refunded"), q.body.reason);

  paying();
  invoice({ billing_reason: "subscription_update", amount_paid: 700 });
  q = await call(`user-${UA}`, { action: "refund-quote" });
  assertEquals(q.body.eligible, false, "a plan-switch top-up isn't a monthly payment");

  reset();
  user(`user-${UA}`);
  q = await call(`user-${UA}`, { action: "refund-quote" });
  assertEquals(q.body.eligible, false);
  assert(String(q.body.reason).includes("don't have a paid plan"));
});

Deno.test("refund: at most two per person, counted by email too", async () => {
  paying();
  invoice();
  state.refunds.push({ id: "r1", user_id: `user-${UA}`, email: `user-${UA}@example.com`, invoice_id: "in_old1", status: "succeeded" });
  let q = await call(`user-${UA}`, { action: "refund-quote" });
  assertEquals(q.body.eligible, true);
  assertEquals(q.body.left, 1);
  // A second one from an earlier, deleted account with the same email.
  state.refunds.push({ id: "r2", user_id: null, email: `user-${UA}@example.com`, invoice_id: "in_old2", status: "succeeded" });
  q = await call(`user-${UA}`, { action: "refund-quote" });
  assertEquals(q.body.eligible, false);
  assert(String(q.body.reason).includes("2 refunds"), q.body.reason);
  const r = await call(`user-${UA}`, { action: "refund" });
  assertEquals(r.status, 409);
  assertEquals(state.stripeBodies.filter((b) => b.path === "/refunds").length, 0);
});

Deno.test("refund: if Stripe won't refund (key without the permission), nothing is recorded and the plan keeps renewing", async () => {
  paying();
  invoice();
  state.stripeRefundFails = true;
  const r = await call(`user-${UA}`, { action: "refund" });
  assertEquals(r.status, 503);
  assert(String(r.body.error).includes("Email us"), r.body.error);
  assert(!String(r.body.error).includes("rk_"), "no key details shown");
  assertEquals(state.refunds.length, 0, "the claim is undone so it can be tried again");
  assertEquals(state.stripeBodies.filter((b) => b.path === "/subscriptions/sub_1" && b.method === "POST").length, 0);
  assertEquals(state.profiles[0].cancel_at_period_end ?? false, false);
});
