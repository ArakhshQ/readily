"use client";

// The owner's private admin page. Anyone who isn't on the admins list (in the
// database) just sees "This page doesn't exist": every number here comes from
// database functions that refuse to answer for anyone else.
import { EmailComposer, SentEmails, emailUser } from "./EmailUser";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../AuthProvider";
import { getSupabase } from "@/lib/supabase";
import { PLAN_BY_ID, toPlanId } from "@/lib/plans";
import { TOOL_BY_SLUG, type ToolSlug } from "@/lib/tools";

interface Overview {
  users: number;
  new_today: number;
  new_7d: number;
  active_today: number;
  visits_today: number;
  visits_7d: number;
  tool_runs_today: number;
  tool_runs_7d: number;
  ai_jobs_today: number;
  credits_today: number;
  ai_failed_today?: number;
  feedback_open?: number;
  plans: Record<string, number> | null;
  waitlist: Record<string, number> | null;
  paid: Record<string, number> | null;
}
interface Day {
  day: string;
  visits: number;
  views: number;
  tool_runs: number;
  signups: number;
  active_users: number;
  ai_jobs: number;
}
interface UserRow {
  id: string;
  email: string;
  full_name: string | null;
  plan: string;
  plan_interest: string | null;
  credits: number | null;
  created_at: string;
  last_active: string | null;
  uses_30d: number;
  ai_jobs_30d: number;
  total: number;
}
type Ranked = { label: string; value: number; href?: string; note?: string }[];

const METRICS: { key: keyof Omit<Day, "day">; label: string; what: string }[] = [
  { key: "visits", label: "Visitors", what: "Browsers that opened the site (counted once a day)" },
  { key: "views", label: "Page views", what: "Every page opened" },
  { key: "tool_runs", label: "Tool runs", what: "Finished results from any tool, signed in or not" },
  { key: "signups", label: "Sign-ups", what: "New accounts" },
  { key: "active_users", label: "Active users", what: "Signed-in users who used a tool" },
  { key: "ai_jobs", label: "AI jobs", what: "Successful AI tool runs" },
];
const RANGES = [7, 30, 90] as const;
const REFRESH_MS = 3 * 60 * 60 * 1000;
const PAGE_SIZE = 25;

