// Draws the app icon and splash screens into app-assets/ (then: npm run app:assets).
import sharp from "sharp";
const out = "app-assets/";
// The page mark in white on cobalt, with the fold and check in Readily blues.
const mark = (scale, cx, cy) => {
  const s = scale / 32;
  const tx = cx - 15 * s, ty = cy - 16 * s;
  return `<g transform="translate(${tx} ${ty}) scale(${s})">
    <path d="M7 3h13l7 7v15a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4z" fill="#ffffff"/>
    <path d="M20 3v4a3 3 0 0 0 3 3h4z" fill="#b9c9ff"/>
    <path d="M9.5 17.5l4 4 8.5-9" fill="none" stroke="#2f5bff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  </g>`;
};
const bg = (w, h) => `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3d68ff"/><stop offset="1" stop-color="#1f45e0"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/>`;
const svg = (w, h, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);

await sharp(svg(1024, 1024, bg(1024, 1024) + mark(740, 512, 512))).png().toFile(out + "icon-only.png");
await sharp(svg(1024, 1024, mark(540, 512, 512))).png().toFile(out + "icon-foreground.png");
await sharp(svg(1024, 1024, bg(1024, 1024))).png().toFile(out + "icon-background.png");
const splash = (dark) => svg(2732, 2732, `<rect width="2732" height="2732" fill="${dark ? "#0f1b3d" : "#ffffff"}"/>` +
  `<g transform="translate(1366 1366)"><rect x="-210" y="-210" width="420" height="420" rx="96" fill="#2f5bff"/></g>` + mark(300, 1366, 1366));
await sharp(splash(false)).png().toFile(out + "splash.png");
await sharp(splash(true)).png().toFile(out + "splash-dark.png");
console.log("ok");
