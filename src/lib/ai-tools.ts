// Shared steps for the AI tools: prepare the file on the device, send it, and turn
// the server's answer into downloadable results.
import { baseName, canvasToBlob, formatBytes, formatTime, isPdf, loadImage, type Output } from "./files";
import { fetchResult, runAi, uploadInput, type AiResult } from "./ai-client";
import { TOOL_BY_SLUG, type ToolSlug } from "./tools";

export type Report = (p: number, label?: string) => void;

// ---------------------------------------------------------------- documents

/** Text of a PDF (with [Page N] markers) or a text file. */
export async function documentText(file: File, report?: Report): Promise<{ text: string; pages: number }> {
  if (!isPdf(file)) {
    const text = (await file.text()).replace(/\r\n/g, "\n").trim();
    return { text, pages: Math.max(1, Math.ceil(text.length / 3000)) };
  }
  const { openPdf } = await import("./pdf-render");
  const doc = await openPdf(file);
  const parts: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    report?.((p - 1) / doc.numPages, `Reading page ${p} of ${doc.numPages}`);
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    let lastY: number | null = null;
    let line = "";
    const lines: string[] = [];
    for (const it of tc.items) {
      if (!("str" in it)) continue;
      const y = (it.transform as number[])[5];
      if (lastY !== null && Math.abs(y - lastY) > 2) {
        lines.push(line.trim());
        line = "";
      }
      line += it.str + (it.hasEOL ? "" : "");
      lastY = y;
    }
    if (line.trim()) lines.push(line.trim());
    parts.push(`[Page ${p}]\n${lines.filter(Boolean).join("\n")}`);
    page.cleanup();
  }
  const pages = doc.numPages;
  await doc.loadingTask.destroy();
  const text = parts.join("\n\n").trim();
  const realChars = text.replace(/\[Page \d+\]/g, "").replace(/\s/g, "").length;
  if (realChars < 30) {
    throw new Error("This PDF has almost no text, so it's probably a scan. Run it through Scan to searchable PDF first.");
  }
  return { text, pages };
}

/** Splits text at paragraph breaks into pieces no longer than `max` characters. */
export function chunkText(text: string, max: number): string[] {
  const paras = text.split(/\n{2,}/);
  const out: string[] = [];
  let cur = "";
  for (const p of paras) {
    if (p.length > max) {
      if (cur) out.push(cur);
      cur = "";
      for (let i = 0; i < p.length; i += max) out.push(p.slice(i, i + max));
      continue;
    }
    if ((cur ? cur.length + 2 : 0) + p.length > max) {
      out.push(cur);
      cur = p;
    } else cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur) out.push(cur);
  return out.filter((c) => c.trim());
}

const RTL = /^(Persian|Dari|Arabic|Urdu|Pashto|Hebrew|Kurdish \(Sorani\)|Sindhi|Uyghur|Yiddish)/;
export const isRtlLanguage = (name: string) => RTL.test(name);

