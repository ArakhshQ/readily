// Video and audio processing with ffmpeg.wasm, served from Readily itself.
// The engine (about 30 MB) downloads once on first use, then the browser caches it.
import type { FFmpeg } from "@ffmpeg/ffmpeg";
import { baseName, formatBytes, formatTime, type Output } from "./files";

let instance: Promise<FFmpeg> | null = null;
let queue: Promise<unknown> = Promise.resolve();

function abs(path: string) {
  return new URL(path, window.location.origin).href;
}

/** True when the browser allows the multi-threaded engine: the page must be cross-origin
 * isolated (the COOP/COEP headers in render.yaml) and the device needs more than one core. */
export function canUseThreads(): boolean {
  return typeof window !== "undefined" && window.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined" && (navigator.hardwareConcurrency ?? 1) > 1;
}

let threaded = false;
let threadsBroken = false;
/** Whether the engine that's running uses several cores. */
export function engineIsThreaded(): boolean {
  return threaded;
}

async function startEngine(mt: boolean): Promise<FFmpeg> {
  // Loaded from Readily's own copy (public/vendor) instead of the bundle,
  // because the library builds its worker URL at runtime.
  const mod = (await import(/* turbopackIgnore: true */ /* webpackIgnore: true */ abs("/vendor/ffmpeg/esm/index.js"))) as {
    FFmpeg: new () => FFmpeg;
  };
  const ff = new mod.FFmpeg();
  const dir = mt ? "/vendor/ffmpeg/core-mt" : "/vendor/ffmpeg/core";
  const loading = ff.load({
    coreURL: abs(`${dir}/ffmpeg-core.js`),
    wasmURL: abs(`${dir}/ffmpeg-core.wasm`),
    ...(mt ? { workerURL: abs(`${dir}/ffmpeg-core.worker.js`) } : {}),
    classWorkerURL: abs("/vendor/ffmpeg/esm/worker.js"),
  });
  if (mt) {
    // If the multi-threaded engine doesn't start within a minute, use the ordinary one.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timed out")), 60_000)));
    try {
      await Promise.race([loading, timeout]);
    } catch (e) {
      ff.terminate();
      throw e;
    } finally {
      clearTimeout(timer);
    }
  } else await loading;
  return ff;
}

async function engine(): Promise<FFmpeg> {
  if (!instance) {
    instance = (async () => {
      if (canUseThreads() && !threadsBroken) {
        try {
          const ff = await startEngine(true);
          threaded = true;
          return ff;
        } catch (e) {
          console.warn("Multi-threaded video engine unavailable, using the single-threaded one", e);
        }
      }
      threaded = false;
      return startEngine(false);
    })().catch((e) => {
      instance = null;
      throw new Error(`The video engine couldn't start in this browser. ${e instanceof Error ? e.message : ""}`.trim());
    });
  }
  return instance;
}

/** Thrown when the multi-threaded engine stops making progress; the job then reruns on the
 * ordinary engine. */
class Stalled extends Error {}
const STALL_MS = 90_000;

/** How many threads each part of a job may use. The engine has a fixed pool of 32 threads
 * and freezes if a job asks for more, so nothing is left on "automatic". */
function threadArgs(args: string[]): string[] {
  const cores = navigator.hardwareConcurrency || 2;
  const t = String(Math.min(4, Math.max(2, cores)));
  const inputs = args.filter((a) => a === "-i").length;
  const dec = inputs > 1 ? "1" : t;
  const out: string[] = ["-filter_threads", "1", "-filter_complex_threads", "1"];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-i") out.push("-threads", dec);
    // The last argument is the output: its encoder gets the threads.
    if (i === args.length - 1 && args[i - 1] !== "-i") out.push("-threads", t);
    out.push(args[i]);
  }
  return out;
}

/** Runs ffmpeg. On the multi-threaded engine, a job that goes quiet for 90 seconds is
 * stopped and the ordinary engine is used from then on (for this visit). */
async function exec(ff: FFmpeg, args: string[]): Promise<number> {
  if (!threaded) return ff.exec(args);
  let last = Date.now();
  const bump = () => {
    last = Date.now();
  };
  ff.on("log", bump);
  ff.on("progress", bump);
  let timer: ReturnType<typeof setInterval> | undefined;
  const stall = new Promise<never>((_, reject) => {
    timer = setInterval(() => {
      if (Date.now() - last > STALL_MS) reject(new Stalled("stalled"));
    }, 5000);
  });
  try {
    return await Promise.race([ff.exec(threadArgs(args)), stall]);
  } catch (e) {
    if (e instanceof Stalled) {
      console.warn("Multi-threaded video engine stopped responding; switching to the single-threaded one");
      threadsBroken = true;
      threaded = false;
      instance = null;
      ff.terminate();
    }
    throw e;
  } finally {
    clearInterval(timer);
    ff.off("log", bump);
    ff.off("progress", bump);
  }
}

