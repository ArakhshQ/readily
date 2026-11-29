"use client";

// Passport and visa photos: pick the country, line the head up with the guides, and get
// the exact digital photo plus a 4 × 6 inch print sheet. Everything runs on the device.
import { useEffect, useRef, useState } from "react";
import { Segmented } from "../Segmented";
import { useFiles } from "../useFiles";
import { useRun } from "../useRun";
import { Workspace } from "../Workspace";
import { baseName, canvasToBlob, formatBytes, loadImage, type Output } from "@/lib/files";
import { TOOL_BY_SLUG } from "@/lib/tools";

const tool = TOOL_BY_SLUG["passport-photo"];

interface Preset {
  id: string;
  label: string;
  /** Printed size in millimetres. */
  w: number;
  h: number;
  /** Chin to top of head, in millimetres. */
  head: [number, number];
  bg: string;
  bgName: string;
  /** Width of the digital photo in pixels (height follows the printed shape). */
  px: number;
  maxKb?: number;
  minKb?: number;
}

export const PRESETS: Preset[] = [
  { id: "us", label: "United States passport & visa (2 × 2 in)", w: 51, h: 51, head: [25, 35], bg: "#FFFFFF", bgName: "white", px: 600, maxKb: 240 },
  { id: "uk", label: "United Kingdom passport (35 × 45 mm)", w: 35, h: 45, head: [29, 34], bg: "#E6E7E9", bgName: "light grey", px: 600, minKb: 50 },
  { id: "eu", label: "Schengen visa & EU passports (35 × 45 mm)", w: 35, h: 45, head: [32, 36], bg: "#F1F2F3", bgName: "light grey", px: 600 },
  { id: "ca", label: "Canada passport (50 × 70 mm)", w: 50, h: 70, head: [31, 36], bg: "#FFFFFF", bgName: "white", px: 600 },
  { id: "au", label: "Australia passport (35 × 45 mm)", w: 35, h: 45, head: [32, 36], bg: "#FFFFFF", bgName: "white", px: 600 },
  { id: "in", label: "India visa & passport (2 × 2 in)", w: 51, h: 51, head: [25, 35], bg: "#FFFFFF", bgName: "white", px: 600, maxKb: 300 },
  { id: "cn", label: "China visa (33 × 48 mm)", w: 33, h: 48, head: [28, 33], bg: "#FFFFFF", bgName: "white", px: 354, maxKb: 120, minKb: 40 },
  { id: "jp", label: "Japan passport (35 × 45 mm)", w: 35, h: 45, head: [32, 36], bg: "#FFFFFF", bgName: "white", px: 600 },
  { id: "other", label: "Most other countries (35 × 45 mm)", w: 35, h: 45, head: [32, 36], bg: "#FFFFFF", bgName: "white", px: 600 },
];

interface View {
  /** Image pixels to frame pixels. */
  s: number;
  /** Image top-left in frame pixels. */
  x: number;
  y: number;
}

/** Where the guides sit, in frame pixels: top of the head and the chin. */
function guides(p: Preset, W: number, H: number) {
  const target = (p.head[0] + p.head[1]) / 2;
  const headPx = (target / p.h) * H;
  const crown = (H - headPx) * 0.42;
  return { crown, chin: crown + headPx, headPx, cx: W / 2, min: (p.head[0] / p.h) * H, max: (p.head[1] / p.h) * H };
}

/** Draws the framed photo (no guides) onto a canvas of the given size. */
function drawPhoto(ctx: CanvasRenderingContext2D, img: HTMLImageElement, v: View, W: number, H: number, k: number, bg: string) {
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W * k, H * k);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, v.x * k, v.y * k, img.naturalWidth * v.s * k, img.naturalHeight * v.s * k);
}

/** Smallest JPEG at or under maxKb (and at least minKb), keeping the quality as high as fits. */
async function jpegWithin(c: HTMLCanvasElement, maxKb?: number, minKb?: number): Promise<Blob> {
  let best = await canvasToBlob(c, "image/jpeg", 0.95);
  if (!maxKb || best.size <= maxKb * 1024) return best;
  let lo = 0.3;
  let hi = 0.95;
  for (let i = 0; i < 8; i++) {
    const q = (lo + hi) / 2;
    const b = await canvasToBlob(c, "image/jpeg", q);
    if (b.size <= maxKb * 1024) {
      best = b;
      lo = q;
    } else hi = q;
  }
  if (best.size > maxKb * 1024) best = await canvasToBlob(c, "image/jpeg", 0.3);
  if (minKb && best.size < minKb * 1024) best = await canvasToBlob(c, "image/jpeg", 0.97);
  return best;
}

