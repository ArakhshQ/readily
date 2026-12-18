"use client";

import { useEffect, useRef, useState } from "react";
import { Segmented } from "../Segmented";
import { useFiles } from "../useFiles";
import { useRun } from "../useRun";
import { Workspace } from "../Workspace";
import { cropImage, imageSize, type OutFormat } from "@/lib/image-ops";
import { TOOL_BY_SLUG } from "@/lib/tools";

const tool = TOOL_BY_SLUG["crop-image"];

const RATIOS = [
  { id: "free", label: "Free", r: 0 },
  { id: "1:1", label: "Square 1:1", r: 1 },
  { id: "4:5", label: "Portrait 4:5", r: 4 / 5 },
  { id: "3:4", label: "3:4", r: 3 / 4 },
  { id: "16:9", label: "Wide 16:9", r: 16 / 9 },
  { id: "9:16", label: "Story 9:16", r: 9 / 16 },
];

type Rect = { x: number; y: number; w: number; h: number };
type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
type Kind = "move" | Handle;
const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const MIN = 16;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** The crop box after dragging one of its handles by (dx, dy) image pixels. The opposite
 * side stays put (for a side handle the other direction stays centred), the box stays
 * inside the image, and a chosen shape (ratio) is kept. */
export function resizeRect(kind: Handle, s: Rect, dx: number, dy: number, W: number, H: number, R: number): Rect {
  const west = kind.includes("w");
  const east = kind.includes("e");
  const north = kind.includes("n");
  const south = kind.includes("s");
  let x1 = s.x;
  let x2 = s.x + s.w;
  let y1 = s.y;
  let y2 = s.y + s.h;
  if (west) x1 = clamp(x1 + dx, 0, x2 - MIN);
  if (east) x2 = clamp(x2 + dx, x1 + MIN, W);
  if (north) y1 = clamp(y1 + dy, 0, y2 - MIN);
  if (south) y2 = clamp(y2 + dy, y1 + MIN, H);
  let w = x2 - x1;
  let h = y2 - y1;
  const horiz = west || east;
  const vert = north || south;
  if (R) {
    if (horiz && !vert) h = w / R;
    else if (vert && !horiz) w = h * R;
    else if (w / h > R) w = h * R;
    else h = w / R;
  }
  // Room left from the fixed side (or around the centre), so the box never leaves the image.
  const cx = s.x + s.w / 2;
  const cy = s.y + s.h / 2;
  const roomW = west ? s.x + s.w : east ? W - s.x : 2 * Math.min(cx, W - cx);
  const roomH = north ? s.y + s.h : south ? H - s.y : 2 * Math.min(cy, H - cy);
  const k = Math.min(1, roomW / w, roomH / h);
  w = Math.max(MIN, w * k);
  h = Math.max(MIN, h * k);
  const x = west ? s.x + s.w - w : east ? s.x : cx - w / 2;
  const y = north ? s.y + s.h - h : south ? s.y : cy - h / 2;
  return { x: clamp(x, 0, W - w), y: clamp(y, 0, H - h), w: Math.min(w, W), h: Math.min(h, H) };
}

