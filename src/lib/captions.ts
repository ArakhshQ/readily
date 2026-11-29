// Captions burned into the picture, in the style of short-form video apps. Each caption
// (or each word, for the highlight style) is drawn by the browser onto a transparent
// image, so every script and language shapes correctly; ffmpeg then lays the images
// over the video at the right moments.
import { canvasToBlob, type Output } from "./files";
import { ffRun, probe } from "./media";
import type { Cue, Word } from "./ai-tools";
import { looksRtl } from "./ai-tools";
import { baseName, formatBytes, formatTime } from "./files";

export type CaptionStyle = "pop" | "classic" | "box";
export type CaptionPlace = "bottom" | "middle";

/** One picture: some words, optionally one of them highlighted, shown from start to end. */
interface Frame {
  start: number;
  end: number;
  words: string[];
  hi: number;
}

/** Longest burned-in video, in minutes (it is re-encoded on the device). */
export const BURN_MAX_MINUTES = 5;

/** Word-by-word frames: short groups of words, the spoken word highlighted. */
function wordFrames(words: Word[]): Frame[] {
  const spoken = words.filter((w) => w.type !== "spacing" && w.text.trim());
  const groups: Word[][] = [];
  let cur: Word[] = [];
  for (const w of spoken) {
    const len = cur.reduce((n, x) => n + x.text.length + 1, 0);
    const gap = cur.length ? w.start - cur[cur.length - 1].end : 0;
    if (cur.length && (len + w.text.length > 26 || cur.length >= 5 || gap > 0.7 || (w.speaker_id && cur[0].speaker_id && w.speaker_id !== cur[0].speaker_id) || /[.!?؟。]$/.test(cur[cur.length - 1].text))) {
      groups.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) groups.push(cur);
  const out: Frame[] = [];
  groups.forEach((g, gi) => {
    const next = groups[gi + 1]?.[0]?.start ?? Infinity;
    const groupEnd = Math.min(next, g[g.length - 1].end + 0.4);
    g.forEach((w, i) => {
      out.push({ start: w.start, end: i < g.length - 1 ? g[i + 1].start : groupEnd, words: g.map((x) => x.text.trim()), hi: i });
    });
  });
  return out.filter((f) => f.end > f.start);
}

const cueFrames = (cues: Cue[]): Frame[] => cues.map((c) => ({ start: c.start, end: c.end, words: c.text.replace(/\n/g, " ").split(/\s+/).filter(Boolean), hi: -1 }));

/** Draws one frame onto a transparent band and returns it as a PNG. */
async function drawFrame(f: Frame, w: number, h: number, style: CaptionStyle, size: number, rtl: boolean): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  const words = style === "pop" ? f.words.map((x) => x.toLocaleUpperCase()) : f.words;
  let px = size;
  let lines: number[][] = [];
  const maxW = w * 0.86;
  // Wrap into at most two lines, shrinking the text if it still doesn't fit.
  for (let tries = 0; tries < 6; tries++) {
    ctx.font = `${style === "pop" ? 900 : 700} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", Tahoma, Arial, sans-serif`;
    const space = ctx.measureText(" ").width;
    lines = [[]];
    let lw = 0;
    words.forEach((word, i) => {
      const ww = ctx.measureText(word).width;
      if (lines[lines.length - 1].length && lw + space + ww > maxW) {
        lines.push([]);
        lw = 0;
      }
      lw += (lines[lines.length - 1].length ? space : 0) + ww;
      lines[lines.length - 1].push(i);
    });
    if (lines.length <= 2) break;
    px = Math.round(px * 0.85);
  }
  const space = ctx.measureText(" ").width;
  const lh = px * 1.22;
  const top = h - lines.length * lh - px * 0.4;
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  lines.forEach((line, li) => {
    const widths = line.map((i) => ctx.measureText(words[i]).width);
    const total = widths.reduce((a, b) => a + b, 0) + space * (line.length - 1);
    const y = top + lh * li + lh / 2;
    if (style === "box") {
      const pad = px * 0.32;
      ctx.fillStyle = "rgba(0,0,0,0.68)";
      ctx.beginPath();
      ctx.roundRect((w - total) / 2 - pad, y - lh / 2, total + pad * 2, lh, px * 0.18);
      ctx.fill();
    }
    // Lay the words out left to right, or right to left for Arabic-script and Hebrew text.
    let x = rtl ? (w + total) / 2 : (w - total) / 2;
    line.forEach((i, k) => {
      const ww = widths[k];
      const left = rtl ? x - ww : x;
      ctx.textAlign = "left";
      if (style !== "box") {
        ctx.lineWidth = px * (style === "pop" ? 0.2 : 0.15);
        ctx.strokeStyle = "rgba(0,0,0,0.92)";
        ctx.strokeText(words[i], left, y);
      }
      ctx.fillStyle = i === f.hi ? "#FFE11A" : "#FFFFFF";
      ctx.fillText(words[i], left, y);
      x = rtl ? x - ww - space : x + ww + space;
    });
  });
  return canvasToBlob(c, "image/png");
}