const n = (v: number | null | undefined) => (v ?? 0).toLocaleString("en-US");
const dayLabel = (d: string, long = false) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...(long ? { weekday: "short" } : {}) });
function ago(iso: string | null): string {
  if (!iso) return "Never";
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 60) return mins <= 1 ? "Just now" : `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "Yesterday" : days < 30 ? `${days} days ago` : new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
const planName = (id: string | null) => (id ? PLAN_BY_ID[toPlanId(id)]?.name ?? id : "");
const toolName = (slug: string) => TOOL_BY_SLUG[slug as ToolSlug]?.name ?? slug;
const sourceName = (s: string) =>
  s === "direct" ? "Direct or unknown" : s.startsWith("ad-") ? `Ad: ${s.slice(3)}` : s.replace(/-(com|org|net|io|co|de|af|app|ai)$/, ".$1");

/** Estimated monthly revenue from current paid plans (yearly plans spread over 12 months). */
function monthlyRevenue(paid: Record<string, number> | null): number {
  if (!paid) return 0;
  let total = 0;
  for (const [k, count] of Object.entries(paid)) {
    const [plan, interval] = k.split("_");
    const p = PLAN_BY_ID[toPlanId(plan)];
    if (!p) continue;
    const price = parseFloat((interval === "year" ? p.yearly ?? p.price : p.price).replace(/[^0-9.]/g, "")) || 0;
    total += count * (interval === "year" ? price / 12 : price);
  }
  return total;
}

function NotFound() {
  return (
    <div className="wrap narrow prose">
      <h1>This page doesn&apos;t exist</h1>
      <p>The link may be old or mistyped. Every Readily tool is listed on one page.</p>
      <p style={{ marginTop: 24 }}>
        <Link className="btn btn-primary" href="/tools/">
          See all tools
        </Link>
      </p>
    </div>
  );
}

export function AdminPage() {
  const { enabled, loading, session } = useAuth();
  const [allowed, setAllowed] = useState<boolean | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!enabled || !session) {
      setAllowed(false);
      return;
    }
    getSupabase()
      .then((sb) => sb.rpc("is_admin"))
      .then(({ data }) => {
        const ok = data === true;
        if (ok) {
          // Your own browsing isn't counted in the visitor numbers.
          try {
            localStorage.setItem("readily-admin", "1");
          } catch {}
        }
        if (ok) document.title = "Admin | Readily";
        setAllowed(ok);
      })
      .catch(() => setAllowed(false));
  }, [enabled, loading, session]);

  if (allowed === null) return <div className="wrap admin" aria-busy="true" />;
  if (!allowed) return <NotFound />;
  return <Admin />;
}

function Admin() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [daily, setDaily] = useState<Day[] | null>(null);
  const [tools, setTools] = useState<Ranked | null>(null);
  const [pages, setPages] = useState<Ranked | null>(null);
  const [sources, setSources] = useState<Ranked | null>(null);
  const [metric, setMetric] = useState<(typeof METRICS)[number]["key"]>("visits");
  const [error, setError] = useState<string | null>(null);
  const [updated, setUpdated] = useState<Date | null>(null);
  // Bumped by Refresh and every 3 hours, so Daily activity reloads too.
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    setError(null);
    try {
      const sb = await getSupabase();
      const [o, d, t, p, s] = await Promise.all([
        sb.rpc("admin_overview"),
        sb.rpc("admin_daily", { p_days: days }),
        sb.rpc("admin_top_tools", { p_days: days }),
        sb.rpc("admin_top_pages", { p_days: days }),
        sb.rpc("admin_top_sources", { p_days: days }),
      ]);
      const failed = [o, d, t, p, s].find((r) => r.error);
      if (failed?.error) throw failed.error;
      setOverview(o.data as Overview);
      setDaily(((d.data as Day[]) ?? []).map((r) => ({ ...r, ...Object.fromEntries(METRICS.map((m) => [m.key, Number(r[m.key]) || 0])) })));
      setTools(((t.data as { tool: string; uses: number }[]) ?? []).map((r) => ({ label: toolName(r.tool), value: Number(r.uses) })));
      setPages(((p.data as { page: string; views: number }[]) ?? []).map((r) => ({ label: r.page, value: Number(r.views) })));
      setSources(((s.data as { source: string; visits: number }[]) ?? []).map((r) => ({ label: sourceName(r.source), value: Number(r.visits) })));
      setUpdated(new Date());
    } catch (e) {
      setError((e as { message?: string })?.message || "Couldn't load the numbers.");
    }
  }, [days]);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = useCallback(() => {
    load();
    setTick((t) => t + 1);
  }, [load]);

  // While the page stays open: refresh every 3 hours, and when coming back to a tab
  // (phones pause timers) whose numbers are older than that.
  const lastRefresh = useRef(Date.now());
  useEffect(() => {
    lastRefresh.current = Date.now();
  }, [tick, updated]);
  useEffect(() => {
    const id = setInterval(refresh, REFRESH_MS);
    const onShow = () => {
      if (document.visibilityState === "visible" && Date.now() - lastRefresh.current > REFRESH_MS) refresh();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [refresh]);

  const m = METRICS.find((x) => x.key === metric)!;
  const series = useMemo(() => (daily ?? []).map((r) => ({ day: r.day, value: r[metric] })), [daily, metric]);
  const rangeTotal = series.reduce((a, b) => a + b.value, 0);
  const o = overview;
  const paidCount = o?.paid ? Object.values(o.paid).reduce((a, b) => a + b, 0) : 0;
  const waitCount = o?.waitlist ? Object.values(o.waitlist).reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="wrap admin">
      <div className="admin-head">
        <div>
          <p className="eyebrow">Only you can see this page</p>
          <h1>Admin</h1>
        </div>
        <div className="admin-head-actions">
          <div className="segmented" role="radiogroup" aria-label="Time range">
            {RANGES.map((r) => (
              <label key={r}>
                <input type="radio" name="range" checked={days === r} onChange={() => setDays(r)} />
                <span>{r} days</span>
              </label>
            ))}
          </div>
          <button className="btn btn-secondary btn-small" onClick={refresh}>
            Refresh
          </button>
        </div>
      </div>
      {updated && (
        <p className="admin-updated">
          Updated {updated.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Refreshes by itself every 3 hours while this page is open. Days
          are counted in UTC.
        </p>
      )}
      {error && (
        <p className="msg-error" role="alert">
          {error}
        </p>
      )}

      <DailyActivity tick={tick} />

      <section className="admin-stats" aria-label="Overall">
        <Stat label="Signed-up users" value={n(o?.users)} note={`+${n(o?.new_7d)} in the last 7 days`} />
        <Stat label="Visitors, last 7 days" value={n(o?.visits_7d)} note={`${n(o?.tool_runs_7d)} tool runs in the last 7 days`} />
        <Stat
          label="Paid users"
          value={n(paidCount)}
          note={paidCount ? `About $${monthlyRevenue(o?.paid ?? null).toFixed(0)} a month` : "No paid plans yet"}
        />
        <Stat
          label="Waitlist"
          value={n(waitCount)}
          note={
            waitCount
              ? Object.entries(o!.waitlist!)
                  .map(([k, v]) => `${v} ${planName(k)}`)
                  .join(", ")
              : "Nobody has asked yet"
          }
        />
      </section>

      <section className="admin-card">
        <div className="admin-card-head">
          <div>
            <h2>
              {m.label}: {n(rangeTotal)} in {days} days
            </h2>
            <p className="admin-sub">{m.what}</p>
          </div>
        </div>
        <div className="admin-tabs" role="tablist" aria-label="Chart">
          {METRICS.map((x) => (
            <button key={x.key} role="tab" aria-selected={metric === x.key} className={metric === x.key ? "on" : ""} onClick={() => setMetric(x.key)}>
              {x.label}
            </button>
          ))}
        </div>
        {daily ? <LineChart data={series} label={m.label} /> : <div className="admin-chart-empty">Loading…</div>}
        {daily && (
          <details className="admin-table-view">
            <summary>Show as a table</summary>
            <div className="admin-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Day</th>
                    {METRICS.map((x) => (
                      <th key={x.key}>{x.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...daily].reverse().map((r) => (
                    <tr key={r.day}>
                      <td>{dayLabel(r.day, true)}</td>
                      {METRICS.map((x) => (
                        <td key={x.key}>{n(r[x.key])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </section>

      <div className="admin-grid">
        <section className="admin-card">
          <h2>Most-used tools</h2>
          <p className="admin-sub">Finished results in the last {days} days</p>
          <Bars rows={tools} empty="No tool runs yet." />
        </section>
        <section className="admin-card">
          <h2>Most-viewed pages</h2>
          <p className="admin-sub">Page views in the last {days} days</p>
          <Bars rows={pages} empty="No page views yet." />
        </section>
        <section className="admin-card">
          <h2>Where visitors come from</h2>
          <p className="admin-sub">The site that linked to Readily, last {days} days</p>
          <Bars rows={sources} empty="No visitors yet." />
        </section>
        <section className="admin-card">
          <h2>Plans</h2>
          <p className="admin-sub">Accounts on each plan right now</p>
          <Bars
            rows={
              o
                ? (["free", "basic", "pro", "premium"] as const).map((id) => ({ label: PLAN_BY_ID[id].name, value: o.plans?.[id] ?? 0 }))
                : null
            }
            empty=""
            keepZero
          />
        </section>
      </div>

      <AiHealth days={days} />
      <FeedbackInbox />
      <Users />
      <SentEmails />
      <EmailComposer />
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}

/* ---------------------------------------------------------------- daily activity */

interface DayTotals {
  visits: number;
  views: number;
  tool_runs: number;
  signups: number;
  active_users: number;
  ai_jobs: number;
  ai_failed: number;
  credits: number;
  new_subscriptions: number;
  cancellations: number;
  refunds?: number;
  feedback: number;
}
type Counted = { key: string; count: number };
interface DayData {
  day: string;
  totals: Record<string, DayTotals> | null;
  pages: Counted[];
  tools: Counted[];
  sources: Counted[];
  devices: Record<string, number>;
  visitors: Record<string, number>;
  hours: Record<string, number>;
  hours_prev: Record<string, number>;
  ai_tools: (Counted & { failed: number })[];
  new_users: { email: string; name: string | null; plan: string; plan_interest: string | null; at: string }[];
}
type HourKind = "visit" | "view" | "tool";

const HOUR_TABS: { key: HourKind; label: string }[] = [
  { key: "visit", label: "Visitors" },
  { key: "view", label: "Page views" },
  { key: "tool", label: "Tool runs" },
];
const DEVICE_NAMES: Record<string, string> = { mobile: "Phone", desktop: "Computer", tablet: "Tablet", app: "Readily app" };

const utcToday = () => new Date().toISOString().slice(0, 10);
const shiftDay = (d: string, by: number) => new Date(Date.parse(`${d}T00:00:00Z`) + by * 86400000).toISOString().slice(0, 10);
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short" });
/** The start of a UTC hour on a day, in the viewer's own time ("4:30 AM" in Kabul). */
const hourLabel = (d: string, h: number) =>
  new Date(`${d}T${String(h).padStart(2, "0")}:00:00Z`).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const sumHours = (hours: Record<string, number>, kind: HourKind, upTo = 23) => {
  let t = 0;
  for (let h = 0; h <= upTo; h++) t += hours[`${kind}-${String(h).padStart(2, "0")}`] ?? 0;
  return t;
};
const pageName = (key: string) => (key === "/" ? "Home" : key);
const pageHref = (key: string) => (key === "/" ? "/" : `${key}/`);

function DailyActivity({ tick }: { tick: number }) {
  // null = "today", which moves on by itself at midnight UTC.
  const [picked, setPicked] = useState<string | null>(null);
  const [data, setData] = useState<DayData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [hourKind, setHourKind] = useState<HourKind>("visit");
  const today = utcToday();
  const day = picked && picked < today ? picked : today;
  const isToday = day === today;

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    getSupabase()
      .then((sb) => sb.rpc("admin_day", { p_day: day }))
      .then(({ data, error }) => {
        if (!live) return;
        if (error) throw error;
        setData(data as DayData);
      })
      .catch((e) => {
        if (!live) return;
        const msg = (e as { message?: string })?.message ?? "";
        setError(
          /admin_day|schema cache/i.test(msg)
            ? "The database hasn't been updated for this yet. On GitHub, open Actions > Update database > Run workflow, then refresh."
            : msg || "Couldn't load this day.",
        );
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [day, tick]);

  const shown = data && data.day === day ? data : null;
  const cur = shown?.totals?.[day];
  const prev = shown?.totals?.[shiftDay(day, -1)];
  const week = shown?.totals?.[shiftDay(day, -7)];
  const prevName = isToday ? "Yesterday" : weekday(shiftDay(day, -1));
  const weekName = `Last ${weekday(day)}`;
  const nowHour = new Date().getUTCHours();

  /** "By this time yesterday", for today's visitors, page views and tool runs. */
  const soFar = (kind: HourKind, prevAll: number | undefined) => {
    if (!isToday || !shown) return null;
    const t = sumHours(shown.hours_prev ?? {}, kind, nowHour);
    // Hourly counts started on Dec 3, 2026; before that there's nothing to compare with.
    return t || !prevAll ? t : null;
  };

  const tiles: { label: string; value: number | undefined; prev?: number; week?: number; sameTime?: number | null; extra?: string }[] = [
    { label: "Visitors", value: cur?.visits, prev: prev?.visits, week: week?.visits, sameTime: soFar("visit", prev?.visits) },
    { label: "Page views", value: cur?.views, prev: prev?.views, week: week?.views, sameTime: soFar("view", prev?.views) },
    { label: "Tool runs", value: cur?.tool_runs, prev: prev?.tool_runs, week: week?.tool_runs, sameTime: soFar("tool", prev?.tool_runs) },
    { label: "Sign-ups", value: cur?.signups, prev: prev?.signups, week: week?.signups },
    { label: "Active users", value: cur?.active_users, prev: prev?.active_users, week: week?.active_users },
    {
      label: "AI jobs",
      value: cur?.ai_jobs,
      prev: prev?.ai_jobs,
      week: week?.ai_jobs,
      extra: cur ? `${n(cur.credits)} credits used${cur.ai_failed ? `, ${n(cur.ai_failed)} failed` : ""}` : undefined,
    },
    {
      label: "New subscriptions",
      value: cur?.new_subscriptions,
      prev: prev?.new_subscriptions,
      week: week?.new_subscriptions,
      extra: [cur?.cancellations ? `${n(cur.cancellations)} cancelled` : "", cur?.refunds ? `${n(cur.refunds)} refunded` : ""].filter(Boolean).join(", ") || undefined,
    },
    { label: "Feedback", value: cur?.feedback, prev: prev?.feedback, week: week?.feedback },
  ];

  const visitors = shown ? (shown.visitors.new ?? 0) + (shown.visitors.returning ?? 0) : 0;

  return (
    <section className="admin-card admin-day" aria-labelledby="day-h" aria-busy={loading}>
      <div className="admin-card-head">
        <div>
          <h2 id="day-h">Daily activity{isToday ? ": today so far" : ""}</h2>
          <p className="admin-sub">
            {new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" })}
            {new Date(`${day}T00:00:00Z`).getTimezoneOffset() ? ` · the day starts at ${hourLabel(day, 0)} your time` : ""}
          </p>
        </div>
        <div className="admin-day-nav">
          <button className="btn btn-secondary btn-small" onClick={() => setPicked(shiftDay(day, -1))} aria-label="Day before">
            ‹
          </button>
          <input
            type="date"
            className="input"
            value={day}
            max={today}
            aria-label="Pick a day"
            onChange={(e) => e.target.value && setPicked(e.target.value >= today ? null : e.target.value)}
          />
          <button
            className="btn btn-secondary btn-small"
            onClick={() => setPicked(shiftDay(day, 1) >= today ? null : shiftDay(day, 1))}
            disabled={isToday}
            aria-label="Next day"
          >
            ›
          </button>
          {!isToday && (
            <button className="btn btn-secondary btn-small" onClick={() => setPicked(null)}>
              Today
            </button>
          )}
        </div>
      </div>

      {error && (
        <p className="msg-error" role="alert">
          {error}
        </p>
      )}

      <div className="admin-day-stats">
        {tiles.map((t) => (
          <DayStat key={t.label} {...t} prevName={prevName} weekName={weekName} loading={!shown} />
        ))}
      </div>

      <div className="admin-day-hours">
        <div className="admin-card-head">
          <div>
            <h3>Through the day</h3>
            <p className="admin-sub">Each bar is one hour, in your own time</p>
          </div>
          <div className="admin-tabs" role="tablist" aria-label="Hourly chart">
            {HOUR_TABS.map((x) => (
              <button key={x.key} role="tab" aria-selected={hourKind === x.key} className={hourKind === x.key ? "on" : ""} onClick={() => setHourKind(x.key)}>
                {x.label}
              </button>
            ))}
          </div>
        </div>
        {shown ? (
          sumHours(shown.hours, hourKind) ? (
            <HourChart day={day} hours={shown.hours} kind={hourKind} label={HOUR_TABS.find((x) => x.key === hourKind)!.label} upTo={isToday ? nowHour : 23} />
          ) : (
            <p className="admin-empty">Nothing counted hour by hour for this day. (Hourly counts started on December 3, 2026.)</p>
          )
        ) : (
          <div className="admin-chart-empty">Loading…</div>
        )}
      </div>

      <div className="admin-grid">
        <div className="admin-day-part">
          <h3>Pages visited</h3>
          <p className="admin-sub">Every page opened, with how many times</p>
          <Bars rows={shown ? shown.pages.map((r) => ({ label: pageName(r.key), value: r.count, href: pageHref(r.key) })) : null} empty="No page views." />
        </div>
        <div className="admin-day-part">
          <h3>Tools run</h3>
          <p className="admin-sub">Finished results, signed in or not</p>
          <Bars rows={shown ? shown.tools.map((r) => ({ label: toolName(r.key), value: r.count })) : null} empty="No tool runs." />
        </div>
        <div className="admin-day-part">
          <h3>Where visitors came from</h3>
          <p className="admin-sub">The site or ad that brought them</p>
          <Bars rows={shown ? shown.sources.map((r) => ({ label: sourceName(r.key), value: r.count })) : null} empty="No visitors." />
        </div>
        <div className="admin-day-part">
          <h3>AI tools</h3>
          <p className="admin-sub">Jobs sent to Readily&apos;s AI by signed-in users</p>
          <Bars
            rows={shown ? shown.ai_tools.map((r) => ({ label: toolName(r.key), value: r.count, note: r.failed ? `${r.failed} failed` : undefined })) : null}
            empty="No AI jobs."
          />
        </div>
        <div className="admin-day-part">
          <h3>Devices</h3>
          <p className="admin-sub">What visitors used{visitors ? `: ${n(shown?.visitors.new)} new, ${n(shown?.visitors.returning)} came back` : ""}</p>
          <Bars
            rows={shown ? ["mobile", "desktop", "tablet", "app"].map((k) => ({ label: DEVICE_NAMES[k], value: shown.devices[k] ?? 0 })) : null}
            empty="Not counted for this day. (Devices are counted from December 3, 2026.)"
          />
        </div>
        <div className="admin-day-part">
          <h3>New sign-ups</h3>
          <p className="admin-sub">Accounts created this day</p>
          {!shown ? (
            <p className="admin-empty">Loading…</p>
          ) : shown.new_users.length ? (
            <ul className="admin-signups">
              {shown.new_users.map((u) => (
                <li key={`${u.email}-${u.at}`}>
                  <span>
                    <strong>{u.email}</strong>
                    {u.name && <span>{u.name}</span>}
                  </span>
                  <span className="admin-signup-meta">
                    {new Date(u.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                    {u.plan !== "free" ? ` · ${planName(u.plan)}` : u.plan_interest ? ` · wants ${planName(u.plan_interest)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="admin-empty">No new accounts.</p>
          )}
        </div>
      </div>
    </section>
  );
}

