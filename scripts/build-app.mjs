// Builds the web part of the Android and iPhone app into app-web/, then copies it
// into the native projects (npx cap sync). The website build (npm run build) is
// separate and unchanged.
//
//   npm run build:app            build + sync both platforms
//   npm run build:app -- --no-sync   build only
import { execSync } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";

const run = (cmd, env = {}) => execSync(cmd, { stdio: "inherit", env: { ...process.env, ...env } });

run("node scripts/check-server-tools.mjs && node scripts/copy-vendor.mjs");
run("npx next build", { NEXT_PUBLIC_APP: "1" });

rmSync("app-web", { recursive: true, force: true });
cpSync("out", "app-web", { recursive: true });
// Website-only files the app doesn't need.
for (const p of ["og", "og.png", "sw.js", "sitemap.xml", "robots.txt", "manifest.webmanifest", "admin"]) {
  rmSync(`app-web/${p}`, { recursive: true, force: true });
}
// "out" now holds the app build; remove it so it can't be deployed as the website by mistake.
rmSync("out", { recursive: true, force: true });

if (!process.argv.includes("--no-sync") && existsSync("android")) run("npx cap sync");
console.log("App web build ready in app-web/");