export default function PassportPhoto() {
  const f = useFiles("image", false);
  const r = useRun();
  const [presetId, setPresetId] = useState("us");
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [whiten, setWhiten] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [autoNote, setAutoNote] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; s: number } | null>(null);
  const p = PRESETS.find((x) => x.id === presetId)!;
  const W = p.px;
  const H = Math.round((p.px * p.h) / p.w);
  const item = f.items[0];
  /** The zoom where the photo just fills the frame (100% on the slider). */
  const base0 = img ? Math.max(W / img.naturalWidth, H / img.naturalHeight) : 1;

  // Open the photo and place it: by the face if the browser can find one, else centred.
  useEffect(() => {
    setImg(null);
    setView(null);
    setLoadErr(null);
    setAutoNote(null);
    if (!item) return;
    loadImage(item.file)
      .then((im) => {
        setImg(im);
        f.setDetail(item.id, `${im.naturalWidth} × ${im.naturalHeight} px`);
      })
      .catch(() => setLoadErr("This photo can't be opened here. Convert it to JPG first."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);

  useEffect(() => {
    if (img) void autoFit(img);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, presetId]);

  async function autoFit(im: HTMLImageElement) {
    const g = guides(p, W, H);
    // A head is about 1.4 times the height of the face box a detector finds.
    type FD = { detect: (i: HTMLImageElement) => Promise<{ boundingBox: DOMRectReadOnly }[]> };
    const Detector = (window as unknown as { FaceDetector?: new (o: object) => FD }).FaceDetector;
    if (Detector) {
      try {
        const faces = await new Detector({ fastMode: false, maxDetectedFaces: 1 }).detect(im);
        if (faces[0]) {
          const b = faces[0].boundingBox;
          const head = b.height * 1.4;
          const s = g.headPx / head;
          const chinY = b.y + b.height * 1.02;
          setView({ s, x: g.cx - (b.x + b.width / 2) * s, y: g.chin - chinY * s });
          setAutoNote("Placed by the face. Check the lines and adjust if needed.");
          return;
        }
      } catch {
        /* fall through to the manual start */
      }
    }
    // Start with the photo filling the frame width, its top third at the head guide.
    const s = Math.max(W / im.naturalWidth, H / im.naturalHeight);
    setView({ s, x: (W - im.naturalWidth * s) / 2, y: (H - im.naturalHeight * s) / 2 });
    setAutoNote("Drag the photo and zoom until the top of the head and the chin sit on the two lines.");
  }

  // Draw the preview with the guides.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !img || !view) return;
    const dispW = Math.min(360, (c.parentElement?.clientWidth || 360) - 2);
    const k = dispW / W;
    const dpr = window.devicePixelRatio || 1;
    c.style.width = `${dispW}px`;
    c.style.height = `${H * k}px`;
    c.width = Math.round(dispW * dpr);
    c.height = Math.round(H * k * dpr);
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawPhoto(ctx, img, view, W, H, k, "#FFFFFF");
    const g = guides(p, W, H);
    ctx.save();
    ctx.scale(k, k);
    // Oval for the face, and the two lines.
    ctx.strokeStyle = "rgba(47,91,255,0.95)";
    ctx.lineWidth = 2 / k;
    ctx.setLineDash([6 / k, 5 / k]);
    ctx.beginPath();
    ctx.ellipse(g.cx, (g.crown + g.chin) / 2, g.headPx * 0.36, g.headPx / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 2 / k;
    for (const [yy, label] of [
      [g.crown, "Top of head"],
      [g.chin, "Chin"],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(0, yy);
      ctx.lineTo(W, yy);
      ctx.stroke();
      ctx.font = `700 ${12 / k}px system-ui, sans-serif`;
      ctx.fillStyle = "rgba(47,91,255,0.95)";
      ctx.fillText(label, 6 / k, yy - 5 / k);
    }
    // Vertical centre line, faint.
    ctx.strokeStyle = "rgba(47,91,255,0.35)";
    ctx.beginPath();
    ctx.moveTo(g.cx, 0);
    ctx.lineTo(g.cx, H);
    ctx.stroke();
    ctx.restore();
  }, [img, view, p, W, H]);

  const { reset } = r;
  useEffect(() => reset(), [f.items, presetId, whiten, view, reset]);

  // ---- moving and zooming
  const toFrame = (e: { clientX: number; clientY: number }) => {
    const rect = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * W, y: ((e.clientY - rect.top) / rect.height) * H };
  };
  function zoomAt(factor: number, at: { x: number; y: number }) {
    setView((v) => {
      if (!v || !img) return v;
      const s = Math.min(Math.max(v.s * factor, (W / img.naturalWidth) * 0.3), 20);
      const f2 = s / v.s;
      return { s, x: at.x - (at.x - v.x) * f2, y: at.y - (at.y - v.y) * f2 };
    });
  }
  function onDown(e: React.PointerEvent) {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && view) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.s };
    }
  }
  function onMove(e: React.PointerEvent) {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current && view) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = toFrame({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
      zoomAt((pinch.current.s * (d / pinch.current.d)) / view.s, mid);
      return;
    }
    const rect = canvas.current!.getBoundingClientRect();
    const dx = ((e.clientX - prev.x) / rect.width) * W;
    const dy = ((e.clientY - prev.y) / rect.height) * H;
    setView((v) => (v ? { ...v, x: v.x + dx, y: v.y + dy } : v));
  }
  function onUp(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  }
  function nudge(e: React.KeyboardEvent) {
    const step = e.shiftKey ? 10 : 2;
    const map: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (map[e.key]) {
      e.preventDefault();
      setView((v) => (v ? { ...v, x: v.x + map[e.key][0], y: v.y + map[e.key][1] } : v));
    } else if (e.key === "+" || e.key === "=") zoomAt(1.05, { x: W / 2, y: H / 2 });
    else if (e.key === "-") zoomAt(1 / 1.05, { x: W / 2, y: H / 2 });
  }

  return (
    <Workspace
      tool={tool}
      {...f}
      {...r}
      listHeading="Your photo"
      options={
        <>
          <div className="field">
            <label className="field-label" htmlFor="ppc">
              Country and document
            </label>
            <select id="ppc" className="input" value={presetId} onChange={(e) => setPresetId(e.target.value)}>
              {PRESETS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
            <p className="hint">
              {p.w} × {p.h} mm, head {p.head[0]}–{p.head[1]} mm from chin to top, {p.bgName} background. Digital photo {W} × {H} px
              {p.maxKb ? `, under ${p.maxKb} KB` : ""}. Always check the latest rules on the official site.
            </p>
          </div>
          {loadErr && <p className="msg-error">{loadErr}</p>}
          {img && view && (
            <div className="pp-editor">
              <canvas
                ref={canvas}
                tabIndex={0}
                aria-label="Photo preview. Drag to move, use the zoom slider or + and - keys, arrow keys to nudge."
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
                onWheel={(e) => {
                  e.preventDefault();
                  zoomAt(e.deltaY < 0 ? 1.06 : 1 / 1.06, toFrame(e));
                }}
                onKeyDown={nudge}
              />
              <div className="pp-controls">
                <label className="field-label" htmlFor="ppz">
                  Zoom
                </label>
                <div className="pp-zoom">
                  <button type="button" className="btn btn-secondary btn-small" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.08, { x: W / 2, y: H / 2 })}>
                    −
                  </button>
                  <input
                    id="ppz"
                    type="range"
                    min={50}
                    max={600}
                    value={Math.round((view.s / base0) * 100)}
                    onChange={(e) => zoomAt((base0 * Number(e.target.value)) / 100 / view.s, { x: W / 2, y: H / 2 })}
                    aria-valuetext={`${Math.round((view.s / base0) * 100)}%`}
                  />
                  <button type="button" className="btn btn-secondary btn-small" aria-label="Zoom in" onClick={() => zoomAt(1.08, { x: W / 2, y: H / 2 })}>
                    +
                  </button>
                </div>
                <button type="button" className="btn btn-ghost btn-small" onClick={() => img && autoFit(img)}>
                  Reset position
                </button>
                {autoNote && <p className="hint">{autoNote}</p>}
                <ul className="pp-tips">
                  <li>Top of the head (hair included) on the upper line, chin on the lower line.</li>
                  <li>Face straight to the camera, inside the oval, eyes open, mouth closed.</li>
                  <li>Even light, no shadows on the face or the wall behind.</li>
                </ul>
              </div>
            </div>
          )}
          <Segmented
            legend="Background"
            name="ppbg"
            value={whiten ? "plain" : "keep"}
            onChange={(v) => setWhiten(v === "plain")}
            options={[
              { value: "keep", label: "Keep as photographed" },
              { value: "plain", label: `Make it ${p.bgName}` },
            ]}
            hint={
              whiten
                ? `Replaces the background with plain ${p.bgName}, on your device. Some countries, including the United States, don't accept edited photos: there, take the photo against a plain wall instead.`
                : `Best: stand in front of a plain ${p.bgName} wall.`
            }
          />
        </>
      }
      actionLabel="Make the photo"
      busyLabel="Making your photo"
      canRun={!!img && !!view}
      blockedReason={!item ? undefined : !img ? "Opening the photo…" : "Line up the photo first"}
      onRun={() =>
        r.run(async (report) => {
          report(0.1, "Framing the photo");
          // Full-quality frame at 2x the digital size, for the print sheet.
          const k = 2;
          const frame = document.createElement("canvas");
          frame.width = W * k;
          frame.height = H * k;
          const fctx = frame.getContext("2d", { willReadFrequently: true })!;
          drawPhoto(fctx, img!, view!, W, H, k, p.bg);
          if (whiten) {
            const { subjectMask } = await import("@/lib/ai-image");
            const mask = await subjectMask(frame, (s) => report(0.3, s));
            const data = fctx.getImageData(0, 0, frame.width, frame.height);
            const bg = parseInt(p.bg.slice(1), 16);
            const [br, bgg, bb] = [(bg >> 16) & 255, (bg >> 8) & 255, bg & 255];
            for (let i = 0; i < mask.length; i++) {
              const a = mask[i] / 255;
              data.data[i * 4] = data.data[i * 4] * a + br * (1 - a);
              data.data[i * 4 + 1] = data.data[i * 4 + 1] * a + bgg * (1 - a);
              data.data[i * 4 + 2] = data.data[i * 4 + 2] * a + bb * (1 - a);
            }
            fctx.putImageData(data, 0, 0);
          }
          report(0.7, "Saving the digital photo");
          const digital = document.createElement("canvas");
          digital.width = W;
          digital.height = H;
          const dctx = digital.getContext("2d")!;
          dctx.imageSmoothingQuality = "high";
          dctx.drawImage(frame, 0, 0, W, H);
          const dBlob = await jpegWithin(digital, p.maxKb, p.minKb);

          // Print sheet: 4 × 6 inches at 300 dpi, as many copies as fit, with thin cut lines.
          report(0.85, "Making the print sheet");
          const mm = (v: number) => Math.round((v / 25.4) * 300);
          const pw = mm(p.w);
          const ph = mm(p.h);
          const gap = mm(2);
          const fit = (sw: number, sh: number) => ({ cols: Math.max(1, Math.floor((sw - gap) / (pw + gap))), rows: Math.max(1, Math.floor((sh - gap) / (ph + gap))) });
          const portrait = fit(1200, 1800);
          const landscape = fit(1800, 1200);
          const useLand = landscape.cols * landscape.rows > portrait.cols * portrait.rows;
          const [SW, SH] = useLand ? [1800, 1200] : [1200, 1800];
          const { cols, rows } = useLand ? landscape : portrait;
          const sheet = document.createElement("canvas");
          sheet.width = SW;
          sheet.height = SH;
          const sctx = sheet.getContext("2d")!;
          sctx.fillStyle = "#FFFFFF";
          sctx.fillRect(0, 0, SW, SH);
          const ox = Math.round((SW - (cols * pw + (cols - 1) * gap)) / 2);
          const oy = Math.round((SH - (rows * ph + (rows - 1) * gap)) / 2);
          sctx.imageSmoothingQuality = "high";
          sctx.strokeStyle = "#BBBBBB";
          sctx.lineWidth = 1;
          for (let rr = 0; rr < rows; rr++)
            for (let cc = 0; cc < cols; cc++) {
              const x = ox + cc * (pw + gap);
              const y = oy + rr * (ph + gap);
              sctx.drawImage(frame, x, y, pw, ph);
              sctx.strokeRect(x - 0.5, y - 0.5, pw + 1, ph + 1);
            }
          const sBlob = await canvasToBlob(sheet, "image/jpeg", 0.95);
          const base = baseName(item.file.name);
          const outputs: Output[] = [
            {
              blob: dBlob,
              name: `${base} (passport photo ${p.id.toUpperCase()}).jpg`,
              checks: [`${W} × ${H} px digital photo`, `${p.w} × ${p.h} mm when printed`, whiten ? `Plain ${p.bgName} background` : "Background as photographed", formatBytes(dBlob.size)],
            },
            {
              blob: sBlob,
              name: `${base} (print sheet 4x6).jpg`,
              checks: [`${cols * rows} ${cols * rows === 1 ? "copy" : "copies"} on a 4 × 6 in (10 × 15 cm) photo print`, "Print at 100% (300 dpi), then cut along the grey lines", formatBytes(sBlob.size)],
            },
          ];
          if (p.maxKb && dBlob.size > p.maxKb * 1024) outputs[0].note = `This is a little over ${p.maxKb} KB. Run it through Compress image with that target.`;
          return outputs;
        })
      }
      zipName="readily-passport-photos.zip"
      next={["compress-image", "resize-image"]}
      onRestart={() => {
        f.setItems([]);
        r.reset();
      }}
    />
  );
}
