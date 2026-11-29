// Example requests for "Do it for me", by the kind of file in hand. Shared by the
// assistant page, the ask bar on every tool page and the Workspace.
export type AskKind = "pdf" | "image" | "video" | "audio" | "text" | "any";

export const ASK_EXAMPLES: Record<AskKind, string[]> = {
  pdf: ["These scans as one PDF under 2 MB", "Join these PDFs and number the pages", "Translate this PDF into Spanish", "Summarize this report in 5 bullet points"],
  image: ["Remove the background and make it white, 1080 × 1080", "Make every photo under 200 KB", "Restore this old photo and add colour", "Turn my iPhone photos into JPG"],
  video: ["Add big captions for TikTok and make it vertical", "Remove the background music, keep the voices", "Compress it for WhatsApp", "Cut the first 10 seconds and turn it into MP3"],
  audio: ["Transcribe this interview, 2 speakers: Interviewer and Sara", "Meeting notes with to-dos", "Remove the background noise and the long pauses", "Make it an MP3 and cut it to 0:30–1:15"],
  text: ["Summarize this", "Translate it into German"],
  any: ["These scans as one PDF under 2 MB", "Transcribe this interview, 2 speakers", "Add captions for TikTok and make it vertical", "Remove the background from these photos"],
};

/** Which examples fit a tool's input. */
export function askKindFor(input: string): AskKind {
  if (input === "pdf") return "pdf";
  if (input === "image" || input === "heic") return "image";
  if (input === "video") return "video";
  if (input === "audio" || input === "media") return "audio";
  if (input === "text" || input === "subtitles") return "text";
  return "any";
}
