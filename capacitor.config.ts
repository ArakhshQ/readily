import type { CapacitorConfig } from "@capacitor/cli";

// The Readily app for Android and iPhone. The web part is the same Next.js site,
// built in app mode (npm run build:app) into app-web/.
const config: CapacitorConfig = {
  appId: "com.readilytools.app",
  appName: "Readily",
  webDir: "app-web",
  backgroundColor: "#ffffff",
  android: {
    // Long AI jobs and big video files: keep the WebView's debugging off in release builds.
    webContentsDebuggingEnabled: false,
  },
  ios: {
    contentInset: "never",
    scrollEnabled: true,
  },
  plugins: {
    SplashScreen: { launchAutoHide: false, backgroundColor: "#ffffff", showSpinner: false },
    SystemBars: { insetsHandling: "css" },
  },
};

export default config;
