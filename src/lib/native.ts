// Native features of the Android and iPhone app (Capacitor). Only loaded in the app
// build; every function is safe to call and does nothing useful on the web.
import { Capacitor } from "@capacitor/core";

export const isNative = () => Capacitor.isNativePlatform();
export const platform = () => Capacitor.getPlatform() as "ios" | "android" | "web";

const CHUNK = 3 * 1024 * 1024; // written in pieces so big videos don't run out of memory

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Saves a result: writes it to the app's cache, then opens the share sheet (Save to Files, Photos, Drive, WhatsApp…). */
export async function saveFile(blob: Blob, filename: string): Promise<void> {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import("@capacitor/filesystem"), import("@capacitor/share")]);
  const name = filename.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 120) || "readily-file";
  const path = `out/${Date.now()}/${name}`;
  for (let at = 0; at < blob.size || at === 0; at += CHUNK) {
    const part = new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer());
    const data = toBase64(part);
    if (at === 0) await Filesystem.writeFile({ path, data, directory: Directory.Cache, recursive: true });
    else await Filesystem.appendFile({ path, data, directory: Directory.Cache });
    if (blob.size === 0) break;
  }
  const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache });
  try {
    await Share.share({ title: name, files: [uri], dialogTitle: "Save or share" });
  } catch (e) {
    // Closing the share sheet isn't an error.
    if (!/cancel/i.test(String((e as Error)?.message ?? e))) throw e;
  }
}

/** Opens the phone's document scanner (edges found and straightened). Returns JPG pages, or [] if cancelled. */
export async function scanDocument(): Promise<File[]> {
  const { DocumentScanner, ResponseType } = await import("@capgo/capacitor-document-scanner");
  const res = await DocumentScanner.scanDocument({ responseType: ResponseType.Base64, maxNumDocuments: 24 });
  if ((res as { status?: string }).status === "cancel") return [];
  const stamp = new Date().toISOString().slice(0, 10);
  return (res.scannedImages ?? []).map((b64, i) => {
    const raw = b64.replace(/^data:[^,]+,/, "");
    const bin = atob(raw);
    const bytes = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
    return new File([bytes], `Scan ${stamp} page ${i + 1}.jpg`, { type: "image/jpeg" });
  });
}

async function readUri(uri: string, name?: string, type?: string): Promise<File | null> {
  try {
    const res = await fetch(Capacitor.convertFileSrc(uri));
    if (!res.ok) return null;
    const blob = await res.blob();
    const fallback = decodeURIComponent(uri.split(/[/?#]/).filter(Boolean).pop() || "shared-file");
    return new File([blob], name || fallback, { type: type || blob.type });
  } catch {
    return null;
  }
}

/** Files shared to Readily from another app ("Share → Readily", "Open with", iPhone "Open in Readily"). */
export async function onSharedFiles(cb: (files: File[]) => void): Promise<void> {
  const { App } = await import("@capacitor/app");
  const take = async (url?: string) => {
    if (!url || !/^(file|content):/i.test(url)) return;
    const f = await readUri(url);
    if (f) cb([f]);
  };
  await App.addListener("appUrlOpen", ({ url }) => void take(url));
  // Opened from another app while Readily wasn't running.
  const launch = await App.getLaunchUrl().catch(() => undefined);
  await take(launch?.url);
  const { CapacitorShareTarget } = await import("@capgo/capacitor-share-target");
  await CapacitorShareTarget.addListener("shareReceived", async (event) => {
    const files: File[] = [];
    for (const f of event.files ?? []) {
      const file = await readUri(f.uri, f.name, f.mimeType);
      if (file) files.push(file);
    }
    if (files.length) cb(files);
  });
}

/** Status bar colours and the Android back button. */
export async function setupShell(goBack: () => boolean): Promise<void> {
  const [{ StatusBar, Style }, { App }, { SplashScreen }] = await Promise.all([
    import("@capacitor/status-bar"),
    import("@capacitor/app"),
    import("@capacitor/splash-screen"),
  ]);
  await StatusBar.setStyle({ style: Style.Light }).catch(() => {});
  await App.addListener("backButton", () => {
    if (!goBack()) App.minimizeApp().catch(() => {});
  });
  await SplashScreen.hide().catch(() => {});
}

/** Opens a web page in the in-app browser (Safari view on iPhone, Chrome tab on Android). */
export async function openWeb(url: string): Promise<void> {
  const { Browser } = await import("@capacitor/browser");
  await Browser.open({ url, presentationStyle: "popover" });
}
