"use client";

// The trimmer shared by Trim video and Trim audio: a waveform with two handles to drag,
// a playhead, "Play selection", and exact times for fine-tuning.
import { useCallback, useEffect, useRef, useState } from "react";
import { formatTime } from "@/lib/files";

interface Props {
  file: File;
  kind: "video" | "audio";
  duration: number;
  start: number;
  end: number;
  onChange: (start: number, end: number) => void;
}

const MIN = 0.1; // shortest selection, in seconds
const BARS = 600;

function parseTime(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const parts = t.split(":").map((p) => p.trim());
  if (parts.some((p) => p === "" || isNaN(Number(p)))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}

/** m:ss.s, so the times can be set to a tenth of a second. */
function exact(s: number) {
  const whole = Math.floor(s);
  const tenth = Math.floor((s - whole) * 10);
  return `${formatTime(whole)}.${tenth}`;
}

/**
 * Loudness peaks for drawing the waveform. Decoding happens at a very low sample rate
 * (enough for a picture, not for listening) so even an hour of audio stays light.
 */
function useWaveform(file: File, duration: number): number[] | null | "none" {
  const [peaks, setPeaks] = useState<number[] | null | "none">(null);
  useEffect(() => {
    setPeaks(null);
    if (!duration || duration > 3 * 3600 || file.size > 200 * 1024 * 1024 || typeof OfflineAudioContext === "undefined") {
      setPeaks("none");
      return;
    }
    let live = true;
    (async () => {
      try {
        const rate = duration > 600 ? 3000 : 8000;
        const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil(duration * rate)), rate);
        const buf = await ctx.decodeAudioData(await file.arrayBuffer());
        const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
        const per = Math.max(1, Math.floor(buf.length / BARS));
        const out: number[] = [];
        for (let b = 0; b < BARS; b++) {
          let max = 0;
          const from = b * per;
          const to = Math.min(buf.length, from + per);
          for (let i = from; i < to; i++) {
            for (const c of chans) {
              const v = Math.abs(c[i]);
              if (v > max) max = v;
            }
          }
          out.push(max);
        }
        const top = Math.max(...out, 0.01);
        if (live) setPeaks(out.map((v) => Math.sqrt(v / top)));
      } catch {
        if (live) setPeaks("none"); // e.g. a video whose sound this browser can't decode
      }
    })();
    return () => {
      live = false;
    };
  }, [file, duration]);
  return peaks;
}

