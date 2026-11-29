// The AI tools as plain functions: each takes a file and options and returns the result
// files. The tool pages and "Do it for me" both use these, so they behave the same.
import { baseName, formatBytes, formatTime, type Output } from "./files";
import type { AiResult } from "./ai-client";
import type { Word } from "./ai-tools";

type Report = (p: number, label?: string) => void;
export interface AiRun {
  res: AiResult;
  outputs: Output[];
}

const mediaMinutes = async (file: File) => {
  const { probe } = await import("./media");
  const m = await probe(file);
  return { seconds: m.duration, minutes: m.duration / 60 };
};
const isVideo = (f: File) => f.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv)$/i.test(f.name);

// ------------------------------------------------------------------ speech

export interface TranscribeOptions {
  speakers?: number;
  clean?: boolean;
  names?: string[];
  times?: boolean;
  terms?: string;
  notes?: boolean;
  translate?: string;
}

/** Transcript with speakers (and meeting notes / a translation when asked), as text, Word and subtitles. */
export async function transcribeFile(file: File, o: TranscribeOptions, report: Report, seconds?: number): Promise<AiRun> {
  const { audioForUpload } = await import("./media");
  const { serverRun, cues, toSrt, toVtt, textOutput, creditNote, transcriptDocx, turns, translateLines, looksRtl } = await import("./ai-tools");
  const dur = seconds ?? (await mediaMinutes(file)).seconds;
  const names = (o.names ?? []).map((n) => n.trim()).filter(Boolean).slice(0, 10);
  const times = o.times !== false;
  const audio = await audioForUpload(file, dur, (p, l) => report(p * 0.2, l));
  const payload = { speakers: o.speakers === 1 || o.speakers === 2 ? o.speakers : undefined, clean: !!o.clean, terms: o.terms ?? "", names };
  const slug = o.notes ? "meeting-notes" : "transcribe";
  const res = await serverRun(slug, { blob: audio, ext: "mp3", payload }, (p, l) => report(0.2 + p * (o.translate ? 0.55 : 0.7), l), o.notes ? "Transcribing and writing notes" : "Transcribing");
  const data = res.data as { language: string; words: Word[]; notes?: string };
  const style = { names, times };
  const list = turns(data.words, names);
  if (!list.length) throw new Error("No speech was found in this recording.");
  const fmt = (ts: typeof list) => ts.map((t) => `${times ? `[${formatTime(Math.floor(t.start))}] ` : ""}${t.speaker ? `${t.speaker}: ` : ""}${t.text}`).join("\n\n");
  const transcript = fmt(list);
  const people = new Set(list.map((t) => t.speaker).filter(Boolean)).size;
  const c = cues(data.words);
  const base = baseName(file.name);
  const lang = data.language ? `Language: ${data.language}` : "Language detected";
  const who = people > 1 ? `${people} speakers` : "1 speaker";
  const outputs: Output[] = [];
  if (data.notes) outputs.push(textOutput(data.notes, `${base} (meeting notes).txt`, ["Summary, decisions and to-dos", creditNote(res)]));
  outputs.push(textOutput(transcript, `${base} (transcript).txt`, [`${transcript.split(/\s+/).filter(Boolean).length} words`, who, lang, `${formatTime(dur)} of audio`, ...(data.notes ? [] : [creditNote(res)])]));
  report(0.8, "Making the Word file");
  const docx = await transcriptDocx(data.words, style, `${base} (transcript)`, { notes: data.notes, list });
  outputs.push({ blob: docx, name: `${base} (transcript).docx`, checks: ["Word document", data.notes ? "Notes, then the transcript" : who, formatBytes(docx.size)] });
  if (o.translate) {
    try {
      const tr = await translateLines(list.map((t) => t.text), o.translate, (p, l) => report(0.82 + p * 0.14, l), `Translating into ${o.translate}`);
      const tlist = list.map((t, i) => ({ ...t, text: tr.lines[i] }));
      const ttext = fmt(tlist);
      const tdocx = await transcriptDocx(data.words, style, `${base} (${o.translate})`, { list: tlist });
      const used = tr.res.reduce((n, r) => n + (r.credits_used ?? 0), 0);
      outputs.push(textOutput(ttext, `${base} (${o.translate}).txt`, [`Translated into ${o.translate}`, `${used} ${used === 1 ? "credit" : "credits"} for the translation`]));
      outputs.push({ blob: tdocx, name: `${base} (${o.translate}).docx`, checks: ["Word document", looksRtl(ttext) ? "Right-to-left" : `In ${o.translate}`, formatBytes(tdocx.size)] });
    } catch (e) {
      outputs[outputs.length - 1].note = `The translation didn't work: ${e instanceof Error ? e.message : "unknown error"}. The transcript is ready; try the translation again later.`;
    }
  }
  outputs.push(
    { blob: new Blob([toSrt(c)], { type: "application/x-subrip" }), name: `${base}.srt`, checks: [`${c.length} subtitle lines`, "SRT for video players"] },
    { blob: new Blob([toVtt(c)], { type: "text/vtt" }), name: `${base}.vtt`, checks: [`${c.length} subtitle lines`, "VTT for the web"] },
  );
  return { res, outputs };
}