function DayStat({
  label,
  value,
  prev,
  week,
  sameTime,
  extra,
  prevName,
  weekName,
  loading,
}: {
  label: string;
  value: number | undefined;
  prev?: number;
  week?: number;
  sameTime?: number | null;
  extra?: string;
  prevName: string;
  weekName: string;
  loading: boolean;
}) {
  const v = Number(value ?? 0);
  // Today is compared with yesterday up to the same hour when that's known, so a
  // half-finished day doesn't always look like a drop.
  const base = sameTime != null ? sameTime : Number(prev ?? 0);
  const diff = v - base;
  return (
    <div className="stat admin-day-stat">
      <span>{label}</span>
      <strong>{loading ? "…" : n(v)}</strong>
      {!loading && (
        <small>
          {diff !== 0 && (
            <b className={diff > 0 ? "up" : "down"}>
              {diff > 0 ? "▲" : "▼"} {n(Math.abs(diff))}
            </b>
          )}
          {sameTime != null ? `Yesterday ${n(sameTime)} by now, ${n(prev)} all day` : `${prevName} ${n(prev)}`}
          {` · ${weekName} ${n(week)}`}
          {extra && <em>{extra}</em>}
        </small>
      )}
    </div>
  );
}

function HourChart({ day, hours, kind, label, upTo }: { day: string; hours: Record<string, number>; kind: HourKind; label: string; upTo: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const values = Array.from({ length: 24 }, (_, h) => hours[`${kind}-${String(h).padStart(2, "0")}`] ?? 0);
  const H = 200;
  const pad = { l: 40, r: 8, t: 12, b: 28 };
  const w = width - pad.l - pad.r;
  const h = H - pad.t - pad.b;
  const max = niceMax(Math.max(0, ...values));
  const slot = w / 24;
  const barW = Math.max(3, slot - 2);
  const y = (v: number) => pad.t + h - (v / max) * h;
  const ticks = [0, 1, 2, 3, 4].map((k) => (max / 4) * k);
  const every = width < 520 ? 8 : 3;
  const hv = hover != null ? hover : null;

  const bar = (i: number, v: number) => {
    const x = pad.l + i * slot + 1;
    const top = y(v);
    const ht = pad.t + h - top;
    if (v <= 0 || ht < 0.5) return null;
    const r = Math.min(4, ht, barW / 2);
    return `M${x},${pad.t + h}V${top + r}Q${x},${top} ${x + r},${top}H${x + barW - r}Q${x + barW},${top} ${x + barW},${top + r}V${pad.t + h}Z`;
  };

  return (
    <div
      className="admin-chart"
      ref={box}
      tabIndex={0}
      aria-label={`${label} per hour. Use the arrow keys to read each hour.`}
      onPointerMove={(e) => {
        const rect = box.current?.getBoundingClientRect();
        if (!rect) return;
        const i = Math.floor((e.clientX - rect.left - pad.l) / slot);
        setHover(i >= 0 && i < 24 ? i : null);
      }}
      onPointerLeave={() => setHover(null)}
      onBlur={() => setHover(null)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          setHover((i) => Math.max(0, Math.min(23, (i ?? upTo) + (e.key === "ArrowRight" ? 1 : -1))));
        }
      }}
    >
      <svg width={width} height={H} aria-hidden="true">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} className={t === 0 ? "axis" : "grid"} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="tick">
              {Number.isInteger(t) ? t.toLocaleString("en-US") : t.toFixed(1)}
            </text>
          </g>
        ))}
        {values.map((v, i) => {
          const d = bar(i, v);
          return d ? <path key={i} d={d} className={`hour-bar${hv === i ? " on" : ""}${i > upTo ? " later" : ""}`} /> : null;
        })}
        {values.map((_, i) =>
          i % every === 0 ? (
            <text key={`l${i}`} x={pad.l + i * slot + slot / 2} y={H - 8} textAnchor={i === 0 ? "start" : "middle"} className="tick">
              {hourLabel(day, i)}
            </text>
          ) : null,
        )}
      </svg>
      {hv != null && (
        <div className="admin-tip" style={{ left: Math.min(Math.max(pad.l + hv * slot + slot / 2, 80), width - 80), top: Math.max(0, y(values[hv]) - 58) }} role="status">
          <span>
            {hourLabel(day, hv)} to {hourLabel(day, (hv + 1) % 24)}
          </span>
          <strong>
            {n(values[hv])} {label.toLowerCase()}
          </strong>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- charts */

function niceMax(v: number): number {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const step of [1, 2, 2.5, 5, 10]) {
    const max = Math.ceil(v / (pow * step)) * pow * step;
    if (max / 4 === Math.round(max / 4) || step === 10) return max;
  }
  return v;
}

function LineChart({ data, label }: { data: { day: string; value: number }[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const H = 240;
  const pad = { l: 44, r: 12, t: 12, b: 28 };
  const w = width - pad.l - pad.r;
  const h = H - pad.t - pad.b;
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const x = (i: number) => pad.l + (data.length <= 1 ? w / 2 : (i / (data.length - 1)) * w);
  const y = (v: number) => pad.t + h - (v / max) * h;
  const line = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join("");
  const area = data.length ? `${line}L${x(data.length - 1).toFixed(1)},${pad.t + h}L${x(0).toFixed(1)},${pad.t + h}Z` : "";
  const ticks = [0, 1, 2, 3, 4].map((k) => (max / 4) * k);
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(w / 90))));
  const xLabels = data.map((_, i) => i).filter((i) => i % labelEvery === 0);
  const last = data.length - 1;
  if (last > 0 && last - xLabels[xLabels.length - 1] >= labelEvery * 0.6) xLabels.push(last);

  const pick = (clientX: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || !data.length) return;
    const rel = clientX - rect.left - pad.l;
    setHover(Math.max(0, Math.min(data.length - 1, Math.round((rel / w) * (data.length - 1)))));
  };
  const hv = hover != null ? data[hover] : null;

  return (
    <div
      className="admin-chart"
      ref={box}
      tabIndex={0}
      aria-label={`${label} per day. Use the arrow keys to read each day.`}
      onPointerMove={(e) => pick(e.clientX)}
      onPointerLeave={() => setHover(null)}
      onBlur={() => setHover(null)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          setHover((i) => Math.max(0, Math.min(data.length - 1, (i ?? data.length - 1) + (e.key === "ArrowRight" ? 1 : -1))));
        }
      }}
    >
      <svg width={width} height={H} role="img" aria-hidden="true">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} className={t === 0 ? "axis" : "grid"} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="tick">
              {Number.isInteger(t) ? t.toLocaleString("en-US") : t.toFixed(1)}
            </text>
          </g>
        ))}
        {xLabels.map((i) => (
          <text key={data[i].day} x={x(i)} y={H - 8} textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"} className="tick">
            {dayLabel(data[i].day)}
          </text>
        ))}
        <path d={area} className="area" />
        <path d={line} className="line" />
        {hv && hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + h} className="crosshair" />
            <circle cx={x(hover)} cy={y(hv.value)} r={5} className="dot" />
          </g>
        )}
      </svg>
      {hv && hover != null && (
        <div className="admin-tip" style={{ left: Math.min(Math.max(x(hover), 70), width - 70), top: Math.max(0, y(hv.value) - 58) }} role="status">
          <span>{dayLabel(hv.day, true)}</span>
          <strong>
            {n(hv.value)} {label.toLowerCase()}
          </strong>
        </div>
      )}
    </div>
  );
}

