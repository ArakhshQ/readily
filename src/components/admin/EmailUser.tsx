"use client";

// "Email this user" on the admin page: write a message and send it from
// support@readilytools.com to one Readily account (the admin-email server function).
import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";

export interface EmailTarget {
  userId: string;
  email: string;
  name?: string | null;
  subject?: string;
  message?: string;
}

const OPEN = "readily:admin-email";

/** Opens the composer for a user, from anywhere on the admin page. */
export function emailUser(t: EmailTarget) {
  window.dispatchEvent(new CustomEvent<EmailTarget>(OPEN, { detail: t }));
}

async function call<T>(body: object): Promise<T> {
  const sb = await getSupabase();
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Log in first.");
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/+$/, "");
  const res = await fetch(`${base}/functions/v1/admin-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "" },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error("Couldn't reach the server. Check your connection and try again.");
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || `Something went wrong (${res.status}).`);
  return json;
}

export interface SentEmail {
  id: string;
  user_id: string | null;
  to_email: string;
  subject: string;
  body: string;
  status: string;
  error: string | null;
  created_at: string;
}

const SENT = "readily:admin-email-sent";

/** The composer dialog. Mount once on the admin page. */
export function EmailComposer() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [to, setTo] = useState<EmailTarget | null>(null);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const t = (e as CustomEvent<EmailTarget>).detail;
      setTo(t);
      setSubject(t.subject ?? "");
      setMessage(t.message ?? `Hi${t.name ? ` ${t.name.split(" ")[0]}` : ""},\n\n\n\nThanks for using Readily,\nThe Readily team`);
      setErr(null);
      setDone(null);
      dialog.current?.showModal();
    };
    window.addEventListener(OPEN, onOpen);
    return () => window.removeEventListener(OPEN, onOpen);
  }, []);

  const close = () => dialog.current?.close();

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!to) return;
    setBusy(true);
    setErr(null);
    try {
      await call({ action: "send", user_id: to.userId, subject, message });
      setDone(`Sent to ${to.email}.`);
      window.dispatchEvent(new Event(SENT));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't send it.");
    }
    setBusy(false);
  }

  return (
    <dialog ref={dialog} className="admin-dialog" aria-labelledby="email-h" onClose={() => setTo(null)}>
      {to && (
        <form onSubmit={send} className="admin-email-form">
          <div className="admin-card-head">
            <h2 id="email-h">Email a user</h2>
            <button type="button" className="btn btn-quiet btn-small" onClick={close} aria-label="Close">
              ✕
            </button>
          </div>
          <p className="admin-sub">
            From <strong>Readily &lt;support@readilytools.com&gt;</strong> to <strong>{to.email}</strong>
            {to.name ? ` (${to.name})` : ""}. Replies come to support@.
          </p>
          {done ? (
            <>
              <p className="msg-ok" role="status">
                {done}
              </p>
              <div className="admin-email-actions">
                <button type="button" className="btn btn-primary btn-small" onClick={close}>
                  Done
                </button>
              </div>
            </>
          ) : (
            <>
              <label>
                <span>Subject</span>
                <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150} required autoFocus />
              </label>
              <label>
                <span>Message</span>
                <textarea className="input" value={message} onChange={(e) => setMessage(e.target.value)} rows={12} maxLength={10000} required />
              </label>
              <p className="hint">Plain text. Links become clickable, and a short Readily footer is added.</p>
              {err && (
                <p className="msg-error" role="alert">
                  {err}
                </p>
              )}
              <div className="admin-email-actions">
                <button type="button" className="btn btn-secondary btn-small" onClick={close} disabled={busy}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-small" disabled={busy || !subject.trim() || !message.trim()}>
                  {busy ? "Sending…" : "Send email"}
                </button>
              </div>
            </>
          )}
        </form>
      )}
    </dialog>
  );
}

/** The emails sent from the admin page, newest first. */
export function SentEmails() {
  const [rows, setRows] = useState<SentEmail[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    call<{ emails: SentEmail[] }>({ action: "history" })
      .then((r) => {
        setRows(r.emails);
        setErr(null);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Couldn't load sent emails."));
  }, []);

  useEffect(() => {
    load();
    window.addEventListener(SENT, load);
    return () => window.removeEventListener(SENT, load);
  }, [load]);

  return (
    <section className="admin-card">
      <div>
        <h2>Emails sent</h2>
        <p className="admin-sub">Messages sent from this page, newest first. Use &ldquo;Email&rdquo; next to a user to write one.</p>
      </div>
      {err && <p className="admin-empty">{/function|not found|404|Failed to fetch/i.test(err) ? "The email service isn't deployed yet." : err}</p>}
      {rows && !rows.length && <p className="admin-empty">No emails sent yet.</p>}
      {rows && rows.length > 0 && (
        <ol className="admin-failures">
          {rows.map((r) => (
            <li key={r.id}>
              <div>
                <strong>{r.subject}</strong> · to {r.to_email} · {new Date(r.created_at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                {r.status !== "sent" && <span className="admin-bad"> · not sent</span>}
              </div>
              {r.status !== "sent" && r.error && <p className="admin-error-text">{r.error}</p>}
              <details>
                <summary>Show message</summary>
                <p className="admin-email-body">{r.body}</p>
              </details>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
