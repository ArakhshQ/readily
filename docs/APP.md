# The Readily phone app (Android and iPhone)

The app is the website's code built in **app mode** and wrapped with Capacitor.
Everything stays in this one repo:

| Part | Where |
|---|---|
| App-only screens (home, tab bar) | `src/components/app/` |
| Native features (save/share, scanner, Share → Readily) | `src/lib/native.ts` |
| App switch (`IS_APP`) | `src/lib/app.ts` (true when `NEXT_PUBLIC_APP=1`) |
| Capacitor settings | `capacitor.config.ts` |
| Android project | `android/` |
| iPhone project | `ios/` |
| Icon and splash source | `app-assets/` (drawn by `scripts/make-app-icons.mjs`) |

## What's different in the app

- Opens on "What do you need to do?": Open a file, Scan a document, Do it for me.
- Tabs at the bottom: Home, Tools, Account. No website header, footer or guides.
- **Nothing is sold in the app.** Pricing and checkout are hidden; plans bought on
  the website unlock after logging in. (Apple and Google take 15–30% of in-app sales
  and don't allow outside payment systems inside apps.)
- Downloads open the phone's share sheet (Save to Files, Photos, Drive, WhatsApp…).
- Android: Share → Readily and Open with → Readily. iPhone: "Open in Readily" from
  Files, Mail and other apps.
- Privacy, Terms, About and Impressum open from the website.
- Free tools work offline; everything is inside the app.

## Building

Builds happen on GitHub: **Actions → Build app → Run workflow**. It makes:

- `readily-android-test-apk`: install on an Android phone to test (allow
  "install unknown apps" when asked).
- `readily-android-play-bundle`: the signed file for Google Play (only once the
  signing secrets below are added).
- An iPhone simulator build, to check it compiles.

On a computer with Android Studio or Xcode:

```bash
npm run build:app        # builds app-web/ and copies it into android/ and ios/
npx cap open android     # or: npx cap open ios
```

Change the icon or splash: edit `scripts/make-app-icons.mjs`, then `npm run app:assets`.

## Signing for Google Play (once)

Create an upload key on any computer with Java (keep the file and passwords safe;
losing them means asking Google for a reset):

```bash
keytool -genkeypair -v -keystore readily-upload.jks -alias readily -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 readily-upload.jks > readily-upload.txt   # on a Mac: base64 -i readily-upload.jks -o readily-upload.txt
```

Add these in GitHub → Settings → Secrets and variables → Actions (never paste them in chat):

- `ANDROID_KEYSTORE_BASE64`: the contents of `readily-upload.txt`
- `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`readily`), `ANDROID_KEY_PASSWORD`

## iPhone App Store builds

Need the Apple Developer account (see the store setup guide). Then either build
and upload from Xcode on a Mac, or add App Store Connect API keys to GitHub so the
workflow can sign and upload (to be set up when the account exists).
