"use client";

// "Do it for me": describe the result, Readily plans the steps with its own tools (free
// ones on the device, AI ones with credits), shows the plan and its cost, then runs it.
import { PlansLink } from "../PlansLink";
import { IS_APP } from "@/lib/app";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../AuthProvider";
import { useFiles } from "../useFiles";
import { useRun } from "../useRun";
import { Workspace } from "../Workspace";
import { estimate } from "../ServerTool";
import { STEPS, cleanSteps, describeStep, type Step } from "@/lib/assistant";
import { isAudio, isPdf, isVideo } from "@/lib/files";
import { takeAskText } from "@/lib/handoff";
import { ASK_EXAMPLES } from "@/lib/ask-examples";
import { PLAN_BY_ID, toPlanId, type PlanId } from "@/lib/plans";
import { TOOL_BY_SLUG } from "@/lib/tools";

const tool = TOOL_BY_SLUG.assistant;

/** Example requests, by what the person is working with. */
export { ASK_EXAMPLES };

interface PlanInfo {
  plan: PlanId;
  credits: number;
}

export default function Assistant() {
  const f = useFiles("all", true);
  const r = useRun();
  const { session, enabled } = useAuth();
  const [text, setText] = useState("");
  const [plan, setPlan] = useState<{ steps: Step[]; reply: string; left?: number } | null>(null);
  const [question, setQuestion] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [info, setInfo] = useState<PlanInfo | null>(null);
  const [cost, setCost] = useState<{ credits: number; locked: { step: string; plan: string }[] } | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [context, setContext] = useState("");
  // A request typed on a tool page or in the Workspace is planned as soon as there are files.
  const autoPlan = useRef(false);
  const { reset } = r;
  const n = f.items.length;

  useEffect(() => {
    const t = takeAskText();
    if (t.text) {
      setText(t.text);
      autoPlan.current = true;
    }
    if (t.context) setContext(t.context);
  }, []);
  useEffect(() => reset(), [f.items, reset]);
  useEffect(() => {
    setPlan(null);
    setCost(null);
  }, [text, f.items]);

  // The person's plan and credits, to show which steps are included and what they cost.
  useEffect(() => {
    if (!session) return;
    (async () => {
      const { getSupabase } = await import("@/lib/supabase");
      const sb = await getSupabase();
      const { data } = await sb.from("profiles").select("plan, credits").eq("id", session.user.id).maybeSingle();
      setInfo({ plan: toPlanId(data?.plan), credits: Number(data?.credits ?? 0) });
    })().catch(() => {});
  }, [session]);

  const kind = (() => {
    const fs = f.items.map((i) => i.file);
    if (!fs.length) return "any";
    if (fs.every(isPdf)) return "pdf";
    if (fs.every(isVideo)) return "video";
    if (fs.every(isAudio)) return "audio";
    if (fs.every((x) => x.type.startsWith("image/") || /\.(heic|heif)$/i.test(x.name))) return "image";
    return "any";
  })();

  async function measure() {
    const out: { name: string; type: string; size: number; minutes?: number; pages?: number }[] = [];
    const { probe } = await import("@/lib/media");
    const { pageCount } = await import("@/lib/pdf-ops");
    for (const { file } of f.items.slice(0, 30)) {
      const row: (typeof out)[number] = { name: file.name, type: file.type, size: file.size };
      try {
        if (isVideo(file) || isAudio(file)) row.minutes = (await probe(file)).duration / 60;
        else if (isPdf(file)) row.pages = await pageCount(file);
      } catch {
        /* size and name are enough */
      }
      out.push(row);
    }
    return out;
  }

  async function makePlan() {
    r.setError(null);
    setQuestion(null);
    if (!session) {
      r.setError(enabled ? "Sign up free (or log in) to use Do it for me. You get 10 requests a month free." : "Do it for me isn't available on this site yet.");
      return;
    }
    setPlanning(true);
    try {
      const { planCommand } = await import("@/lib/ai-client");
      const files = await measure();
      const res = await planCommand(text, files, context || undefined);
      const steps = cleanSteps(res.steps);
      if (!steps.length) {
        setQuestion(res.reply || "That can't be done with Readily's tools yet.");
        return;
      }
      setPlan({ steps, reply: res.reply, left: res.commands_left });
      // What it costs and what the plan allows, step by step.
      const level = PLAN_BY_ID[info?.plan ?? "free"].level;
      const locked: { step: string; plan: string }[] = [];
      let credits = 0;
      const minutes = files.reduce((a, x) => a + (x.minutes ?? 0), 0);
      const pages = files.reduce((a, x) => a + (x.pages ?? 0), 0);
      const count = Math.max(1, files.length);
      for (const s of steps) {
        const slug = STEPS[s.op].tool;
        const t = slug ? TOOL_BY_SLUG[slug] : null;
        if (!t) continue;
        // On-device paid steps and Premium AI need the plan; other AI steps can use their one free try.
        if ((t.level ?? 0) > level && (t.engine !== "server" || (t.level ?? 0) >= 3)) {
          const need = Object.values(PLAN_BY_ID).find((p) => p.level === t.level);
          locked.push({ step: describeStep(s), plan: need?.name ?? "a paid plan" });
        }
        if (t.engine === "server" && t.credits) {
          let c = estimate(t.slug, t.credits, t.unit, { minutes, pages, count });
          if (s.op === "photo_to_video") c = Math.round(c * (s.seconds === 10 ? 2 : 1) * (s.sound ? 1.5 : 1));
          if (s.op === "meeting_notes") c += Math.max(2, Math.ceil(Math.max(1, Math.ceil(minutes)) / 10));
          if ((s.op === "transcribe" || s.op === "meeting_notes" || s.op === "subtitles") && s.translate) c += Math.max(1, Math.ceil((Math.max(1, minutes) * 900) / 2500));
          credits += c;
        }
      }
      setCost({ credits, locked });
      setAgreed(false);
    } catch (e) {
      r.setError(e instanceof Error ? e.message : "The assistant couldn't plan that.");
    } finally {
      setPlanning(false);
    }
  }

  useEffect(() => {
    if (!autoPlan.current || !n || !session || planning) return;
    autoPlan.current = false;
    void makePlan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n, session]);

  async function run() {
    if (!plan) return;
    // On-device paid steps: included in the plan, or the one free try.
    const level = PLAN_BY_ID[info?.plan ?? "free"].level;
    const { getSupabase } = await import("@/lib/supabase");
    for (const s of plan.steps) {
      const slug = STEPS[s.op].tool;
      const t = slug ? TOOL_BY_SLUG[slug] : null;
      if (!t || t.engine === "server" || (t.level ?? 0) <= level) continue;
      const sb = await getSupabase();
      const { data } = await sb.rpc("use_free_try", { p_tool: t.slug });
      if (data !== true) {
        r.setError(`${t.name} is part of the ${Object.values(PLAN_BY_ID).find((p) => p.level === t.level)?.name ?? "paid"} plan, and its free try is used. Remove that part from your request, or upgrade.`);
        return;
      }
    }
    r.run(async (report) => {
      const { runSteps } = await import("@/lib/assistant");
      return runSteps(
        f.items.map((i) => i.file),
        plan.steps,
        report,
        (left) => left !== undefined && setInfo((v) => (v ? { ...v, credits: left } : v)),
      );
    });
  }

  const needsConsent = !!plan?.steps.some((s) => {
    const slug = STEPS[s.op].tool;
    return slug ? !!TOOL_BY_SLUG[slug]?.consent : false;
  });
  const short = !!cost && !!info && cost.credits > info.credits;
  const ready = !!plan && !!cost && !cost.locked.length && (!needsConsent || agreed) && !short;

  return (
    <Workspace
      tool={tool}
      {...f}
      {...r}
      reorder
      listHeading={n === 1 ? "Your file" : `Your files, in order (${n})`}
      options={
        <div className="ask">
          <div className="field">
            <label className="field-label" htmlFor="ask">
              What should Readily do?
            </label>
            <textarea
              id="ask"
              className="input"
              rows={2}
              maxLength={1000}
              value={text}
              placeholder={ASK_EXAMPLES[kind][0]}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && text.trim().length > 3 && !planning) {
                  e.preventDefault();
                  void makePlan();
                }
              }}
            />
            <div className="chips">
              {ASK_EXAMPLES[kind].map((x) => (
                <button key={x} type="button" className="chip" onClick={() => setText(x)}>
                  {x}
                </button>
              ))}
            </div>
          </div>
          {question && (
            <div className="ask-reply" role="status">
              <strong>Readily:</strong> {question}
              <p className="hint">Add the detail to your request above and press Plan it again.</p>
            </div>
          )}
          {plan && cost && (
            <div className="plan-steps">
              <p>{plan.reply}</p>
              <ol>
                {plan.steps.map((s, i) => (
                  <StepRow key={i} step={s} plan={info?.plan ?? "free"} />
                ))}
              </ol>
              <p className="ask-total">
                {cost.credits ? (
                  <>
                    About <strong>{cost.credits.toLocaleString("en-US")} credits</strong>
                    {info ? ` (you have ${info.credits.toLocaleString("en-US")})` : ""}. The free steps run on your device.
                  </>
                ) : (
                  <>Free. Everything runs on your device.</>
                )}
              </p>
              {short && (
                <p className="msg-error">
                  Not enough credits for this. {IS_APP ? "Remove" : <><Link href="/pricing/">Get more with a bigger plan</Link>, or remove</>} the AI part from your request.
                </p>
              )}
              {cost.locked.map((l) => (
                <p key={l.step} className="msg-error">
                  “{l.step}” needs the {l.plan} plan. <PlansLink>See plans</PlansLink>
                </p>
              ))}
              {needsConsent && (
                <label className="check consent">
                  <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />I own this content or have permission from the people in it.
                </label>
              )}
              {plan.left !== undefined && <p className="hint">{plan.left} requests left this month.</p>}
            </div>
          )}
        </div>
      }
      actionLabel={plan ? "Run these steps" : planning ? "Planning…" : "Plan it"}
      busyLabel="Working"
      canRun={n > 0 && text.trim().length > 3 && !planning && (!plan || ready)}
      blockedReason={
        n === 0 ? "Add your files" : text.trim().length <= 3 ? "Say what you need" : plan && needsConsent && !agreed ? "Tick the permission box first" : plan && !ready ? "Change the request first" : undefined
      }
      onRun={() => (plan ? void run() : void makePlan())}
      zipName="readily-files.zip"
      next={["compress-pdf", "compress-image"]}
      onRestart={() => {
        f.setItems([]);
        setText("");
        setPlan(null);
        r.reset();
      }}
    />
  );
}

function StepRow({ step, plan }: { step: Step; plan: PlanId }) {
  const label = describeStep(step);
  const slug = STEPS[step.op].tool;
  const t = slug ? TOOL_BY_SLUG[slug] : null;
  const level = t?.level ?? 0;
  const mine = PLAN_BY_ID[plan].level >= level;
  const needs = Object.values(PLAN_BY_ID).find((p) => p.level === level)?.name ?? "Paid";
  const badge =
    !t || level === 0
      ? { text: "Free", cls: "free" }
      : t.engine === "server"
        ? mine
          ? { text: `AI · ${t.credits} ${t.credits === 1 ? "credit" : "credits"}/${t.unit}`, cls: "ai" }
          : level < 3
            ? { text: "AI · free try", cls: "ai" }
            : { text: `Needs ${needs}`, cls: "paid" }
        : mine
          ? { text: "In your plan", cls: "free" }
          : { text: `Needs ${needs}`, cls: "paid" };
  return (
    <li>
      {label} <span className={`step-badge ${badge.cls}`}>{badge.text}</span>
    </li>
  );
}