/** A simple Word document from plain text (headings kept as paragraphs). */
export async function textToDocx(text: string, title: string, rtl: boolean): Promise<Blob> {
  const D = await import("docx");
  const children = text.split(/\n{2,}/).map(
    (para) =>
      new D.Paragraph({
        bidirectional: rtl || undefined,
        children: para.split("\n").flatMap((line, i) => [
          ...(i > 0 ? [new D.TextRun({ text: "", break: 1 })] : []),
          new D.TextRun({ text: line.replace(/^#+\s*/, ""), bold: /^#+\s/.test(line) || undefined, rightToLeft: rtl || undefined }),
        ]),
      }),
  );
  const doc = new D.Document({ creator: "Readily", title, sections: [{ children }] });
  return D.Packer.toBlob(doc);
}

export function textOutput(text: string, name: string, checks: string[]): Output {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  return { blob, name, checks: [...checks, formatBytes(blob.size)], preview: text };
}

// ---------------------------------------------------------------- images

/** JPEG (or PNG when it has transparency) no bigger than maxSide, ready to send. */
export async function imageForUpload(file: File, maxSide: number): Promise<{ blob: Blob; ext: string; width: number; height: number }> {
  const img = await loadImage(file);
  const k = Math.min(1, maxSide / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * k));
  c.height = Math.max(1, Math.round(img.height * k));
  const ctx = c.getContext("2d")!;
  const png = file.type === "image/png";
  if (!png) {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const blob = await canvasToBlob(c, png ? "image/png" : "image/jpeg", png ? undefined : 0.93);
  return { blob, ext: png ? "png" : "jpg", width: c.width, height: c.height };
}

// ---------------------------------------------------------------- running

/** Uploads (if there's a file), runs the AI tool and waits for the result. */
export async function serverRun(
  tool: string,
  input: { blob?: Blob; ext?: string; payload?: Record<string, unknown> },
  report: Report,
  label: string,
): Promise<AiResult> {
  let path: string | undefined;
  if (input.blob) {
    report(0.3, `Sending securely (${formatBytes(input.blob.size)})`);
    path = await uploadInput(input.blob, input.ext ?? "bin");
  }
  report(0.45, label);
  // The run button only works after the permission box is ticked, so this records that.
  const consent = TOOL_BY_SLUG[tool as ToolSlug]?.consent ? { consent: true } : {};
  return runAi(tool, { ...(input.payload ?? {}), ...consent, ...(path ? { path } : {}) }, (s) =>
    report(Math.min(0.92, 0.45 + s / 400), `${label} · ${formatTime(s)}`),
  );
}

/** The result files from the server, downloaded and named after the user's file. */
export async function resultFiles(res: AiResult, original: string, suffix: string, checks: string[]): Promise<Output[]> {
  const files = res.files ?? [];
  if (!files.length) throw new Error("The AI didn't return a file. Your credits were refunded if it failed.");
  return Promise.all(
    files.map(async (f) => {
      const blob = await fetchResult(f);
      const ext = f.name.split(".").pop() || "bin";
      return { blob, name: `${baseName(original)} (${suffix}).${ext}`, checks: [...checks, formatBytes(blob.size)] };
    }),
  );
}

/**
 * How many areas of the photo visibly changed (0 to 1). Both images are shrunk to a
 * small grid, so re-saving and resizing don't count; a removed object or a new sky does.
 */
export async function changedShare(before: Blob, after: Blob): Promise<number> {
  const N = 48;
  const grid = async (b: Blob) => {
    const img = await loadImage(b);
    const c = document.createElement("canvas");
    c.width = N;
    c.height = N;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, N, N);
    return ctx.getImageData(0, 0, N, N).data;
  };
  const [a, b] = await Promise.all([grid(before), grid(after)]);
  let changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / (3 * 255);
    if (d > 0.1) changed++;
  }
  return changed / (N * N);
}

export function creditNote(res: AiResult): string {
  return `${res.credits_used ?? 0} ${res.credits_used === 1 ? "credit" : "credits"} used${res.credits_left !== undefined ? `, ${res.credits_left.toLocaleString("en-US")} left` : ""}`;
}

// ---------------------------------------------------------------- transcripts

export interface Word {
  text: string;
  start: number;
  end: number;
  type: string;
  speaker_id?: string;
}

export interface Cue {
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

/** Groups words into subtitle-sized lines: up to ~42 characters or 6 seconds, split at pauses. */
export function cues(words: Word[]): Cue[] {
  const out: Cue[] = [];
  let cur: Cue | null = null;
  for (const w of words) {
    if (w.type === "spacing") {
      if (cur) cur.text += " ";
      continue;
    }
    const gap = cur ? w.start - cur.end : 0;
    const speakerChange = cur && w.speaker_id && cur.speaker && w.speaker_id !== cur.speaker;
    if (!cur || cur.text.length + w.text.length > 42 || w.end - cur.start > 6 || gap > 0.8 || speakerChange || /[.!?؟。]\s*$/.test(cur.text.trim())) {
      if (cur) out.push({ ...cur, text: cur.text.trim() });
      cur = { start: w.start, end: w.end, text: w.text, speaker: w.speaker_id };
    } else {
      cur.text += w.text;
      cur.end = w.end;
    }
  }
  if (cur) out.push({ ...cur, text: cur.text.trim() });
  return out.filter((c) => c.text);
}

const ts = (s: number, sep: string) => {
  const ms = Math.round(s * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}${sep}${String(ms % 1000).padStart(3, "0")}`;
};

export const toSrt = (c: Cue[]) => c.map((x, i) => `${i + 1}\n${ts(x.start, ",")} --> ${ts(x.end, ",")}\n${x.text}\n`).join("\n");
export const toVtt = (c: Cue[]) => `WEBVTT\n\n${c.map((x) => `${ts(x.start, ".")} --> ${ts(x.end, ".")}\n${x.text}\n`).join("\n")}`;

/** Readable transcript: paragraphs by speaker with a timestamp at each change. */
/** One stretch of speech by one person. */
export interface Turn {
  speaker: string | null;
  start: number;
  text: string;
}

export interface TranscriptStyle {
  /** Names for the speakers, in the order they first speak ("Interviewer, Guest"). */
  names?: string[];
  /** Put the time in front of each turn. */
  times?: boolean;
}

/** Groups the words into turns: a new turn when the speaker changes. Speakers are named in order of appearance. */
export function turns(words: Word[], names: string[] = []): Turn[] {
  const ids = [...new Set(words.filter((w) => w.type !== "spacing").map((w) => w.speaker_id).filter(Boolean))] as string[];
  const label = new Map(ids.map((id, i) => [id, names[i]?.trim() || `Speaker ${i + 1}`]));
  const many = ids.length > 1;
  const out: Turn[] = [];
  let cur: Turn | null = null;
  let who: string | undefined;
  let lastEnd = 0;
  for (const w of words) {
    if (w.type !== "spacing" && cur && cur.text.trim()) {
      // A new turn when the speaker changes, and a new paragraph inside a long stretch of one
      // speaker: after a pause or a long paragraph, at the end of a sentence.
      const t = cur.text.trim();
      const sentenceEnd = /[.!?؟。…]["”’)]?$/.test(t);
      const para = sentenceEnd && ((w.start - lastEnd > 1.5 && t.length > 200) || t.length > 700);
      if (w.speaker_id !== who || para) {
        out.push({ ...cur, text: t });
        cur = null;
      }
    }
    if (!cur) cur = { speaker: many && w.speaker_id ? (label.get(w.speaker_id) ?? null) : null, start: w.start, text: "" };
    if (w.type !== "spacing") {
      who = w.speaker_id;
      lastEnd = w.end;
      if (many && w.speaker_id && !cur.speaker) cur.speaker = label.get(w.speaker_id) ?? null;
    }
    cur.text += w.text;
  }
  if (cur && cur.text.trim()) out.push({ ...cur, text: cur.text.trim() });
  return out;
}

/** "Interviewer: …" lines, a blank line between turns; with times: "[1:05] Interviewer: …". */
export function toTranscript(words: Word[], style: TranscriptStyle = {}): string {
  return turns(words, style.names)
    .map((t) => `${style.times ? `[${formatTime(Math.floor(t.start))}] ` : ""}${t.speaker ? `${t.speaker}: ` : ""}${t.text}`)
    .join("\n\n");
}

/** True when most letters are Arabic-script or Hebrew (Persian, Dari, Pashto, Urdu…). */
export const looksRtl = (text: string) => {
  const rtl = (text.match(/[\u0590-\u08FF\uFB1D-\uFEFF]/g) ?? []).length;
  const ltr = (text.match(/[A-Za-z\u00C0-\u024F\u0400-\u04FF]/g) ?? []).length;
  return rtl > ltr;
};

/** Meeting notes text (headings on their own line, "- " bullets) as Word paragraphs. */
function notesParagraphs(D: typeof import("docx"), notes: string, rtl: boolean) {
  return notes
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const bullet = /^[-•*]\s+/.test(l);
      const heading = !bullet && l.length < 60 && !/[.!?:]$/.test(l.replace(/:$/, "")) && /:?$/.test(l) && l.split(" ").length <= 5;
      const text = l.replace(/^[-•*]\s+/, "").replace(/:$/, heading ? "" : ":");
      return new D.Paragraph({
        heading: heading ? D.HeadingLevel.HEADING_2 : undefined,
        bullet: bullet ? { level: 0 } : undefined,
        bidirectional: rtl || undefined,
        children: [new D.TextRun({ text, rightToLeft: rtl || undefined })],
      });
    });
}

/** The transcript as a Word document: speaker names in bold, times in grey; meeting notes first if given. */
export async function transcriptDocx(words: Word[], style: TranscriptStyle, title: string, extra: { notes?: string; list?: Turn[] } = {}): Promise<Blob> {
  const D = await import("docx");
  const list = extra.list ?? turns(words, style.names);
  const rtl = looksRtl(list.map((t) => t.text).join(" "));
  const children = [
    new D.Paragraph({ heading: D.HeadingLevel.HEADING_1, bidirectional: rtl || undefined, children: [new D.TextRun({ text: title, rightToLeft: rtl || undefined })] }),
    ...(extra.notes ? notesParagraphs(D, extra.notes, rtl) : []),
    ...(extra.notes ? [new D.Paragraph({ heading: D.HeadingLevel.HEADING_2, bidirectional: rtl || undefined, children: [new D.TextRun({ text: "Transcript", rightToLeft: rtl || undefined })] })] : []),
    ...list.map(
      (t) =>
        new D.Paragraph({
          bidirectional: rtl || undefined,
          spacing: { after: 160 },
          children: [
            ...(style.times ? [new D.TextRun({ text: `[${formatTime(Math.floor(t.start))}] `, color: "7A869A", rightToLeft: rtl || undefined })] : []),
            ...(t.speaker ? [new D.TextRun({ text: `${t.speaker}: `, bold: true, rightToLeft: rtl || undefined })] : []),
            new D.TextRun({ text: t.text, rightToLeft: rtl || undefined }),
          ],
        }),
    ),
  ];
  const doc = new D.Document({ creator: "Readily", title, sections: [{ children }] });
  return new Blob([await D.Packer.toBlob(doc)], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

// ---------------------------------------------------------------- subtitles and translation

/** Reads an SRT or VTT file into cues. Line breaks inside a cue are kept. */
export function parseSubtitles(text: string): Cue[] {
  const time = (t: string) => {
    const m = t.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
    if (!m) return null;
    return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0")) / 1000;
  };
  const out: Cue[] = [];
  for (const block of text.replace(/^\uFEFF/, "").replace(/\r/g, "").split(/\n{2,}/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((l) => l.includes("-->"));
    if (at < 0) continue;
    const [a, b] = lines[at].split("-->");
    const start = time(a);
    const end = time(b.trim().split(/\s+/)[0]);
    const body = lines.slice(at + 1).join("\n").trim();
    if (start === null || end === null || !body) continue;
    out.push({ start, end, text: body });
  }
  return out;
}

/** Translates lines with the AI server, in pieces that fit one request. */
export async function translateLines(lines: string[], target: string, report: Report, label = "Translating"): Promise<{ lines: string[]; res: AiResult[] }> {
  const parts: string[][] = [];
  let cur: string[] = [];
  let size = 0;
  for (const l of lines) {
    if (cur.length && (cur.length >= 2500 || size + l.length > 50_000)) {
      parts.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(l);
    size += l.length;
  }
  if (cur.length) parts.push(cur);
  const out: string[] = [];
  const res: AiResult[] = [];
  for (let i = 0; i < parts.length; i++) {
    const r = await serverRun("translate-subtitles", { payload: { lines: parts[i], target } }, (p, l) => report((i + p) / parts.length, l), parts.length > 1 ? `${label} (part ${i + 1} of ${parts.length})` : label);
    const got = (r.data as { lines?: string[] })?.lines ?? [];
    if (got.length !== parts[i].length) throw new Error("The translation came back incomplete. Your credits were refunded; try again.");
    out.push(...got);
    res.push(r);
  }
  return { lines: out, res };
}

/** Rough credits for translating speech: about 900 characters a minute, 2,500 characters a credit. */
export const speechTranslateCredits = (minutes: number) => Math.max(1, Math.ceil((Math.max(1, minutes) * 900) / 2500));
