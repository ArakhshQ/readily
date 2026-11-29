"use client";

// Translates an SRT or VTT file line by line, keeping every timing exactly.
import { useState } from "react";
import { ServerTool } from "../ServerTool";
import { baseName, formatBytes } from "@/lib/files";
import { TRANSLATE_LANGS } from "@/lib/languages";

export default function TranslateSubtitles() {
  const [target, setTarget] = useState("English");
  return (
    <ServerTool
      slug="translate-subtitles"
      input="subtitles"
      actionLabel={`Translate into ${target}`}
      busyLabel="Translating the subtitles"
      deps={[target]}
      measure={async (file) => {
        const { parseSubtitles } = await import("@/lib/ai-tools");
        const cues = parseSubtitles(await file.text());
        if (!cues.length) throw new Error("No subtitles were found in this file. Check that it's an SRT or VTT file with times like 00:00:01,000 --> 00:00:03,000.");
        return { chars: cues.reduce((n, c) => n + c.text.length, 0), count: cues.length };
      }}
      options={
        <div className="field">
          <label className="field-label" htmlFor="stl">
            Translate into
          </label>
          <select id="stl" className="input" style={{ maxWidth: 320 }} value={target} onChange={(e) => setTarget(e.target.value)}>
            {TRANSLATE_LANGS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          <p className="hint">Every line keeps its exact timing. Lines are translated with the ones around them, so the meaning carries across.</p>
        </div>
      }
      work={async (file, _m, report) => {
        const { parseSubtitles, translateLines, toSrt, toVtt } = await import("@/lib/ai-tools");
        const cues = parseSubtitles(await file.text());
        report(0.05, "Reading the subtitles");
        const tr = await translateLines(cues.map((c) => c.text), target, (p, l) => report(0.05 + p * 0.9, l), `Translating ${cues.length} lines into ${target}`);
        const out = cues.map((c, i) => ({ ...c, text: tr.lines[i] }));
        const base = `${baseName(file.name)} (${target})`;
        const used = tr.res.reduce((n, r) => n + (r.credits_used ?? 0), 0);
        const left = tr.res.at(-1)?.credits_left;
        const credits = `${used} ${used === 1 ? "credit" : "credits"} used${left !== undefined ? `, ${left.toLocaleString("en-US")} left` : ""}`;
        const srt = new Blob([toSrt(out)], { type: "application/x-subrip" });
        const vtt = new Blob([toVtt(out)], { type: "text/vtt" });
        const vttFirst = /\.vtt$/i.test(file.name);
        const files = [
          { blob: srt, name: `${base}.srt`, checks: [`${out.length} lines in ${target}`, "Same timings", "SRT for YouTube, players and editors", credits, formatBytes(srt.size)], preview: out.slice(0, 8).map((c) => c.text).join("\n") },
          { blob: vtt, name: `${base}.vtt`, checks: [`${out.length} lines in ${target}`, "VTT for the web", formatBytes(vtt.size)] },
        ];
        return { res: tr.res.at(-1), outputs: vttFirst ? files.reverse() : files };
      }}
      next={["auto-subtitles", "ai-dubbing"]}
    />
  );
}
