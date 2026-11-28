# Live Cam: plan

A camera pointed at the DJ, mixed into the show, with effects that treat the DJ (foreground) and the room (background) separately. The controls live in their own **Live Cam** tab in the control window.

## Decisions (2026-11-28)

- **Where the controls go:** a **Show | Live Cam** tab switch in the control window's top bar. The top bar, output preview, tempo panel and context panel are shared by both tabs. Pads, auto-play, keys and MIDI keep working in either tab.
- **Mixing:** the camera mixes with the clip layers. It doesn't replace the clip show.
- **Platforms:** Windows and macOS from the first phase. The camera usage string is in the Mac app's Info.plist, and macOS camera access is asked for through `systemPreferences.askForMediaAccess('camera')`.

## Phases

| Phase | Work                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Status                |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| A     | Camera capture in the output window (device, resolution, mirror), camera permission on both platforms, the whole camera picture as one layer in the mix (opacity, blend, mute, position in the stack, fit), the Live Cam tab, settings saved in sets.                                                                                                                                                                                                            | **Done** (2026-11-28) |
| B     | Separating the DJ from the room: a segmentation model (MediaPipe Image Segmenter, bundled, WASM + GPU) in a worker, mask refinement in a shader (upscale against the camera frame, temporal smoothing, feather and grow/shrink), and two camera layers (**Cam DJ** and **Cam BG**), each with its own slot and its own chain of the existing effects. The background can be kept, blurred, or replaced by a color or a clip. A green-screen key is the fallback. | Next                  |
| C     | Mask-aware effects: neon outline, DJ-only echo trails, silhouette fill, clones, edge particles, spotlight. Presets for quick looks. All modulatable like the existing effects.                                                                                                                                                                                                                                                                                   |                       |
| D     | MIDI targets for camera controls, the watchdog lowering segmentation rate and mask size before render scale, freeze-and-fade on camera loss, a camera delay to match audio latency, performance tests at 1080p and a soak run.                                                                                                                                                                                                                                   |                       |

## Phase A notes

- **Capture runs in the output window**, which owns rendering, so frames never cross processes. `CameraSource` (`src/renderer/output/camera/cameraSource.ts`) keeps a playing `<video>` of the stream and uploads a frame to a texture only when a new one has arrived (`requestVideoFrameCallback`). The render loop never waits for the camera.
- **Device choice** is stored as an id plus a name. `pickCamera` opens the saved id if it's present, else a camera with the same name (device ids change between machines and after replugs), else the system default.
- **The camera's on/off isn't part of a set.** Sets keep its settings, but opening a set (or restoring the session) never turns a camera on, and switching it on or off isn't an unsaved change.
- **Takeover and solo:** a camera below the Takeover layer dims or hides like the clip layers under a takeover. Soloing a clip layer hides the camera.
- **Testing:** the end-to-end tests use Chromium's fake camera (`--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`).
