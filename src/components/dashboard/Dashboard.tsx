"use client";

import { IS_APP } from "@/lib/app";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../AuthProvider";
import { NotReady } from "../auth/AuthShell";
import { PasswordField } from "../auth/PasswordField";
import { Check, Download, FileIcon, ToolGlyph, Trash } from "../Icons";
import { Message } from "../Message";
import {
  clearHistory,
  deleteAccount,
  deleteFile,
  downloadUrl,
  getProfile,
  listAiJobs,
  listFiles,
  listHistory,
  storageLimit,
  storageUsed,
  updateProfile,
  type AiJob,
  type HistoryItem,
  type Profile,
  type SavedFile,
} from "@/lib/account";
import { downloadBlob, formatBytes } from "@/lib/files";
import { PAID_PLANS, PLAN_BY_ID, toPaidPlanId, type PaidPlanId } from "@/lib/plans";
import { money, openPortal, refundQuote, requestRefund, startCheckout, type RefundQuote } from "@/lib/billing";
import { usePaymentsEnabled } from "@/lib/use-payments";
import { friendlyAuthError, getSupabase } from "@/lib/supabase";
import { TOOL_BY_SLUG, type ToolSlug } from "@/lib/tools";

function when(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86400_000);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (days < 1 && new Date().getDate() === d.getDate()) return `Today, ${time}`;
  if (days < 2) return `Yesterday, ${time}`;
  return d.toLocaleDateString([], { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

export function Dashboard() {
  const paymentsEnabled = usePaymentsEnabled();
  const { enabled, loading, session, signOut } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [files, setFiles] = useState<SavedFile[] | null>(null);
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [jobs, setJobs] = useState<AiJob[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    params.get("welcome") ? "Your account is ready. Results you make are now added to your history, and you can save any of them here." : params.get("password") ? "Your password was changed." : null,
  );

  const checkoutPlan = toPaidPlanId(params.get("checkout"));
  const checkoutInterval = params.get("interval") === "year" ? "year" : "month";
  const leaving = useRef(false);
  useEffect(() => {
    if (!loading && enabled && !session && !leaving.current) router.replace("/login/?next=/dashboard/");
  }, [loading, enabled, session, router]);

  const load = useCallback(async () => {
    try {
      const p = await getProfile();
      setProfile(p);
      const plan = p?.plan ?? "free";
      const [f, h, j] = await Promise.all([listFiles(), listHistory(PLAN_BY_ID[plan].historyDays), listAiJobs().catch(() => [])]);
      setFiles(f);
      setHistory(h);
      setJobs(j);
    } catch (e) {
      setError(friendlyAuthError(e));
    }
  }, []);

  useEffect(() => {
    if (session) void load();
  }, [session, load]);

  if (!enabled) return <NotReady />;
  if (loading || !session) {
    return (
      <div className="wrap dash">
        <p className="hint">Opening your dashboard…</p>
      </div>
    );
  }

  const plan = PLAN_BY_ID[profile?.plan ?? "free"];
  const used = files ? storageUsed(files) : 0;
  const limit = storageLimit(plan.id);
  const pct = Math.min(100, (used / limit) * 100);
  const first = profile?.full_name?.split(" ")[0];

  return (
    <div className="wrap dash">
      <div className="dash-head">
        <div>
          <h1>{first ? `Hi, ${first}` : "Your dashboard"}</h1>
          <p className="hint">
            {session.user.email} · <span className="plan-badge">{plan.name} plan</span>
          </p>
        </div>
        <Link href="/tools/" className="btn btn-primary">
          Open a tool
        </Link>
      </div>

      {notice && (
        <div className="dash-notice" role="status">
          <span className="tick">
            <Check size={14} strokeWidth={3} />
          </span>
          <p>{notice}</p>
          <button type="button" className="btn btn-quiet" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}
      {error && <Message kind="error">{error}</Message>}
      {paymentsEnabled && checkoutPlan && profile?.plan === "free" && (
        <div className="dash-notice dash-checkout" role="status">
          <p>
            You picked <strong>{PLAN_BY_ID[checkoutPlan].name}</strong> ({checkoutInterval === "year" ? `${PLAN_BY_ID[checkoutPlan].yearly} a year` : `${PLAN_BY_ID[checkoutPlan].price} a month`}).
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => startCheckout(checkoutPlan, checkoutInterval).catch((e) => setError(e instanceof Error ? e.message : "Checkout couldn't open."))}
          >
            Continue to checkout
          </button>
        </div>
      )}

      <div className="dash-stats">
        <div className="stat">
          <span>AI credits</span>
          <strong>
            {profile ? profile.credits.toLocaleString("en-US") : "…"}
            {profile && plan.id !== "free" && <small> of {plan.credits.toLocaleString("en-US")}</small>}
          </strong>
          {profile && (
            <small className="stat-note">
              {plan.id === "free"
                ? "One-time trial credits"
                : profile.credits_refresh_at
                  ? `Refresh ${new Date(profile.credits_refresh_at).toLocaleDateString([], { month: "short", day: "numeric" })}`
                  : "Refresh monthly"}
            </small>
          )}
        </div>
        <div className="stat">
          <span>Storage</span>
          <strong>
            {formatBytes(used)} <small>of {formatBytes(limit)}</small>
          </strong>
          <div className="meter" role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Storage used">
            <div style={{ width: `${pct}%` }} className={pct > 90 ? "full" : ""} />
          </div>
        </div>
        <div className="stat">
          <span>{plan.historyDays ? `Made in the last ${plan.historyDays} days` : "Files made"}</span>
          <strong>{history ? history.length : "…"}</strong>
        </div>
      </div>

      <div className="dash-grid">
        <section className="dash-card" aria-labelledby="saved-h">
          <h2 id="saved-h">Saved files</h2>
          {files && files.length === 0 && (
            <p className="empty">
              Nothing saved yet. After any tool finishes, press <strong>Save to my files</strong> to keep the result here and open it on any device.
            </p>
          )}
          <ul className="dash-list">
            {files?.map((f) => (
              <li key={f.id}>
                <span className="dash-icon">{f.tool && f.tool in TOOL_BY_SLUG ? <ToolGlyph slug={f.tool as ToolSlug} size={18} /> : <FileIcon size={18} />}</span>
                <span className="dash-meta">
                  <strong title={f.name}>{f.name}</strong>
                  <span>
                    {formatBytes(Number(f.size))} · {when(f.created_at)}
                  </span>
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Download ${f.name}`}
                  onClick={async () => {
                    try {
                      await fetchAndSave(await downloadUrl(f), f.name);
                    } catch (e) {
                      setError(friendlyAuthError(e));
                    }
                  }}
                >
                  <Download size={18} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Delete ${f.name}`}
                  onClick={async () => {
                    if (!window.confirm(`Delete ${f.name}? This can't be undone.`)) return;
                    try {
                      await deleteFile(f);
                      setFiles((prev) => prev?.filter((x) => x.id !== f.id) ?? null);
                    } catch (e) {
                      setError(friendlyAuthError(e));
                    }
                  }}
                >
                  <Trash size={18} />
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="dash-card" aria-labelledby="hist-h">
          <div className="dash-card-head">
            <h2 id="hist-h">History</h2>
            {history && history.length > 0 && (
              <button
                type="button"
                className="btn btn-quiet"
                onClick={async () => {
                  if (!window.confirm("Clear your whole history? Saved files are kept.")) return;
                  try {
                    await clearHistory();
                    setHistory([]);
                  } catch (e) {
                    setError(friendlyAuthError(e));
                  }
                }}
              >
                Clear
              </button>
            )}
          </div>
          {history && history.length === 0 && <p className="empty">What you make with Readily while logged in shows up here. Only names and sizes are recorded, never the files.</p>}
          <ul className="dash-list">
            {history?.map((h) => {
              const t = TOOL_BY_SLUG[h.tool as ToolSlug];
              const names = h.files.map((x) => x.name);
              return (
                <li key={h.id}>
                  <span className="dash-icon">{t ? <ToolGlyph slug={t.slug} size={18} /> : <FileIcon size={18} />}</span>
                  <span className="dash-meta">
                    <strong>{t ? <Link href={`/${t.slug}/`}>{t.name}</Link> : h.tool}</strong>
                    <span title={names.join(", ")}>
                      {names.slice(0, 2).join(", ")}
                      {names.length > 2 ? ` and ${names.length - 2} more` : ""} · {when(h.created_at)}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
          {plan.historyDays > 0 && <p className="fine">The Free plan keeps {plan.historyDays} days of history.</p>}
        </section>
      </div>

      <PlanCard profile={profile} onChange={setProfile} />
      {jobs && jobs.length > 0 && <AiJobs jobs={jobs} />}
      <Settings
        profile={profile}
        email={session.user.email ?? ""}
        onName={(full_name) => setProfile((p) => (p ? { ...p, full_name } : p))}
        onSignOut={async () => {
          leaving.current = true;
          await signOut();
          router.replace("/");
        }}
      />
    </div>
  );
}

/** "Request a refund" for monthly plans: shows what the policy gives before anything happens. */
function RefundRequest({ profile, onChange }: { profile: Profile; onChange: (p: Profile) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<RefundQuote | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString([], { month: "long", day: "numeric" }) : "the end of the month");

  async function check() {
    setOpen(true);
    setBusy(true);
    setErr(null);
    try {
      setQuote(await refundQuote());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong. Try again.");
    }
    setBusy(false);
  }
  async function confirm() {
    setBusy(true);
    setErr(null);
    try {
      const r = await requestRefund();
      setDone(`Done: ${money(r.amount, r.currency)} is on its way back to your card (it usually arrives within 5 to 10 days). Your plan stays on until ${date(r.endsAt)} and then ends.`);
      onChange({ ...profile, cancel_at_period_end: true, current_period_end: r.endsAt ?? profile.current_period_end });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong. Try again.");
    }
    setBusy(false);
  }

  if (done) return <Message kind="note">{done}</Message>;
  if (!open) {
    return (
      <button type="button" className="link-btn refund-link" onClick={check}>
        Request a refund
      </button>
    );
  }
  return (
    <div className="refund-box" role="region" aria-label="Refund">
      {busy && !quote && <p>Checking your last payment…</p>}
      {quote && !quote.eligible && <p>{quote.reason}</p>}
      {quote?.eligible && (
        <>
          <p>
            You can get <strong>{money(quote.amount, quote.currency)}</strong> back, half of your payment on {date(quote.paidAt)}. Your plan and
            credits stay until {date(quote.endsAt)}, then the plan ends instead of renewing.
          </p>
          <p className="hint">
            {quote.left === 1 ? "This is your last refund: each person can have two." : "Each person can have two refunds."}{" "}
            <Link href="/refunds/">Refund policy</Link>
          </p>
          <div className="refund-actions">
            <button type="button" className="btn btn-secondary btn-small" disabled={busy} onClick={confirm}>
              {busy ? "Refunding…" : `Refund ${money(quote.amount, quote.currency)}`}
            </button>
            <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => setOpen(false)}>
              Keep my plan
            </button>
          </div>
        </>
      )}
      {quote && !quote.eligible && (
        <button type="button" className="btn btn-quiet btn-small" onClick={() => setOpen(false)}>
          Close
        </button>
      )}
      {err && <Message kind="error">{err}</Message>}
    </div>
  );
}

function PlanCard({ profile, onChange }: { profile: Profile | null; onChange: (p: Profile) => void }) {
  const paymentsEnabled = usePaymentsEnabled();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!profile) return null;
  const current = PLAN_BY_ID[profile.plan];
  const paid = profile.plan !== "free";
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" }) : "");

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  }
  async function join(id: PaidPlanId) {
    if (!profile) return;
    await act(async () => {
      await updateProfile({ plan_interest: id });
      onChange({ ...profile, plan_interest: id });
      setBusy(false);
    });
  }

  return (
    <section className="dash-card dash-plan" aria-labelledby="plan-h">
      <div>
        <h2 id="plan-h">
          Your plan: {current.name}
          {paid && profile.billing_interval && <small> · billed {profile.billing_interval === "year" ? "yearly" : "monthly"}</small>}
        </h2>
        {paid && (
          <p>
            {profile.cancel_at_period_end
              ? `Ends on ${date(profile.current_period_end)}. You keep everything until then.`
              : profile.subscription_status === "past_due"
                ? "Your last payment didn't go through. Update your card to keep your plan."
                : profile.current_period_end
                  ? `Renews on ${date(profile.current_period_end)}. ${current.credits.toLocaleString("en-US")} AI credits every month.`
                  : `${current.credits.toLocaleString("en-US")} AI credits every month.`}
          </p>
        )}
        {!paid && IS_APP && <p>Free account: every free tool, plus one try of each Basic and Pro tool.</p>}
        {!paid && !IS_APP && (
          <p>
            {paymentsEnabled
              ? profile.plan_interest
                ? `You picked ${PLAN_BY_ID[profile.plan_interest].name}. Continue to checkout whenever you're ready.`
                : "Get pro-quality voice, photo, video and document tools with a plan."
              : profile.plan_interest
                ? `You're on the ${PLAN_BY_ID[profile.plan_interest].name} waitlist. We'll email you when it opens.`
                : "Want the pro-quality tools and AI? Join a waitlist and we'll email you when paid plans open."}
          </p>
        )}
        {err && <Message kind="error">{err}</Message>}
        {!IS_APP && paid && paymentsEnabled && profile.billing_interval === "month" && profile.subscription_status === "active" && (
          <RefundRequest profile={profile} onChange={onChange} />
        )}
      </div>
      <div className="plan-actions" hidden={IS_APP}>
        {!IS_APP && paid && paymentsEnabled && (
          <>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(openPortal)}>
              Manage billing
            </button>
            <Link href="/pricing/" className="btn btn-quiet">
              Change plan
            </Link>
          </>
        )}
        {!IS_APP &&
          !paid &&
          paymentsEnabled &&
          PAID_PLANS.map(({ id }) => (
            <button
              key={id}
              type="button"
              className={`btn ${(profile.plan_interest ?? "pro") === id ? "btn-primary" : "btn-secondary"}`}
              disabled={busy}
              onClick={() => act(() => startCheckout(id, "month"))}
            >
              {profile.plan_interest === id ? `Continue to ${PLAN_BY_ID[id].name}` : `Get ${PLAN_BY_ID[id].name} (${PLAN_BY_ID[id].price}/mo)`}
            </button>
          ))}
        {!IS_APP &&
          !paid &&
          !paymentsEnabled &&
          PAID_PLANS.map(({ id }) =>
            profile.plan_interest === id ? (
              <span key={id} className="status-pill">
                <Check size={16} strokeWidth={3} />
                On the {PLAN_BY_ID[id].name} waitlist
              </span>
            ) : (
              <button key={id} type="button" className={`btn ${!profile.plan_interest && PLAN_BY_ID[id].highlight ? "btn-primary" : "btn-secondary"}`} disabled={busy} onClick={() => join(id)}>
                {profile.plan_interest ? `Switch to ${PLAN_BY_ID[id].name} waitlist` : `Join ${PLAN_BY_ID[id].name} waitlist (${PLAN_BY_ID[id].price}/mo)`}
              </button>
            ),
          )}
        {!IS_APP && !paid && (
          <Link href="/pricing/" className="btn btn-quiet">
            Compare plans
          </Link>
        )}
      </div>
    </section>
  );
}

function AiJobs({ jobs }: { jobs: AiJob[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fresh = (j: AiJob) => j.status === "succeeded" && j.output_path && Date.now() - new Date(j.created_at).getTime() < 24 * 3600_000;
  async function download(j: AiJob) {
    setBusy(j.id);
    setErr(null);
    try {
      const { jobResult } = await import("@/lib/ai-client");
      const res = await jobResult(j.id);
      const f = res.files?.[0];
      if (!f) throw new Error("This result has expired.");
      await fetchAndSave(f.url, f.name);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The result couldn't be downloaded.");
    } finally {
      setBusy(null);
    }
  }
  return (
    <section className="dash-card" aria-labelledby="ai-h">
      <h2 id="ai-h">Recent AI results</h2>
      <p className="hint">AI results stay ready to download for 24 hours. Save the ones you want to keep.</p>
      {err && <Message kind="error">{err}</Message>}
      <ul className="dash-list">
        {jobs.map((j) => {
          const t = TOOL_BY_SLUG[j.tool as ToolSlug];
          return (
            <li key={j.id}>
              <span className="dash-icon">{t ? <ToolGlyph slug={t.slug} size={18} /> : <FileIcon size={18} />}</span>
              <span className="dash-meta">
                <strong>{t?.name ?? j.tool}</strong>
                <span>
                  {when(j.created_at)} · {j.status === "failed" ? "Didn't finish, credits refunded" : j.status === "running" ? "Still working" : `${j.credits} ${j.credits === 1 ? "credit" : "credits"}`}
                </span>
              </span>
              {fresh(j) && (
                <button type="button" className="icon-btn" disabled={busy === j.id} onClick={() => download(j)} aria-label={`Download ${t?.name ?? "result"}`}>
                  <Download size={18} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Settings({ profile, email, onName, onSignOut }: { profile: Profile | null; email: string; onName: (n: string) => void; onSignOut: () => void }) {
  const [name, setName] = useState(profile?.full_name ?? "");
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [confirm, setConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  useEffect(() => setName(profile?.full_name ?? ""), [profile?.full_name]);

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    try {
      await updateProfile({ full_name: name.trim() || null });
      onName(name.trim());
      setMsg({ kind: "ok", text: "Name saved." });
    } catch (x) {
      setMsg({ kind: "error", text: friendlyAuthError(x) });
    }
  }
  async function savePw(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 8 || !/[a-z]/i.test(pw) || !/[0-9]/.test(pw)) return setMsg({ kind: "error", text: "Choose a password with at least 8 characters, mixing letters and numbers." });
    try {
      const sb = await getSupabase();
      const { error } = await sb.auth.updateUser({ password: pw });
      if (error) throw error;
      setPw("");
      setMsg({ kind: "ok", text: "Password changed." });
    } catch (x) {
      setMsg({ kind: "error", text: friendlyAuthError(x) });
    }
  }

  return (
    <section className="dash-card" aria-labelledby="set-h">
      <h2 id="set-h">Account</h2>
      {msg && (msg.kind === "error" ? <Message kind="error">{msg.text}</Message> : <p className="ok-line">{msg.text}</p>)}
      <div className="settings-grid">
        <form onSubmit={saveName} className="auth-stack">
          <div className="field">
            <label className="field-label" htmlFor="dname">
              Name
            </label>
            <input id="dname" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" />
          </div>
          <button type="submit" className="btn btn-secondary">
            Save name
          </button>
        </form>
        <form onSubmit={savePw} className="auth-stack">
          <input type="email" autoComplete="username" value={email} readOnly hidden />
          <PasswordField id="dpw" label="New password" value={pw} onChange={setPw} autoComplete="new-password" />
          <button type="submit" className="btn btn-secondary" disabled={!pw}>
            Change password
          </button>
        </form>
      </div>
      <div className="danger-zone">
        <button type="button" className="btn btn-secondary" onClick={onSignOut}>
          Log out
        </button>
        <details>
          <summary>Delete my account</summary>
          <p>This permanently deletes your saved files, history and account. Type DELETE to confirm.</p>
          <div className="input-row">
            <input className="input" style={{ maxWidth: 200 }} value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Type DELETE to confirm" />
            <button
              type="button"
              className="btn btn-danger"
              disabled={confirm !== "DELETE" || deleting}
              onClick={async () => {
                setDeleting(true);
                try {
                  await deleteAccount();
                  window.location.assign("/?deleted=1");
                } catch (x) {
                  setMsg({ kind: "error", text: friendlyAuthError(x) });
                  setDeleting(false);
                }
              }}
            >
              {deleting ? "Deleting" : "Delete forever"}
            </button>
          </div>
        </details>
      </div>
    </section>
  );
}

/** Downloads a stored file. On the website the browser handles the link; in the app it goes to the share sheet. */
async function fetchAndSave(url: string, name: string) {
  if (!IS_APP) {
    window.location.assign(url);
    return;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error("The file couldn't be downloaded.");
  downloadBlob(await res.blob(), name);
}
