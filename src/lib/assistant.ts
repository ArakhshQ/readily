// "Do it for me": the steps the AI planner can use, and the runner that does them with
// Readily's own tools. Free tools run on the device; AI steps use the same server
// tools (and credits) as their own pages. Each step works on the files it fits and
// passes the others on, so steps chain: trim, then subtitles, then compress.
import { baseName, isAudio, isHeic, isImage, isPdf, isVideo, type Output } from "./files";
import { blobToFile } from "./handoff";
import { TOOL_BY_SLUG, type ToolSlug } from "./tools";

type Report = (p: number, label?: string) => void;
type Lang = string;

export type Step =
  // PDF and images (on the device)
  | { op: "images_to_pdf"; page?: "a4" | "letter" | "fit" }
  | { op: "merge_pdfs" }
  | { op: "compress_pdf"; level?: "balanced" | "strong" }
  | { op: "pdf_under_size"; target_kb: number }
  | { op: "compress_image"; target_kb: number }
  | { op: "resize_image"; width?: number | null; height?: number | null }
  | { op: "convert_image"; format: "jpg" | "png" | "webp" }
  | { op: "heic_to_jpg" }
  | { op: "split_pdf"; ranges: string }
  | { op: "pdf_to_images"; format?: "jpg" | "png" }
  | { op: "rotate_pdf"; degrees: 90 | 180 | 270 }
  | { op: "add_page_numbers" }
  | { op: "watermark_pdf"; text: string }
  | { op: "pdf_to_word" }
  | { op: "image_to_text" }
  | { op: "remove_background"; background?: string }
  | { op: "upscale_image"; scale?: 2 | 4 }
  // video and audio (on the device)
  | { op: "compress_video"; quality?: "high" | "balanced" | "small" }
  | { op: "trim"; start: number; end?: number | null }
  | { op: "resize_video"; shape: "9:16" | "1:1" | "4:5" | "16:9"; fit?: "blur" | "bars" | "crop" }
  | { op: "merge_videos" }
  | { op: "to_mp3"; kbps?: 128 | 192 | 320 }
  | { op: "convert_audio"; format: "mp3" | "wav" | "m4a" }
  | { op: "remove_silences"; pause?: 0.5 | 1 | 2 }
  | { op: "remove_noise"; strength?: "natural" | "strong" }
  // AI on Readily's server (credits)
  | { op: "transcribe"; speakers?: number; clean?: boolean; names?: string[]; translate?: Lang }
  | { op: "meeting_notes"; speakers?: number; names?: string[]; translate?: Lang }
  | { op: "subtitles"; style?: "pop" | "classic" | "box" | "track"; position?: "bottom" | "middle"; translate?: Lang }
  | { op: "translate_subtitles"; to: Lang }
  | { op: "translate_document"; to: Lang }
  | { op: "summarize"; length?: "short" | "detailed"; language?: Lang }
  | { op: "remove_music" }
  | { op: "vocal_remover"; keep?: "music" | "vocals" }
  | { op: "studio_voice" }
  | { op: "hd_upscale"; faces?: boolean }
  | { op: "restore_photo" }
  | { op: "colorize_photo" }
  | { op: "edit_photo"; prompt: string }
  | { op: "product_background"; prompt: string }
  | { op: "photo_to_video"; prompt?: string; seconds?: 5 | 10; sound?: boolean }
  | { op: "rename"; name: string };

export type Op = Step["op"];

const isSubs = (f: File) => /\.(srt|vtt)$/i.test(f.name);
const isDoc = (f: File) => isPdf(f) || /\.(txt|md)$/i.test(f.name) || f.type === "text/plain";
const isMedia = (f: File) => isVideo(f) || isAudio(f);
const isPhoto = (f: File) => isImage(f) && !isPdf(f);

interface Def {
  label: string;
  /** The tool page behind it (plan level, credits, consent). */
  tool: ToolSlug | null;
  /** Which files it works on. */
  fits: (f: File) => boolean;
  /** What it needs, in words, for error messages. */
  needs: string;
}