/**
 * Burns captions into the video. Uses word timings for the highlight style when given,
 * otherwise one caption at a time from the cues.
 */
export async function burnCaptions(
  file: File,
  opts: { cues: Cue[]; words: Word[] | null; style: CaptionStyle; place: CaptionPlace },
  onProgress?: (p: number, label: string) => void,
): Promise<Output> {
  const meta = await probe(file);
  // Keep the long side at most 1920 pixels (and even sizes, which video encoders need).
  const k = Math.min(1, 1920 / Math.max(meta.width, meta.height));
  const W = Math.max(2, Math.round((meta.width * k) / 2) * 2);
  const H = Math.max(2, Math.round((meta.height * k) / 2) * 2);
  const bandH = Math.round(H * 0.3);
  const y = opts.place === "middle" ? Math.round(H * 0.58 - bandH / 2) : Math.round(H - bandH - H * 0.07);
  const size = Math.round(Math.min(W, H) * (opts.style === "pop" ? 0.075 : 0.06));
  const frames = opts.style === "pop" && opts.words?.length ? wordFrames(opts.words) : cueFrames(opts.cues);
  if (!frames.length) throw new Error("No speech was found to caption.");
  const rtl = looksRtl(frames.slice(0, 30).flatMap((f) => f.words).join(" "));

  // A transparent blank for the gaps, then one picture per caption (or per word).
  const blankCanvas = document.createElement("canvas");
  blankCanvas.width = W;
  blankCanvas.height = bandH;
  const inputs: { name: string; data: Blob }[] = [{ name: "blank.png", data: await canvasToBlob(blankCanvas, "image/png") }];
  const list = ["ffconcat version 1.0"];
  let t = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const start = Math.max(f.start, t);
    if (start - t > 0.001) list.push("file blank.png", `duration ${(start - t).toFixed(3)}`);
    const dur = Math.max(0.04, f.end - start);
    const name = `c${i}.png`;
    inputs.push({ name, data: await drawFrame(f, W, bandH, opts.style, size, rtl) });
    list.push(`file ${name}`, `duration ${dur.toFixed(3)}`);
    t = start + dur;
    if (i % 25 === 0) onProgress?.(0.15 * (i / frames.length), "Drawing the captions");
  }
  list.push("file blank.png", `duration ${Math.max(1, meta.duration - t + 1).toFixed(3)}`, "file blank.png");
  inputs.push({ name: "captions.txt", data: new Blob([list.join("\n")]) });
  const ext = (file.name.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "") || "mp4";
  inputs.unshift({ name: `in.${ext}`, data: file });

  const scale = k < 1 ? `scale=${W}:${H},` : "";
  const blob = await ffRun({
    inputs,
    args: [
      "-i", `in.${ext}`,
      "-f", "concat", "-safe", "0", "-i", "captions.txt",
      "-filter_complex", `[0:v]${scale}format=yuv420p[b];[1:v]format=rgba[s];[b][s]overlay=0:${y}:eof_action=pass:shortest=0[v]`,
      "-map", "[v]", "-map", "0:a?",
      "-c:v", "libx264", "-preset", "ultrafast", "-crf", "21", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "160k",
      "-t", meta.duration.toFixed(3),
      "-movflags", "+faststart", "out.mp4",
    ],
    output: "out.mp4",
    mime: "video/mp4",
    expected: meta.duration,
    label: "Burning the captions into your video",
    onProgress: (p, l) => onProgress?.(0.15 + p * 0.85, l),
  });
  const what = opts.style === "pop" && opts.words?.length ? "Word-by-word highlight captions" : opts.style === "box" ? "Captions on a dark box" : "Classic captions";
  return { blob, name: `${baseName(file.name)} (captions).mp4`, checks: [what, `${W} × ${H}`, `${formatTime(meta.duration)} long`, formatBytes(blob.size)] };
}
