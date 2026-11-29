"use client";

// Subtitles for a video: as captions burned into the picture (with a word-by-word
// highlight like short-video apps), or as a track viewers switch on, optionally
// translated. SRT and VTT files come with it.
import { useState } from "react";
import { Segmented } from "../Segmented";
import { ServerTool } from "../ServerTool";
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
        const { subtitleVideo } = await import("@/lib/ai-ops");
        return subtitleVideo(file, { look, place, translate }, report, m.minutes * 60);
      }}
      next={["resize-video", "translate-subtitles"]}
    />
  );
}