/** Runs a job, and once more on the ordinary engine if the multi-threaded one froze. */
async function withRetry<T>(job: () => Promise<T>): Promise<T> {
  try {
    return await job();
  } catch (e) {
    if (e instanceof Stalled) return job();
    throw e;
  }
}

/** Facts about a video or audio file, read by the browser itself. */
export function probe(file: File): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve) => {
    const isVideo = file.type.startsWith("video/") || /\.(mp4|mov|webm|mkv|m4v)$/i.test(file.name);
    const el = document.createElement(isVideo ? "video" : "audio") as HTMLVideoElement;
    const url = URL.createObjectURL(file);
    const done = (d: number, w = 0, h = 0) => {
      URL.revokeObjectURL(url);
      resolve({ duration: isFinite(d) ? d : 0, width: w, height: h });
    };
    el.preload = "metadata";
    el.onloadedmetadata = () => done(el.duration, el.videoWidth || 0, el.videoHeight || 0);
    el.onerror = () => done(0);
    el.src = url;
    setTimeout(() => done(0), 8000);
  });
}

interface Job {
  file: File;
  args: (input: string, output: string) => string[];
  outExt: string;
  outMime: string;
  /** Expected length of the output in seconds, for progress. */
  expected: number;
  onProgress?: (p: number, label: string) => void;
  label: string;
}

/** Runs one ffmpeg job. Jobs queue up so the single engine never runs two at once. */
function run(job: Job): Promise<Blob> {
  const task = queue.then(() =>
    withRetry(async () => {
    job.onProgress?.(0, "Loading the video engine (first time only)");
    const ff = await engine();
    const ext = (job.file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
    const input = `in.${ext}`;
    const output = `out.${job.outExt}`;
    const onProg = ({ time }: { time: number }) => {
      // time is in microseconds of output written so far.
      const sec = time / 1_000_000;
      if (job.expected > 0 && sec > 0) job.onProgress?.(Math.min(0.99, sec / job.expected), job.label);
    };
    let lastLog = "";
    const onLog = ({ message }: { message: string }) => {
      if (/error|invalid|not supported|could not/i.test(message)) lastLog = message;
    };
    ff.on("progress", onProg);
    ff.on("log", onLog);
    let disk: Awaited<ReturnType<typeof attach>> | null = null;
    try {
      job.onProgress?.(0.01, job.label);
      disk = await attach(ff, [{ name: input, file: job.file }]);
      const code = await exec(ff, job.args(disk.path(input), output));
      if (code !== 0) throw new Error(lastLog || "processing failed");
      const data = (await ff.readFile(output)) as Uint8Array;
      if (!data.length) throw new Error("the result was empty");
      return new Blob([data as BlobPart], { type: job.outMime });
    } catch (e) {
      if (e instanceof Stalled) throw e;
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`${job.file.name} couldn't be processed (${why.slice(0, 140)}). The file may be damaged or use a format this browser can't decode.`);
    } finally {
      ff.off("progress", onProg);
      ff.off("log", onLog);
      await disk?.detach();
      await ff.deleteFile(output).catch(() => {});
    }
    }),
  );
  queue = task.catch(() => {});
  return task;
}

const sec = (n: number) => n.toFixed(3);

let diskSeq = 0;
type FsType = Parameters<FFmpeg["mount"]>[0];

/** Lets the engine read the user's own files straight from disk as it goes, instead of
 * copying each whole file into memory first. That's what makes videos over a few hundred
 * MB work, on phones too. Returns the path to use for each name. */
