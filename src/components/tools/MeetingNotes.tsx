"use client";

import { TranscribeTool } from "./Transcribe";

/** Meeting notes: the transcription tool with the notes always on. */
export default function MeetingNotes() {
  return <TranscribeTool mode="notes" />;
}
