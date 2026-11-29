// True in the Android and iPhone app build (npm run build:app), false on the website.
// The app has no buying inside it: plans are bought on the website and the app
// unlocks them after login, so purchase buttons and pricing links are hidden.
export const IS_APP = process.env.NEXT_PUBLIC_APP === "1";

/** Where links in emails (confirm, reset password) should point: the website, also from the app. */
export function linkOrigin(): string {
  if (IS_APP) return (process.env.NEXT_PUBLIC_SITE_URL || "https://readilytools.com").replace(/\/$/, "");
  return window.location.origin;
}
