# Veejus

A desktop VJ app for firing short, silly video clips and GIFs in sync with the music's beats and drops.

The build follows the phased plan in [VEEJUS_AGENT_PROMPT.md](VEEJUS_AGENT_PROMPT.md). Progress and per-phase test scripts are in [docs/PROGRESS.md](docs/PROGRESS.md); the module map is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Current status:** Phase 5 (layers, compositing, placement and keying).

## Requirements

- Node.js 20.19+ or 22.12+ (developed on Node 24; `nvm use` picks 22 from `.nvmrc`)
- Windows 10/11, or macOS 13 (Ventura) or later on Apple silicon or Intel
- ffmpeg, only for regenerating test fixtures (`winget install Gyan.FFmpeg`, or `brew install ffmpeg` on a Mac)

## Setup

```bash
npm install
```

If Electron's binary did not download during install, run `node node_modules/electron/install.js`.

## Starting the app

Double-click **`Start-Veejus.bat`** in the project folder:

- It installs dependencies on first run.
- It builds the latest code (a few seconds), then opens Veejus without leaving a console window open.
- `Start-Veejus.bat dev` starts development mode with hot reload instead.

To start it from the desktop or taskbar, right-click `Start-Veejus.bat` → **Show more options** → **Create shortcut**, then move the shortcut there.

On a Mac, double-click **`Start-Veejus.command`** instead (same behaviour; `./Start-Veejus.command dev` for hot reload). The first time, macOS may refuse to open it: right-click it → **Open**.

## Commands

| Command                     | What it does                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| `npm run dev`               | Start the app with hot reload (control window + output window)                                   |
| `npm run build`             | Production build into `out/`                                                                     |
| `npm run preview`           | Run the production build                                                                         |
| `npm test`                  | Unit tests (Vitest), then build + end-to-end tests (Playwright)                                  |
| `npm run test:unit`         | Unit tests only                                                                                  |
| `npm run test:e2e`          | Build, then end-to-end tests that launch the real app                                            |
| `npm run typecheck`         | TypeScript checks for main/preload and renderer code                                             |
| `npm run lint`              | ESLint                                                                                           |
| `npm run format`            | Prettier                                                                                         |
| `npm run fixtures`          | Regenerate the small committed test media in `fixtures/media`                                    |
| `npm run fixtures:stress`   | Generate 50 clips in `fixtures/stress` for the stress test                                       |
| `npm run fixtures:perf`     | Generate 1080p clips in `fixtures/perf` for the 4-layer performance test                         |
| `npm run fixtures:audio`    | Write synthetic drum patterns + ground truth to `fixtures/audio`                                 |
| `npm run analyze -- <file>` | Run onset detection and beat tracking over an audio file (WAV, or MP3/FLAC/... via ffmpeg)       |
| `npm run build:link`        | Build the optional Ableton Link module into `native/` (needs Visual Studio C++ Build Tools)      |
| `npm run build:photodrop`   | On a Mac: build the optional helper that imports videos and edited photos dragged in from Photos |
| `npm run dist`              | Build the Windows installer into `dist/` (unsigned; see Installing below)                        |
| `npm run dist:mac`          | On a Mac: build a `.dmg` and `.zip` for that Mac into `dist/`                                    |
| `npm run dist:mac-zip`      | On any OS: build macOS zips for Apple silicon and Intel into `dist/` (see Installing (macOS))    |
| `npm run soak`              | The 60-minute soak test (memory, frame rate, crashes); `-- --minutes 5` for a short run          |

The stress test is skipped until `npm run fixtures:stress` has been run once.

## Using it