export type CaptionLook = "pop" | "classic" | "box" | "track";

/** Subtitles for a video: burned in (up to 5 minutes) or as a track, optionally translated, plus SRT and VTT. */
export async function subtitleVideo(file: File, o: { look: CaptionLook; place: "bottom" | "middle"; translate?: string }, report: Report, seconds?: number): Promise<AiRun> {
  const { audioForUpload, ffRun } = await import("./media");
  const { serverRun, cues, toSrt, toVtt, creditNote, translateLines } = await import("./ai-tools");
  const dur = seconds ?? (await mediaMinutes(file)).seconds;
  const audio = await audioForUpload(file, dur, (p, l) => report(p * 0.15, l));
  const res = await serverRun("auto-subtitles", { blob: audio, ext: "mp3" }, (p, l) => report(0.15 + p * 0.3, l), "Listening and writing subtitles");
  const data = res.data as { language: string; words: Word[] };
  let c = cues(data.words);
  if (!c.length) throw new Error("No speech was found in this video.");
  const base = baseName(file.name);
  const original = c;
  let trNote = "";
  if (o.translate) {
    const tr = await translateLines(c.map((x) => x.text), o.translate, (p, l) => report(0.45 + p * 0.1, l), `Translating into ${o.translate}`);
    c = c.map((x, i) => ({ ...x, text: tr.lines[i] }));
    const used = tr.res.reduce((n, r) => n + (r.credits_used ?? 0), 0);
    trNote = `Translated into ${o.translate} (${used} ${used === 1 ? "credit" : "credits"})`;
  }
  const srt = toSrt(c);
  const outputs: Output[] = [];
  const burn = o.look !== "track" && dur <= 5 * 60;
  let video: Output | null = null;
  if (burn) {
    try {
      const { burnCaptions } = await import("./captions");
      video = await burnCaptions(file, { cues: c, words: o.translate ? null : data.words, style: o.look as "pop" | "classic" | "box", place: o.place }, (p, l) => report(0.55 + p * 0.43, l));
      video.checks = [...video.checks, ...(trNote ? [trNote] : []), creditNote(res)];
    } catch (e) {
      video = null;
      trNote = `${trNote ? `${trNote}. ` : ""}The captions couldn't be burned in on this device (${e instanceof Error ? e.message.slice(0, 80) : "error"}), so you get a subtitle track instead.`;
    }
  }
  if (!video) {
    const ext = (file.name.split(".").pop() || "mp4").toLowerCase();
    report(0.9, "Adding the subtitles to your video");
    // Subtitles as a track viewers can switch on; the picture isn't re-encoded.
    const blob = await ffRun({
      inputs: [
        { name: `in.${ext}`, data: file },
        { name: "subs.srt", data: new Blob([srt]) },
      ],
      args: ["-i", `in.${ext}`, "-i", "subs.srt", "-map", "0:v:0", "-map", "0:a?", "-map", "1:0", "-c:v", "copy", "-c:a", "aac", "-c:s", "mov_text", "-metadata:s:s:0", `language=${o.translate ? "und" : data.language || "und"}`, "-movflags", "+faststart", "out.mp4"],
      output: "out.mp4",
      mime: "video/mp4",
      label: "Adding the subtitles to your video",
    });
    video = { blob, name: `${base} (subtitled).mp4`, checks: ["Subtitle track you can switch on", ...(trNote && !trNote.includes("couldn't") ? [trNote] : []), creditNote(res), formatBytes(blob.size)] };
    if (o.look !== "track" && dur > 5 * 60) video.note = "Burned-in captions work for videos up to 5 minutes, so this longer video got a subtitle track instead. Trim it to burn captions in.";
    else if (trNote.includes("couldn't")) video.note = trNote;
  }
  outputs.push(video);
  const tag = o.translate ? ` (${o.translate})` : "";
  outputs.push(
    { blob: new Blob([srt], { type: "application/x-subrip" }), name: `${base}${tag}.srt`, checks: [`${c.length} subtitle lines`, "SRT for YouTube and editors"] },
    { blob: new Blob([toVtt(c)], { type: "text/vtt" }), name: `${base}${tag}.vtt`, checks: ["VTT for the web"] },
  );
  if (o.translate) outputs.push({ blob: new Blob([toSrt(original)], { type: "application/x-subrip" }), name: `${base} (original).srt`, checks: ["Subtitles in the spoken language"] });
  return { res, outputs };
}

