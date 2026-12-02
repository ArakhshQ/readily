// One-time Stripe setup for Readily. Creates the Basic, Pro and Premium products with
// monthly and yearly prices, the webhook that tells Readily about payments, and the
// customer portal (Manage billing). Safe to run again: what already exists is reused.
//
//   STRIPE_SECRET_KEY=rk_live_... node scripts/stripe-setup.mjs https://YOUR-PROJECT.supabase.co https://readilytools.com --save-to stripe.env [--small-business]
//
// --small-business adds the German small-business line (§ 19 UStG) to every invoice.
// Never prints secret values. With --save-to, writes them to a file for `supabase secrets set --env-file`.

const KEY = process.env.STRIPE_SECRET_KEY ?? "";
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const saveAt = args.indexOf("--save-to");
const envFile = saveAt >= 0 ? args[saveAt + 1] : null;
const [supabaseUrl, siteUrlRaw] = args.filter((a, i) => !a.startsWith("--") && (saveAt < 0 || i !== saveAt + 1));

if (!KEY || !supabaseUrl || !siteUrlRaw) {
  console.error("Usage: STRIPE_SECRET_KEY=rk_live_... node scripts/stripe-setup.mjs https://YOUR-PROJECT.supabase.co https://your-site.com [--save-to stripe.env] [--small-business]");
  process.exit(1);
}
if (!/^(sk|rk)_(live|test)_/.test(KEY)) {
  console.error("That doesn't look like a Stripe key. It should start with rk_live_ (restricted key) or sk_live_.");
  process.exit(1);
}
const test = /^(sk|rk)_test_/.test(KEY);
const siteUrl = siteUrlRaw.replace(/\/+$/, "");
const API = process.env.STRIPE_API_BASE ?? "https://api.stripe.com/v1";
const VERSION = "2024-06-20";

const PLANS = [
  { id: "basic", name: "Readily Basic", month: 499, year: 4900, description: "Pro-quality on-device tools, PDF to Word, searchable scans and 200 AI credits a month." },
  { id: "pro", name: "Readily Pro", month: 1199, year: 11900, description: "Studio voice, subtitles, translation, photo restoration and 700 AI credits a month." },
  { id: "premium", name: "Readily Premium", month: 2999, year: 29900, description: "Best-quality AI voice, dubbing, video and image AI and 2,000 AI credits a month." },
];
const EVENTS = [
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.paid",
];

