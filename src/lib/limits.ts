// How big a file each plan can open. Limits live with the plans (lib/plans.ts).
import { formatBytes, isAudio, isHeic, isImage, isVideo } from "./files";
import { PLANS, PLAN_BY_ID, toPlanId, type Plan, type PlanId } from "./plans";

export type SizeGroup = "media" | "image" | "document";

const NAMES: Record<SizeGroup, string> = { media: "videos and audio", image: "photos", document: "PDFs and other files" };

export function sizeGroup(file: File): SizeGroup {
  if (isVideo(file) || isAudio(file)) return "media";
  if (isImage(file) || isHeic(file)) return "image";
  return "document";
}

export function sizeLimit(plan: PlanId, file: File): number {
  return PLAN_BY_ID[plan].fileLimits[sizeGroup(file)];
}

/** The cheapest plan above this one that can open the file, or null if none can. */
export function planThatFits(plan: PlanId, file: File): Plan | null {
  const from = PLANS.findIndex((p) => p.id === plan);
  return PLANS.slice(from + 1).find((p) => p.fileLimits[sizeGroup(file)] >= file.size) ?? null;
}

/** "2 GB", "250 MB": limits are round numbers, so no decimals. */
export function limitLabel(bytes: number): string {
  return formatBytes(bytes).replace(/\.0+ /, " ");
}

/** Phones have far less memory than computers. Videos and audio are read from disk, so
 * they're fine, but PDFs and photos are opened in memory and are capped lower there. */
export const PHONE_MAX = 300 * 1024 * 1024;

function onPhone(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** Why a file is too big, in plain words, and which plan would open it. Null when it fits. */
export function sizeProblem(plan: PlanId, file: File, inApp: boolean): { text: string; upgrade: Plan | null } | null {
  const max = sizeLimit(plan, file);
  const group = sizeGroup(file);
  if (file.size <= max && group !== "media" && file.size > PHONE_MAX && (inApp || onPhone())) {
    return {
      text: `${file.name} is ${formatBytes(file.size)}. On a phone, Readily can open ${NAMES[group]} up to ${limitLabel(PHONE_MAX)}, so open it on a computer instead.`,
      upgrade: null,
    };
  }
  if (file.size <= max) return null;
  const size = formatBytes(file.size);
  const up = planThatFits(plan, file);
  const yours = plan === "free" ? "Free" : PLAN_BY_ID[plan].name;
  if (!up) {
    const top = PLAN_BY_ID.premium.fileLimits[group];
    return {
      text: `${file.name} is ${size}. The most Readily can open is ${limitLabel(top)} for ${NAMES[group]}${plan === "premium" ? "" : " (with Premium)"}, so cut it into smaller parts first.`,
      upgrade: null,
    };
  }
  // The phone app sells nothing, so it only states the limit.
  if (inApp) return { text: `${file.name} is ${size}, over your plan's ${limitLabel(max)} limit for ${NAMES[group]}.`, upgrade: null };
  return {
    text: `${file.name} is ${size}. ${yours} opens ${NAMES[group]} up to ${limitLabel(max)}; ${up.name} opens up to ${limitLabel(up.fileLimits[group])}.`,
    upgrade: up,
  };
}

const planCache = new Map<string, Promise<PlanId>>();

/** The visitor's plan ("free" when signed out). Only asked for when a file is over the
 * Free limits, so visitors with normal files never load the account code. */
export async function currentPlan(): Promise<PlanId> {
  const { accountsEnabled, getSupabase } = await import("./supabase");
  if (!accountsEnabled) return "free";
  try {
    const sb = await getSupabase();
    const { data } = await sb.auth.getSession();
    const id = data.session?.user.id;
    if (!id) return "free";
    let p = planCache.get(id);
    if (!p) {
      p = Promise.resolve(sb.from("profiles").select("plan").eq("id", id).maybeSingle()).then(({ data: row }) => toPlanId(row?.plan));
      planCache.set(id, p);
      p.catch(() => planCache.delete(id));
    }
    return await p;
  } catch {
    return "free";
  }
}