/** Same video, background music removed, voices kept. Also the voices as MP3. */
export async function removeMusic(file: File, report: Report, seconds?: number): Promise<AiRun> {
  const { audioForUpload, deliverAudio } = await import("./media");
  const { serverRun, creditNote } = await import("./ai-tools");
  const { fetchResult } = await import("./ai-client");
  const dur = seconds ?? (await mediaMinutes(file)).seconds;
  const audio = await audioForUpload(file, dur, (p, l) => report(p * 0.2, l));
  const res = await serverRun("remove-music-from-video", { blob: audio, ext: "mp3" }, (p, l) => report(0.2 + p * 0.65, l), "Separating voices from the music");
  const voices = await fetchResult(res.files![0]);
  report(0.88, "Putting the voices back into your video");
  const video = await deliverAudio(file, voices, "voices.mp3", "no music", dur, (p, l) => report(0.88 + p * 0.1, l));
  video.checks = ["Background music removed", "Voices kept", ...video.checks, creditNote(res)];
  return { res, outputs: [video, { blob: voices, name: `${baseName(file.name)} (voices only).mp3`, checks: ["Just the voices, as MP3", formatBytes(voices.size)] }] };
}

/** An audio AI tool (studio voice, vocal remover): the new sound, put back on the video if it was one. */
export async function audioAi(slug: "studio-voice" | "vocal-remover", file: File, payload: Record<string, unknown>, report: Report, seconds?: number): Promise<AiRun> {
  const { audioForUpload, deliverAudio } = await import("./media");
  const { serverRun, creditNote } = await import("./ai-tools");
  const { fetchResult } = await import("./ai-client");
  const dur = seconds ?? (await mediaMinutes(file)).seconds;
  const audio = await audioForUpload(file, dur, (p, l) => report(p * 0.2, l));
  const label = slug === "studio-voice" ? "Enhancing the voice" : "Separating vocals and music";
  const res = await serverRun(slug, { blob: audio, ext: "mp3", payload }, (p, l) => report(0.2 + p * 0.68, l), label);
  const f = res.files?.[0];
  if (!f) throw new Error("The AI didn't return a file. Your credits were refunded if it failed.");
  const sound = await fetchResult(f);
  const what = slug === "studio-voice" ? "studio voice" : payload.keep === "vocals" ? "voices only" : "no vocals";
  const ext = f.name.split(".").pop() || "mp3";
  if (isVideo(file)) {
    const video = await deliverAudio(file, sound, `sound.${ext}`, what, dur, (p, l) => report(0.9 + p * 0.1, l));
    video.checks = [...video.checks, creditNote(res)];
    return { res, outputs: [video] };
  }
  return { res, outputs: [{ blob: sound, name: `${baseName(file.name)} (${what}).${ext}`, checks: [what === "studio voice" ? "Studio-quality voice" : what === "voices only" ? "Vocals only" : "Vocals removed", formatBytes(sound.size), creditNote(res)] }] };
}

// ------------------------------------------------------------------ documents

/** A summary of a PDF or text file. */
export async function summarizeDoc(file: File, o: { length?: "short" | "detailed"; language?: string }, report: Report): Promise<AiRun> {
  const { documentText, serverRun, textOutput, creditNote } = await import("./ai-tools");
  const { text } = await documentText(file, (p, l) => report(p * 0.2, l));
  const res = await serverRun("summarize-pdf", { payload: { text, length: o.length ?? "short", language: o.language || undefined } }, report, "Writing the summary");
  return { res, outputs: [textOutput(res.text ?? "", `${baseName(file.name)} (summary).txt`, [o.length === "detailed" ? "Detailed summary" : "Short summary", creditNote(res)])] };
}