export const STEPS: Record<Op, Def> = {
  images_to_pdf: { label: "Put the images into one PDF", tool: "jpg-to-pdf", fits: isPhoto, needs: "images" },
  merge_pdfs: { label: "Join the PDFs", tool: "merge-pdf", fits: isPdf, needs: "PDFs" },
  compress_pdf: { label: "Compress the PDF", tool: "compress-pdf", fits: isPdf, needs: "a PDF" },
  pdf_under_size: { label: "Shrink the PDF under the size", tool: "compress-pdf", fits: isPdf, needs: "a PDF" },
  compress_image: { label: "Shrink each image under the size", tool: "compress-image", fits: isPhoto, needs: "images" },
  resize_image: { label: "Resize the images", tool: "resize-image", fits: isPhoto, needs: "images" },
  convert_image: { label: "Convert the images", tool: "convert-image", fits: isPhoto, needs: "images" },
  heic_to_jpg: { label: "Turn iPhone photos into JPG", tool: "heic-to-jpg", fits: isHeic, needs: "iPhone (HEIC) photos" },
  split_pdf: { label: "Take out the pages", tool: "split-pdf", fits: isPdf, needs: "a PDF" },
  pdf_to_images: { label: "Turn the pages into images", tool: "pdf-to-jpg", fits: isPdf, needs: "a PDF" },
  rotate_pdf: { label: "Rotate the pages", tool: "organize-pdf", fits: isPdf, needs: "a PDF" },
  add_page_numbers: { label: "Number the pages", tool: "add-page-numbers", fits: isPdf, needs: "a PDF" },
  watermark_pdf: { label: "Add a watermark", tool: "watermark-pdf", fits: isPdf, needs: "a PDF" },
  pdf_to_word: { label: "Turn the PDF into Word", tool: "pdf-to-word", fits: isPdf, needs: "a PDF" },
  image_to_text: { label: "Copy the text from the images", tool: "image-to-text", fits: (f) => isPhoto(f) || isPdf(f), needs: "images or a scan" },
  remove_background: { label: "Remove the background", tool: "remove-background", fits: isPhoto, needs: "photos" },
  upscale_image: { label: "Make the images bigger and sharper", tool: "upscale-image", fits: isPhoto, needs: "images" },
  compress_video: { label: "Compress the video", tool: "compress-video", fits: isVideo, needs: "a video" },
  trim: { label: "Cut to the part you want", tool: "trim-video", fits: isMedia, needs: "a video or audio file" },
  resize_video: { label: "Reshape the video", tool: "resize-video", fits: isVideo, needs: "a video" },
  merge_videos: { label: "Join the videos", tool: "merge-videos", fits: isVideo, needs: "videos" },
  to_mp3: { label: "Turn it into MP3", tool: "video-to-mp3", fits: isMedia, needs: "a video or audio file" },
  convert_audio: { label: "Convert the audio", tool: "convert-audio", fits: isAudio, needs: "audio" },
  remove_silences: { label: "Cut out the pauses", tool: "remove-silence", fits: isMedia, needs: "a recording" },
  remove_noise: { label: "Remove background noise", tool: "noise-remover", fits: isMedia, needs: "a recording" },
  transcribe: { label: "Transcribe", tool: "transcribe", fits: isMedia, needs: "a recording" },
  meeting_notes: { label: "Write meeting notes", tool: "meeting-notes", fits: isMedia, needs: "a recording" },
  subtitles: { label: "Add subtitles", tool: "auto-subtitles", fits: isVideo, needs: "a video" },
  translate_subtitles: { label: "Translate the subtitles", tool: "translate-subtitles", fits: isSubs, needs: "an SRT or VTT file" },
  translate_document: { label: "Translate the document", tool: "translate-document", fits: isDoc, needs: "a PDF or text file" },
  summarize: { label: "Summarize", tool: "summarize-pdf", fits: isDoc, needs: "a PDF or text file" },
  remove_music: { label: "Remove the background music", tool: "remove-music-from-video", fits: isVideo, needs: "a video" },
  vocal_remover: { label: "Separate vocals and music", tool: "vocal-remover", fits: isMedia, needs: "a song or video" },
  studio_voice: { label: "Make the voice studio quality", tool: "studio-voice", fits: isMedia, needs: "a recording" },
  hd_upscale: { label: "Upscale to HD", tool: "hd-photo-upscaler", fits: isPhoto, needs: "a photo" },
  restore_photo: { label: "Restore the old photo", tool: "restore-photo", fits: isPhoto, needs: "a photo" },
  colorize_photo: { label: "Add colour", tool: "colorize-photo", fits: isPhoto, needs: "a photo" },
  edit_photo: { label: "Edit the photo", tool: "ai-photo-editor", fits: isPhoto, needs: "a photo" },
  product_background: { label: "New product background", tool: "product-photo-backgrounds", fits: isPhoto, needs: "a photo" },
  photo_to_video: { label: "Turn the photo into a video", tool: "photo-to-video", fits: isPhoto, needs: "a photo" },
  rename: { label: "Name the result", tool: null, fits: () => true, needs: "files" },
};

