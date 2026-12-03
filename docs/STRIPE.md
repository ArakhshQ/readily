# Payments with Stripe

Readily's paid plans are sold by the business (the partner in Germany). Stripe takes the
card payments, sends receipts and invoices, and pays out to the business bank account.
The code is ready; this is the setup, in the order to do it.

**Who does what:** the partner opens and owns the Stripe account and is the only person
who logs in to it (on their own phone or computer, in Germany). The developer never logs in
to Stripe. After the partner's part, everything runs from GitHub with an API key.

## 1. Business and tax basics (partner, before the first sale)

1. **Gewerbeanmeldung** at the local Gewerbeamt (often online).
2. **Fragebogen zur steuerlichen Erfassung** on ELSTER within a month. Choosing the
   **Kleinunternehmerregelung (§ 19 UStG)** means no VAT is charged; confirm with the
   Finanzamt or a Steuerberater.
3. Later, not now: the yearly income tax return; EU VAT (OSS) only once sales to private
   customers in other EU countries pass €10,000 a year; a UK VAT registration if UK customers
   come (ask the Steuerberater).

## 2. The Stripe account (partner, about 30 minutes, the developer can guide on a call)

1. Go to **dashboard.stripe.com/register**, sign up with the partner's email, country
   **Germany**. Turn on two-step login when asked.
2. **Activate payments** (the banner on the Home page): business type **Individual / sole
   proprietorship (Einzelunternehmen)**, the partner's name, date of birth, home address and
   phone, ID photo (and selfie if asked), the **IBAN** for payouts.
   - Website: `https://readilytools.com`
   - What you sell: *Online file tools (PDF, image, video, audio). Free tools plus optional
     monthly or yearly subscriptions that add advanced tools and AI credits.*
   - Statement descriptor (shown on card statements): `READILY`
   - Support email: `support@readilytools.com`
3. **Settings → Tax** (optional but recommended): enter the business address as the origin
   address and save. Don't add any registrations while the business is a Kleinunternehmer.
   Stripe then only watches the limits and warns when one is reached; it costs nothing.
4. **Settings → Customer emails**: turn on **Successful payments** and **Refunds**.
5. **Settings → Payment methods** (optional): turn on PayPal, SEPA Direct Debit or others.
6. **Developers → API keys → Create restricted key**, name `Readily GitHub`, with these set to
   **Write**: Products, Prices, Customers, Checkout Sessions, Subscriptions, Customer portal,
   Webhook Endpoints, Refunds; and **Read**: Invoices, Tax Settings. Create it and copy the key
   (`rk_live_…`); Stripe shows it once.
7. Send that key to the developer privately (Signal with disappearing messages, or read it out
   on a call). Never by email, never in any AI chat.

## 3. Connect it (developer)

1. GitHub → readily → **Settings → Secrets and variables → Actions → New repository secret**:
   `STRIPE_SECRET_KEY` = the key. Then delete the message it came in.
2. **Actions → Set up Stripe → Run workflow**. Tick **Small business** if the Kleinunternehmer
   rule was chosen. It creates the three plans (monthly and yearly prices), the webhook and
   the Manage billing portal, and saves everything on the server.
3. **Actions → Deploy AI server → Run workflow**.
4. Render → readily → **Environment**:
   - `NEXT_PUBLIC_PAYMENTS_ENABLED` = `true`
   - `NEXT_PUBLIC_SMALL_BUSINESS` = `true` (Kleinunternehmer only)
   - `NEXT_PUBLIC_BUSINESS_NAME`, `NEXT_PUBLIC_BUSINESS_ADDRESS` (`Street 1; 12345 City; Deutschland`),
     `NEXT_PUBLIC_SUPABASE_REGION` if not set yet

   Save, then **Manual Deploy → Deploy latest commit**.

## Testing in a Stripe sandbox first (optional)

1. Partner: in Stripe, switch to the **sandbox** (top-left account menu), create a restricted key
   there the same way (it starts with `rk_test_`) and send it over.
2. GitHub secrets: `STRIPE_SECRET_KEY` = the sandbox key, and `STRIPE_TEST_EMAILS` = the email of
   the Readily account you'll test with (comma-separated for several). Run **Set up Stripe**.
3. Render: `NEXT_PUBLIC_PAYMENTS_ENABLED` = `test`. Visitors still see the waitlist; you open
   `readilytools.com/pricing/?testpay=1` to see the buy buttons. Only the test emails can check out.
4. Pay with Stripe's test card `4242 4242 4242 4242`, any future date, any 3 digits. Check the plan
   switches on, Manage billing opens, and cancelling moves the account back to Free.
5. To go live: replace `STRIPE_SECRET_KEY` with the live key, run **Set up Stripe** again, and set
   `NEXT_PUBLIC_PAYMENTS_ENABLED` = `true` on Render.

## 4. Test with one real purchase

1. Log in to readilytools.com, go to Pricing, buy **Basic monthly** with a real card (the
   partner's is fine).
2. Check: the welcome page switches to Basic, the dashboard shows 200 credits, and
   **Manage billing** opens Stripe's page.
3. Partner, in the Stripe app or dashboard: **Payments** → the payment → **Refund**, then
   **Subscriptions** → the subscription → **Cancel immediately**. The account goes back to Free.

## Refund policy (automatic)

The policy on /refunds/: monthly plans get **half** of a payment back if asked within **7 days**
of it, at most **twice per person**; the plan and its credits stay until the end of that month
and then it doesn't renew. **Yearly plans aren't refunded.** Customers ask with "Request a
refund" on their dashboard; the billing function checks the rules and makes the refund in
Stripe, so nobody has to do it by hand and nobody gets a full refund by mistake.

For this the restricted key needs **Refunds: Write**. To add it to the existing key (the key
itself doesn't change): Developers → API keys → **⋯** next to "Readily GitHub" → **Edit key** →
Refunds: **Write** → Save. Without it, the button tells the customer to email instead.

Stripe has no setting that limits refunds: customers can't refund themselves, only the account
owner can (and the app, with the key above). Card disputes (chargebacks) go through the
customer's bank and can't be switched off; answer them in Stripe with the customer's usage.

## Day to day (partner, in the Stripe phone app)

- Don't refund by hand except for the cases below; send customers to "Request a refund".
- A charge made by mistake or twice: Payments → the payment → Refund the full amount.
- A **withdrawal** (Widerruf, an EU customer's legal right within 14 days of buying): refund
  the payment minus the share already used (e.g. used 3 of 30 days → keep 10%), then
  Subscriptions → the subscription → **Cancel immediately** so the plan and credits end.
- Payouts arrive in the bank account automatically (weekly or daily, set in Settings → Payouts).
- If Stripe asks for more information, answer it the same week.

## How it works

- `supabase/functions/billing`: opens Stripe Checkout for a plan (price chosen on the server),
  switches an existing subscription with proration, or opens the customer portal.
- `supabase/functions/stripe-webhook`: checks Stripe's signature, applies each notification
  once, reads the subscription fresh (Stripe doesn't promise order), refills credits on paid
  renewals, keeps the plan while a failed payment is retried.
- `scripts/stripe-setup.mjs` + the "Set up Stripe" workflow: products, prices (USD, tax
  included), webhook, portal; saves secrets on Supabase without printing them.
- Database columns are still called `paddle_*` from the earlier Paddle setup; they hold Stripe ids.
