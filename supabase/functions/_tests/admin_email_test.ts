import { assert, assertEquals } from "./assert.ts";
import { loadFunction, reset, setEnv, state } from "./mock.ts";
import { toHtml } from "../_shared/email.ts";

setEnv();
Deno.env.set("BREVO_API_KEY", "xkeysib-test");
const fn = await loadFunction("../admin-email/index.ts");

const ADMIN = "user-admin";
const BOB = "33333333-3333-4333-8333-333333333333";

async function call(uid: string, body: Record<string, unknown>) {
  const res = await fn(new Request("https://fn.test/admin-email", { method: "POST", headers: { authorization: `Bearer ${uid}` }, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}
function setup() {
  reset();
  state.admins.push({ user_id: ADMIN });
  state.profiles.push({ id: BOB, full_name: "Bob Stone", plan: "free" });
}

Deno.test("admin email: sends from support@ to the account's own address, and logs it", async () => {
  setup();
  const r = await call(ADMIN, { action: "send", user_id: BOB, subject: "  Your   job is fixed ", message: "Hi Bob,\n\nTry again: https://readilytools.com/translate-subtitles/\n\n<b>Thanks</b>" });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(r.body.to, `${BOB}@example.com`);
  const b = state.brevoBodies[0] as Record<string, any>;
  assertEquals(b.key, "xkeysib-test");
  assertEquals(b.sender.email, "support@readilytools.com");
  assertEquals(b.replyTo.email, "support@readilytools.com");
  assertEquals(b.to, [{ email: `${BOB}@example.com`, name: "Bob Stone" }]);
  assertEquals(b.subject, "Your job is fixed");
  assert(String(b.htmlContent).includes('<a href="https://readilytools.com/translate-subtitles/"'), "links clickable");
  assert(String(b.htmlContent).includes("&lt;b&gt;Thanks&lt;/b&gt;"), "html escaped");
  assert(String(b.textContent).startsWith("Hi Bob,"));
  assertEquals(state.admin_emails.length, 1);
  assertEquals(state.admin_emails[0].status, "sent");
  assertEquals(state.admin_emails[0].sent_by, ADMIN);
  const h = await call(ADMIN, { action: "history" });
  assertEquals(h.body.emails.length, 1);
});

Deno.test("admin email: only admins, only real accounts, no address from the page", async () => {
  setup();
  assertEquals((await call("user-bob", { action: "send", user_id: BOB, subject: "x", message: "y" })).status, 403);
  assertEquals((await call("user-bob", { action: "history" })).status, 403);
  assertEquals((await call(ADMIN, { action: "send", user_id: "44444444-4444-4444-8444-444444444444", subject: "x", message: "y" })).status, 404);
  assertEquals((await call(ADMIN, { action: "send", user_id: "someone@evil.com", subject: "x", message: "y" })).status, 400);
  const spoof = await call(ADMIN, { action: "send", user_id: BOB, email: "victim@example.org", subject: "x", message: "y" });
  assertEquals(spoof.status, 200);
  assertEquals((state.brevoBodies[0] as Record<string, any>).to[0].email, `${BOB}@example.com`, "the address from the page is ignored");
  assertEquals((await call(ADMIN, { action: "send", user_id: BOB, subject: "", message: "y" })).status, 400);
  assertEquals((await call(ADMIN, { action: "send", user_id: BOB, subject: "x", message: " " })).status, 400);
  assertEquals((await call(ADMIN, { action: "send", user_id: BOB, subject: "x".repeat(151), message: "y" })).status, 400);
});

Deno.test("admin email: Brevo problems are explained and logged as not sent", async () => {
  setup();
  state.brevoError = { status: 400, message: "Sender is not valid" };
  const r = await call(ADMIN, { action: "send", user_id: BOB, subject: "Hi", message: "Hello" });
  assertEquals(r.status, 502);
  assert(String(r.body.error).includes("Senders"), r.body.error);
  assertEquals(state.admin_emails[0].status, "failed");
  state.brevoError = { status: 401, message: "Key not found" };
  assert(String((await call(ADMIN, { action: "send", user_id: BOB, subject: "Hi", message: "Hello" })).body.error).includes("xkeysib-"));
  state.brevoError = { status: 401, message: "We have detected you are using an unrecognised IP address 1.2.3.4." };
  assert(String((await call(ADMIN, { action: "send", user_id: BOB, subject: "Hi", message: "Hello" })).body.error).includes("Authorised IPs"));
  Deno.env.delete("BREVO_API_KEY");
  state.brevoError = null;
  const r2 = await call(ADMIN, { action: "send", user_id: BOB, subject: "Hi", message: "Hello" });
  assertEquals(r2.status, 503);
  assert(String(r2.body.error).includes("BREVO_API_KEY"));
  Deno.env.set("BREVO_API_KEY", "xkeysib-test");
});

Deno.test("admin email: daily limit", async () => {
  setup();
  for (let i = 0; i < 100; i++) state.admin_emails.push({ id: `e${i}`, status: "sent", created_at: new Date().toISOString() });
  const r = await call(ADMIN, { action: "send", user_id: BOB, subject: "Hi", message: "Hello" });
  assertEquals(r.status, 429);
  assertEquals(state.brevoBodies.length, 0);
});

Deno.test("admin email: html is escaped and paragraphs kept", () => {
  const h = toHtml("Line one\nline two\n\nNew <script>alert(1)</script> para");
  assert(h.includes("Line one<br>line two"));
  assert(!h.includes("<script>"));
});
