// Passes files from one page to the next without re-uploading them.
// Navigation inside the site keeps this module in memory, so a result from one
// tool (or a file dropped on the homepage) arrives ready in the next tool.

let pending: File[] = [];

export function setHandoff(files: File[]): void {
  pending = files;
}

export function takeHandoff(): File[] {
  const files = pending;
  pending = [];
  return files;
}

export function blobToFile(blob: Blob, name: string): File {
  return new File([blob], name, { type: blob.type, lastModified: Date.now() });
}

// A request typed somewhere else ("Describe what you need" on a tool page or in the
// Workspace), waiting for "Do it for me" to pick it up.
// `context` says where it was typed ("on the Compress PDF page") to help the planner.
let askText = "";
let askContext = "";
export function setAskText(text: string, context = ""): void {
  askText = text;
  askContext = context;
}
export function takeAskText(): { text: string; context: string } {
  const t = { text: askText, context: askContext };
  askText = "";
  askContext = "";
  return t;
}
