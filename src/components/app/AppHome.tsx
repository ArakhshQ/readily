"use client";

// The app's first screen: pick a file (or scan a document) and Readily opens every
// tool for it. One file goes to the Workspace; several get suggestions.
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Camera, ToolGlyph, Upload } from "../Icons";
import { HomeDrop } from "../HomeDrop";
import { Message } from "../Message";
import { AskBar } from "../ToolArea";
import { ASK_EXAMPLES } from "@/lib/ask-examples";
import { setAskText, setHandoff, takeHandoff } from "@/lib/handoff";
import { TOOL_BY_SLUG, type ToolSlug } from "@/lib/tools";

const ACCEPT = "image/*,application/pdf,.pdf,.heic,.heif,video/*,audio/*,.mp4,.mov,.webm,.mkv,.mp3,.wav,.m4a,.ogg,.flac,.srt,.vtt,.txt";
const QUICK: ToolSlug[] = ["compress-pdf", "jpg-to-pdf", "compress-image", "remove-background", "trim-video", "transcribe", "sign-pdf", "auto-subtitles"];

export function AppHome() {
  const router = useRouter();
  const params = useSearchParams();
  const input = useRef<HTMLInputElement>(null);
  const [many, setMany] = useState<File[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  // Several files shared from another app arrive here.
  useEffect(() => {
    if (params.get("shared")) {
      const files = takeHandoff();
      if (files.length) setMany(files);
    }
  }, [params]);

  function open(files: File[]) {
    setProblem(null);
    if (!files.length) return;
    if (files.length === 1) {
      setHandoff(files);
      router.push("/workspace/");
    } else setMany(files);
  }

  async function scan() {
    setProblem(null);
    setScanning(true);
    try {
      const n = await import("@/lib/native");
      if (!n.isNative()) {
        input.current?.click();
        return;
      }
      const pages = await n.scanDocument();
      if (pages.length) {
        setHandoff(pages);
        router.push("/jpg-to-pdf/");
      }
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The scanner couldn't open.");
    } finally {
      setScanning(false);
    }
  }

  if (many) {
    return (
      <div className="wrap app-home">
        <HomeDrop initial={many} onReset={() => setMany(null)} />
      </div>
    );
  }

  return (
    <div className="wrap app-home">
      <h1>What do you need to do?</h1>
      <p className="app-lead">Open a file and every tool for it is right there. Free tools work offline, on your phone.</p>

      <div className="app-start">
        <button type="button" className="app-big primary" onClick={() => input.current?.click()}>
          <Upload size={28} />
          <span>
            <strong>Open a file</strong>
            <span>Photo, PDF, video or audio</span>
          </span>
        </button>
        <button type="button" className="app-big" onClick={scan} disabled={scanning}>
          <Camera size={28} />
          <span>
            <strong>Scan a document</strong>
            <span>Straight, clean pages as a PDF</span>
          </span>
        </button>
      </div>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          open(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {problem && <Message kind="note">{problem}</Message>}

      <AskBar
        label="Or describe what you need"
        examples={ASK_EXAMPLES.any.slice(0, 2)}
        onAsk={(text) => {
          setAskText(text, "the app's home screen");
          router.push("/assistant/");
        }}
      />

      <h2 className="app-h2">Popular tools</h2>
      <div className="app-quick">
        {QUICK.map((slug) => (
          <Link key={slug} href={`/${slug}/`} className="app-quick-item">
            <span className="tool-glyph">
              <ToolGlyph slug={slug} />
            </span>
            {TOOL_BY_SLUG[slug].name}
          </Link>
        ))}
      </div>
      <p className="app-more">
        <Link href="/tools/">See all {Object.keys(TOOL_BY_SLUG).length} tools</Link>
      </p>
      <p className="app-legal">
        <Link href="/privacy/">Privacy</Link> · <Link href="/terms/">Terms</Link> · <Link href="/about/">About</Link>
      </p>
    </div>
  );
}