const kb = (n: number) => (n >= 1000 ? `${n / 1000} MB` : `${n} KB`);

/** The step in words, with its settings. */
export function describeStep(s: Step): string {
  const base = STEPS[s.op]?.label ?? s.op;
  switch (s.op) {
    case "pdf_under_size":
    case "compress_image":
      return `${base} (${kb(s.target_kb)})`;
    case "resize_image":
      return `${base} (${s.width ?? "auto"} × ${s.height ?? "auto"})`;
    case "convert_image":
    case "convert_audio":
      return `${base} to ${s.format.toUpperCase()}`;
    case "split_pdf":
      return `${base} ${s.ranges}`;
    case "rotate_pdf":
      return `${base} ${s.degrees}°`;
    case "watermark_pdf":
      return `${base}: “${s.text}”`;
    case "remove_background":
      return `${base}${s.background && s.background !== "transparent" ? ` (${s.background} instead)` : " (transparent)"}`;
    case "upscale_image":
      return `${base} (${s.scale ?? 2}x)`;
    case "compress_video":
      return `${base} (${s.quality === "high" ? "1080p" : s.quality === "small" ? "480p" : "720p"})`;
    case "trim":
      return `${base} (${fmt(s.start)} to ${s.end == null ? "the end" : fmt(s.end)})`;
    case "resize_video":
      return `${base} to ${s.shape}${s.fit === "crop" ? ", cropped" : s.fit === "bars" ? ", with bars" : ", blurred sides"}`;
    case "to_mp3":
      return `${base} (${s.kbps ?? 192} kbps)`;
    case "remove_silences":
      return `${base} (longer than ${s.pause ?? 1} s)`;
    case "transcribe":
      return `${base}${s.speakers ? `, ${s.speakers} ${s.speakers === 1 ? "speaker" : "speakers"}` : ""}${s.clean ? ", clean" : ""}${s.translate ? `, plus ${s.translate}` : ""}`;
    case "meeting_notes":
      return `${base}${s.translate ? `, plus a ${s.translate} transcript` : ""}`;
    case "subtitles":
      return `${base} (${s.style === "track" ? "switch on/off" : s.style === "classic" ? "classic captions" : s.style === "box" ? "dark box" : "word highlight"}${s.translate ? `, in ${s.translate}` : ""})`;
    case "translate_subtitles":
    case "translate_document":
      return `${base} into ${s.to}`;
    case "summarize":
      return `${base} (${s.length === "detailed" ? "detailed" : "short"}${s.language ? `, in ${s.language}` : ""})`;
    case "vocal_remover":
      return s.keep === "vocals" ? "Keep only the vocals" : "Remove the vocals";
    case "edit_photo":
    case "product_background":
      return `${base}: “${s.prompt}”`;
    case "photo_to_video":
      return `${base} (${s.seconds === 10 ? 10 : 5} s${s.sound ? ", with sound" : ""})`;
    case "rename":
      return `${base} “${s.name}”`;
    default:
      return base;
  }
}

