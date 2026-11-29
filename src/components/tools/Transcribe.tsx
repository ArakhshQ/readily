"use client";

// Speech to text with who-said-what: speaker labels (named if you like), word-for-word
// or clean text, optional times, and downloads as text, Word and subtitles.
import { useState } from "react";
import { Segmented } from "../Segmented";
import { ServerTool } from "../ServerTool";
import { baseName, formatBytes, formatTime } from "@/lib/files";

type Speakers = "auto" | "1" | "2" | "3";

export default function Transcribe() {
  const [speakers, setSpeakers] = useState<Speakers>("auto");
  const [names, setNames] = useState("");
  const [clean, setClean] = useState(false);
  const [times, setTimes] = useState(true);
  const [terms, setTerms] = useState("");
  const nameList = names.split(",").map((n) => n.trim()).filter(Boolean).slice(0, 10);

  return (
    <ServerTool
      slug="transcribe"
      input="media"
      maxMinutes={60}
      actionLabel="Transcribe"
      busyLabel="Transcribing"
      deps={[speakers, names, clean, times, terms]}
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
            hint={speakers === "1" ? "No speaker labels: one block of text with paragraphs." : "Each change of speaker starts a new line, like “Speaker 1: …”."}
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
        const { audioForUpload } = await import("@/lib/media");
        const { serverRun, cues, toSrt, toTranscript, toVtt, textOutput, creditNote, transcriptDocx, turns } = await import("@/lib/ai-tools");
        const audio = await audioForUpload(file, m.minutes * 60, (p, l) => report(p * 0.25, l));
        const payload = { speakers: speakers === "1" || speakers === "2" ? Number(speakers) : undefined, clean, terms };
        const res = await serverRun("transcribe", { blob: audio, ext: "mp3", payload }, report, "Transcribing");
        const data = res.data as { language: string; words: import("@/lib/ai-tools").Word[] };
        const style = { names: nameList, times };
        const transcript = toTranscript(data.words, style) || res.text || "";
        const people = new Set(turns(data.words).map((t) => t.speaker).filter(Boolean)).size;
        const c = cues(data.words);
        const base = baseName(file.name);
        const lang = data.language ? `Language: ${data.language}` : "Language detected";
        const who = people > 1 ? `${people} speakers` : "1 speaker";
        report(0.96, "Making the Word file");
        const docx = await transcriptDocx(data.words, style, `${base} (transcript)`);
        return {
          res,
          outputs: [
            textOutput(transcript, `${base} (transcript).txt`, [`${transcript.split(/\s+/).filter(Boolean).length} words`, who, lang, `${formatTime(m.minutes * 60)} of audio`, creditNote(res)]),
            { blob: docx, name: `${base} (transcript).docx`, checks: ["Word document", who, formatBytes(docx.size)] },
            { blob: new Blob([toSrt(c)], { type: "application/x-subrip" }), name: `${base}.srt`, checks: [`${c.length} subtitle lines`, "SRT for video players"] },
            { blob: new Blob([toVtt(c)], { type: "text/vtt" }), name: `${base}.vtt`, checks: [`${c.length} subtitle lines`, "VTT for the web"] },
          ],
        };
      }}
      next={["summarize-pdf", "auto-subtitles"]}
    />
  );
}