function encode(obj, prefix = "", out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((item, i) => (item !== null && typeof item === "object" ? encode(item, `${key}[${i}]`, out) : out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`)));
    else if (typeof v === "object") encode(v, key, out);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out;
}

async function stripe(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Stripe-Version": VERSION,
      ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: body ? encode(body).join("&") : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message ?? `HTTP ${res.status}`;
    const hint = res.status === 403 || /permission/i.test(msg) ? " (the restricted key is missing a permission; see docs/STRIPE.md)" : "";
    throw new Error(`${method} ${path}: ${msg}${hint}`);
  }
  return data;
}

async function listAll(path) {
  const out = [];
  let after = null;
  for (;;) {
    const sep = path.includes("?") ? "&" : "?";
    const page = await stripe("GET", `${path}${sep}limit=100${after ? `&starting_after=${after}` : ""}`);
    out.push(...(page.data ?? []));
    if (!page.has_more || !page.data?.length) return out;
    after = page.data[page.data.length - 1].id;
  }
}

console.log(`Setting up Stripe (${test ? "TEST mode" : "LIVE"})…\n`);
const secrets = {};

// Products and prices. Prices include any tax ("inclusive"), so $4.99 stays $4.99.
const products = await listAll("/products?active=true");
const portalProducts = [];
for (const plan of PLANS) {
  let product = products.find((p) => p.metadata?.readily_plan === plan.id);
  if (!product) {
    product = await stripe("POST", "/products", {
      name: plan.name,
      description: plan.description,
      tax_code: "txcd_10103000", // software as a service, personal use
      metadata: { readily_plan: plan.id },
    });
    console.log(`  created product ${plan.name}`);
  } else {
    console.log(`  found product ${plan.name}`);
  }
  const priceIds = [];
  for (const interval of ["month", "year"]) {
    const lookup = `readily_${plan.id}_${interval}_${plan[interval]}`;
    let price = (await stripe("GET", `/prices?active=true&lookup_keys[0]=${lookup}`)).data?.[0];
    if (!price) {
      price = await stripe("POST", "/prices", {
        product: product.id,
        currency: "usd",
        unit_amount: plan[interval],
        recurring: { interval },
        tax_behavior: "inclusive",
        lookup_key: lookup,
        nickname: `${plan.name.replace("Readily ", "")} (${interval === "year" ? "yearly" : "monthly"})`,
        metadata: { readily_plan: plan.id, readily_interval: interval },
      });
      console.log(`    created price $${(plan[interval] / 100).toFixed(2)}/${interval}`);
    } else {
      console.log(`    found price $${(plan[interval] / 100).toFixed(2)}/${interval}`);
    }
    priceIds.push(price.id);
    secrets[`STRIPE_PRICE_${plan.id.toUpperCase()}_${interval.toUpperCase()}`] = price.id;
  }
  portalProducts.push({ product: product.id, prices: priceIds });
}

// Webhook. Stripe shows the signing secret only when the endpoint is created, so an
// existing one is replaced.
const hookUrl = `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/stripe-webhook`;
for (const old of (await listAll("/webhook_endpoints")).filter((w) => w.url === hookUrl)) {
  await stripe("DELETE", `/webhook_endpoints/${old.id}`);
  console.log("\n  replaced the old webhook");
}
const hook = await stripe("POST", "/webhook_endpoints", { url: hookUrl, enabled_events: EVENTS, api_version: VERSION, description: "Readily plans" });
if (!hook.secret) {
  console.error("Stripe didn't return the webhook's signing secret. Stopping, because every payment notification would be rejected.");
  process.exit(1);
}
secrets.STRIPE_WEBHOOK_SECRET = hook.secret;
console.log(`  webhook ready: ${hookUrl}`);

// Customer portal ("Manage billing"): card, invoices, switch plan, cancel at period end.
const portal = {
  business_profile: { headline: "Readily: manage your plan", privacy_policy_url: `${siteUrl}/privacy/`, terms_of_service_url: `${siteUrl}/terms/` },
  default_return_url: `${siteUrl}/dashboard/`,
  features: {
    customer_update: { enabled: true, allowed_updates: ["email", "address", "tax_id"] },
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: { enabled: true, mode: "at_period_end", cancellation_reason: { enabled: true, options: ["too_expensive", "unused", "missing_features", "switched_service", "other"] } },
    subscription_update: { enabled: true, default_allowed_updates: ["price"], proration_behavior: "always_invoice", products: portalProducts },
  },
};
const configs = await listAll("/billing_portal/configurations?is_default=true");
if (configs[0]) {
  await stripe("POST", `/billing_portal/configurations/${configs[0].id}`, portal);
  console.log("  customer portal updated");
} else {
  await stripe("POST", "/billing_portal/configurations", portal);
  console.log("  customer portal created");
}

// Stripe Tax: on only if the account has switched it on (Settings > Tax).
let taxOn = false;
try {
  const tax = await stripe("GET", "/tax/settings");
  taxOn = tax.status === "active";
} catch (e) {
  console.log(`  couldn't read the tax settings (${e.message})`);
}
secrets.STRIPE_AUTOMATIC_TAX = taxOn ? "true" : "false";
console.log(taxOn ? "  Stripe Tax is on: checkout will work out tax" : "  Stripe Tax isn't switched on yet (Settings > Tax); checkout runs without it");

if (flag("--small-business")) {
  secrets.STRIPE_INVOICE_FOOTER = "Gemäß § 19 UStG wird keine Umsatzsteuer berechnet. (Small business: no VAT charged under § 19 UStG.)";
  console.log("  invoices will carry the small-business (§ 19 UStG) line");
}

// Sandbox: only these accounts (repository secret STRIPE_TEST_EMAILS, comma-separated) can check out.
if (test) {
  const testers = (process.env.STRIPE_TEST_EMAILS ?? "").trim();
  if (!testers) console.log("  sandbox key: add the STRIPE_TEST_EMAILS secret so your test account can check out");
  else console.log(`  sandbox: ${testers.split(",").length} tester account(s) can check out`);
  if (testers) secrets.STRIPE_TEST_EMAILS = testers;
}

secrets.STRIPE_SECRET_KEY = KEY;
secrets.SITE_URL = siteUrl;

if (envFile) {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(envFile, Object.entries(secrets).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join("\n") + "\n", { mode: 0o600 });
  console.log(`\nDone. Saving on the server: ${Object.keys(secrets).join(", ")}`);
} else {
  console.log("\nDone. Price IDs (these are not secret):");
  for (const [k, v] of Object.entries(secrets)) if (k.startsWith("STRIPE_PRICE_")) console.log(`  ${k}=${v}`);
  console.log("Save the key and webhook secret with --save-to and `supabase secrets set --env-file`.");
}
