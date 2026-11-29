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
        const { removeMusic } = await import("@/lib/ai-ops");
        return removeMusic(file, report, m.minutes * 60);
      }}
      next={["noise-remover", "auto-subtitles"]}
    />
  );
}