- **Quick start (auto-play):** the fastest way to get visuals on the beat.
  - **Empty library:** a **Start a show in one click** card offers **Choose images, GIFs & videos…** and **Choose a folder…** (or drop files on it). Once they're in, auto-play starts and the output window opens.
  - **▶ Auto-play** in the top bar (or **P**) turns it on and off. It steps through your clips on the beat, one after another, with no pads needed. A small number on the button counts the beats to the next change.
  - **▾** next to it opens the settings: what it plays (everything, images & GIFs, videos, favorites or a collection), how often it changes (**Auto**, or every beat up to every 4 bars), in order or shuffled, how the picture fills the screen, and which layer it uses. Changes of a bar or longer land on bar lines.
  - **Auto** holds stills for a bar. A GIF or short video plays through once, stretched slightly (never more than about 1.4×) so the change lands on the beat (1, 2, 4, 8 or 16 beats). A clip shorter than a beat loops within it. A longer video plays at normal speed for **Long videos** (1–8 bars, 2 by default).
  - **Videos start at:** where a video longer than its turn starts each time: **a random spot** (the default), **where it left off**, or **the beginning**. The next video is cued at its spot while the current one plays, so the change still lands on the beat.
  - **Beat effect:** the settings can also move the picture with the beat: **Pulse**, **Fold**, **Bounce**, **Pixel spin**, **Wave**, **Slice**, **Twirl**, **Mystify lines**, or **Mix** (a different one for each clip). **Effect on** picks what gets it: still photos (the default), photos and videos, or everything (GIFs too).
  - **Pads still work on top:** a pad fired on the same layer takes over until it ends, then auto-play carries on. **Esc** (stop everything) switches auto-play off too.
  - **Tempo:** auto-play follows the clock: tap **Space** on the beat, type a BPM, or turn on audio so it follows the music.
- **Sets:** the set name in the top bar opens **New / Open… / Save / Save as… / Recent sets** (Ctrl+O, Ctrl+S, Ctrl+Shift+S). A dot means unsaved changes.
  - **What a set holds:** everything: the library (with collections and favorites), pads, mix, effects, clock settings, MIDI mappings, audio input, background and output options.
  - **Moving media:** clips are found next to the set file first, so you can move a folder holding the set and its clips. If clips are missing, Veejus offers to search a folder for them by name.
  - **Autosave:** Veejus keeps your work as you go and brings it back when you start it again, or after a crash.
- **First run:** a **Get ready** strip at the top lists three steps: add clips, choose the audio input, choose the output screen. It disappears when all three are done, or when you press **Hide**.
- **Colors mean the same thing everywhere:**
  - green: playing
  - amber: queued or armed (and the drop countdown)
  - magenta: the beat and whatever you selected
  - red: destructive actions and errors
  - the four layer colors: blue, orange, cyan, purple
