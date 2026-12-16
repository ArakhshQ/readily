// Sends one email through Brevo's transactional API (the same Brevo account that sends
// Readily's sign-up emails). Needs the BREVO_API_KEY secret on the server.
import { HttpError } from "./http.ts";

export const SITE_NAME = "Readily";
export const FROM = () => Deno.env.get("EMAIL_FROM") ?? "support@readilytools.com";
const SITE = () => (Deno.env.get("SITE_URL") ?? "https://readilytools.com").replace(/\/+$/, "");

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain text to simple, safe HTML: paragraphs, line breaks and clickable links. */
export function toHtml(message: string): string {
  const paras = message
    .trim()
    .split(/\n\s*\n/)
    .map((p) =>
      esc(p)
        .replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" style="color:#1f4fd8">${u}</a>`)
        .replace(/\n/g, "<br>"),
    )
    .map((p) => `<p style="margin:0 0 16px">${p}</p>`)
    .join("");
  return `<!doctype html><html><body style="margin:0;background:#f5f6f8"><div style="max-width:560px;margin:0 auto;padding:28px 24px;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.6;color:#17181c">${paras}<hr style="border:none;border-top:1px solid #e4e6eb;margin:24px 0 12px"><p style="margin:0;font-size:13px;color:#6b7080">${SITE_NAME} · <a href="${SITE()}" style="color:#6b7080">${SITE().replace(/^https?:\/\//, "")}</a><br>You're getting this because you have a ${SITE_NAME} account. Just reply to reach us.</p></div></body></html>`;
}

export function toText(message: string): string {
  return `${message.trim()}\n\n--\n${SITE_NAME} · ${SITE()}\nYou're getting this because you have a ${SITE_NAME} account. Just reply to reach us.`;
}

/** Sends the email and returns Brevo's message id. Errors are explained in plain words. */
export async function sendEmail(to: { email: string; name?: string | null }, subject: string, message: string): Promise<string> {
  // Pasted keys sometimes carry spaces, quotes or a line break.
  const key = Deno.env.get("BREVO_API_KEY")?.trim().replace(/^["']|["']$/g, "");
  if (!key) throw new HttpError(503, "Email isn't set up yet: add the BREVO_API_KEY secret in Supabase (Edge Functions → Secrets).");
  const from = FROM();
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": key, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      sender: { name: SITE_NAME, email: from },
      replyTo: { name: SITE_NAME, email: from },
      to: [{ email: to.email, ...(to.name ? { name: to.name.slice(0, 70) } : {}) }],
      subject,
      htmlContent: toHtml(message),
      textContent: toText(message),
      tags: ["admin-message"],
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const why = String(data?.message ?? "");
    console.error("brevo", res.status, why);
    if (/unrecogni[sz]ed IP|IP address/i.test(why)) {
      throw new HttpError(502, "Brevo blocked the request because it came from a new IP address. In Brevo: Security → Authorised IPs → deactivate blocking (the server's address changes), then send again.");
    }
    if (res.status === 401) {
      throw new HttpError(
        502,
        `Brevo didn't accept the API key${why ? ` ("${why.slice(0, 160)}")` : ""}. Check the BREVO_API_KEY secret in Supabase: it should be an API key starting with xkeysib-, not the SMTP key (xsmtpsib-).`,
      );
    }
    if (/sender/i.test(why)) throw new HttpError(502, `Brevo won't send from ${from} yet. In Brevo, add it under Senders, Domains & Dedicated IPs → Senders.`);
    throw new HttpError(502, `Brevo couldn't send it (${res.status})${why ? `: ${why}` : ""}.`);
  }
  return String(data?.messageId ?? "");
}
