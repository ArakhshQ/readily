// What each AI tool costs and who may use it. Keep in sync with src/lib/tools-pro.ts
// (scripts/check-server-tools.mjs compares the two before every build).
export type Plan = "free" | "basic" | "pro" | "premium";
export const PLAN_LEVEL: Record<Plan, number> = { free: 0, basic: 1, pro: 2, premium: 3 };
/** Plain-words commands per month; accounts below Pro get 3 tries in total. */
/** "Do it for me" requests per month, by plan. */
export const COMMANDS: Record<Plan, number> = { free: 10, basic: 100, pro: 300, premium: 1000 };

export type Kind = "text" | "audio" | "video" | "image" | "tts" | "plan";

export interface ServerTool {
  level: number;
  kind: Kind;
  /** Credits per unit. */
  credits: number;
  /** Premium-only higher quality mode. */
  best?: { credits: number };
  /** Longest input accepted, in minutes, for audio and video. */
  maxMinutes?: number;
  /** Uses a person's voice or likeness: the user must confirm they have permission. */
  consent?: boolean;
}

export const SERVER_TOOLS: Record<string, ServerTool> = {
  "summarize-pdf": { level: 1, kind: "text", credits: 1 },
  "chat-with-pdf": { level: 1, kind: "text", credits: 1 },
  transcribe: { level: 1, kind: "audio", credits: 1, maxMinutes: 60 },
  "studio-voice": { level: 2, kind: "audio", credits: 5, best: { credits: 30 }, maxMinutes: 10 },
  "auto-subtitles": { level: 2, kind: "audio", credits: 1, maxMinutes: 60 },
  "translate-document": { level: 2, kind: "text", credits: 1, best: { credits: 3 } },
  "hd-photo-upscaler": { level: 2, kind: "image", credits: 2 },
  "restore-photo": { level: 2, kind: "image", credits: 6 },
  "colorize-photo": { level: 2, kind: "image", credits: 2 },
  assistant: { level: 0, kind: "plan", credits: 0 },
  "ai-voiceover": { level: 3, kind: "tts", credits: 20 },
  "voice-changer": { level: 3, kind: "audio", credits: 30, maxMinutes: 10, consent: true },
  "ai-dubbing": { level: 3, kind: "audio", credits: 125, maxMinutes: 10, consent: true },
  "video-background-remover": { level: 3, kind: "video", credits: 25, maxMinutes: 5, consent: true },
  "video-upscaler": { level: 3, kind: "video", credits: 250, maxMinutes: 3 },
  // Per 5-second silent clip; 10 seconds doubles it and natural sound adds half (see videoFactor).
  "photo-to-video": { level: 3, kind: "image", credits: 120, consent: true },
  "ai-photo-editor": { level: 3, kind: "image", credits: 35, consent: true },
  "product-photo-backgrounds": { level: 3, kind: "image", credits: 35 },
  "grammar-checker": { level: 1, kind: "text", credits: 1 },
  paraphraser: { level: 1, kind: "text", credits: 1 },
  "vocal-remover": { level: 2, kind: "audio", credits: 2, maxMinutes: 10 },
  // Transcription per minute, plus the notes (see creditsFor).
  "meeting-notes": { level: 1, kind: "audio", credits: 1, maxMinutes: 60 },
  // The vocal remover's voices-only track, put back on the video in the browser.
  "remove-music-from-video": { level: 2, kind: "audio", credits: 2, maxMinutes: 10 },
  // Per 2,500 characters of subtitle text, like the writing tools.
  "translate-subtitles": { level: 1, kind: "text", credits: 1 },
};

/** Subtitle translation: most lines and characters in one request. */
export const SUBTITLE_MAX_LINES = 3000;
export const SUBTITLE_MAX_CHARS = 60_000;

/** Characters per credit for summaries and questions (about 40 pages). */
export const TEXT_CHARS_PER_CREDIT = 100_000;
/** Characters per translated page. */
export const PAGE_CHARS = 3_000;
/** Longest text accepted in one request. */
export const MAX_TEXT_CHARS = 300_000;
export const MAX_TTS_CHARS = 10_000;
/** Writing tools (grammar checker, paraphraser): characters per credit (about 400 words) and limits. */
export const WRITING_CHARS_PER_CREDIT = 2500;
export const WRITING_MAX_CHARS: Record<string, number> = { "grammar-checker": 20_000, paraphraser: 10_000 };

/** Credits for one request. `units` is minutes, pages, characters or images depending on the tool. */
/** Photo to video: 10 seconds costs twice a 5-second clip; natural sound adds half. */
export function videoFactor(seconds: unknown, sound: unknown): number {
  return (seconds === 10 ? 2 : 1) * (sound === true ? 1.5 : 1);
}

export function creditsFor(slug: string, best: boolean, measure: { minutes?: number; chars?: number; factor?: number }): number {
  const t = SERVER_TOOLS[slug];
  const per = best && t.best ? t.best.credits : t.credits;
  switch (slug) {
    case "summarize-pdf":
    case "chat-with-pdf":
      return Math.max(1, Math.ceil((measure.chars ?? 0) / TEXT_CHARS_PER_CREDIT)) * per;
    case "translate-document":
      return Math.max(1, Math.ceil((measure.chars ?? 0) / PAGE_CHARS)) * per;
    case "ai-voiceover":
      return Math.max(1, Math.ceil((measure.chars ?? 0) / 1000)) * per;
    case "grammar-checker":
    case "paraphraser":
    case "translate-subtitles":
      return Math.max(1, Math.ceil((measure.chars ?? 0) / WRITING_CHARS_PER_CREDIT)) * per;
    case "assistant":
      return 0;
    case "photo-to-video":
      return Math.round(per * (measure.factor ?? 1));
    case "meeting-notes": {
      // Transcription, plus the notes: 1 credit per started 10 minutes, at least 2.
      const min = Math.max(1, Math.ceil(measure.minutes ?? 0));
      return min * per + Math.max(2, Math.ceil(min / 10));
    }
    default:
      if (t.kind === "audio" || t.kind === "video") return Math.max(1, Math.ceil(measure.minutes ?? 0)) * per;
      return per;
  }
}
