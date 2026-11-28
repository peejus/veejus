import type { CSSProperties } from 'react'
import {
  CAMERA_FITS,
  CAMERA_FIT_LABELS,
  CAMERA_RESOLUTIONS,
  CAMERA_RESOLUTION_LABELS,
  CAMERA_SLOTS,
  CAMERA_SLOT_LABELS,
  pickCamera,
  type CameraFit,
  type CameraResolution,
  type CameraSlot,
} from '@shared/camera'
import { BLEND_MODES, type BlendMode } from '@shared/layers'
import { SmartSlider } from './SmartSlider'
import type { CameraLink } from './useCamera'

const pct = (v: number) => `${Math.round(v * 100)}%`
const DEFAULT_DEVICE = ''
/** The camera layer's color in the mix (distinct from the four clip-layer colors). */
export const CAMERA_COLOR = '#ff5ab4'

/** A one-line summary of the camera for the top-bar tab and the status line. */
export function cameraSummary(cam: CameraLink): { state: 'ok' | 'warn' | 'bad'; text: string } {
  const s = cam.status
  switch (s.state) {
    case 'running':
      return {
        state: 'ok',
        text: `${s.label ?? 'Camera'} · ${s.width ?? '?'}×${s.height ?? '?'}${s.fps ? ` · ${s.fps} fps` : ''}`,
      }
    case 'starting':
      return { state: 'warn', text: 'Starting the camera…' }
    case 'error':
      return { state: 'bad', text: s.error ?? 'Camera error' }
    case 'off':
      return { state: 'warn', text: 'Camera off' }
  }
}

/**
 * The Live Cam tab: point a camera at yourself and mix it into the show as a layer. Pads,
 * auto-play and effects keep running while this tab is open.
 */
export function LiveCamView({ cam }: { cam: CameraLink }) {
  const { config, devices } = cam
  const on = config.enabled
  const summary = cameraSummary(cam)
  // Show the camera that will actually open: the chosen one if present, else "default".
  const selected = pickCamera(devices, config) ?? DEFAULT_DEVICE
  const missing = !!config.deviceLabel && selected === DEFAULT_DEVICE && devices.length > 0

  return (
    <div className="livecam" data-testid="livecam-view">
      <section className="panel livecam-camera" aria-label="Camera">
        <div className="livecam-header">
          <h2>Camera</h2>
          <button
            className={`livecam-power${on ? ' on' : ''}`}
            aria-pressed={on}
            data-testid="camera-toggle"
            onClick={() => cam.set({ enabled: !on })}
          >
            {on ? '● Camera on' : 'Turn camera on'}
          </button>
        </div>
        <p
          className={`livecam-status ${summary.state}`}
          role="status"
          data-testid="camera-status"
          data-state={cam.status.state}
        >
          {summary.text}
        </p>
        <div className="livecam-grid">
          <label>
            Camera
            <span className="livecam-row">
              <select
                aria-label="Camera device"
                value={selected}
                onChange={(e) =>
                  cam.chooseDevice(devices.find((d) => d.deviceId === e.target.value) ?? null)
                }
              >
                <option value={DEFAULT_DEVICE}>System default camera</option>
                {devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </select>
              <button
                className="subtle"
                title="Look for cameras again"
                aria-label="Refresh cameras"
                onClick={cam.refreshDevices}
              >
                ↻
              </button>
            </span>
            {missing && (
              <span className="hint">
                “{config.deviceLabel}” isn’t connected; using the default camera.
              </span>
            )}
          </label>
          <label>
            Resolution
            <select
              aria-label="Camera resolution"
              value={config.resolution}
              onChange={(e) => cam.set({ resolution: e.target.value as CameraResolution })}
            >
              {CAMERA_RESOLUTIONS.map((r) => (
                <option key={r} value={r}>
                  {CAMERA_RESOLUTION_LABELS[r]}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              aria-label="Mirror the camera"
              checked={config.mirror}
              onChange={(e) => cam.set({ mirror: e.target.checked })}
            />
            Mirror (flip left–right)
          </label>
        </div>
        <p className="hint">
          Any camera your computer sees works: a webcam, a capture card, or a phone or OBS virtual
          camera. The camera only runs while it’s on here, and opening a set never turns it on.
        </p>
      </section>

      <section
        className={`panel livecam-layer${config.layer.muted ? ' muted' : ''}`}
        aria-label="Camera layer"
        data-testid="camera-layer"
        style={{ '--layer-color': CAMERA_COLOR } as CSSProperties}
      >
        <div className="livecam-header">
          <h2>Camera in the mix</h2>
          <button
            className={`ms${config.layer.muted ? ' on' : ''}`}
            aria-label="Mute camera layer"
            aria-pressed={config.layer.muted}
            title="Mute"
            onClick={() => cam.setLayer({ muted: !config.layer.muted })}
          >
            M
          </button>
        </div>
        <div className="livecam-grid">
          <label>
            Opacity
            <SmartSlider
              aria="Camera opacity"
              min={0}
              max={1}
              step={0.01}
              value={config.layer.opacity}
              defaultValue={1}
              format={pct}
              onChange={(v) => cam.setLayer({ opacity: v })}
            />
          </label>
          <label>
            Blend
            <select
              aria-label="Camera blend"
              value={config.layer.blend}
              onChange={(e) => cam.setLayer({ blend: e.target.value as BlendMode })}
            >
              {BLEND_MODES.map((b) => (
                <option key={b} value={b}>
                  {b[0]!.toUpperCase() + b.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Position in the mix
            <select
              aria-label="Camera position in the mix"
              value={config.slot}
              onChange={(e) => cam.set({ slot: e.target.value as CameraSlot })}
            >
              {CAMERA_SLOTS.map((s) => (
                <option key={s} value={s}>
                  {CAMERA_SLOT_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Fit
            <select
              aria-label="Camera fit"
              value={config.fit}
              onChange={(e) => cam.set({ fit: e.target.value as CameraFit })}
            >
              {CAMERA_FITS.map((f) => (
                <option key={f} value={f}>
                  {CAMERA_FIT_LABELS[f]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="hint">
          Clips on the layers above the camera play over you. A full-screen camera at full opacity
          covers the layers below it; lower its opacity or try Screen or Add to see through. Master
          brightness, blackout and master effects apply to the camera too.
        </p>
      </section>
    </div>
  )
}