function fitRatio(W: number, H: number, r: number): Rect {
  if (!r) return { x: W * 0.1, y: H * 0.1, w: W * 0.8, h: H * 0.8 };
  let w = W;
  let h = w / r;
  if (h > H) {
    h = H;
    w = h * r;
  }
  w *= 0.9;
  h *= 0.9;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

export default function CropImage() {
  const f = useFiles("image", false);
  const r = useRun();
  const [url, setUrl] = useState<string | null>(null);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [ratio, setRatio] = useState("free");
  const [rect, setRect] = useState<Rect>({ x: 0, y: 0, w: 1, h: 1 });
  const [format, setFormat] = useState<OutFormat | "same">("same");
  const stage = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<Kind | null>(null);

  const item = f.items[0];
  useEffect(() => {
    setUrl(null);
    setNat(null);
    if (!item) return;
    const u = URL.createObjectURL(item.file);
    setUrl(u);
    imageSize(item.file)
      .then((s) => {
        setNat(s);
        setRect(fitRatio(s.w, s.h, 0));
        setRatio("free");
      })
      .catch((e) => r.setError(e instanceof Error ? e.message : "This image couldn't be opened."));
    return () => URL.revokeObjectURL(u);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);

  const { reset } = r;
  useEffect(() => reset(), [f.items, rect, format, reset]);

  const R = RATIOS.find((x) => x.id === ratio)!.r;

  function scale() {
    const el = stage.current;
    return el && nat ? nat.w / el.getBoundingClientRect().width : 1;
  }

  /** Starts a drag. Moves are followed on the whole window, so the drag keeps going when the
   * finger or mouse leaves the picture, in every browser. */
  function startDrag(e: React.PointerEvent, kind: Kind) {
    if (!nat || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    e.stopPropagation();
    const k = scale();
    const sx = e.clientX;
    const sy = e.clientY;
    const start = rect;
    const id = e.pointerId;
    setDragging(kind);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      ev.preventDefault();
      const dx = (ev.clientX - sx) * k;
      const dy = (ev.clientY - sy) * k;
      if (kind === "move") setRect({ ...start, x: clamp(start.x + dx, 0, nat.w - start.w), y: clamp(start.y + dy, 0, nat.h - start.h) });
      else setRect(resizeRect(kind, start, dx, dy, nat.w, nat.h, R));
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setDragging(null);
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  /** Arrow keys move the box; with Shift they make it bigger or smaller. */
  function onKey(e: React.KeyboardEvent) {
    if (!nat) return;
    const step = Math.max(1, Math.round(Math.max(nat.w, nat.h) / 100));
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    if (e.shiftKey) setRect(resizeRect("se", rect, d[0], d[1], nat.w, nat.h, R));
    else setRect({ ...rect, x: clamp(rect.x + d[0], 0, nat.w - rect.w), y: clamp(rect.y + d[1], 0, nat.h - rect.h) });
  }

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;

  return (
    <Workspace
      tool={tool}
      {...f}
      {...r}
      reorder={false}
      listHeading="Image to crop"
      options={
        nat && url ? (
          <>
            <fieldset className="field">
              <legend>Shape</legend>
              <div className="chips" style={{ marginTop: 0 }}>
                {RATIOS.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    className="chip"
                    aria-pressed={ratio === x.id}
                    onClick={() => {
                      setRatio(x.id);
                      setRect(fitRatio(nat.w, nat.h, x.r));
                    }}
                  >
                    {x.label}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="crop-wrap">
              <div ref={stage} className={`crop-stage${dragging ? " dragging" : ""}`}>
                <img src={url} alt="Image being cropped" draggable={false} />
                {/* The dark area outside the crop, clipped to the picture. */}
                <div className="crop-shade" aria-hidden="true">
                  <div style={{ left: pct(rect.x, nat.w), top: pct(rect.y, nat.h), width: pct(rect.w, nat.w), height: pct(rect.h, nat.h) }} />
                </div>
                <div
                  className="crop-box"
                  role="group"
                  tabIndex={0}
                  aria-label={`Crop area, ${Math.round(rect.w)} by ${Math.round(rect.h)} pixels. Arrow keys move it, Shift and arrow keys resize it.`}
                  style={{ left: pct(rect.x, nat.w), top: pct(rect.y, nat.h), width: pct(rect.w, nat.w), height: pct(rect.h, nat.h) }}
                  onPointerDown={(e) => startDrag(e, "move")}
                  onKeyDown={onKey}
                >
                  {HANDLES.map((c) => (
                    <span key={c} className={`crop-handle ${c}`} data-handle={c} aria-hidden="true" onPointerDown={(e) => startDrag(e, c)} />
                  ))}
                </div>
              </div>
            </div>
            <p className="hint">
              Crop area {Math.round(rect.w)} × {Math.round(rect.h)} px. Drag inside the box to move it; drag a corner or side to resize.
            </p>
            <Segmented
              legend="Save as"
              name="cropfmt"
              value={format}
              onChange={setFormat}
              options={[
                { value: "same", label: "Same as original" },
                { value: "image/jpeg", label: "JPG" },
                { value: "image/png", label: "PNG" },
                { value: "image/webp", label: "WebP" },
              ]}
            />
          </>
        ) : (
          <p className="hint">Opening your image…</p>
        )
      }
      actionLabel="Crop image"
      busyLabel="Cropping"
      canRun={!!item && !!nat}
      onRun={() => r.run(async () => [await cropImage(item.file, rect, format)])}
      zipName="readily-cropped.zip"
      next={["resize-image", "compress-image", "jpg-to-pdf"]}
      onRestart={() => {
        f.setItems([]);
        r.reset();
      }}
    />
  );
}
