"use client";

// Speech to text with who-said-what: speaker labels (named if you like), word-for-word
// or clean text, optional times, meeting notes, a translation, and downloads as text,
// Word and subtitles. The Meeting notes page is the same tool with notes always on.
import { useState } from "react";
import { Segmented } from "../Segmented";
import { ServerTool, type Measure } from "../ServerTool";
import { baseName, formatBytes, formatTime, type Output } from "@/lib/files";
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
        const { audioForUpload } = await import("@/lib/media");
        const { serverRun, cues, toSrt, toVtt, textOutput, creditNote, transcriptDocx, turns, translateLines, looksRtl } = await import("@/lib/ai-tools");
        const audio = await audioForUpload(file, m.minutes * 60, (p, l) => report(p * 0.2, l));
        const payload = { speakers: speakers === "1" || speakers === "2" ? Number(speakers) : undefined, clean, terms, names: nameList };
        const slug = withNotes ? "meeting-notes" : "transcribe";
        const res = await serverRun(slug, { blob: audio, ext: "mp3", payload }, (p, l) => report(0.2 + p * (translate ? 0.55 : 0.7), l), withNotes ? "Transcribing and writing notes" : "Transcribing");
        const data = res.data as { language: string; words: import("@/lib/ai-tools").Word[]; notes?: string };
        const style = { names: nameList, times };
        const list = turns(data.words, nameList);
        if (!list.length) throw new Error("No speech was found in this recording.");
        const fmt = (ts: typeof list) => ts.map((t) => `${times ? `[${formatTime(Math.floor(t.start))}] ` : ""}${t.speaker ? `${t.speaker}: ` : ""}${t.text}`).join("\n\n");
        const transcript = fmt(list);
        const people = new Set(list.map((t) => t.speaker).filter(Boolean)).size;
        const c = cues(data.words);
        const base = baseName(file.name);
        const lang = data.language ? `Language: ${data.language}` : "Language detected";
        const who = people > 1 ? `${people} speakers` : "1 speaker";
        const outputs: Output[] = [];
        if (data.notes) outputs.push(textOutput(data.notes, `${base} (meeting notes).txt`, ["Summary, decisions and to-dos", creditNote(res)]));
        outputs.push(
          textOutput(transcript, `${base} (transcript).txt`, [`${transcript.split(/\s+/).filter(Boolean).length} words`, who, lang, `${formatTime(m.minutes * 60)} of audio`, ...(data.notes ? [] : [creditNote(res)])]),
        );
        report(0.8, "Making the Word file");
        const docx = await transcriptDocx(data.words, style, `${base} (transcript)`, { notes: data.notes, list });
        outputs.push({ blob: docx, name: `${base} (transcript).docx`, checks: ["Word document", data.notes ? "Notes, then the transcript" : who, formatBytes(docx.size)] });
        if (translate) {
          try {
            const tr = await translateLines(list.map((t) => t.text), translate, (p, l) => report(0.82 + p * 0.14, l), `Translating into ${translate}`);
            const tlist = list.map((t, i) => ({ ...t, text: tr.lines[i] }));
            const ttext = fmt(tlist);
            const tdocx = await transcriptDocx(data.words, style, `${base} (${translate})`, { list: tlist });
            const used = tr.res.reduce((n, r) => n + (r.credits_used ?? 0), 0);
            outputs.push(textOutput(ttext, `${base} (${translate}).txt`, [`Translated into ${translate}`, `${used} ${used === 1 ? "credit" : "credits"} for the translation`]));
            outputs.push({ blob: tdocx, name: `${base} (${translate}).docx`, checks: ["Word document", looksRtl(ttext) ? "Right-to-left" : `In ${translate}`, formatBytes(tdocx.size)] });
          } catch (e) {
            outputs[outputs.length - 1].note = `The translation didn't work: ${e instanceof Error ? e.message : "unknown error"}. The transcript is ready; try the translation again later.`;
          }
        }
        outputs.push(
          { blob: new Blob([toSrt(c)], { type: "application/x-subrip" }), name: `${base}.srt`, checks: [`${c.length} subtitle lines`, "SRT for video players"] },
          { blob: new Blob([toVtt(c)], { type: "text/vtt" }), name: `${base}.vtt`, checks: [`${c.length} subtitle lines`, "VTT for the web"] },
        );
        return { res, outputs };
      }}
      next={mode === "notes" ? ["transcribe", "summarize-pdf"] : ["meeting-notes", "translate-subtitles"]}
    />
  );
}

export default function Transcribe() {
  return <TranscribeTool mode="transcribe" />;
}