async function attach(ff: FFmpeg, files: { name: string; file: Blob }[]): Promise<{ path: (name: string) => string; detach: () => Promise<void> }> {
  const paths: Record<string, string> = {};
  const path = (name: string) => paths[name] ?? name;
  if (!files.length) return { path, detach: async () => {} };
  const dir = `/disk${++diskSeq}`;
  try {
    await ff.createDir(dir);
    // A File made from a File points at the same data on disk; nothing is copied.
    const named = files.map((f) => new File([f.file], f.name, { type: f.file.type }));
    await ff.mount("WORKERFS" as FsType, { files: named }, dir);
    for (const f of files) paths[f.name] = `${dir}/${f.name}`;
    return {
      path,
      detach: async () => {
        await ff.unmount(dir).catch(() => {});
        await ff.deleteDir(dir).catch(() => {});
      },
    };
  } catch {
    // An engine that can't read from disk: copy into memory, as before.
    await ff.deleteDir(dir).catch(() => {});
    for (const f of files) await ff.writeFile(f.name, new Uint8Array(await f.file.arrayBuffer()));
    return {
      path,
      detach: async () => {
        for (const f of files) await ff.deleteFile(f.name).catch(() => {});
      },
    };
  }
}

// ---------------------------------------------------------------- video

export async function trimVideo(file: File, start: number, end: number, exact: boolean, onProgress?: Job["onProgress"]): Promise<Output> {
  const dur = Math.max(0.1, end - start);
  if (!exact) {
    // Fast cut copies the video as-is, which can only start on a keyframe. If the
    // result is noticeably off, redo it precisely so the clip is what was asked for.
    const fast = await trimVideoOnce(file, start, end, false, onProgress);
    const got = (await probe(new File([fast.blob], fast.name, { type: fast.blob.type }))).duration;
    if (got && Math.abs(got - dur) <= 1) return fast;
    const precise = await trimVideoOnce(file, start, end, true, onProgress);
    return { ...precise, note: "This video has few keyframes, so Readily re-cut it precisely to match your start and end times." };
  }
  return trimVideoOnce(file, start, end, true, onProgress);
}

async function trimVideoOnce(file: File, start: number, end: number, exact: boolean, onProgress?: Job["onProgress"]): Promise<Output> {
  const dur = Math.max(0.1, end - start);
  const ext = exact ? "mp4" : (file.name.split(".").pop() || "mp4").toLowerCase();
  const mime = exact ? "video/mp4" : file.type || "video/mp4";
  const blob = await run({
    file,
    expected: dur,
    outExt: ext,
    outMime: mime,
    label: exact ? "Cutting exactly (re-encoding)" : "Cutting",
    onProgress,
    args: (i, o) =>
      exact
        ? ["-ss", sec(start), "-i", i, "-t", sec(dur), "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", o]
        : ["-ss", sec(start), "-i", i, "-t", sec(dur), "-c", "copy", "-avoid_negative_ts", "make_zero", o],
  });
  return {
    blob,
    name: `${baseName(file.name)} (trimmed).${ext}`,
    checks: [`${formatTime(dur)} long`, `from ${formatTime(start)} to ${formatTime(end)}`, formatBytes(blob.size)],
  };
}

export type VideoLevel = "high" | "balanced" | "small";
const LEVELS: Record<VideoLevel, { height: number; crf: number; audio: string; label: string }> = {
  high: { height: 1080, crf: 24, audio: "128k", label: "1080p" },
  balanced: { height: 720, crf: 28, audio: "96k", label: "720p" },
  small: { height: 480, crf: 32, audio: "64k", label: "480p" },
};

export async function compressVideo(
  file: File,
  level: VideoLevel,
  meta: { duration: number; height: number; width?: number },
  onProgress?: Job["onProgress"],
): Promise<Output> {
  const L = LEVELS[level];
  // The level sets the short side, so portrait phone videos keep their sharpness too.
  const short = meta.height && meta.width ? Math.min(meta.width, meta.height) : meta.height;
  const target = short ? Math.min(short, L.height) : L.height;
  const even = target - (target % 2);
  // Fast path: the browser's own video encoder (often the graphics chip), many times
  // faster than the engine below. Falls back to the engine if the browser can't do it.
  let blob = await compressWithWebCodecs(file, even, onProgress).catch((e) => {
    console.warn("Fast video compression unavailable, using the video engine", e);
    return null;
  });
  if (!blob) {
    blob = await run({
      file,
      expected: meta.duration,
      outExt: "mp4",
      outMime: "video/mp4",
      label: "Compressing video",
      onProgress,
      args: (i, o) => [
        "-i",
        i,
        "-vf",
        `scale='if(gt(iw,ih),-2,${even})':'if(gt(iw,ih),${even},-2)'`,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        String(L.crf),
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        L.audio,
        "-movflags",
        "+faststart",
        o,
      ],
    });
  }
  if (blob.size >= file.size) {
    return {
      blob: file,
      name: file.name,
      checks: [formatBytes(file.size), "Original kept"],
      note: "This video is already well compressed, so the original was kept. Try \"Smallest\" or trim it first.",
    };
  }
  const saved = Math.round((1 - blob.size / file.size) * 100);
  return {
    blob,
    name: `${baseName(file.name)} (compressed).mp4`,
    checks: [`${saved}% smaller`, `${formatBytes(blob.size)} (was ${formatBytes(file.size)})`, `${even}p MP4`],
  };
}