/** A whole document translated, as Word and plain text. */
export async function translateDoc(file: File, target: string, report: Report, quality: "standard" | "best" = "standard"): Promise<AiRun> {
  const { documentText, chunkText, serverRun, textToDocx, isRtlLanguage } = await import("./ai-tools");
  const { text } = await documentText(file, (p, l) => report(p * 0.1, l));
  const parts = chunkText(text.replace(/\[Page \d+\]\n?/g, "").trim(), 12_000);
  const out: string[] = [];
  let used = 0;
  let last: AiResult | undefined;
  for (let i = 0; i < parts.length; i++) {
    last = await serverRun("translate-document", { payload: { text: parts[i], target, quality } }, (p, l) => report(0.1 + ((i + p) / parts.length) * 0.85, l), `Translating part ${i + 1} of ${parts.length}`);
    out.push(last.text ?? "");
    used += last.credits_used ?? 0;
  }
  const translated = out.join("\n\n");
  const base = `${baseName(file.name)} (${target})`;
  const docx = await textToDocx(translated, base, isRtlLanguage(target));
  const txt = new Blob([translated], { type: "text/plain;charset=utf-8" });
  const res: AiResult = { job: "", status: "succeeded", credits_left: last?.credits_left, credits_used: used };
  return {
    res,
    outputs: [
      { blob: docx, name: `${base}.docx`, checks: [`Translated into ${target}`, `${used} credits used`, formatBytes(docx.size)], preview: translated },
      { blob: txt, name: `${base}.txt`, checks: ["Plain text", formatBytes(txt.size)] },
    ],
  };
}

/** An SRT or VTT file translated line by line, same timings. */
export async function translateSubtitleFile(file: File, target: string, report: Report): Promise<AiRun> {
  const { parseSubtitles, translateLines, toSrt, toVtt } = await import("./ai-tools");
  const cues = parseSubtitles(await file.text());
  if (!cues.length) throw new Error("No subtitles were found in this file.");
  const tr = await translateLines(cues.map((c) => c.text), target, (p, l) => report(0.05 + p * 0.9, l), `Translating ${cues.length} lines into ${target}`);
  const out = cues.map((c, i) => ({ ...c, text: tr.lines[i] }));
  const base = `${baseName(file.name)} (${target})`;
  const used = tr.res.reduce((n, r) => n + (r.credits_used ?? 0), 0);
  const left = tr.res.at(-1)?.credits_left;
  const credits = `${used} ${used === 1 ? "credit" : "credits"} used${left !== undefined ? `, ${left.toLocaleString("en-US")} left` : ""}`;
  const srt = new Blob([toSrt(out)], { type: "application/x-subrip" });
  const vtt = new Blob([toVtt(out)], { type: "text/vtt" });
  const files: Output[] = [
    { blob: srt, name: `${base}.srt`, checks: [`${out.length} lines in ${target}`, "Same timings", "SRT for YouTube, players and editors", credits, formatBytes(srt.size)], preview: out.slice(0, 8).map((c) => c.text).join("\n") },
    { blob: vtt, name: `${base}.vtt`, checks: [`${out.length} lines in ${target}`, "VTT for the web", formatBytes(vtt.size)] },
  ];
  return { res: tr.res.at(-1)!, outputs: /\.vtt$/i.test(file.name) ? files.reverse() : files };
}

// ------------------------------------------------------------------ images

const IMAGE_AI = {
  "hd-photo-upscaler": { maxSide: 1500, suffix: "HD", checks: ["Upscaled 4x"] },
  "restore-photo": { maxSide: 1600, suffix: "restored", checks: ["Faces and detail restored"] },
  "colorize-photo": { maxSide: 2048, suffix: "colour", checks: ["Natural colour added"] },
  "ai-photo-editor": { maxSide: 2048, suffix: "edited", checks: ["Edited by AI", "2K quality"] },
  "product-photo-backgrounds": { maxSide: 2048, suffix: "new background", checks: ["New background"] },
  "photo-to-video": { maxSide: 2048, suffix: "video", checks: ["1080p MP4"] },
} as const;
export type ImageAiSlug = keyof typeof IMAGE_AI;

/** A photo AI tool: send the photo (sized for the model), get the result files back. */
export async function imageAi(slug: ImageAiSlug, file: File, payload: Record<string, unknown>, report: Report): Promise<AiRun> {
  const { imageForUpload, serverRun, resultFiles, creditNote } = await import("./ai-tools");
  const cfg = IMAGE_AI[slug];
  report(0.05, "Preparing the photo");
  const img = await imageForUpload(file, cfg.maxSide);
  const res = await serverRun(slug, { blob: img.blob, ext: img.ext, payload }, report, slug === "photo-to-video" ? "Bringing the photo to life (2 to 4 minutes)" : "Working on your photo");
  return { res, outputs: await resultFiles(res, file.name, cfg.suffix, [...cfg.checks, creditNote(res)]) };
}