function fmt(s: number) {
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
}

/** Keeps only steps Readily knows, with sane settings. */
export function cleanSteps(raw: unknown[]): Step[] {
  return raw.filter((s): s is Step => !!s && typeof s === "object" && typeof (s as Step).op === "string" && (s as Step).op in STEPS).slice(0, 12);
}

const MIME = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;

/** Runs the steps. AI steps report their credits through onCredits. */
export async function runSteps(input: File[], steps: Step[], report: Report, onCredits?: (left: number | undefined) => void): Promise<Output[]> {
  let files = input;
  const stem = files.length === 1 ? baseName(files[0].name) : "readily";
  const toFiles = (o: Output[]) => o.map((x) => blobToFile(x.blob, x.name));
  let last: Output[] = input.map((f) => ({ blob: f, name: f.name, checks: [] }));
  let checks = new Map<string, Output>();
  let uploaded = false;

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const def = STEPS[s.op];
    const r: Report = (p, l) => report((i + Math.min(1, Math.max(0, p))) / steps.length, `Step ${i + 1} of ${steps.length}: ${l ?? describeStep(s)}`);
    r(0, describeStep(s));
    const fit = files.filter(def.fits);
    const rest = files.filter((f) => !def.fits(f));
    if (!fit.length) throw new Error(`Step ${i + 1} (${describeStep(s)}) needs ${def.needs}, but there isn't one at that point.`);
    const outs = await runOne(s, fit, stem, r, onCredits);
    if (STEPS[s.op].tool && TOOL_BY_SLUG[STEPS[s.op].tool!]?.engine === "server") uploaded = true;
    // Results replace the files they came from; other files are passed on unchanged.
    last = [...outs, ...rest.map((f) => checks.get(f.name) ?? { blob: f, name: f.name, checks: [] })];
    files = toFiles(last);
    checks = new Map(last.map((o) => [o.name, o]));
  }
  report(1, "Done");
  return last.map((o) => ({ ...o, checks: o.checks.length ? o.checks : ["Ready"], uploaded }));
}

