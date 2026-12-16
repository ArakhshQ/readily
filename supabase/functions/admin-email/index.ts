// The admin page's "Email this user": sends one message from support@ to a Readily
// account, and lists what was sent. Only admins (the admins table) can use it, and only
// existing accounts can be emailed: the address is looked up here, never taken from the page.
import { HttpError, cors, json } from "../_shared/http.ts";
import * as db from "../_shared/db.ts";
import { sendEmail } from "../_shared/email.ts";

/** Brevo's free plan sends 300 emails a day, shared with sign-up emails. */
export const DAILY_LIMIT = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Sent {
  id: string;
  user_id: string | null;
  to_email: string;
  subject: string;
  body: string;
  status: string;
  error: string | null;
  created_at: string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const me = await db.userFromRequest(req);
    const admin = await db.select<{ user_id: string }>("admins", `select=user_id&user_id=eq.${me.id}`);
    if (!admin.length) throw new HttpError(403, "Only Readily's admins can do this.");
    const body = (await req.json().catch(() => ({}))) as { action?: string; user_id?: string; subject?: string; message?: string };

    if (body.action === "history") {
      const filter = body.user_id && UUID.test(body.user_id) ? `&user_id=eq.${body.user_id}` : "";
      const rows = await db.select<Sent>("admin_emails", `select=id,user_id,to_email,subject,body,status,error,created_at${filter}&order=created_at.desc&limit=100`);
      return json(req, { emails: rows });
    }

    if (body.action === "send") {
      const userId = String(body.user_id ?? "");
      if (!UUID.test(userId)) throw new HttpError(400, "Pick a user first.");
      const subject = String(body.subject ?? "").trim().replace(/\s+/g, " ");
      const message = String(body.message ?? "").replace(/\r\n/g, "\n").trim();
      if (!subject) throw new HttpError(400, "Add a subject.");
      if (subject.length > 150) throw new HttpError(400, "Keep the subject under 150 characters.");
      if (!message) throw new HttpError(400, "Write a message.");
      if (message.length > 10_000) throw new HttpError(400, "Keep the message under 10,000 characters.");

      const today = new Date().toISOString().slice(0, 10);
      const sentToday = await db.select<{ id: string }>("admin_emails", `select=id&status=eq.sent&created_at=gte.${today}T00:00:00Z&limit=${DAILY_LIMIT}`);
      if (sentToday.length >= DAILY_LIMIT) throw new HttpError(429, `That's ${DAILY_LIMIT} emails today, the daily limit. Try again tomorrow.`);

      const to = await db.authUser(userId);
      if (!to?.email) throw new HttpError(404, "That account doesn't exist any more.");
      const [profile] = await db.select<{ full_name: string | null }>("profiles", `select=full_name&id=eq.${userId}`);

      const row = { user_id: userId, to_email: to.email, subject, body: message, sent_by: me.id };
      try {
        const id = await sendEmail({ email: to.email, name: profile?.full_name }, subject, message);
        await db.insert("admin_emails", { ...row, status: "sent", provider_id: id || null }).catch((e) => console.error("admin_emails log", e));
        return json(req, { sent: true, to: to.email });
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        await db.insert("admin_emails", { ...row, status: "failed", error: why.slice(0, 500) }).catch(() => {});
        throw e;
      }
    }
    throw new HttpError(400, "Unknown action.");
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    return json(req, { error: e instanceof Error ? e.message : "Something went wrong." }, status);
  }
});
