"use client";

// Keeps the voices of a video and removes the background music: the vocal remover's
// voices-only track, put back on the original picture in the browser.
import { ServerTool } from "../ServerTool";

export default function RemoveMusicFromVideo() {
  return (
    <ServerTool
      slug="remove-music-from-video"
      input="video"
      maxMinutes={10}
      actionLabel="Remove the music"
      busyLabel="Separating voices from the music (about a minute)"
      work={async (file, m, report) => {
        const { audioForUpload, deliverAudio } = await import("@/lib/media");
        const { serverRun, creditNote } = await import("@/lib/ai-tools");
        const { fetchResult } = await import("@/lib/ai-client");
        const { baseName, formatBytes } = await import("@/lib/files");
        const audio = await audioForUpload(file, m.minutes * 60, (p, l) => report(p * 0.2, l));
        const res = await serverRun("remove-music-from-video", { blob: audio, ext: "mp3" }, (p, l) => report(0.2 + p * 0.65, l), "Separating voices from the music");
        const voices = await fetchResult(res.files![0]);
        report(0.88, "Putting the voices back into your video");
        const video = await deliverAudio(file, voices, "voices.mp3", "no music", m.minutes * 60, (p, l) => report(0.88 + p * 0.1, l));
        video.checks = ["Background music removed", "Voices kept", ...video.checks, creditNote(res)];
        return {
          res,
          outputs: [video, { blob: voices, name: `${baseName(file.name)} (voices only).mp3`, checks: ["Just the voices, as MP3", formatBytes(voices.size)] }],
        };
      }}
      next={["noise-remover", "auto-subtitles"]}
    />
  );
}
