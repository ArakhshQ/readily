// Claude for summaries, questions, translation and plain-words commands.
import { HttpError, env } from "./http.ts";

export const MODEL_FAST = () => Deno.env.get("ANTHROPIC_MODEL_FAST") ?? "claude-haiku-5-5";
export const MODEL_BEST = () => Deno.env.get("ANTHROPIC_MODEL_BEST") ?? "claude-sonnet-5-5";

export async function claude(opts: { model: string; system: string; user: string; maxTokens: number }): Promise<string> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": env("ANTHROPIC_API_KEY"),
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: opts.model,
      max_tokens: opts.maxTokens,
      system: opts.system,
      messages: [{ role: "user", content: opts.user }],
    }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    if (res.status === 429 || res.status === 529) throw new HttpError(503, "The AI is very busy right now. Try again in a minute.");
    // Show the provider's own one-line reason (not the raw JSON); the full reply goes to the server log.
    console.error("anthropic", res.status, t.slice(0, 1000));
    let reason = "";
    try {
      reason = JSON.parse(t)?.error?.message ?? "";
    } catch {
      reason = t.slice(0, 160);
    }
    throw new HttpError(502, `The AI couldn't answer (${res.status}).${reason ? ` ${reason}` : ""} Your credits were refunded.`);
  }
  const data = await res.json();
  const text = (data.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("");
  if (!text.trim()) throw new HttpError(502, "The AI returned an empty answer. Try again.");
  return text.trim();
}

const LANG_RULE = (lang?: string) => (lang ? `Write in ${lang}.` : "Write in the same language as the document.");

export function summarizePrompt(text: string, length: "short" | "detailed", lang?: string) {
  return {
    system: `You summarize documents for busy people. ${LANG_RULE(lang)} Use plain words. Start with a one-sentence overview, then ${
      length === "short" ? "3 to 6 bullet points with the key points" : "a structured summary with short headings and bullet points covering every important point, figure, date, obligation and decision"
    }. Mention page numbers like (p. 4) when the text has [Page N] markers. Never invent facts that aren't in the document.`,
    user: `Summarize this document:\n\n${text}`,
    maxTokens: length === "short" ? 900 : 2500,
  };
}

export function questionPrompt(text: string, question: string) {
  return {
    system:
      "You answer questions about the document the user provides. Answer only from the document. Quote or cite the page, like (p. 12), using the [Page N] markers. If the document doesn't contain the answer, say so plainly. Answer in the language of the question. Be concise.",
    user: `Document:\n\n${text}\n\n---\nQuestion: ${question}`,
    maxTokens: 1200,
  };
}

export function translatePrompt(text: string, target: string) {
  return {
    system: `You are a professional translator. Translate the user's text into ${target}. Keep the meaning, tone, names, numbers and formatting (headings, lists, line breaks). Output only the translation, with no notes or explanations.`,
    user: text,
    maxTokens: Math.min(16000, Math.ceil(text.length / 2) + 1000),
  };
}

/** Meeting notes from a transcript with speaker labels. */
export function notesPrompt(transcript: string) {
  return {
    system: `You write clear notes from a recorded meeting, interview, lecture or call. Write in the same language as the transcript. Use these sections, each with a short heading, and leave out a section that has nothing in it:
Summary: two or three sentences on what it was about and the outcome.
Key points: the main points, as short bullets.
Decisions: what was agreed.
Action items: bullets like "Name: what to do (by when)". Use the speaker names from the transcript; write "Someone" if unclear.
Open questions: what was left unanswered.
Use plain words and keep names, numbers and dates exactly as said. Never invent anything that wasn't said. Plain text only: headings on their own line, bullets starting with "- ". No Markdown symbols like # or **.`,
    user: `Transcript:\n\n${transcript}`,
    maxTokens: 2500,
  };
}

/** Subtitle lines in, numbered ("1", "2", …), and the same numbers back with the
 * translations, as a JSON object. Numbers make a merged or skipped line easy to spot. */
export function subtitlePrompt(lines: string[], target: string) {
  const numbered = Object.fromEntries(lines.map((l, i) => [String(i + 1), l]));
  const chars = lines.reduce((n, l) => n + l.length, 0);
  return {
    system: `You translate video subtitles into ${target}. You get a JSON object of numbered subtitle lines, in order. Translate each line naturally, using the lines around it for context, and keep each translation about as short as the original so it can be read in time. Keep names and numbers. Reply with a JSON object only, no other text: the same ${lines.length} numbers as keys, each with its translated line. Never merge, split or skip lines; if a line is only a sound or a name, still give it its own entry.`,
    user: JSON.stringify(numbered),
    // Generous room: scripts like Arabic, Persian, Hindi or Chinese take more tokens per letter.
    maxTokens: Math.min(16000, chars * 3 + lines.length * 12 + 800),
  };
}

/** Grammar checker: corrected text plus the list of fixes, as JSON. */
export function grammarPrompt(text: string) {
  return {
    system: `You are a careful proofreader. Fix grammar, spelling, punctuation and word-choice mistakes in the user's text. Keep the original language, meaning, tone, style, line breaks and formatting; do not rewrite sentences that are already correct, and don't translate. Reply with JSON only, no other text:
{"corrected":"the full corrected text","changes":[{"before":"the wrong words","after":"the fixed words","why":"a short plain-words reason"}]}
List every change in order, keeping "before" and "after" short (just the words that changed, with a little context). If there are no mistakes, return the text unchanged and an empty list.`,
    user: text,
    maxTokens: Math.min(16000, Math.ceil(text.length / 2) + 2000),
  };
}

