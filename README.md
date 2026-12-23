# NEXUS — truck box system

Custom home screen and AI assistant for Nathan's truck box (Android 10).

## Install on the box
Open this link in the box's web browser and install the file:

**https://github.com/nathanzehner34-lang/nexus-box/releases/latest/download/nexus.apk**

## What it does
- Startup sequence: green system check read out loud, then "Hello, Nathan. Biometrics complete. How may I assist you?"
- Flowing light-ribbon background
- Buttons: YouTube (SmartTube), Stremio, Spotify, Maps, Cinema, Party Mode, Liquid Dreams X, Visuals, Environments, Phones, Clock, Live Lyrics, Trivia Night, Night Drive, All Apps, Settings
- Spotify carries on from the last song by itself when Nexus starts (Settings can turn this off)
- Tap the green orb to talk to Nexus (Google Gemini, free tier; key goes in Settings on the box, never in this repo)

A new `nexus.apk` is built and published by running the `Build Nexus` workflow (GitHub Actions).

## Going back to an older version
Run the `Build Nexus` workflow with `source_ref` set to an older tag or commit. The older code is rebuilt with a new build number, so the box installs it over the top from Settings and keeps its settings. See `LIQUID-DREAMS-X.md`.