/** Compresses with WebCodecs (through Mediabunny). Returns null when this browser can't
 * decode the video, encode H.264, or keep the sound, so the caller uses ffmpeg instead. */
async function compressWithWebCodecs(file: File, shortSide: number, onProgress?: Job["onProgress"]): Promise<Blob | null> {
  if (typeof VideoEncoder === "undefined" || typeof VideoDecoder === "undefined" || typeof AudioEncoder === "undefined") return null;
  const mb = await import("mediabunny");
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(file) });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video || !(await video.canDecode())) return null;
    const audio = await input.getPrimaryAudioTrack();
    const portrait = video.displayHeight > video.displayWidth;
    const longSide = Math.round((shortSide * Math.max(video.displayWidth, video.displayHeight)) / Math.max(1, Math.min(video.displayWidth, video.displayHeight)));
    const w = portrait ? shortSide : longSide - (longSide % 2);
    const h = portrait ? longSide - (longSide % 2) : shortSide;
    // About what x264 gives for phone footage at these sizes: 4.5 Mbps at 1080p, less for smaller.
    const bitrate = Math.max(400_000, Math.round(4_500_000 * ((shortSide / 1080) ** 2)));
    if (!(await mb.canEncodeVideo("avc", { width: w, height: h, bitrate }))) return null;
    const aacOk = await mb.canEncodeAudio("aac");
    if (audio && !aacOk && audio.codec !== "aac") return null;

    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target: new mb.BufferTarget() });
    const conversion = await mb.Conversion.init({
      input,
      output,
      video: { width: w, height: h, fit: "contain", codec: "avc", bitrate, forceTranscode: true },
      // AAC when the browser can make it; otherwise an AAC track is copied as it is.
      audio: aacOk ? { codec: "aac", bitrate: shortSide >= 1080 ? 128_000 : shortSide >= 720 ? 96_000 : 64_000 } : {},
    });
    // Never drop the sound or the picture silently.
    if (!conversion.isValid || conversion.discardedTracks.some((d) => d.track === video || d.track === audio)) return null;
    conversion.onProgress = (p) => onProgress?.(Math.min(0.99, p), "Compressing video");
    onProgress?.(0.01, "Compressing video");
    await conversion.execute();
    const buf = (output.target as InstanceType<typeof mb.BufferTarget>).buffer;
    return buf && buf.byteLength ? new Blob([buf], { type: "video/mp4" }) : null;
  } finally {
    input.dispose?.();
  }
}

// ---------------------------------------------------------------- audio

export type AudioFormat = "mp3" | "wav" | "m4a";
const AUDIO: Record<AudioFormat, { codec: string[]; mime: string; label: string }> = {
  mp3: { codec: ["-c:a", "libmp3lame"], mime: "audio/mpeg", label: "MP3" },
  wav: { codec: ["-c:a", "pcm_s16le"], mime: "audio/wav", label: "WAV" },
  m4a: { codec: ["-c:a", "aac"], mime: "audio/mp4", label: "M4A" },
};

export async function toAudio(
  file: File,
  format: AudioFormat,
  opts: { bitrate?: string; start?: number; end?: number; fadeIn?: number; fadeOut?: number; duration: number },
  onProgress?: Job["onProgress"],
): Promise<Output> {
  const A = AUDIO[format];
  const start = opts.start ?? 0;
  const end = opts.end ?? opts.duration;
  const trimmed = opts.start !== undefined || opts.end !== undefined;
  const dur = Math.max(0.1, (end || 0) - start) || opts.duration;
  const filters: string[] = [];
  if (opts.fadeIn) filters.push(`afade=t=in:st=0:d=${opts.fadeIn}`);
  if (opts.fadeOut && dur > opts.fadeOut) filters.push(`afade=t=out:st=${sec(dur - opts.fadeOut)}:d=${opts.fadeOut}`);
  const blob = await run({
    file,
    expected: dur,
    outExt: format,
    outMime: A.mime,
    label: trimmed ? "Cutting audio" : `Converting to ${A.label}`,
    onProgress,
    args: (i, o) => [
      ...(trimmed ? ["-ss", sec(start)] : []),
      "-i",
      i,
      ...(trimmed ? ["-t", sec(dur)] : []),
      "-vn",
      ...(filters.length ? ["-af", filters.join(",")] : []),
      ...A.codec,
      ...(format !== "wav" ? ["-b:a", opts.bitrate || "192k"] : []),
      o,
    ],
  });
  const checks = [A.label, `${formatTime(dur)} long`, formatBytes(blob.size)];
  if (format !== "wav") checks.splice(1, 0, `${(opts.bitrate || "192k").replace("k", " kbps")}`);
  return { blob, name: `${baseName(file.name)}${trimmed ? " (trimmed)" : ""}.${format}`, checks };
}