/** Runs one step on each file it fits (or on all of them together, for joins). */
async function runOne(s: Step, fit: File[], stem: string, r: Report, onCredits?: (left: number | undefined) => void): Promise<Output[]> {
  const each = async (fn: (f: File, rr: Report) => Promise<Output | Output[]>) => {
    const out: Output[] = [];
    for (let k = 0; k < fit.length; k++) {
      const res = await fn(fit[k], (p, l) => r((k + p) / fit.length, fit.length > 1 ? `${l ?? ""} (${k + 1} of ${fit.length})` : l));
      out.push(...(Array.isArray(res) ? res : [res]));
    }
    return out;
  };
  const ai = async (fn: (f: File, rr: Report) => Promise<{ res: { credits_left?: number }; outputs: Output[] }>) =>
    each(async (f, rr) => {
      const run = await fn(f, rr);
      onCredits?.(run.res.credits_left);
      return run.outputs;
    });

  switch (s.op) {
    case "heic_to_jpg": {
      const img = await import("./image-ops");
      return each(async (f) => img.heicToImage(f, "image/jpeg"));
    }
    case "images_to_pdf": {
      const pdf = await import("./pdf-ops");
      return [await pdf.imagesToPdf(fit, { pageSize: s.page ?? "a4", margin: "small", name: stem })];
    }
    case "merge_pdfs": {
      const pdf = await import("./pdf-ops");
      return fit.length === 1 ? [{ blob: fit[0], name: fit[0].name, checks: [] }] : [await pdf.mergePdfs(fit, stem)];
    }
    case "compress_pdf": {
      const pdf = await import("./pdf-ops");
      return each((f) => pdf.compressPdf(f, s.level ?? "balanced"));
    }
    case "pdf_under_size": {
      const pdf = await import("./pdf-ops");
      const target = s.target_kb * 1000;
      return each(async (f) => {
        if (f.size <= target) return { blob: f, name: f.name, checks: [`Already under ${kb(s.target_kb)}`] };
        let o = await pdf.compressPdf(f, "balanced");
        if (o.blob.size > target) o = await pdf.compressPdf(f, "strong");
        if (o.blob.size > target) o.note = `${o.note ? `${o.note} ` : ""}This is as small as it gets without losing readability; it's still over the size you asked for.`;
        return o;
      });
    }
    case "compress_image": {
      const img = await import("./image-ops");
      return each((f) => img.compressImage(f, { targetBytes: s.target_kb * 1000, quality: 0.8, format: "auto", targetLabel: kb(s.target_kb) }));
    }
    case "resize_image": {
      const img = await import("./image-ops");
      return each(async (f) => {
        const { w, h } = await img.imageSize(f);
        const width = s.width || Math.round(((s.height || h) * w) / h);
        const height = s.height || Math.round(((s.width || w) * h) / w);
        return img.resizeImage(f, { width, height, mode: s.width && s.height ? "fit" : "stretch", format: "same" });
      });
    }
    case "convert_image": {
      const img = await import("./image-ops");
      return each((f) => img.convertImage(f, MIME[s.format] ?? "image/jpeg"));
    }
    case "split_pdf": {
      const pdf = await import("./pdf-ops");
      return each((f) => pdf.splitPdf(f, "extract", { ranges: s.ranges, n: 1 }));
    }
    case "pdf_to_images": {
      const pdf = await import("./pdf-ops");
      return each((f) => pdf.pdfToImages(f, { dpi: 150, format: s.format === "png" ? "image/png" : "image/jpeg", ranges: null }));
    }
    case "rotate_pdf": {
      const pdf = await import("./pdf-ops");
      return each(async (f) => {
        const n = await pdf.pageCount(f);
        return pdf.organizePdf(f, Array.from({ length: n }, (_, index) => ({ index, rotate: s.degrees })));
      });
    }
    case "add_page_numbers": {
      const pdf = await import("./pdf-ops");
      return each((f) => pdf.addPageNumbers(f, { position: "bc", format: "n", start: 1, size: 11, skipFirst: false }));
    }
    case "watermark_pdf": {
      const pdf = await import("./pdf-ops");
      return each((f) => pdf.watermarkPdf(f, { text: String(s.text).slice(0, 60) || "CONFIDENTIAL", size: 56, opacity: 0.18, color: [0.4, 0.4, 0.45], diagonal: true, tile: false }));
    }
    case "pdf_to_word": {
      const { pdfToWord } = await import("./pdf-word");
      return each((f, rr) => pdfToWord(f, rr));
    }
    case "image_to_text": {
      const { imagesToText } = await import("./ocr");
      return [await imagesToText(fit, (p, l) => r(p, l))];
    }
    case "remove_background": {
      const { removeBackground } = await import("./ai-image");
      const bg = s.background && s.background !== "transparent" ? (s.background === "white" ? "#ffffff" : /^#[0-9a-f]{6}$/i.test(s.background) ? s.background : "#ffffff") : null;
      return each((f, rr) => removeBackground(f, bg ? { kind: "color", color: bg } : { kind: "transparent" }, (t) => rr(0.5, t)));
    }
    case "upscale_image": {
      const { upscalePhoto } = await import("./upscale");
      return each((f, rr) => upscalePhoto(f, s.scale === 4 ? 4 : 2, rr));
    }
    case "compress_video": {
      const m = await import("./media");
      return each(async (f, rr) => m.compressVideo(f, s.quality ?? "balanced", await m.probe(f), rr));
    }
    case "trim": {
      const m = await import("./media");
      return each(async (f, rr) => {
        const meta = await m.probe(f);
        const start = Math.max(0, Math.min(Number(s.start) || 0, meta.duration - 0.1));
        const end = s.end == null ? meta.duration : Math.min(meta.duration, Math.max(start + 0.1, Number(s.end)));
        if (isVideo(f)) return m.trimVideo(f, start, end, false, rr);
        return m.toAudio(f, "mp3", { start, end, duration: meta.duration, bitrate: "192k" }, rr);
      });
    }
    case "resize_video": {
      const m = await import("./media");
      return each(async (f, rr) => m.resizeVideoForSocial(f, { shape: s.shape, fit: s.fit ?? "blur", hd: true, duration: (await m.probe(f)).duration }, rr));
    }
    case "merge_videos": {
      const m = await import("./media");
      if (fit.length === 1) return [{ blob: fit[0], name: fit[0].name, checks: [] }];
      const clips = await Promise.all(fit.map(async (file) => ({ file, ...(await m.probe(file)) })));
      return [await m.mergeVideos(clips, { shape: "first", hd: true }, (p, l) => r(p, l))];
    }
    case "to_mp3": {
      const m = await import("./media");
      return each(async (f, rr) => m.toAudio(f, "mp3", { bitrate: `${s.kbps ?? 192}k`, duration: (await m.probe(f)).duration }, rr));
    }
    case "convert_audio": {
      const m = await import("./media");
      return each(async (f, rr) => m.toAudio(f, s.format, { bitrate: "192k", duration: (await m.probe(f)).duration }, rr));
    }
    case "remove_silences": {
      const m = await import("./media");
      return each(async (f, rr) => m.removeSilences(f, { minPause: s.pause ?? 1, threshold: -32, keep: 0.25, duration: (await m.probe(f)).duration }, rr));
    }
    case "remove_noise": {
      const { removeNoise } = await import("./denoise");
      const m = await import("./media");
      return each(async (f, rr) => removeNoise(f, s.strength ?? "natural", (await m.probe(f)).duration, rr));
    }
    case "transcribe": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.transcribeFile(f, { speakers: s.speakers, clean: s.clean, names: s.names, translate: s.translate }, rr));
    }
    case "meeting_notes": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.transcribeFile(f, { speakers: s.speakers, names: s.names, translate: s.translate, notes: true, clean: true }, rr));
    }
    case "subtitles": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.subtitleVideo(f, { look: s.style ?? "pop", place: s.position ?? "bottom", translate: s.translate }, rr));
    }
    case "translate_subtitles": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.translateSubtitleFile(f, s.to, rr));
    }
    case "translate_document": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.translateDoc(f, s.to, rr));
    }
    case "summarize": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.summarizeDoc(f, { length: s.length, language: s.language }, rr));
    }
    case "remove_music": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.removeMusic(f, rr));
    }
    case "vocal_remover": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.audioAi("vocal-remover", f, { keep: s.keep === "vocals" ? "vocals" : "music" }, rr));
    }
    case "studio_voice": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.audioAi("studio-voice", f, { quality: "standard" }, rr));
    }
    case "hd_upscale": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.imageAi("hd-photo-upscaler", f, { faces: s.faces !== false }, rr));
    }
    case "restore_photo": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.imageAi("restore-photo", f, {}, rr));
    }
    case "colorize_photo": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.imageAi("colorize-photo", f, {}, rr));
    }
    case "edit_photo": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.imageAi("ai-photo-editor", f, { prompt: String(s.prompt).slice(0, 500) }, rr));
    }
    case "product_background": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.imageAi("product-photo-backgrounds", f, { prompt: String(s.prompt).slice(0, 500) }, rr));
    }
    case "photo_to_video": {
      const ops = await import("./ai-ops");
      return ai((f, rr) => ops.imageAi("photo-to-video", f, { prompt: String(s.prompt ?? "").slice(0, 400), seconds: s.seconds === 10 ? 10 : 5, sound: s.sound === true }, rr));
    }
    case "rename": {
      const clean = String(s.name).replace(/[\\/:*?"<>|]+/g, "").trim().slice(0, 80) || "readily";
      return fit.map((f, k) => ({ blob: f, name: `${clean}${fit.length > 1 ? ` ${k + 1}` : ""}.${f.name.split(".").pop()}`, checks: [] }));
    }
  }
}
