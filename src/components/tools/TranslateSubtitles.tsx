"use client";

// Translates an SRT or VTT file line by line, keeping every timing exactly.
import { useState } from "react";
import { ServerTool } from "../ServerTool";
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
        const { translateSubtitleFile } = await import("@/lib/ai-ops");
        return translateSubtitleFile(file, target, report);
      }}
      next={["auto-subtitles", "ai-dubbing"]}
    />
  );
}
