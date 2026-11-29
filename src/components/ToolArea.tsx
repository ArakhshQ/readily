"use client";

// The tool on a tool page, with "Describe what you need" above it. Typing a request
// swaps the tool for "Do it for me", taking along the request and any files already
// added, so people can ask for several steps at once without hunting for tools.
import { useState } from "react";
import { ArrowLeft } from "./Icons";
import { ToolRunner } from "./ToolRunner";
import { currentFiles } from "./useFiles";
import { ASK_EXAMPLES, askKindFor } from "@/lib/ask-examples";
import { setAskText, setHandoff } from "@/lib/handoff";
import { TOOL_BY_SLUG, type ToolSlug } from "@/lib/tools";

export function ToolArea({ slug }: { slug: ToolSlug }) {
  const [asking, setAsking] = useState(false);
  const tool = TOOL_BY_SLUG[slug];
  if (slug === "assistant") return <ToolRunner slug={slug} />;

  if (asking) {
    return (
      <div className="ask-swap">
        <button
          type="button"
          className="btn btn-ghost btn-small"
          onClick={() => {
            const files = currentFiles();
            if (files.length) setHandoff(files);
            setAsking(false);
          }}
        >
          <ArrowLeft size={18} />
          Back to {tool.name}
        </button>
        <ToolRunner slug="assistant" />
      </div>
    );
  }

  return (
    <>
      <AskBar
        examples={ASK_EXAMPLES[askKindFor(tool.input)].slice(0, 2)}
        onAsk={(text) => {
          const files = currentFiles();
          if (files.length) setHandoff(files);
          setAskText(text, tool.name);
          setAsking(true);
        }}
      />
      <ToolRunner slug={slug} />
    </>
  );
}

/** One line: type what you need, press Enter. Used on tool pages and in the Workspace. */
export function AskBar({ examples, onAsk, label = "Or describe what you need" }: { examples: string[]; onAsk: (text: string) => void; label?: string }) {
  const [text, setText] = useState("");
  const ok = text.trim().length > 3;
  return (
    <form
      className="ask-bar"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onAsk(text.trim());
      }}
    >
      <label className="ask-bar-label" htmlFor="askbar">
        <span className="ask-spark" aria-hidden="true">
          ✦
        </span>
        {label}
      </label>
      <div className="ask-bar-row">
        <input
          id="askbar"
          className="input"
          value={text}
          maxLength={500}
          placeholder={`e.g. ${examples[0] ?? "Compress it and turn it into a PDF"}`}
          onChange={(e) => setText(e.target.value)}
          enterKeyHint="go"
          autoComplete="off"
        />
        <button type="submit" className="btn btn-primary" disabled={!ok}>
          Do it for me
        </button>
      </div>
      <p className="hint">
        Several steps in one go, in plain words. Free account: 10 requests a month. Paid plans: up to 1,000, including AI steps.
      </p>
    </form>
  );
}
