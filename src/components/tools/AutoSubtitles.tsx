"use client";

// Subtitles for a video: as captions burned into the picture (with a word-by-word
// highlight like short-video apps), or as a track viewers switch on, optionally
// translated. SRT and VTT files come with it.
import { useState } from "react";
import { Segmented } from "../Segmented";
import { ServerTool } from "../ServerTool";
import { baseName, formatBytes, type Output } from "@/lib/files";
import { TRANSLATE_LANGS } from "@/lib/languages";

type Look = "pop" | "classic" | "box" | "track";
type Place = "bottom" | "middle";

const SAMPLE = ["This", "is", "how", "your", "captions", "look"];

function Preview({ look, place }: { look: Look; place: Place }) {
  if (look === "track") return null;
  return (
    <div className="cap-preview" aria-hidden="true">
      <div className={`cap-phone ${place}`}>
        <span className={`cap-text ${look}`}>
          {SAMPLE.map((w, i) => (
            <span key={i} className={look === "pop" && i === 4 ? "hi" : undefined}>
              {look === "pop" ? w.toUpperCase() : w}{" "}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}

export default function AutoSubtitles() {
  const [look, setLook] = useState<Look>("pop");
  const [place, setPlace] = useState<Place>("bottom");
  const [translate, setTranslate] = useState("");

  return (
    <ServerTool
      slug="auto-subtitles"
      input="video"
      maxMinutes={60}
      actionLabel="Make subtitles"
      busyLabel="Making subtitles"
      deps={[look, place, translate]}
      extraCredits={(m) => (translate ? Math.max(1, Math.ceil((Math.max(1, m.minutes) * 900) / 2500)) : 0)}
      options={
        <>
          <Segmented
            legend="Captions"
            name="caplook"
            value={look}
            onChange={setLook}
            options={[
              { value: "pop", label: "Highlight words" },
              { value: "classic", label: "Classic" },
              { value: "box", label: "Dark box" },
              { value: "track", label: "Switch on/off" },
            ]}
            hint={
              look === "track"
                ? "A subtitle track viewers can turn on, like on YouTube. Fast: the picture isn't changed."
                : look === "pop"
                  ? "Big captions with the spoken word highlighted, like Reels and TikTok. Burned into the picture (videos up to 5 minutes)."
                  : "Burned into the picture, so they show everywhere, even with the sound off (videos up to 5 minutes)."
            }
          />
          {look !== "track" && (
            <Segmented
              legend="Position"
              name="capplace"
              value={place}
              onChange={setPlace}
              options={[
                { value: "bottom", label: "Bottom" },
                { value: "middle", label: "Middle" },
              ]}
              hint={place === "middle" ? "Lower middle: stays clear of app buttons on Reels, TikTok and Shorts." : undefined}
            />
          )}
          <Preview look={look} place={place} />
          <div className="field">
            <label className="field-label" htmlFor="caplang">
              Subtitle language
            </label>
            <select id="caplang" className="input" style={{ maxWidth: 320 }} value={translate} onChange={(e) => setTranslate(e.target.value)}>
              <option value="">The spoken language</option>
              {TRANSLATE_LANGS.map((l) => (
                <option key={l} value={l}>
                  Translate into {l}
                </option>
              ))}
            </select>
            {translate && <p className="hint">About 1 extra credit per 3 minutes of speech. Translated captions show a line at a time, without the word highlight.</p>}
          </div>
        </>
      }
      work={async (file, m, report) => {
        const { audioForUpload, ffRun } = await import("@/lib/media");
        const { serverRun, cues, toSrt, toVtt, creditNote, translateLines } = await import("@/lib/ai-tools");
        const audio = await audioForUpload(file, m.minutes * 60, (p, l) => report(p * 0.15, l));
        const res = await serverRun("auto-subtitles", { blob: audio, ext: "mp3" }, (p, l) => report(0.15 + p * 0.3, l), "Listening and writing subtitles");
        const data = res.data as { language: string; words: import("@/lib/ai-tools").Word[] };
        let c = cues(data.words);
        if (!c.length) throw new Error("No speech was found in this video.");
        const base = baseName(file.name);
        const original = c;
        let trNote = "";
        if (translate) {
          const tr = await translateLines(c.map((x) => x.text), translate, (p, l) => report(0.45 + p * 0.1, l), `Translating into ${translate}`);
          c = c.map((x, i) => ({ ...x, text: tr.lines[i] }));
          const used = tr.res.reduce((n, r) => n + (r.credits_used ?? 0), 0);
          trNote = `Translated into ${translate} (${used} ${used === 1 ? "credit" : "credits"})`;
        }
        const srt = toSrt(c);
        const outputs: Output[] = [];
        const burn = look !== "track" && m.minutes <= 5;
        let video: Output | null = null;
        if (burn) {
          try {
            const { burnCaptions } = await import("@/lib/captions");
            video = await burnCaptions(file, { cues: c, words: translate ? null : data.words, style: look as import("@/lib/captions").CaptionStyle, place }, (p, l) => report(0.55 + p * 0.43, l));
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
            args: ["-i", `in.${ext}`, "-i", "subs.srt", "-map", "0:v:0", "-map", "0:a?", "-map", "1:0", "-c:v", "copy", "-c:a", "aac", "-c:s", "mov_text", "-metadata:s:s:0", `language=${translate ? "und" : data.language || "und"}`, "-movflags", "+faststart", "out.mp4"],
            output: "out.mp4",
            mime: "video/mp4",
            label: "Adding the subtitles to your video",
          });
          video = { blob, name: `${base} (subtitled).mp4`, checks: ["Subtitle track you can switch on", ...(trNote && !trNote.includes("couldn't") ? [trNote] : []), creditNote(res), formatBytes(blob.size)] };
          if (look !== "track" && m.minutes > 5) video.note = "Burned-in captions work for videos up to 5 minutes, so this longer video got a subtitle track instead. Trim it to burn captions in.";
          else if (trNote.includes("couldn't")) video.note = trNote;
        }
        outputs.push(video);
        const tag = translate ? ` (${translate})` : "";
        outputs.push(
          { blob: new Blob([srt], { type: "application/x-subrip" }), name: `${base}${tag}.srt`, checks: [`${c.length} subtitle lines`, "SRT for YouTube and editors"] },
          { blob: new Blob([toVtt(c)], { type: "text/vtt" }), name: `${base}${tag}.vtt`, checks: ["VTT for the web"] },
        );
        if (translate) outputs.push({ blob: new Blob([toSrt(original)], { type: "application/x-subrip" }), name: `${base} (original).srt`, checks: ["Subtitles in the spoken language"] });
        return { res, outputs };
      }}
      next={["resize-video", "translate-subtitles"]}
    />
  );
}