function TimeField({ cls, id, label, value, max, onSet }: { cls: string; id: string; label: string; value: number; max: number; onSet: (v: number) => void }) {
  const [text, setText] = useState(exact(value));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(exact(value));
    setBad(false);
  }, [value]);
  return (
    <div className={`trim-time ${cls}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        value={text}
        inputMode="decimal"
        aria-invalid={bad}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const v = parseTime(text);
          if (v === null || v < 0 || v > max) setBad(true);
          else onSet(v);
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
    </div>
  );
}

export function MediaTrim({ file, kind, duration, start, end, onChange }: Props) {
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ mode: "start" | "end" | "move"; offset: number; span: number; x: number; moved: boolean } | null>(null);
  const stopAtEnd = useRef(false);
  const [url, setUrl] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const peaks = useWaveform(file, duration);

  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  // Keep the playhead moving smoothly while playing, and stop at the end of the selection.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const m = media.current;
      if (m) {
        if (stopAtEnd.current && m.currentTime >= end) {
          m.pause();
          m.currentTime = end;
        }
        setNow(m.currentTime);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, end]);

  // Draw the waveform: the kept part in blue, the rest in grey.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !Array.isArray(peaks)) return;
    const draw = () => {
      const w = c.clientWidth;
      const h = c.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      const ctx = c.getContext("2d")!;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);
      const n = Math.max(40, Math.min(peaks.length, Math.floor(w / 3)));
      const step = w / n;
      for (let i = 0; i < n; i++) {
        const p = peaks[Math.floor((i / n) * peaks.length)];
        const bh = Math.max(2, p * (h - 8));
        const t = ((i + 0.5) / n) * duration;
        ctx.fillStyle = t >= start && t <= end ? "#2f5bff" : "#c3cce0";
        ctx.fillRect(i * step + step * 0.2, (h - bh) / 2, Math.max(1, step * 0.6), bh);
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [peaks, start, end, duration]);

  const timeAt = useCallback(
    (clientX: number) => {
      const r = track.current!.getBoundingClientRect();
      return Math.min(duration, Math.max(0, ((clientX - r.left) / r.width) * duration));
    },
    [duration],
  );

  const seek = (t: number) => {
    if (media.current) media.current.currentTime = t;
    setNow(t);
  };

  /** Sets the selection and shows the edge that moved (the frame there, for a video). */
  const set = (s: number, e: number, moved: "start" | "end") => {
    const ns = Math.max(0, Math.min(s, duration - MIN));
    const ne = Math.min(duration, Math.max(e, ns + MIN));
    onChange(ns, ne);
    if (!playing) seek(moved === "start" ? ns : ne);
  };

  function onPointerDown(e: React.PointerEvent, mode: "start" | "end" | "move" | "seek") {
    e.preventDefault();
    e.stopPropagation();
    const t = timeAt(e.clientX);
    if (mode === "seek") {
      seek(t);
      return;
    }
    drag.current = { mode, offset: t - start, span: end - start, x: e.clientX, moved: false };
    track.current!.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x) < 4) return;
    d.moved = true;
    const t = timeAt(e.clientX);
    if (d.mode === "start") set(Math.min(t, end - MIN), end, "start");
    else if (d.mode === "end") set(start, Math.max(t, start + MIN), "end");
    else {
      const s = Math.min(Math.max(0, t - d.offset), duration - d.span);
      onChange(s, s + d.span);
      if (!playing) seek(s);
    }
  }
  function onPointerUp(e: React.PointerEvent) {
    const d = drag.current;
    drag.current = null;
    // A tap inside the selection (no drag) moves the playhead, like a tap anywhere else.
    if (d && d.mode === "move" && !d.moved) seek(timeAt(e.clientX));
  }

  function nudge(which: "start" | "end", e: React.KeyboardEvent) {
    const stepS = e.shiftKey ? 1 : 0.1;
    const dir = e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    if (which === "start") set(Math.min(start + dir * stepS, end - MIN), end, "start");
    else set(start, Math.max(end + dir * stepS, start + MIN), "end");
  }

  function playSelection() {
    const m = media.current;
    if (!m) return;
    if (playing) {
      m.pause();
      return;
    }
    stopAtEnd.current = true;
    m.currentTime = now >= start && now < end - 0.05 ? now : start;
    void m.play();
  }

  const pct = (t: number) => (duration ? (t / duration) * 100 : 0);

  return (
    <div className="trimmer-wrap">
      {url &&
        (kind === "video" ? (
          <video
            ref={media}
            className="media-preview"
            src={url}
            controls
            playsInline
            preload="metadata"
            onPlay={() => setPlaying(true)}
            onPause={() => ((stopAtEnd.current = false), setPlaying(false))}
            onSeeked={(e) => setNow(e.currentTarget.currentTime)}
          />
        ) : (
          <audio ref={media} src={url} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => ((stopAtEnd.current = false), setPlaying(false))} />
        ))}

      <div className="trimmer-head">
        <button type="button" className="btn btn-primary btn-small trim-play" onClick={playSelection} aria-label={playing ? "Pause" : "Play the selected part"}>
          {playing ? "❚❚ Pause" : "▶ Play selection"}
        </button>
        <span className="trim-keep">
          Keeping <strong>{formatTime(Math.max(0, end - start))}</strong> of {formatTime(duration)}
        </span>
      </div>

      <div
        ref={track}
        className={`trimmer${Array.isArray(peaks) ? "" : " no-wave"}`}
        onPointerDown={(e) => onPointerDown(e, "seek")}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {Array.isArray(peaks) ? <canvas ref={canvas} aria-hidden="true" /> : <div className="trim-flat" aria-hidden="true">{peaks === null ? "Drawing the sound wave…" : ""}</div>}
        <div className="trim-shade" style={{ left: 0, width: `${pct(start)}%` }} aria-hidden="true" />
        <div className="trim-shade" style={{ left: `${pct(end)}%`, right: 0 }} aria-hidden="true" />
        <div className="trim-sel" style={{ left: `${pct(start)}%`, width: `${pct(end) - pct(start)}%` }} onPointerDown={(e) => onPointerDown(e, "move")} title="Drag to move the selection" />
        <div
          className={`trim-handle start${pct(start) < 10 ? " flip" : ""}`}
          style={{ left: `${pct(start)}%` }}
          role="slider"
          tabIndex={0}
          aria-label="Start of the part to keep"
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={start}
          aria-valuetext={exact(start)}
          onPointerDown={(e) => onPointerDown(e, "start")}
          onKeyDown={(e) => nudge("start", e)}
        >
          <span>{exact(start)}</span>
        </div>
        <div
          className={`trim-handle end${pct(end) > 90 ? " flip" : ""}`}
          style={{ left: `${pct(end)}%` }}
          role="slider"
          tabIndex={0}
          aria-label="End of the part to keep"
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={end}
          aria-valuetext={exact(end)}
          onPointerDown={(e) => onPointerDown(e, "end")}
          onKeyDown={(e) => nudge("end", e)}
        >
          <span>{exact(end)}</span>
        </div>
        <div className="trim-head-line" style={{ left: `${pct(now)}%` }} aria-hidden="true" />
      </div>

      <div className="trim-fine">
        <TimeField cls="tf-s" id="tstart" label="Start" value={start} max={duration} onSet={(v) => set(Math.min(v, end - MIN), end, "start")} />
        <button type="button" className="btn btn-ghost btn-small tf-sb" onClick={() => set(Math.min(now, end - MIN), end, "start")}>
          Start at playhead
        </button>
        <button type="button" className="btn btn-ghost btn-small tf-eb" onClick={() => set(start, Math.max(now, start + MIN), "end")}>
          End at playhead
        </button>
        <TimeField cls="tf-e" id="tend" label="End" value={end} max={duration} onSet={(v) => set(start, Math.max(v, start + MIN), "end")} />
      </div>
      <p className="hint">Drag the handles to choose the part to keep, or drag the blue part to move it. Tap the wave to move the playhead. Arrow keys move a selected handle by 0.1 s (Shift: 1 s).</p>
    </div>
  );
}
