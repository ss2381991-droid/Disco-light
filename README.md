# PulseTorch

Disco light, blinking rear torch and pure-screen TV cast for **Android**, **iPhone** and **Web / PWA**, from one codebase (Capacitor 8 + Vite, no CSS frameworks or CDNs).

> **Photosensitivity warning:** flashing lights can trigger seizures in people with photosensitive epilepsy. The app always starts **OFF**.

## Features

- Rear torch: native LED with brightness (iOS, Android 13+), or browser camera torch on the web
- Front-screen light, fullscreen light, and OLED Blackout mode (torch keeps blinking)
- Six modes: Disco Party, Strobe, Rainbow Wave, Club Siren, SOS Morse, Music Sync
- 0.5–12 Hz, four presets and Tap Tempo
- Keep-awake so the phone does not lock mid-session
- TV output: clean TV Stage, pop-out receiver window, and direct wireless cast where supported

## Requirements

| Target | Needs |
|---|---|
| Browser dev | Node.js 20+ |
| Any native build | **Node.js 22+** (required by the Capacitor 8 CLI) |
| Android | Android Studio Otter (2025.2.1) or newer, JDK 21, SDK 36 |
| iOS | A Mac with Xcode 26 or newer, iOS 15+ device |

## Browser development

```bash
npm install
npm run dev       # http://localhost:5173
npm run build     # output in dist/
npm run preview
```

Camera torch and microphone need a secure page: `localhost` or `https`. Opening the dev server from a phone over plain `http://192.168.x.x` will not get those permissions.

## Android Studio

```bash
npm install
npm run setup:android   # build, add android/, set permissions, sync
npm run android         # rebuild, sync and open Android Studio
```

Run on a real phone: emulators have no flashlight.

## Xcode (iOS)

```bash
npm install
npm run setup:ios       # build, add ios/, set usage descriptions, sync
npm run ios             # rebuild, sync and open Xcode
```

In Xcode, choose your Team under *Signing & Capabilities*, then run on a real iPhone.

`npm run setup:native` does both platforms; `npm run cap:sync` rebuilds and syncs.

The `android/` and `ios/` folders are generated and not committed initially. You may commit them once you customise them (icons, splash screen, signing).

## Download the APK from GitHub Actions

1. Open the repository's **Actions** tab and pick the latest **CI** run (or start one with **Run workflow**).
2. When it is green, scroll to **Artifacts**.
3. Download `pulsetorch-debug-apk`, unzip it and install the APK on your phone (allow installs from unknown sources).

This is a debug build for testing, not a Play Store release.

## Casting to a TV

| Method | Where it works |
|---|---|
| **Clean TV Stage** + phone screen mirroring | The reliable option on both Android and iPhone |
| **Pop-Out TV Window** | Web version on a computer with an HDMI or second screen |
| **Direct Wireless Cast** | Best effort: depends on the browser or WebView and the TV. Live canvas streams often cannot be sent over AirPlay or Remote Playback |

Turn on **Do Not Disturb** before mirroring so notifications never appear on the TV. A phone is taller or wider than 16:9, so the TV may show black bars while mirroring.

Exit TV Stage with a **triple-tap**, **Esc** or Android **Back**. Exit Blackout with a **double-tap**, **Unlock Screen**, **Esc** or **Back**.

## Project layout

```
index.html                    app shell, overlays, Cast Studio, ?tv=1 root
src/main.js                   bootstrap, state, UI wiring, receiver router
src/native/bridge.js          HardwareBridge (Capacitor plugins + Web APIs)
src/engine/lightEngine.js     worker timer, patterns, beat detector
src/engine/tvCastEngine.js    16:9 renderer, casting, BroadcastChannel
src/styles/app.css            all styles
scripts/configure-native.mjs  idempotent permission patcher
.github/workflows/ci.yml      web build + debug APK
```

## Notes

- The torch switches off when the app goes to the background and resumes when you return.
- Very high flash rates depend on the phone's LED hardware and may look less crisp on some devices.
- App icons in the native projects are Capacitor defaults until you replace them.

## Licence

MIT