- **Screen layout:**
  - **Top bar:** **Output** and **Audio** status pills (click one to set it up), a **Fullscreen** toggle, output fps, and **⚙ Setup**.
  - **Left column:** the **library**, right beside the pads so clips drag straight across. Drag its right edge to resize it (double-click to reset), or fold it to a slim strip with **◂**.
  - **Middle:** the pads, the **mixer** (one strip per layer plus Master) and the **Looks**.
  - **Right column:** the output preview, the tempo panel, and a **context panel** that shows whatever you selected: a pad, a layer's effects, or a library clip.
  - **⚙ Setup** (a drawer) holds everything you set before the show: **Audio**, **Output** (display, fullscreen, background color), **Clock** and **Diagnostics** (stats and the output's debug overlay).

- **Pads:**
  - **Load:** drag library clips onto the 4×8 pad grid (4 banks), or click **Auto-fill**.
  - **Fire:** keys `1–8`, `Q–I`, `A–K`, `Z–,` fire pads on the next beat, bar or phrase (global **Quantize**, with a per-pad override).
  - **Read a pad at a glance:** the corner icon is its mode (▶ one-shot, ⏱N for N beats, ✋ while held, ⟳ toggle loop, ↻ retrigger, ⚄ random clip). The colored left edge is the layer it plays on, in the same color as that layer's mixer strip. Hover for the details in words.
  - **Edit:** right-click a pad (or hover it and press ✎) to edit it in the context panel. The basics are up front: clip (or a random clip from a folder), play mode, layer, position. **More settings** holds quantize, fades, tempo sync, start spot, beat loop, offsets, rotation, entrance and keying, and its title lists any you've changed.
  - **Videos on pads:** **Start at** a random spot picks a new place in the clip each time the pad fires (and on each retrigger), leaving room for what plays before the next jump. **Beat loop** (¼ beat to 2 bars) plays that many beats at normal speed and jumps back to where it started, for stutters and held loops; it works with For N beats, While held and Toggle loop. A tempo-synced clip always starts at the top.
  - **Drop:** **Shift+key** (or Shift+click) arms a pad. The **DROP in N bars** banner counts down, and its **Lands** menu picks when: next phrase, or in 1–8 bars. Changing it retargets the armed drop.
  - **Banks and stop:** **F1–F4** switch banks; **Esc** stops everything.
  - **All shortcuts:** press **?** (or the **?** button in the top bar) for the keyboard sheet. While it's open, Esc closes the sheet instead of stopping the show.
- **Layers (the mixer):**
  - **The four layers:** Background, Overlay A, Overlay B and Takeover. Each has opacity, a blend mode (normal, add, screen, multiply, difference), mute (M), solo (S) and stop (■).
  - **Where pads play:** a pad picks its layer itself (**Auto**: loops to Background, quick hits to the overlays, drops to Takeover), or you can choose one in the pad editor.
  - **Placement and keying:** the pad editor also sets placement (full screen, center, corners, lower third, left or right half, random spot; size, offset, rotation; pop or slide entrances in beats) and keying (green screen, blue screen, custom color, or luma).
  - **Under a takeover:** the lower layers keep playing, dim, pause or hide.
  - **Master:** brightness and **Blackout** (`` ` `` key). The **Output preview** at the top right mirrors what the audience sees.
- **Effects & modulation:** the **Looks** section sits under the mixer in the Show tab, with a tab for each layer and **Master** (a green dot means that layer has effects on). **FX** on a mixer strip jumps to its looks, and **Hide** folds the section away. Click a look to turn it on; its settings appear underneath. The Live Cam layers' effects open on the right, in the Live Cam tab.
  - **Looks:** one click turns on **Kick Bump**, **Snare Strobe**, **Bar Shake** or **Drop Flash**, or one of the photo presets: **Photo Pulse**, **Photo Fold**, **Photo Bounce**, **Pixel Spin**, **Photo Wave**, **Photo Slice**, **Photo Twirl**, **Mystify** or **Snowfall**.
  - **Beat-locked photo effects:** **Pulse** (swells and glows on the beat), **Fold** (one half hinges over onto the other, shut on the beat; side or up, 1–8 panels), **Bounce** (lifts between beats, lands and squashes on them) **Pixel spin** (a wave of spinning tiles that bounces back and forth across the picture), **Wave** (a ripple rolls out from the middle on the beat), **Slice** (strips slide apart on the beat, swapping sides each time) and **Twirl** (the middle twists on the beat, alternating direction, and unwinds). Each has its own beat count (Beats per pulse / fold / bounce / sweep), so it follows whatever clock is running without a modulator, and longer cycles line up with bar 1. They work on any clip, but are made for still photos.
  - **Mystify lines:** two bouncing four-cornered shapes with fading trails, drawn in shifting colors over the picture, in the style of the classic Mystify screensaver. They jump forward on each beat (**Beat punch**; 0 glides evenly) and flash brighter on it. Set Brightness, Trails (1–8) and Speed. Put it on **Master** to draw over everything, even an empty screen.
  - **Snow:** snow falls over the picture, and a gust on the beat blows it one way, then the other. **Intensity** goes from a few light flakes to a blizzard, **Wind** sets how far the gusts carry it (0 falls straight down), **Beats per gust** how often they come, and **Fall speed** how fast it drops. Put it on **Master** to snow over everything.
  - **Effects:** **+ Add effect** shows a card for each: strobe/flash, RGB split, kaleidoscope, mirror, pixelate, zoom bump, shake, invert, hue rotate, feedback trails, pulse, fold, bounce, pixel spin, wave, slice, twirl, Mystify lines, snow. They apply in order (↑/↓ to reorder).
  - **Make anything move with the music:** press **~** next to any effect setting, or under **Layer motion and opacity** for opacity, scale, rotation and position. A modulator opens right there. Its source is one of:
    - a beat-synced **LFO** (sine, triangle, saw, square, random step; 1/16 note to 8 bars)
    - a **beat envelope** (every beat, beats 2 & 4, bar, phrase, detected kick or snare/hat)
    - an **audio band** level

    Each modulator has an amount, a range it adds and invert. A pink **ghost** marker on the slider (and on the mixer fader for opacity) shows where the modulation is taking the value right now. **All modulators** lists them all.

  - **Sliders:** double-click resets to the default, **Shift-drag** fine-tunes at a tenth of the speed, and clicking the number lets you type a value. This also works on the mixer faders.
- **Library:** drop clips or folders onto the library, or use **Add files…** / **Add folder…**. Supported: MP4, WebM (including alpha), MOV (H.264), GIF, animated WebP, APNG, PNG, JPEG. **Collections and favorites:** select a clip to star it or add it to collections ("Air Horns", "Drops"…); filter the library by them, and point a pad at **Random from collection** or **Random from ★ favorites**. **Search** by name or folder, and filter by type: Video, GIF / animated, Stills or Broken. **Remove N broken** clears unplayable clips in one go, with Undo. Each tile shows its name on the thumbnail, and **▣ N** shows how many pads use it; removing a clip that pads use asks first. Hover a clip for a live preview. A click only **selects** it, so browsing never changes the show. To show it on the Background layer right away (unquantized), use the **▶ Play** button on the selected clip, or double-click it. **Clear library…** asks first and offers **Undo** for 10 seconds. The dot on each pad shows whether the output has the clip loaded (green ready, amber loading, grey not loaded yet, red error).
- **Trim:** selecting a video shows a strip of its frames with two handles. Drag them (or focus one and use the arrow keys: 0.1 s, Shift 1 s) to choose the part that plays; the preview above loops it. Pads, auto-play, tempo sync and library plays all use only that part, and the trim is saved with the set. **Reset** plays the whole clip again.
- **Library plays:** selecting a library clip shows it in the context panel with **▶ Play on Background**, **Stop**, and how library plays look: loop or one-shot, speed (0.25×–4×), and fit (contain, cover, stretch, original size). Changes apply live. **Stop** clears the layer.
- **Tempo:** the BPM is detected from the audio and the beat lights follow the kicks. **Space** taps tempo, **Enter** marks "now is beat 1", **← / →** nudge the grid 10 ms. You can also type a BPM, use ×2 / ÷2, or lock the tempo. **⚙ Setup → Clock** has phase correction, a latency offset (raise it if the visuals land after the kick you hear), phrase length and tempo range. If no audio input is selected, the tempo panel says so and opens **⚙ Setup → Audio**. The output's debug overlay (off by default, because the audience sees it; turn it on under **⚙ Setup → Diagnostics**) shows a 4-light metronome.
- **MIDI controllers:**
  - **MIDI learn:** press **MIDI learn** in the top bar. Every control you can map gets outlined. Click one, then press or move a control on your controller. Repeat for as many as you like, then press **Done**.
  - **What you can map:**
    - pads (with velocity: hit harder for a more opaque clip)
    - banks, quantize, tap, beat 1, nudge, stop all, blackout
    - layer faders and master brightness
    - any effect slider
    - in ⚙ Setup → MIDI: hold-to-arm, fire drop now, next/previous bank
  - **Faders and knobs:** each CC can be absolute or relative (endless encoders).
  - **Templates:** ⚙ Setup → MIDI → **Controller template** maps an **Akai APC mini (mk1)** in one click: grid, faders, buttons, and pad LEDs (yellow ready, green playing, blinking red armed).
  - **Saved:** mappings come back the next time you start.
- **Tempo source** (⚙ Setup → Clock): **Audio detection**, **Tap / manual**, **MIDI clock** (from a DJ mixer, drum machine or DAW; press play on the source to line up bars) or **Ableton Link**.
  - Link shares tempo and bars with Ableton Live, Traktor, Rekordbox, Serato and other Link apps on the network.
  - Link needs the optional module: run `npm run build:link` once. Windows may ask to allow Veejus on the network the first time.
- **Audio input** (⚙ Setup → Audio, or click the Audio pill): pick your mixer or audio-interface input, **System audio** (whatever this PC is playing), or the silent built-in **Test beat**. Watch the level meter, band bars and spectrum, and the **Kick** and **Snare / hat** lamps. Set **Input gain** so the level sits mostly green without lighting CLIP. **Analysis settings** has sensitivities, envelope times, crossovers and band gains. Veejus never plays audio itself.
- **Live Cam** (the **Live Cam** tab next to **Show** in the top bar): point a camera at yourself and mix it into the show.
  - **Camera:** turn it on, pick the camera (any webcam, capture card, or phone or OBS virtual camera), the resolution, the fit, and **Mirror**. The status line shows the camera, its size and frame rate, or what's wrong. The first time, Windows or macOS asks to allow camera access.
  - **You and the room:** Veejus splits the picture into two layers, **you** and **the room** behind you.
    - **Find me automatically** (the default) finds you in each frame with a person-segmentation model that runs on this computer; nothing is sent anywhere. **Threshold**, **Soft edge**, **Grow / shrink** and **Steadiness** shape the cut-out. The status line shows how often it finds you and whether it runs on the GPU or CPU.
    - **Green / blue screen** keys out a green, blue or custom-color backdrop instead (similarity, smoothness, spill).
    - **Off** makes the whole picture the room.
  - **The two layers:** each has opacity, blend, mute (**M**), **FX** (the same effects and modulators as the clip layers, on that layer only) and **Position in the mix** (under everything, above Background, above Overlay A or B, or on top). By default the room sits above Background and you above Overlay B, so Overlay A and B clips play between the room and you.
  - **More cameras** (up to five in all): **+ Add a camera…** adds views of the crowd or the booth. Every camera keeps running, so cuts are instant. Click a camera's picture to cut to it on the next beat, or press **Next**.
    - **Switch on the beat** changes cameras by itself: every beat, 2 beats, bar, or 2, 4 or 8 bars, **In order** or **Shuffle**. Untick **On beat** to leave a camera out. Cameras without a picture are skipped, and if the one showing fails, it moves on at once.
    - The layers, effects, looks, resolution, fit and delay are shared: they apply to whichever camera is showing. Each added camera has its own **Mirror** and its own split; **Whole picture** (the default for added cameras) shows as **The room**, so put effects for the crowd there.
    - Several USB cameras need bandwidth: plug them into separate ports rather than one hub, and lower the resolution if one won't start. Added cameras run at up to 30 fps.
  - **Looks:** one click puts a look on the right camera layer: **Neon Outline**, **Ghost Trails**, **Shadow**, **Clone Army**, **Aura** (on you) and **Spotlight** (on the room). They stack, follow the beat on their own, and can be tweaked under **FX**.
  - **Live Cam effects** (in **+ Add effect** on any layer, marked _Live Cam_): **Neon outline** (a glow around you, pulsing every N beats), **Silhouette** (fill you with black, a color or white; it can step colors on the beat), **Clones** (copies to each side that swing out on the beat), **Aura** (a glow and trails rising off you) and **Spotlight** (darken everything except around you). They follow where you are, so they work on the room or even the master; without the camera finding you they do nothing.
  - **Room fill:** the room as it is (with a hole where you are, so muting yourself shows what's underneath), **Blurred**, **A solid color**, or **Nothing**, so you stand in front of your Background clips.
  - **Staying in sync:** **Line up the cut-out with the picture** (on by default) shows the exact frame you were found in, so the edge never trails you; it costs about one camera frame of delay. **Camera delay** (0–500 ms) holds the camera back to line your moves up with the music on the output.
  - **If the camera drops out** (unplugged, or no picture), its last frame stays for a moment and fades out, the status says so, and Veejus tries again every few seconds; plugging it back in brings it straight back.
  - **MIDI learn** covers cutting to each camera, **Next** and switching on the beat, the camera switch, the two layers' opacity and mute, and the Looks buttons (and every effect knob on the camera layers).
  - When the output starts dropping frames, Veejus finds you less often (15, then 10 times a second) before it lowers the picture quality.
  - Pads, auto-play and shortcuts keep working while the tab is open. Sets save the camera settings, but opening a set never turns the camera on.
- **Output window** (⚙ Setup → Output, or click the Output pill): what the audience sees. Pick the display and go fullscreen there. **Picture** sets the shape: **Fill the screen**; **Auto (match each photo)**, which detects the shape of each photo, GIF and video and shows it whole, as large as the screen allows, whatever its own fit setting; or 16:9, 4:3, 1:1 or 9:16 (for vertical screens) with black bars. It also sets the render resolution (native, 1080p, 720p). For streaming, capture the output window in OBS (see `docs/STREAMING_PLAN.md`). Closing it only hides it ("Show output" brings it back). In the output window, **Esc** exits fullscreen and **F11** toggles it.

### Video decoding

Veejus decodes video in software by default, because starting hardware decoders stalls the output for a frame or more each time a clip preloads. H.264, VP8/VP9 and AV1 play this way.

**HEVC (H.265)** videos, such as iPhone footage and many camera and editor exports, need hardware decoding. They show _HEVC (H.265) video needs hardware decoding_. Turn on **⚙ Setup → Diagnostics → Hardware video decoding** and restart Veejus (the **Restart now** button reopens your set), or convert the file to H.264:

```bash
ffmpeg -i in.mp4 -c:v libx264 -crf 18 -c:a copy out.mp4
```

The environment variable `VEEJUS_HW_VIDEO_DECODE=1` (or `0`) overrides the setting for one run. **ProRes** can't be played at all; convert it to H.264.

## Installing (macOS)

There are two ways to get a Mac app:

- **Built on Windows (no Mac needed):** `npm run dist:mac-zip` writes `dist/Veejus-<version>-mac-arm64.zip` (Apple silicon: M1 and later) and `dist/Veejus-<version>-mac-x64.zip` (Intel Macs). Not sure which Mac you have? Apple menu → About This Mac: "Chip: Apple M…" means arm64. This build has no Ableton Link module.
- **Built on a Mac:** `npm run dist:mac` writes a `.dmg` and a `.zip` for that Mac's CPU into `dist/`. Run `npm run build:link` and `npm run build:photodrop` first (both need `xcode-select --install`) to include Ableton Link and Photos video drops.

Either way the app isn't signed with an Apple Developer ID, so macOS blocks it at first. For the zip built on Windows, unzip it on the Mac (double-click), drag **Veejus** to Applications, then run this once in Terminal to clear the download quarantine and sign it for this Mac:

```bash
xattr -cr /Applications/Veejus.app && codesign --force --deep --sign - /Applications/Veejus.app
```

For the `.dmg` built on a Mac, drag Veejus to Applications and right-click it → **Open** the first time (or run the `xattr -cr` part above).

- **Permissions:** the first time you pick an audio input, macOS asks to let Veejus use the microphone; Ableton Link may ask for local network access. Change these later in System Settings → Privacy & Security.
- **System audio:** macOS has no built-in way for apps to capture what the Mac is playing, so the **System audio** source is Windows-only. Install a virtual audio device such as [BlackHole](https://existential.audio/blackhole/), send your music to it (Audio MIDI Setup → multi-output device), and pick BlackHole as the audio input.
- **Keys:** ⌘ replaces Ctrl (⌘S, ⌘O, ⌘⇧S). In the output window **⌃⌘F** toggles fullscreen (F11 shows the desktop on a Mac). On a laptop keyboard the bank keys are **fn + F1–F4**.
- **Videos and edited photos from the Photos app:** drag a video from Photos onto the library and Veejus asks Photos for the video itself (downloading it from iCloud if needed) and keeps a copy in `~/Movies/Veejus/From Photos`. An edited (for example cropped) photo comes in the same way, as a JPEG with your edits, kept in `~/Pictures/Veejus/From Photos`; dropping it again after another edit brings in the new version. Without the Photos drop helper (`npm run build:photodrop`; not in the zips built on Windows), Photos only hands over a preview frame for a video and a HEIC file Veejus can't read for an edited photo: drag the item to the Desktop first and drop that file instead.
- **Where your data lives:** the autosave and recent-sets list are in `~/Library/Application Support/Veejus`.

## Installing (Windows)

`npm run dist` builds `dist/Veejus Setup <version>.exe`:

- **Install:** a per-user installer. It doesn't need admin rights, you can choose the folder, and it adds Start menu and desktop shortcuts. Uninstall it from Windows Settings → Apps.
- **Unsigned:** the installer isn't code-signed yet, so Windows SmartScreen shows "Windows protected your PC" the first time. Choose **More info → Run anyway**. Signing needs a code-signing certificate; electron-builder picks it up from `CSC_LINK` / `CSC_KEY_PASSWORD` when one is available.
- **Ableton Link:** included in the installer only if you ran `npm run build:link` before `npm run dist`.
- **Where your data lives:** sets go wherever you save them; the autosave and the recent-sets list are in `%APPDATA%\Veejus`.
