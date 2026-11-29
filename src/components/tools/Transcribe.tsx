"use client";

// Speech to text with who-said-what: speaker labels (named if you like), word-for-word
// or clean text, optional times, meeting notes, a translation, and downloads as text,
// Word and subtitles. The Meeting notes page is the same tool with notes always on.
import { useState } from "react";
import { Segmented } from "../Segmented";
import { ServerTool, type Measure } from "../ServerTool";
import { TRANSLATE_LANGS } from "@/lib/languages";

type Speakers = "auto" | "1" | "2" | "3";
const notesCredits = (m: Measure) => Math.max(2, Math.ceil(Math.max(1, Math.ceil(m.minutes)) / 10));

export function TranscribeTool({ mode }: { mode: "transcribe" | "notes" }) {
  const [speakers, setSpeakers] = useState<Speakers>("auto");
  const [names, setNames] = useState("");
  const [clean, setClean] = useState(mode === "notes");
  const [times, setTimes] = useState(true);
  const [terms, setTerms] = useState("");
  const [notes, setNotes] = useState(mode === "notes");
  const [translate, setTranslate] = useState("");
  const nameList = names.split(",").map((n) => n.trim()).filter(Boolean).slice(0, 10);
  const withNotes = mode === "notes" || notes;

  return (
    <ServerTool
      slug={mode === "notes" ? "meeting-notes" : "transcribe"}
      input="media"
      maxMinutes={60}
      actionLabel={mode === "notes" ? "Make meeting notes" : "Transcribe"}
      busyLabel={mode === "notes" ? "Listening and writing notes" : "Transcribing"}
      deps={[speakers, names, clean, times, terms, notes, translate]}
      extraCredits={(m) => (withNotes ? notesCredits(m) : 0) + (translate ? Math.max(1, Math.ceil((Math.max(1, m.minutes) * 900) / 2500)) : 0)}
      options={
        <>
          <Segmented
            legend="How many people speak?"
            name="trspk"
            value={speakers}
            onChange={setSpeakers}
            options={[
              { value: "auto", label: "Not sure" },
              { value: "1", label: "1" },
              { value: "2", label: "2" },
              { value: "3", label: "3 or more" },
            ]}
            hint={speakers === "1" ? "No speaker labels: paragraphs of text." : "Each change of speaker starts a new line, like “Speaker 1: …”."}
          />
          {speakers !== "1" && (
            <div className="field">
              <label className="field-label" htmlFor="trnames">
                Speaker names (optional)
              </label>
              <input id="trnames" className="input" maxLength={200} value={names} placeholder="e.g. Interviewer, Sara" onChange={(e) => setNames(e.target.value)} />
              <p className="hint">In the order they first speak, separated by commas. Leave empty for Speaker 1, Speaker 2…</p>
            </div>
          )}
          <Segmented
            legend="Text"
            name="trclean"
            value={clean ? "clean" : "exact"}
            onChange={(v) => setClean(v === "clean")}
            options={[
              { value: "exact", label: "Word for word" },
              { value: "clean", label: "Clean" },
            ]}
            hint={clean ? "Leaves out “um”, “uh”, repeated words and false starts. Easier to read and quote." : "Exactly what was said, including “um” and repeats. Best for research and legal notes."}
          />
          <label className="check">
            <input type="checkbox" checked={times} onChange={(e) => setTimes(e.target.checked)} />
            Show the time before each line, like [1:05]
          </label>
          {mode === "transcribe" && (
            <label className="check">
              <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} />
              Also write meeting notes: summary, decisions and to-dos (about 1 extra credit per 10 minutes)
            </label>
          )}
          <div className="field">
            <label className="field-label" htmlFor="trlang">
              Translate the {mode === "notes" ? "transcript" : "text"} (optional)
            </label>
            <select id="trlang" className="input" style={{ maxWidth: 320 }} value={translate} onChange={(e) => setTranslate(e.target.value)}>
              <option value="">No, keep the spoken language</option>
              {TRANSLATE_LANGS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
            {translate && <p className="hint">You get the original and the {translate} version. About 1 extra credit per 3 minutes of speech.</p>}
          </div>
          <div className="field">
            <label className="field-label" htmlFor="trterms">
              Names and special words (optional)
            </label>
            <input id="trterms" className="input" maxLength={600} value={terms} placeholder="e.g. Readily, Dr. Ahmadi, Kabul University" onChange={(e) => setTerms(e.target.value)} />
            <p className="hint">Helps the AI spell people, places, brands and technical terms right. Separate with commas.</p>
          </div>
        </>
      }
      work={async (file, m, report) => {
        const { transcribeFile } = await import("@/lib/ai-ops");
        return transcribeFile(file, { speakers: speakers === "1" || speakers === "2" ? Number(speakers) : undefined, clean, names: nameList, times, terms, notes: withNotes, translate }, report, m.minutes * 60);
      }}
      next={mode === "notes" ? ["transcribe", "summarize-pdf"] : ["meeting-notes", "translate-subtitles"]}
    />
  );
}

export default function Transcribe() {
  return <TranscribeTool mode="transcribe" />;
}
