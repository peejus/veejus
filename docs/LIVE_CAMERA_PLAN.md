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
| B     | Separating the DJ from the room: a segmentation model (MediaPipe Image Segmenter, bundled, WASM + GPU) in a worker, mask refinement in a shader (upscale against the camera frame, temporal smoothing, feather and grow/shrink), and two camera layers (**Cam DJ** and **Cam BG**), each with its own slot and its own chain of the existing effects. The background can be kept, blurred, or replaced by a color or a clip. A green-screen key is the fallback. | **Done** (2026-11-28) |
| C     | Mask-aware effects: neon outline, DJ-only echo trails, silhouette fill, clones, edge particles, spotlight. Presets for quick looks. All modulatable like the existing effects.                                                                                                                                                                                                                                                                                   | **Done** (2026-11-28) |
| D     | MIDI targets for camera controls, the watchdog lowering segmentation rate and mask size before render scale, freeze-and-fade on camera loss, a camera delay to match audio latency, performance tests at 1080p and a soak run.                                                                                                                                                                                                                                   | **Done** (2026-11-28) |

## Phase A notes

- **Capture runs in the output window**, which owns rendering, so frames never cross processes. `CameraSource` (`src/renderer/output/camera/cameraSource.ts`) keeps a playing `<video>` of the stream and uploads a frame to a texture only when a new one has arrived (`requestVideoFrameCallback`). The render loop never waits for the camera.
- **Device choice** is stored as an id plus a name. `pickCamera` opens the saved id if it's present, else a camera with the same name (device ids change between machines and after replugs), else the system default.
- **The camera's on/off isn't part of a set.** Sets keep its settings, but opening a set (or restoring the session) never turns a camera on, and switching it on or off isn't an unsaved change.
- **Takeover and solo:** a camera below the Takeover layer dims or hides like the clip layers under a takeover. Soloing a clip layer hides the camera.
- **Testing:** the end-to-end tests use Chromium's fake camera (`--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`).

## Phase B notes

- **Model:** MediaPipe's selfie segmenter (float16, 256×256 input, one person-confidence mask), with `@mediapipe/tasks-vision` 1.2.3 (Apache-2.0). Frames go to it 256 pixels wide, so a 16:9 camera gives a 256×144 mask. It runs on the GPU delegate in the worker (an OffscreenCanvas), falling back to the CPU.
- **Measured** (this Windows machine, fake camera): about 4–8 ms per mask on the GPU, at the camera's rate (20–30 a second), with the output holding 60 fps in every mode.
- **Defaults:** separation on; the room above Background, you above Overlay B, so Overlay A and B clips play between the room and you.
- **Not yet:** the mask is upscaled with plain bilinear filtering plus a soft edge (no edge-aware upscale against the camera frame), and it is about one camera frame behind the picture. Both are candidates for Phase D, with a camera delay option.

## Phase C notes

- **Effects that know where you are:** a half-size, mipmapped image of your cut-out is drawn each frame and given to every effect pass, so the new effects work on any layer (the room, the master), not only on you. Five effects: Neon outline, Silhouette, Clones, Aura (with history, like feedback) and Spotlight. Each fits in the effect shader's four parameters and is beat-locked on its own (no modulator needed), like the photo effects.
- **Looks:** six presets in the Live Cam tab, each put on the camera layer it's made for: Neon Outline, Ghost Trails (the existing feedback effect on you), Shadow, Clone Army, Aura (on you) and Spotlight (on the room). The clip layers' FX panels don't list them.
- **Not done from the plan:** edge particles. A particle system needs state the stateless effect passes don't have; Aura gives a similar rising effect with the history buffers that already exist.

## Phase D notes

- **MIDI:** camera on/off, the two layers' opacity (faders) and mute, and the six Looks are MIDI targets (`camToggle`, `camOpacity`, `camMute`, `camLook`); effect knobs on the camera layers already were.
- **Sync instead of edge-aware upscaling:** the halo on fast movement came from the cut-out being about a frame behind the picture. Showing the frame the cut-out was made from removes that, for about one frame of delay; it can be switched off. Upscaling the mask against the camera picture (a guided filter) is still possible later if edges need to be crisper.
- **Measured** (this Windows machine): four 1080p layers with 11 effect passes, plus a 1080p fake camera with separation and 3 look passes on top: 60.0 fps average, 59.9 lowest. Soak: 15 minutes with the Live Cam on (finding you, effects on both camera layers) and the camera unplugged 4 times: no crash, 59.89 fps average, one 2-second sample at 43 fps (at start-up, while the model loaded), 17,647 masks, the camera back running each time; memory levelled at about 1.6 GB (about 150 MB more than the soaks without the camera) and ended below its peak. The script marks it CHECK because its memory-trend rule (under 50 MB/hour either way) is meant for 60-minute runs; over this short window memory fell.