// ---------------------------------------------------------------- multi-input jobs

export interface FfInput {
  name: string;
  data: Blob | Uint8Array;
}

/** Runs ffmpeg with several input files and returns one output file. */
export function ffRun(opts: {
  inputs: FfInput[];
  args: string[];
  output: string;
  mime: string;
  expected?: number;
  label: string;
  onProgress?: (p: number, label: string) => void;
}): Promise<Blob> {
  const task = queue.then(() =>
    withRetry(async () => {
    opts.onProgress?.(0, "Loading the audio and video engine (first time only)");
    const ff = await engine();
    const onProg = ({ time }: { time: number }) => {
      const s = time / 1_000_000;
      if (opts.expected && s > 0) opts.onProgress?.(Math.min(0.99, s / opts.expected), opts.label);
    };
    let lastLog = "";
    const onLog = ({ message }: { message: string }) => {
      if (/error|invalid|not supported|could not|no such/i.test(message)) lastLog = message;
    };
    ff.on("progress", onProg);
    ff.on("log", onLog);
    // The user's own files are read from disk; small made-up inputs (subtitle text,
    // caption images and the lists that name them) are written into memory.
    const fromDisk = opts.inputs.filter((i): i is { name: string; data: File } => i.data instanceof File);
    const inMemory = opts.inputs.filter((i) => !(i.data instanceof File));
    let disk: Awaited<ReturnType<typeof attach>> | null = null;
    try {
      for (const i of inMemory) {
        const bytes = i.data instanceof Blob ? new Uint8Array(await i.data.arrayBuffer()) : i.data;
        await ff.writeFile(i.name, bytes);
      }
      disk = await attach(ff, fromDisk.map((i) => ({ name: i.name, file: i.data })));
      const code = await exec(ff, opts.args.map((a) => disk!.path(a)));
      if (code !== 0) throw new Error(lastLog || "processing failed");
      const data = (await ff.readFile(opts.output)) as Uint8Array;
      if (!data.length) throw new Error("the result was empty");
      return new Blob([data as BlobPart], { type: opts.mime });
    } catch (e) {
      if (e instanceof Stalled) throw e;
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`This file couldn't be processed (${why.slice(0, 160)}). It may be damaged or in a format this browser can't decode.`);
    } finally {
      ff.off("progress", onProg);
      ff.off("log", onLog);
      await disk?.detach();
      for (const i of inMemory) await ff.deleteFile(i.name).catch(() => {});
      await ff.deleteFile(opts.output).catch(() => {});
    }
    }),
  );
  queue = task.catch(() => {});
  return task;
}

export function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || /\.(mp4|mov|webm|mkv|m4v|avi|3gp)$/i.test(file.name);
}

function inName(file: File, base = "in") {
  const ext = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
  return `${base}.${ext}`;
}