const PARAPHRASE_MODES: Record<string, string> = {
  fluent: "Make it read smoothly and naturally, fixing awkward wording, while keeping about the same length and tone.",
  simple: "Make it simple and clear: plain everyday words and short sentences that anyone can follow.",
  shorter: "Make it noticeably shorter: keep every important point but remove repetition and filler.",
  formal: "Make it formal and professional, suitable for work, school or official applications.",
  friendly: "Make it warm, friendly and conversational, while staying polite.",
};

export function paraphrasePrompt(text: string, mode: string) {
  return {
    system: `You rewrite text. ${PARAPHRASE_MODES[mode] ?? PARAPHRASE_MODES.fluent} Keep the meaning, facts, names, numbers and quotes exactly. Write in the same language as the text. Keep paragraphs and line breaks. Output only the rewritten text, with no notes or explanations.`,
    user: text,
    maxTokens: Math.min(12000, Math.ceil(text.length / 2) + 1000),
  };
}

export const ASSISTANT_STEPS = `Steps run in order. Each step works on the files it fits and passes the other files on unchanged.
On the user's device, free:
- {"op":"images_to_pdf","page":"a4"|"letter"|"fit"}  images into one PDF
- {"op":"merge_pdfs"}  join PDFs
- {"op":"compress_pdf","level":"balanced"|"strong"}
- {"op":"pdf_under_size","target_kb":number}  compress a PDF until under a size ("2 MB" = 2000)
- {"op":"compress_image","target_kb":number}  each image under a size
- {"op":"resize_image","width":number|null,"height":number|null}  keep the shape if one is null
- {"op":"convert_image","format":"jpg"|"png"|"webp"}
- {"op":"heic_to_jpg"}
- {"op":"split_pdf","ranges":"1-3,5"}  keep these pages
- {"op":"pdf_to_images","format":"jpg"|"png"}
- {"op":"rotate_pdf","degrees":90|180|270}
- {"op":"add_page_numbers"}
- {"op":"watermark_pdf","text":"CONFIDENTIAL"}
- {"op":"pdf_to_word"}
- {"op":"image_to_text"}  copy the text from images or a scan (OCR)
- {"op":"compress_video","quality":"high"|"balanced"|"small"}  1080p / 720p (WhatsApp, email) / 480p
- {"op":"trim","start":seconds,"end":seconds|null}  keep this part of a video or audio file
- {"op":"resize_video","shape":"9:16"|"1:1"|"4:5"|"16:9","fit":"blur"|"bars"|"crop"}  9:16 = Reels, TikTok, Shorts
- {"op":"merge_videos"}
- {"op":"to_mp3","kbps":128|192|320}  sound of a video or audio file as MP3
- {"op":"convert_audio","format":"mp3"|"wav"|"m4a"}
On the device, Basic plan:
- {"op":"remove_background","background":"transparent"|"white"|"#rrggbb"}
- {"op":"upscale_image","scale":2|4}
- {"op":"remove_silences","pause":0.5|1|2}
- {"op":"remove_noise","strength":"natural"|"strong"}  background noise out of speech
AI on Readily's server, uses credits:
- {"op":"transcribe","speakers":number|null,"clean":boolean,"names":["Interviewer","Sara"],"translate":"Language"|null}  text with who said what, Word and SRT
- {"op":"meeting_notes","speakers":number|null,"names":[...],"translate":"Language"|null}  summary, decisions, to-dos plus the transcript
- {"op":"subtitles","style":"pop"|"classic"|"box"|"track","position":"bottom"|"middle","translate":"Language"|null}  captions on a video; pop = big word-highlight captions for Reels/TikTok, track = switchable
- {"op":"translate_subtitles","to":"Language"}  SRT or VTT file
- {"op":"translate_document","to":"Language"}  PDF or text, as Word
- {"op":"summarize","length":"short"|"detailed","language":"Language"|null}  PDF or text
- {"op":"remove_music"}  video with the background music removed, voices kept
- {"op":"vocal_remover","keep":"music"|"vocals"}  songs: karaoke or acapella
- {"op":"studio_voice"}  make a voice recording sound studio quality
- {"op":"hd_upscale","faces":boolean}  photo upscaled 4x for print
- {"op":"restore_photo"}  old, blurry or damaged photo
- {"op":"colorize_photo"}  black and white to colour
- {"op":"edit_photo","prompt":"what to change"}  e.g. remove a person, change the sky
- {"op":"product_background","prompt":"the new scene"}
- {"op":"photo_to_video","prompt":"the motion","seconds":5|10,"sound":boolean}
Any time:
- {"op":"rename","name":"text"}  name the results (no extension)`;

export function assistantPrompt(request: string, files: { name: string; type: string; size: number; minutes?: number; pages?: number }[], context?: string) {
  return {
    system: `You turn a user's plain-words request about their files into steps for Readily, a file tool website.
${ASSISTANT_STEPS}
Rules:
- Use the fewest steps that give exactly what was asked, in a sensible order (cut before compressing; subtitles before reshaping is fine).
- Use only the listed steps and settings. Languages are plain English names like "Spanish" or "Persian".
- Prefer free steps when they do the job. Use AI steps only when the request needs them.
- Times like "the first 30 seconds" or "from 1:10 to 2:00" become seconds.
- If something essential is missing (for example which language), ask one short question instead: {"steps":[],"reply":"the question"}.
- If it can't be done with these steps, reply {"steps":[],"reply":"a short, friendly explanation and the closest thing Readily can do"}.
Reply with JSON only: {"steps":[...],"reply":"one short sentence saying what you'll do"}. Write the reply in the user's language.`,
    user: `${context ? `The user is on the "${context}" page.\n` : ""}Files: ${JSON.stringify(files.slice(0, 30))}\nRequest: ${request}`,
    maxTokens: 900,
  };
}
