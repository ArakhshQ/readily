// Small helpers shared by every tool: sizes, names, downloads, image loading.

export interface Output {
  blob: Blob;
  name: string;
  /** Plain-language facts about the result, shown as a readiness check. */
  checks: string[];
  /** Optional note when something didn't go exactly as asked. */
  note?: string;
  /** Text to show inline (for example OCR results), with a copy button. */
  preview?: string;
  /** Set when a file went to Readily's AI servers on the way (used by "Do it for me"). */
  uploaded?: boolean;
}

export const MAX_FILE_BYTES = 200 * 1024 * 1024; // 200 MB per file, a safety limit for phones
/** Videos and audio are read straight from disk by the video engine, not copied into
 * memory, so they can be much bigger. */
export const MAX_MEDIA_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB

/** The size limit for one file of this kind. */
export function maxBytesFor(file: File): number {
  return isVideo(file) || isAudio(file) ? MAX_MEDIA_BYTES : MAX_FILE_BYTES;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  const digits = u === 0 ? (v < 10 ? 1 : 0) : v < 10 ? 2 : v < 100 ? 1 : 0;
  return `${Number(v.toFixed(digits))} ${units[u]}`;
}

export function baseName(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(0, i) : name;
}

export function withExt(name: string, ext: string): string {
  return `${baseName(name)}.${ext}`;
}

export function extFor(mime: string): string {
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "application/pdf") return "pdf";
  if (mime === "application/zip") return "zip";
  if (mime === "text/plain") return "txt";
  return "bin";
}

export function isPdf(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

export function isImage(file: File): boolean {
  return file.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name);
}

export function isHeic(file: File): boolean {
  return /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);
}

export function isVideo(file: File): boolean {
  return file.type.startsWith("video/") || /\.(mp4|mov|webm|mkv|m4v|avi|3gp)$/i.test(file.name);
}

export function isAudio(file: File): boolean {
  return (
    (file.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|wma|amr)$/i.test(file.name)) &&
    !/\.(mp4|mov|mkv|m4v)$/i.test(file.name)
  );
}

/** Readable duration like 1:05 or 1:02:03. */
export function formatTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const t = Math.floor((sec % 1) * 10);
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}${t ? `.${t}` : ""}`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  // In the phone app a download link does nothing, so the file goes to the share sheet.
  if (process.env.NEXT_PUBLIC_APP === "1") {
    import("./native")
      .then((n) => (n.isNative() ? n.saveFile(blob, filename) : webDownload(blob, filename)))
      .catch((e) => alert(`Couldn't save the file: ${e instanceof Error ? e.message : e}`));
    return;
  }
  webDownload(blob, filename);
}

function webDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function zipOutputs(outputs: Output[], zipName: string): Promise<Output> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const used = new Set<string>();
  for (const o of outputs) {
    let name = o.name;
    let n = 2;
    while (used.has(name)) name = `${baseName(o.name)} (${n++}).${o.name.split(".").pop()}`;
    used.add(name);
    zip.file(name, o.blob);
  }
  const blob = await zip.generateAsync({ type: "blob", mimeType: "application/zip" });
  return { blob, name: zipName, checks: [`${outputs.length} files`, formatBytes(blob.size)] };
}

/** Loads an image through an <img> element so the browser applies EXIF rotation. */
export function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      const name = file instanceof File ? file.name : "This image";
      const heic = /\.(heic|heif)$/i.test(name) || /heic|heif/i.test(file.type);
      reject(
        new Error(
          heic
            ? `${name} is an iPhone HEIC photo, which this browser can't open. Open Readily in Safari, or share the photo as JPG first.`
            : `${name} couldn't be opened as an image. It may be damaged or in a format this browser doesn't support.`,
        ),
      );
    };
    img.src = url;
  });
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Your browser couldn't save this image. Try a smaller image or another format."))),
      type,
      quality,
    );
  });
}

/** Safari and some older browsers can't encode WebP and silently return PNG. */
let webpSupport: boolean | null = null;
export async function canEncodeWebp(): Promise<boolean> {
  if (webpSupport !== null) return webpSupport;
  const c = document.createElement("canvas");
  c.width = c.height = 2;
  try {
    const b = await canvasToBlob(c, "image/webp", 0.8);
    webpSupport = b.type === "image/webp";
  } catch {
    webpSupport = false;
  }
  return webpSupport;
}

/** Reads the EXIF orientation of a JPEG (1 = upright). Returns 1 when absent. */
export async function jpegOrientation(file: Blob): Promise<number> {
  const buf = await file.slice(0, 128 * 1024).arrayBuffer();
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return 1;
  let off = 2;
  while (off + 4 <= v.byteLength) {
    const marker = v.getUint16(off);
    const len = v.getUint16(off + 2);
    if (marker === 0xffe1 && off + 10 <= v.byteLength && v.getUint32(off + 4) === 0x45786966) {
      const tiff = off + 10;
      if (tiff + 8 > v.byteLength) return 1;
      const little = v.getUint16(tiff) === 0x4949;
      const ifd = tiff + v.getUint32(tiff + 4, little);
      if (ifd + 2 > v.byteLength) return 1;
      const count = v.getUint16(ifd, little);
      for (let i = 0; i < count; i++) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > v.byteLength) return 1;
        if (v.getUint16(entry, little) === 0x0112) return v.getUint16(entry + 8, little);
      }
      return 1;
    }
    if ((marker & 0xff00) !== 0xff00) return 1;
    off += 2 + len;
  }
  return 1;
}