/** Decodes the sound of any audio or video file to 48 kHz mono samples. */
export async function decodeMono48k(file: File, duration: number, onProgress?: (p: number, label: string) => void): Promise<Float32Array> {
  const name = inName(file);
  const blob = await ffRun({
    inputs: [{ name, data: file }],
    args: ["-i", name, "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "-c:a", "pcm_f32le", "out.raw"],
    output: "out.raw",
    mime: "application/octet-stream",
    expected: duration,
    label: "Reading the sound",
    onProgress,
  });
  return new Float32Array(await blob.arrayBuffer());
}

/** 48 kHz mono samples to a 16-bit WAV file. */
export function samplesToWav(samples: Float32Array, rate = 48000): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, samples.length * 2, true);
  let o = 44;
  for (let i = 0; i < samples.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

/**
 * Puts processed sound back where it came from: into the original video (picture
 * copied, not re-encoded), or into an audio file in the original format.
 */
export async function deliverAudio(
  original: File,
  audio: Blob,
  audioName: string,
  suffix: string,
  duration: number,
  onProgress?: (p: number, label: string) => void,
): Promise<Output> {
  const base = baseName(original.name);
  if (isVideoFile(original)) {
    const vin = inName(original, "video");
    const blob = await ffRun({
      inputs: [
        { name: vin, data: original },
        { name: audioName, data: audio },
      ],
      args: ["-i", vin, "-i", audioName, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", "out.mp4"],
      output: "out.mp4",
      mime: "video/mp4",
      expected: duration,
      label: "Putting the sound back into your video",
      onProgress,
    });
    return { blob, name: `${base} (${suffix}).mp4`, checks: ["Video picture unchanged", `${formatTime(duration)} long`, formatBytes(blob.size)] };
  }
  const blob = await ffRun({
    inputs: [{ name: audioName, data: audio }],
    args: ["-i", audioName, "-c:a", "libmp3lame", "-b:a", "192k", "out.mp3"],
    output: "out.mp3",
    mime: "audio/mpeg",
    expected: duration,
    label: "Saving as MP3",
    onProgress,
  });
  return { blob, name: `${base} (${suffix}).mp3`, checks: ["MP3, 192 kbps", `${formatTime(duration)} long`, formatBytes(blob.size)] };
}

/** Cuts pauses longer than `minPause` seconds quieter than `threshold` dB, keeping `keep` seconds of each. */
export async function removeSilences(
  file: File,
  opts: { minPause: number; threshold: number; keep: number; duration: number },
  onProgress?: (p: number, label: string) => void,
): Promise<Output> {
  const name = inName(file);
  const video = isVideoFile(file);
  const base = baseName(file.name);
  // Find the quiet stretches first, then keep everything else.
  const detectLog: string[] = [];
  const ff = await engine();
  const onLog = ({ message }: { message: string }) => {
    if (message.includes("silence_")) detectLog.push(message);
  };
  ff.on("log", onLog);
  try {
    await ffRun({
      inputs: [{ name, data: file }],
      args: ["-i", name, "-vn", "-af", `silencedetect=noise=${opts.threshold}dB:d=${opts.minPause}`, "-f", "null", "-"],
      output: "-",
      mime: "text/plain",
      expected: opts.duration,
      label: "Finding the pauses",
      onProgress,
    }).catch((e) => {
      // "-" isn't a readable file; detection still ran if the log has results.
      if (!detectLog.length && !/result was empty|couldn't be processed/.test(String(e))) throw e;
    });
  } finally {
    ff.off("log", onLog);
  }
  const starts = detectLog.map((l) => l.match(/silence_start: ([\d.]+)/)?.[1]).filter(Boolean).map(Number);
  const ends = detectLog.map((l) => l.match(/silence_end: ([\d.]+)/)?.[1]).filter(Boolean).map(Number);
  const cuts: [number, number][] = [];
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i] + opts.keep / 2;
    const e = (ends[i] ?? opts.duration) - opts.keep / 2;
    if (e - s > 0.05) cuts.push([s, e]);
  }
  if (!cuts.length) throw new Error("No pauses long enough to cut were found. Try a shorter pause length or a higher threshold.");
  const removed = cuts.reduce((t, [s, e]) => t + (e - s), 0);
  const keepExpr = cuts.map(([s, e]) => `between(t,${s.toFixed(3)},${e.toFixed(3)})`).join("+");
  const sel = `not(${keepExpr})`;
  const out = video ? "out.mp4" : "out.mp3";
  const args = video
    ? ["-i", name, "-vf", `select='${sel}',setpts=N/FRAME_RATE/TB`, "-af", `aselect='${sel}',asetpts=N/SR/TB`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out]
    : ["-i", name, "-af", `aselect='${sel}',asetpts=N/SR/TB`, "-c:a", "libmp3lame", "-b:a", "192k", out];
  const blob = await ffRun({
    inputs: [{ name, data: file }],
    args,
    output: out,
    mime: video ? "video/mp4" : "audio/mpeg",
    expected: Math.max(1, opts.duration - removed),
    label: "Cutting the pauses",
    onProgress,
  });
  return {
    blob,
    name: `${base} (no silences).${video ? "mp4" : "mp3"}`,
    checks: [`${cuts.length} ${cuts.length === 1 ? "pause" : "pauses"} cut`, `${formatTime(removed)} shorter`, `${formatTime(Math.max(0, opts.duration - removed))} long`, formatBytes(blob.size)],
  };
}

/** Compact mono MP3 of a file's sound, for sending to a speech AI. */
export async function audioForUpload(file: File, duration: number, onProgress?: (p: number, label: string) => void): Promise<Blob> {
  const name = inName(file);
  return ffRun({
    inputs: [{ name, data: file }],
    args: ["-i", name, "-vn", "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "128k", "-write_xing", "0", "upload.mp3"],
    output: "upload.mp3",
    mime: "audio/mpeg",
    expected: duration,
    label: "Preparing the sound",
    onProgress,
  });
}

/** H.264 MP4 no taller than maxHeight, for sending to a video AI. */
export async function videoForUpload(file: File, duration: number, maxHeight: number, onProgress?: (p: number, label: string) => void): Promise<Blob> {
  const name = inName(file);
  return ffRun({
    inputs: [{ name, data: file }],
    args: ["-i", name, "-vf", `scale=-2:'min(${maxHeight},ih)'`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "upload.mp4"],
    output: "upload.mp4",
    mime: "video/mp4",
    expected: duration,
    label: "Preparing the video",
    onProgress,
  });
}

// ---------------------------------------------------------------- social video sizes

export type SocialShape = "9:16" | "1:1" | "4:5" | "16:9";
export type SocialFit = "blur" | "bars" | "crop";
export const SOCIAL_SHAPES: Record<SocialShape, { label: string; for: string; w: number; h: number }> = {
  "9:16": { label: "Vertical 9:16", for: "Reels, TikTok, Shorts, Stories", w: 9, h: 16 },
  "1:1": { label: "Square 1:1", for: "Instagram and Facebook posts", w: 1, h: 1 },
  "4:5": { label: "Portrait 4:5", for: "Instagram feed", w: 4, h: 5 },
  "16:9": { label: "Wide 16:9", for: "YouTube, LinkedIn, X", w: 16, h: 9 },
};

/** Output size for a shape: the short side is 720 or 1080 pixels. */
export function socialSize(shape: SocialShape, hd: boolean): { width: number; height: number } {
  const s = SOCIAL_SHAPES[shape];
  const short = hd ? 1080 : 720;
  const even = (n: number) => Math.round(n / 2) * 2;
  return s.w <= s.h ? { width: short, height: even((short * s.h) / s.w) } : { width: even((short * s.w) / s.h), height: short };
}

function fitFilter(fit: SocialFit, W: number, H: number, input = "0:v", out = "v"): string {
  if (fit === "crop") return `[${input}]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1[${out}]`;
  if (fit === "bars") return `[${input}]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1[${out}]`;
  // Blurred copy of the video behind it, made small first so it stays fast.
  const w4 = Math.round(W / 8) * 2;
  const h4 = Math.round(H / 8) * 2;
  return (
    `[${input}]split=2[${out}a][${out}b];` +
    `[${out}a]scale=${w4}:${h4}:force_original_aspect_ratio=increase,crop=${w4}:${h4},boxblur=8:2,scale=${W}:${H},eq=brightness=-0.06[${out}bg];` +
    `[${out}b]scale=${W}:${H}:force_original_aspect_ratio=decrease[${out}fg];` +
    `[${out}bg][${out}fg]overlay=(W-w)/2:(H-h)/2,setsar=1[${out}]`
  );
}

export async function resizeVideoForSocial(
  file: File,
  opts: { shape: SocialShape; fit: SocialFit; hd: boolean; duration: number },
  onProgress?: Job["onProgress"],
): Promise<Output> {
  const { width, height } = socialSize(opts.shape, opts.hd);
  const blob = await run({
    file,
    expected: opts.duration,
    outExt: "mp4",
    outMime: "video/mp4",
    label: `Resizing to ${SOCIAL_SHAPES[opts.shape].label.toLowerCase()}`,
    onProgress,
    args: (i, o) => [
      "-i", i,
      "-filter_complex", fitFilter(opts.fit, width, height),
      "-map", "[v]", "-map", "0:a?",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "128k",
      "-movflags", "+faststart",
      o,
    ],
  });
  const fitLabel = { blur: "blurred background", bars: "black bars", crop: "cropped to fill" }[opts.fit];
  return {
    blob,
    name: `${baseName(file.name)} (${opts.shape.replace(":", "x")}).mp4`,
    checks: [`${width} × ${height}`, `${SOCIAL_SHAPES[opts.shape].label}, ${fitLabel}`, `Ready for ${SOCIAL_SHAPES[opts.shape].for}`, formatBytes(blob.size)],
  };
}

// ---------------------------------------------------------------- merge clips

/** Joins clips one after another. Clips of other sizes are fitted with black bars. */
export async function mergeVideos(
  clips: { file: File; duration: number; width: number; height: number }[],
  opts: { shape: SocialShape | "first"; hd: boolean },
  onProgress?: (p: number, label: string) => void,
): Promise<Output> {
  if (clips.length < 2) throw new Error("Add at least two videos to merge.");
  const first = clips[0];
  let W: number;
  let H: number;
  if (opts.shape === "first") {
    // Keep the first clip's shape, at most 1080 on the short side.
    const scale = Math.min(1, (opts.hd ? 1080 : 720) / Math.max(1, Math.min(first.width || 1280, first.height || 720)));
    W = Math.round(((first.width || 1280) * scale) / 2) * 2;
    H = Math.round(((first.height || 720) * scale) / 2) * 2;
  } else ({ width: W, height: H } = socialSize(opts.shape, opts.hd));
  const total = clips.reduce((a, c) => a + (c.duration || 0), 0);

  const task = queue.then(() =>
    withRetry(async () => {
    onProgress?.(0, "Loading the video engine (first time only)");
    const ff = await engine();
    const names = clips.map((c, i) => `clip${i}.${(c.file.name.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "")}`);
    let log = "";
    const onLog = ({ message }: { message: string }) => {
      log += message + "\n";
    };
    const onProg = ({ time }: { time: number }) => {
      const s = time / 1_000_000;
      if (total > 0 && s > 0) onProgress?.(Math.min(0.99, s / total), "Joining your videos");
    };
    ff.on("log", onLog);
    let disk: Awaited<ReturnType<typeof attach>> | null = null;
    try {
      onProgress?.(0.01, "Reading your clips");
      disk = await attach(ff, clips.map((c, i) => ({ name: names[i], file: c.file })));
      const paths = names.map((n) => disk!.path(n));
      // Which clips have sound? (ffmpeg lists the streams; a clip without sound gets silence.)
      const hasAudio: boolean[] = [];
      for (const n of paths) {
        log = "";
        await exec(ff, ["-hide_banner", "-i", n]).catch((e) => {
          if (e instanceof Stalled) throw e;
          return 1;
        });
        hasAudio.push(/Stream #\d+:\d+.*Audio:/.test(log));
      }
      const parts: string[] = [];
      const extra: string[] = [];
      clips.forEach((c, i) => {
        parts.push(`[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p[v${i}]`);
        if (hasAudio[i]) parts.push(`[${i}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`);
        else {
          extra.push("-f", "lavfi", "-t", (c.duration || 1).toFixed(3), "-i", "anullsrc=r=44100:cl=stereo");
          parts.push(`[${clips.length + extra.filter((x) => x === "-i").length - 1}:a]aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`);
        }
      });
      const chain = clips.map((_, i) => `[v${i}][a${i}]`).join("");
      parts.push(`${chain}concat=n=${clips.length}:v=1:a=1[v][a]`);
      ff.on("progress", onProg);
      const code = await exec(ff, [
        ...paths.flatMap((n) => ["-i", n]),
        ...extra,
        "-filter_complex", parts.join(";"),
        "-map", "[v]", "-map", "[a]",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
        "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart",
        "merged.mp4",
      ]);
      ff.off("progress", onProg);
      if (code !== 0) throw new Error((log.match(/.*(error|invalid|not supported|could not).*/gi) ?? []).pop() || "processing failed");
      const data = (await ff.readFile("merged.mp4")) as Uint8Array;
      if (!data.length) throw new Error("the result was empty");
      return new Blob([data as BlobPart], { type: "video/mp4" });
    } catch (e) {
      if (e instanceof Stalled) throw e;
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`These videos couldn't be joined (${why.slice(0, 140)}). One of them may be damaged or in a format this browser can't decode.`);
    } finally {
      ff.off("log", onLog);
      ff.off("progress", onProg);
      await disk?.detach();
      await ff.deleteFile("merged.mp4").catch(() => {});
    }
    }),
  );
  queue = task.catch(() => {});
  const blob = await task;
  return {
    blob,
    name: `merged video (${clips.length} clips).mp4`,
    checks: [`${clips.length} clips joined`, `${formatTime(total)} long`, `${W} × ${H} MP4`, formatBytes(blob.size)],
  };
}