function Bars({ rows, empty, keepZero }: { rows: Ranked | null; empty: string; keepZero?: boolean }) {
  const [all, setAll] = useState(false);
  if (!rows) return <p className="admin-empty">Loading…</p>;
  const list = keepZero ? rows : rows.filter((r) => r.value > 0);
  if (!list.length) return <p className="admin-empty">{empty}</p>;
  const max = Math.max(1, ...list.map((r) => r.value));
  const shown = all ? list : list.slice(0, 10);
  return (
    <>
      <ol className="admin-bars">
        {shown.map((r) => (
          <li key={r.label} title={`${r.label}: ${n(r.value)}${r.note ? ` (${r.note})` : ""}`}>
            <span className="label">
              {r.href ? (
                <a href={r.href} target="_blank" rel="noopener">
                  {r.label}
                </a>
              ) : (
                r.label
              )}
              {r.note && <small>{r.note}</small>}
            </span>
            <span className="track">
              <span className="fill" style={{ width: `${(r.value / max) * 100}%` }} />
            </span>
            <span className="value">{n(r.value)}</span>
          </li>
        ))}
      </ol>
      {list.length > 10 && (
        <button className="admin-more" onClick={() => setAll((v) => !v)}>
          {all ? "Show top 10" : `Show all ${list.length}`}
        </button>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- users */

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  // Stop spreadsheet apps from running anything that looks like a formula.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function Users() {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "paid" | "waitlist">("all");
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<UserRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let live = true;
    setRows(null);
    setError(null);
    getSupabase()
      .then((sb) => sb.rpc("admin_users", { p_search: query, p_filter: filter, p_limit: PAGE_SIZE, p_offset: page * PAGE_SIZE }))
      .then(({ data, error }) => {
        if (!live) return;
        if (error) throw error;
        setRows((data as UserRow[]) ?? []);
      })
      .catch((e) => live && setError((e as { message?: string })?.message || "Couldn't load users."));
    return () => {
      live = false;
    };
  }, [query, filter, page]);

  const total = rows?.[0]?.total ?? 0;
  const pages = Math.max(1, Math.ceil(Number(total) / PAGE_SIZE));

  const exportCsv = async () => {
    setExporting(true);
    try {
      const sb = await getSupabase();
      const out: UserRow[] = [];
      for (let offset = 0; offset < 10000; offset += 500) {
        const { data, error } = await sb.rpc("admin_users", { p_search: query, p_filter: filter, p_limit: 500, p_offset: offset });
        if (error) throw error;
        out.push(...((data as UserRow[]) ?? []));
        if (!data || data.length < 500) break;
      }
      const head = ["Email", "Name", "Plan", "Wants plan", "Credits", "Signed up", "Last active", "Tool runs (30 days)", "AI jobs (30 days)"];
      const lines = [head, ...out.map((r) => [r.email, r.full_name, planName(r.plan), planName(r.plan_interest), r.credits, r.created_at.slice(0, 10), r.last_active?.slice(0, 10), r.uses_30d, r.ai_jobs_30d])];
      const blob = new Blob(["﻿" + lines.map((l) => l.map(csvCell).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `readily-${filter === "all" ? "users" : filter}-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) {
      setError((e as { message?: string })?.message || "Couldn't export.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="admin-card admin-users">
      <div className="admin-card-head">
        <div>
          <h2>Users</h2>
          <p className="admin-sub">
            {rows ? `${n(Number(total))} ${filter === "waitlist" ? "on the waitlist" : filter === "paid" ? "paying" : "accounts"}` : "Loading…"}
            {query && ` matching “${query}”`}
          </p>
        </div>
        <button className="btn btn-secondary btn-small" onClick={exportCsv} disabled={exporting || !total}>
          {exporting ? "Preparing…" : "Download CSV"}
        </button>
      </div>
      <div className="admin-filters">
        <input className="input" type="search" placeholder="Search email or name" aria-label="Search users" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="segmented" role="radiogroup" aria-label="Show">
          {(
            [
              ["all", "Everyone"],
              ["waitlist", "Waitlist"],
              ["paid", "Paid"],
            ] as const
          ).map(([v, l]) => (
            <label key={v}>
              <input type="radio" name="user-filter" checked={filter === v} onChange={() => (setFilter(v), setPage(0))} />
              <span>{l}</span>
            </label>
          ))}
        </div>
      </div>
      {error && (
        <p className="msg-error" role="alert">
          {error}
        </p>
      )}
      <div className="admin-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th>User</th>
              <th>Plan</th>
              <th className="num">Credits</th>
              <th className="num">Tool runs</th>
              <th className="num">AI jobs</th>
              <th>Last active</th>
              <th>Signed up</th>
              <th>
                <span className="sr-only">Email</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.full_name || "No name"}</strong>
                  <span>{r.email}</span>
                </td>
                <td>
                  <span className={`plan-badge${r.plan !== "free" ? " paid" : ""}`}>{planName(r.plan)}</span>
                  {r.plan === "free" && r.plan_interest && <span className="admin-wants">Wants {planName(r.plan_interest)}</span>}
                </td>
                <td className="num">{n(r.credits)}</td>
                <td className="num">{n(r.uses_30d)}</td>
                <td className="num">{n(r.ai_jobs_30d)}</td>
                <td>{ago(r.last_active)}</td>
                <td>{new Date(r.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</td>
                <td>
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => emailUser({ userId: r.id, email: r.email, name: r.full_name })}>
                    Email
                  </button>
                </td>
              </tr>
            ))}
            {rows && !rows.length && (
              <tr>
                <td colSpan={8} className="admin-empty">
                  {query ? "No one matches that search." : filter === "waitlist" ? "Nobody is on the waitlist yet." : filter === "paid" ? "No paid users yet." : "No accounts yet."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="admin-sub">Tool runs and AI jobs cover the last 30 days.</p>
      {pages > 1 && (
        <div className="admin-pager">
          <button className="btn btn-secondary btn-small" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            Previous
          </button>
          <span>
            Page {page + 1} of {pages}
          </span>
          <button className="btn btn-secondary btn-small" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </button>
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- AI tools health */

interface HealthRow {
  tool: string;
  succeeded: number;
  failed: number;
  running: number;
  last_error: string | null;
  last_failed: string | null;
}
interface FailedJob {
  id: string;
  created_at: string;
  tool: string;
  option: string | null;
  credits: number;
  error: string | null;
  email: string | null;
  user_id?: string | null;
}

function AiHealth({ days }: { days: number }) {
  const [rows, setRows] = useState<HealthRow[] | null>(null);
  const [failures, setFailures] = useState<FailedJob[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    getSupabase()
      .then((sb) => Promise.all([sb.rpc("admin_ai_health", { p_days: days }), sb.rpc("admin_failed_jobs", { p_days: days, p_limit: 30 })]))
      .then(([h, f]) => {
        if (!live) return;
        if (h.error || f.error) throw h.error || f.error;
        setRows(((h.data as HealthRow[]) ?? []).map((r) => ({ ...r, succeeded: Number(r.succeeded), failed: Number(r.failed), running: Number(r.running) })));
        setFailures((f.data as FailedJob[]) ?? []);
      })
      .catch((e) => live && setError((e as { message?: string })?.message || "Couldn't load AI tool health."));
    return () => {
      live = false;
    };
  }, [days]);

  const failedTotal = rows?.reduce((a, r) => a + r.failed, 0) ?? 0;
  return (
    <section className="admin-card">
      <div>
        <h2>AI tools health</h2>
        <p className="admin-sub">
          {rows ? (failedTotal ? `${n(failedTotal)} failed AI jobs in the last ${days} days. Credits were refunded automatically.` : `No failed AI jobs in the last ${days} days.`) : "Loading…"}
        </p>
      </div>
      {error && (
        <p className="msg-error" role="alert">
          {error}
        </p>
      )}
      {rows && rows.length > 0 && (
        <div className="admin-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Tool</th>
                <th className="num">Worked</th>
                <th className="num">Failed</th>
                <th className="num">Success</th>
                <th>Latest error</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const done = r.succeeded + r.failed;
                const rate = done ? Math.round((r.succeeded / done) * 100) : null;
                return (
                  <tr key={r.tool}>
                    <td>
                      <strong>{toolName(r.tool)}</strong>
                    </td>
                    <td className="num">{n(r.succeeded)}</td>
                    <td className="num">{r.failed ? <span className="admin-bad">{n(r.failed)}</span> : "0"}</td>
                    <td className="num">{rate === null ? "–" : `${rate}%`}</td>
                    <td className="admin-wrap">
                      {r.last_error ? (
                        <>
                          <span className="admin-error-text">{r.last_error}</span>
                          <span>{ago(r.last_failed)}</span>
                        </>
                      ) : (
                        "–"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows && rows.length === 0 && <p className="admin-empty">No AI jobs in this period yet.</p>}
      {failures && failures.length > 0 && (
        <details className="admin-table-view">
          <summary>Show the last {failures.length} failures</summary>
          <ol className="admin-failures">
            {failures.map((f) => (
              <li key={f.id}>
                <div>
                  <strong>{toolName(f.tool)}</strong>
                  {f.option === "best" ? " (best quality)" : ""} · {ago(f.created_at)} · {f.email ?? "deleted account"} · {n(f.credits)} credits refunded
                </div>
                <p className="admin-error-text">{f.error || "No error message"}</p>
                {f.user_id && f.email && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    onClick={() =>
                      emailUser({
                        userId: f.user_id!,
                        email: f.email!,
                        subject: `Your ${toolName(f.tool)} job: fixed, please try again`,
                        message: `Hi,\n\nYou used ${toolName(f.tool)} on Readily and it didn't finish. Sorry about that.\n\nThat was a problem on our side and it's fixed now. Your credits were refunded automatically, so you can run the same file again at no extra cost.\n\nIf anything still looks off, just reply to this email.\n\nThanks for using Readily,\nThe Readily team`,
                      })
                    }
                  >
                    Email this user
                  </button>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- feedback */

interface FeedbackRow {
  id: string;
  created_at: string;
  kind: "problem" | "idea" | "praise";
  tool: string | null;
  page: string | null;
  message: string;
  contact: string | null;
  email: string | null;
  resolved: boolean;
}
const KIND_LABEL = { problem: "Problem", idea: "Idea", praise: "Praise" } as const;

function FeedbackInbox() {
  const [filter, setFilter] = useState<"open" | "done" | "all">("open");
  const [rows, setRows] = useState<FeedbackRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setError(null);
    getSupabase()
      .then((sb) => sb.rpc("admin_feedback", { p_filter: filter, p_limit: 100 }))
      .then(({ data, error }) => {
        if (!live) return;
        if (error) throw error;
        setRows((data as FeedbackRow[]) ?? []);
      })
      .catch((e) => live && setError((e as { message?: string })?.message || "Couldn't load feedback."));
    return () => {
      live = false;
    };
  }, [filter, tick]);

  const mark = async (id: string, resolved: boolean) => {
    setRows((r) => r?.map((x) => (x.id === id ? { ...x, resolved } : x)) ?? null);
    try {
      const sb = await getSupabase();
      const { error } = await sb.rpc("admin_resolve_feedback", { p_id: id, p_resolved: resolved });
      if (error) throw error;
      setTimeout(() => setTick((t) => t + 1), 600);
    } catch (e) {
      setError((e as { message?: string })?.message || "Couldn't update it.");
    }
  };

  return (
    <section className="admin-card">
      <div className="admin-card-head">
        <div>
          <h2>Feedback</h2>
          <p className="admin-sub">{rows ? `${n(rows.length)} ${filter === "open" ? "to read" : filter === "done" ? "marked done" : "messages"}` : "Loading…"}</p>
        </div>
        <div className="segmented" role="radiogroup" aria-label="Show feedback">
          {(
            [
              ["open", "To read"],
              ["done", "Done"],
              ["all", "All"],
            ] as const
          ).map(([v, l]) => (
            <label key={v}>
              <input type="radio" name="fb-filter" checked={filter === v} onChange={() => setFilter(v)} />
              <span>{l}</span>
            </label>
          ))}
        </div>
      </div>
      {error && (
        <p className="msg-error" role="alert">
          {error}
        </p>
      )}
      {rows && rows.length === 0 && <p className="admin-empty">{filter === "open" ? "Nothing new. Feedback from the site shows up here." : "Nothing here."}</p>}
      {rows && rows.length > 0 && (
        <ol className="admin-feedback">
          {rows.map((f) => (
            <li key={f.id} className={f.resolved ? "done" : ""}>
              <div className="admin-feedback-head">
                <span className={`fb-kind fb-${f.kind}`}>{KIND_LABEL[f.kind]}</span>
                <span>
                  {f.tool ? <Link href={`/${f.tool}/`}>{toolName(f.tool)}</Link> : f.page || "Site"} · {ago(f.created_at)}
                </span>
                <button type="button" className="btn btn-secondary btn-small" onClick={() => mark(f.id, !f.resolved)}>
                  {f.resolved ? "Reopen" : "Mark done"}
                </button>
              </div>
              <p className="admin-feedback-msg">{f.message}</p>
              <p className="admin-sub">
                From {f.email ?? (f.contact ? `${f.contact} (not signed in)` : "a visitor (no reply address)")}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
