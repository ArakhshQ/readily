"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Item } from "./FileList";
import { IS_APP } from "@/lib/app";
import { isAudio, isHeic, isImage, isPdf, isVideo } from "@/lib/files";
import { currentPlan, sizeLimit, sizeProblem } from "@/lib/limits";
import type { Plan } from "@/lib/plans";
import { takeHandoff } from "@/lib/handoff";
import type { InputKind } from "@/lib/tools";

const CHECK: Record<InputKind, { test: (f: File) => boolean; label: string }> = {
  image: { test: (f) => isImage(f), label: "an image" },
  pdf: { test: isPdf, label: "a PDF" },
  "image-pdf": { test: (f) => isImage(f) || isPdf(f), label: "an image or PDF" },
  heic: { test: isHeic, label: "a HEIC photo" },
  video: { test: isVideo, label: "a video" },
  audio: { test: isAudio, label: "an audio file" },
  media: { test: (f) => isVideo(f) || isAudio(f), label: "a video or audio file" },
  text: { test: (f) => f.type.startsWith("text/") || /\.txt$/i.test(f.name), label: "a text file" },
  subtitles: { test: (f) => /\.(srt|vtt)$/i.test(f.name), label: "an SRT or VTT subtitle file" },
  any: { test: (f) => isImage(f) || isPdf(f) || isHeic(f), label: "an image or PDF" },
  all: {
    test: (f) => isImage(f) || isPdf(f) || isHeic(f) || isVideo(f) || isAudio(f) || /\.(srt|vtt|txt)$/i.test(f.name) || f.type.startsWith("text/"),
    label: "a file Readily can work with",
  },
};

// The files open in the tool on this page, so "Describe what you need" can take them along.
let current: File[] = [];
export function currentFiles(): File[] {
  return current;
}

let counter = 0;
const newId = () => `f${Date.now().toString(36)}${(counter++).toString(36)}`;

/**
 * File state for a tool: accepts drops, rejects the wrong kind with a clear
 * message, and picks up files handed over from another page.
 */
export function useFiles(kind: InputKind, multiple: boolean) {
  const [items, setItems] = useState<Item[]>([]);
  const [rejected, setRejected] = useState<string | null>(null);
  const took = useRef(false);

  const [upgrade, setUpgrade] = useState<Plan | null>(null);

  const add = useCallback(
    async (files: File[]) => {
      const ok: File[] = [];
      const bad: string[] = [];
      let up: Plan | null = null;
      // Files over the Free limits are checked against the visitor's own plan.
      const big = files.some((f) => f.size > sizeLimit("free", f));
      const plan = big ? await currentPlan() : "free";
      for (const f of files) {
        const right = CHECK[kind].test(f);
        const tooBig = right ? sizeProblem(plan, f, IS_APP) : null;
        if (!right) bad.push(`${f.name} isn't ${CHECK[kind].label}`);
        else if (tooBig) {
          bad.push(tooBig.text.replace(/\.$/, ""));
          if (tooBig.upgrade && (!up || tooBig.upgrade.level > up.level)) up = tooBig.upgrade;
        } else ok.push(f);
      }
      setRejected(bad.length ? `${bad.join(". ")}. ${bad.length === 1 ? "It was" : "They were"} skipped.` : null);
      setUpgrade(up);
      if (!ok.length) return;
      const fresh = ok.map((file) => ({ id: newId(), file }));
      setItems((prev) => (multiple ? [...prev, ...fresh] : fresh.slice(0, 1)));
    },
    [kind, multiple],
  );

  useEffect(() => {
    if (took.current) return;
    took.current = true;
    const handed = takeHandoff();
    if (handed.length) add(handed);
  }, [add]);

  useEffect(() => {
    current = items.map((i) => i.file);
    return () => {
      current = [];
    };
  }, [items]);

  const setDetail = useCallback((id: string, detail: string) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, detail } : it)));
  }, []);

  return { items, setItems, add, rejected, setRejected, upgrade, setDetail };
}
