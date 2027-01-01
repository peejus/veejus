import type { CSSProperties, ReactNode } from 'react'
import {
  CAMERA_FITS,
  CAMERA_FIT_LABELS,
  CAMERA_RESOLUTIONS,
  CAMERA_RESOLUTION_LABELS,
  CAMERA_SLOTS,
  CAMERA_SLOT_LABELS,
  MASK_RANGES,
  MAX_CAMERA_DELAY_MS,
  ROOM_FILLS,
  ROOM_FILL_LABELS,
  SEPARATIONS,
  SEPARATION_LABELS,
  configForInput,
  pickCamera,
  type CameraConfig,
  type CameraFit,
  type CameraLayerConfig,
  type CameraLayerId,
  type CameraResolution,
  type CameraSlot,
  type CameraStatus,
  type MaskSettings,
  type RoomFill,
  type Separation,
} from '@shared/camera'
import { BLEND_MODES, KEY_BLUE, KEY_GREEN, type BlendMode } from '@shared/layers'
import { CAMERA_PRESETS, PRESET_LABELS, type FxScope, type PresetId } from '@shared/fx'
import { hexToRgb, rgbToHex } from '@shared/color'
import { SmartSlider } from './SmartSlider'
import { targetKey } from '@shared/midi'
import { CamerasPanel } from './CamerasPanel'
import { chainActive } from './FxPanel'
import type { CameraLink } from './useCamera'
import type { FxLink } from './useFx'

const pct = (v: number) => `${Math.round(v * 100)}%`
const signedPct = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`
const DEFAULT_DEVICE = ''
/** The camera layers' colors (distinct from the four clip-layer colors). */
export const CAMERA_COLORS: Record<CameraLayerId, string> = {
  camFg: '#ff5ab4',
  camBg: '#8a8aff',
}

export type Summary = { state: 'ok' | 'warn' | 'bad'; text: string }

/** Is any camera split into you and the room? */
const anySplit = (c: CameraConfig) =>
  c.separation !== 'off' || c.extras.some((e) => e.separation !== 'off')

/** A one-line summary of a camera for its status line. */
export function cameraSummary(s: CameraStatus): Summary {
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

/** How finding you in the picture is going (separation 'person'). */
function separationSummary(cam: CameraLink): Summary {
  if (cam.showing.state !== 'running') return { state: 'warn', text: 'Starts with the camera' }
  const shown = configForInput(cam.config, cam.program.active)
  if (shown && shown.separation !== 'person')
    return { state: 'warn', text: 'Ready; the camera showing isn’t split' }
  const s = cam.showing.separation
  if (!s || s.state === 'loading') return { state: 'warn', text: 'Loading the model…' }
  if (s.state === 'error') return { state: 'bad', text: `Couldn’t find you: ${s.error ?? 'error'}` }
  const where = s.delegate === 'GPU' ? 'on the GPU' : 'on the CPU'
  return {
    state: 'ok',
    text:
      s.fps === undefined
        ? `Finding you · ${where}`
        : `Finding you ${s.fps} times a second${s.ms ? ` · ${s.ms} ms each` : ''} · ${where}`,
  }
}

interface Props {
  cam: CameraLink
  fx: FxLink
  /** Which chain the context panel is showing, if any. */
  fxOpen: FxScope | null
  onFx(scope: FxScope): void
}

/**
 * The Live Cam tab: point a camera at yourself, split you from the room, and mix both into
 * the show. Pads, auto-play and effects keep running while this tab is open.
 */
export function LiveCamView({ cam, fx, fxOpen, onFx }: Props) {
  const { config, devices } = cam
  const on = config.enabled
  const several = config.extras.length > 0
  // Show the camera that will actually open: the chosen one if present, else "default".
  const selected = pickCamera(devices, config) ?? DEFAULT_DEVICE
  const missing = !!config.deviceLabel && selected === DEFAULT_DEVICE && devices.length > 0

  return (
    <div className="livecam" data-testid="livecam-view">
      <section className="panel livecam-camera" aria-label="Camera">
        <div className="livecam-header">
          <h2>{several ? 'Camera 1' : 'Camera'}</h2>
          <button
            className={`livecam-power${on ? ' on' : ''}`}
            aria-pressed={on}
            data-testid="camera-toggle"
            data-learn={targetKey({ kind: 'camToggle' })}
            onClick={() => cam.set({ enabled: !on })}
          >
            {several
              ? on
                ? '● Cameras on'
                : 'Turn cameras on'
              : on
                ? '● Camera on'
                : 'Turn camera on'}
          </button>
        </div>
        <Status
          testId="camera-status"
          dataState={cam.status.state}
          {...cameraSummary(cam.status)}
        />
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
                  <option
                    key={d.deviceId}
                    value={d.deviceId}
                    disabled={config.extras.some((e) => cam.assigned[e.input] === d.deviceId)}
                  >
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
                “{config.deviceLabel}” isn’t connected
                {several ? '.' : '; using the default camera.'}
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
          <label>
            Camera delay
            <SmartSlider
              aria="Camera delay"
              min={0}
              max={MAX_CAMERA_DELAY_MS}
              step={10}
              value={config.delayMs}
              defaultValue={0}
              format={(v) => `${Math.round(v)} ms`}
              onChange={(v) => cam.set({ delayMs: Math.round(v) })}
            />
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
          camera. The camera only runs while it’s on here, and opening a set never turns it on. If
          your moves look early against the music on the output, add a camera delay.
          {several && ' Resolution, fit and delay apply to every camera.'}
        </p>
      </section>

      <CamerasPanel cam={cam} />

      <SeparationPanel cam={cam} />

      <Looks cam={cam} fx={fx} />

      <div className="livecam-layers">
        <LayerPanel
          id="camFg"
          title="You"
          layer={config.fg}
          onLayer={cam.setFg}
          fx={fx}
          fxOpen={fxOpen}
          onFx={onFx}
          note={
            !anySplit(config)
              ? 'Turn on separation above to draw yourself apart from the room.'
              : undefined
          }
        />
        <LayerPanel
          id="camBg"
          title="The room"
          layer={config.bg}
          onLayer={cam.setBg}
          fx={fx}
          fxOpen={fxOpen}
          onFx={onFx}
        >
          <label>
            Fill
            <select
              aria-label="Room fill"
              value={config.bg.fill}
              onChange={(e) => cam.setBg({ fill: e.target.value as RoomFill })}
            >
              {ROOM_FILLS.map((f) => (
                <option key={f} value={f}>
                  {ROOM_FILL_LABELS[f]}
                </option>
              ))}
            </select>
          </label>
          {config.bg.fill === 'blur' && (
            <label>
              Blur
              <SmartSlider
                aria="Room blur"
                min={0}
                max={1}
                step={0.01}
                value={config.bg.blur}
                defaultValue={0.5}
                format={pct}
                onChange={(v) => cam.setBg({ blur: v })}
              />
            </label>
          )}
          {config.bg.fill === 'color' && (
            <label>
              Color
              <input
                type="color"
                aria-label="Room color"
                value={rgbToHex(config.bg.color)}
                onChange={(e) => {
                  const rgb = hexToRgb(e.target.value)
                  if (rgb) cam.setBg({ color: rgb })
                }}
              />
            </label>
          )}
        </LayerPanel>
      </div>
      <p className="hint livecam-footnote">
        Layers stack bottom to top: Background, Overlay A, Overlay B, Takeover, with the camera
        layers where you put them. With the defaults, Overlay A and B clips play between the room
        and you. Set the room to <b>Nothing</b> to stand in front of your Background clips.
      </p>
    </div>
  )
}

const LOOKS = Object.keys(CAMERA_PRESETS) as PresetId[]

/** One-click Live Cam looks: each toggles a preset on the camera layer it's made for. */
function Looks({ cam, fx }: { cam: CameraLink; fx: FxLink }) {
  const separated = anySplit(cam.config)
  return (
    <section className="panel livecam-looks" aria-label="Looks">
      <h2>Looks</h2>
      <div className="fx-presets">
        {LOOKS.map((id) => {
          const scope = CAMERA_PRESETS[id]!
          const on = fx.presetActive(scope, id)
          return (
            <button
              key={id}
              className={`fx-preset${on ? ' on' : ''}`}
              aria-pressed={on}
              data-testid={`look-${id}`}
              data-learn={targetKey({ kind: 'camLook', look: id })}
              onClick={() => fx.togglePreset(scope, id)}
            >
              <span className="fx-preset-name">{PRESET_LABELS[id].label}</span>
              <span className="fx-preset-hint">{PRESET_LABELS[id].hint}</span>
            </button>
          )
        })}
      </div>
      <p className="hint">
        {separated
          ? 'Looks stack; tweak them with FX on You or The room. They follow the beat on their own.'
          : 'Looks need you separated from the room: turn on separation above.'}
      </p>
    </section>
  )
}

export function Status(p: Summary & { testId: string; dataState: string }) {
  return (
    <p
      className={`livecam-status ${p.state}`}
      role="status"
      data-testid={p.testId}
      data-state={p.dataState}
    >
      {p.text}
    </p>
  )
}

type KeyChoice = 'green' | 'blue' | 'custom'

function SeparationPanel({ cam }: { cam: CameraLink }) {
  const { config } = cam
  const uses = (s: Separation) =>
    config.separation === s || config.extras.some((e) => e.separation === s)
  const m = config.mask
  const k = config.key
  const keyChoice: KeyChoice =
    rgbToHex(k.color) === rgbToHex(KEY_GREEN)
      ? 'green'
      : rgbToHex(k.color) === rgbToHex(KEY_BLUE)
        ? 'blue'
        : 'custom'
  const maskSlider = (
    name: keyof MaskSettings,
    label: string,
    def: number,
    format: (v: number) => string,
  ) => (
    <label>
      {label}
      <SmartSlider
        aria={label}
        min={MASK_RANGES[name].min}
        max={MASK_RANGES[name].max}
        step={MASK_RANGES[name].step}
        value={m[name]}
        defaultValue={def}
        format={format}
        onChange={(v) => cam.setMask({ [name]: v })}
      />
    </label>
  )
  const keySlider = (name: 'similarity' | 'smoothness' | 'spill', label: string, def: number) => (
    <label>
      {label}
      <SmartSlider
        aria={`Key ${label.toLowerCase()}`}
        min={0}
        max={1}
        step={0.01}
        value={k[name]}
        defaultValue={def}
        format={pct}
        onChange={(v) => cam.setKey({ [name]: v })}
      />
    </label>
  )
  return (
    <section className="panel livecam-separation" aria-label="You and the room">
      <div className="livecam-header">
        <h2>You and the room</h2>
        <select
          aria-label="Separation"
          value={config.separation}
          onChange={(e) => cam.set({ separation: e.target.value as Separation })}
        >
          {SEPARATIONS.map((s) => (
            <option key={s} value={s}>
              {SEPARATION_LABELS[s]}
            </option>
          ))}
        </select>
      </div>
      {config.extras.length > 0 && (
        <p className="hint">
          The choice here is for camera 1; the others have their own above. The settings below are
          shared.
        </p>
      )}
      {uses('person') && (
        <>
          <Status
            testId="separation-status"
            dataState={cam.showing.separation?.state ?? 'off'}
            {...separationSummary(cam)}
          />
          <div className="livecam-grid">
            {maskSlider('threshold', 'Threshold', 0.5, pct)}
            {maskSlider('feather', 'Soft edge', 0.2, pct)}
            {maskSlider('grow', 'Grow / shrink', 0, signedPct)}
            {maskSlider('smoothing', 'Steadiness', 0.4, pct)}
          </div>
          <label className="check">
            <input
              type="checkbox"
              aria-label="Line up the cut-out with the picture"
              checked={config.syncMask}
              onChange={(e) => cam.set({ syncMask: e.target.checked })}
            />
            Line up the cut-out with the picture (adds about one frame of delay)
          </label>
          <p className="hint">
            Veejus finds you in each frame on this computer; nothing is sent anywhere. If your hands
            or hair go missing, lower the threshold or grow the cut-out. If the edge flickers, raise
            steadiness. It works best with even light on you.
          </p>
        </>
      )}
      {uses('key') && (
        <div className="livecam-grid">
          <label>
            Screen color
            <span className="livecam-row">
              <select
                aria-label="Screen color"
                value={keyChoice}
                onChange={(e) => {
                  const v = e.target.value as KeyChoice
                  if (v === 'green') cam.setKey({ mode: 'chroma', color: KEY_GREEN })
                  else if (v === 'blue') cam.setKey({ mode: 'chroma', color: KEY_BLUE })
                  else cam.setKey({ mode: 'chroma' })
                }}
              >
                <option value="green">Green screen</option>
                <option value="blue">Blue screen</option>
                <option value="custom">Custom color</option>
              </select>
              {keyChoice === 'custom' && (
                <input
                  type="color"
                  aria-label="Screen key color"
                  value={rgbToHex(k.color)}
                  onChange={(e) => {
                    const rgb = hexToRgb(e.target.value)
                    if (rgb) cam.setKey({ mode: 'chroma', color: rgb })
                  }}
                />
              )}
            </span>
          </label>
          {keySlider('similarity', 'Similarity', 0.3)}
          {keySlider('smoothness', 'Smoothness', 0.1)}
          {keySlider('spill', 'Spill', 0.5)}
        </div>
      )}
      {config.separation === 'off' && (
        <p className="hint">The whole camera picture is the room layer.</p>
      )}
    </section>
  )
}

interface LayerPanelProps<L extends CameraLayerConfig> {
  id: CameraLayerId
  title: string
  layer: L
  onLayer(patch: Partial<L>): void
  fx: FxLink
  fxOpen: FxScope | null
  onFx(scope: FxScope): void
  note?: string
  children?: ReactNode
}

function LayerPanel<L extends CameraLayerConfig>(p: LayerPanelProps<L>) {
  const { id, title, layer } = p
  const active = chainActive(p.fx.config[id])
  const patch = (x: Partial<CameraLayerConfig>) => p.onLayer(x as Partial<L>)
  return (
    <section
      className={`panel livecam-layer${layer.muted ? ' muted' : ''}`}
      aria-label={`${title} layer`}
      data-testid={`camera-layer-${id}`}
      style={{ '--layer-color': CAMERA_COLORS[id] } as CSSProperties}
    >
      <div className="livecam-header">
        <h2>{title}</h2>
        <button
          className={`ms${layer.muted ? ' on' : ''}`}
          aria-label={`Mute ${title.toLowerCase()}`}
          aria-pressed={layer.muted}
          title="Mute"
          data-learn={targetKey({ kind: 'camMute', layer: id })}
          onClick={() => patch({ muted: !layer.muted })}
        >
          M
        </button>
        <button
          className={`fx-button${p.fxOpen === id ? ' on' : ''}`}
          aria-label={`${title} effects`}
          aria-pressed={p.fxOpen === id}
          title={`Effects on ${title.toLowerCase()}${active ? ' (active)' : ''}`}
          onClick={() => p.onFx(id)}
        >
          FX{active && <span className="fx-dot" data-testid={`fx-dot-${id}`} />}
        </button>
      </div>
      {p.note && <p className="hint">{p.note}</p>}
      <div className="livecam-grid">
        <label>
          Opacity
          <SmartSlider
            aria={`${title} opacity`}
            min={0}
            max={1}
            step={0.01}
            value={layer.opacity}
            defaultValue={1}
            format={pct}
            onChange={(v) => patch({ opacity: v })}
            learn={targetKey({ kind: 'camOpacity', layer: id })}
          />
        </label>
        <label>
          Blend
          <select
            aria-label={`${title} blend`}
            value={layer.blend}
            onChange={(e) => patch({ blend: e.target.value as BlendMode })}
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
            aria-label={`${title} position in the mix`}
            value={layer.slot}
            onChange={(e) => patch({ slot: e.target.value as CameraSlot })}
          >
            {CAMERA_SLOTS.map((s) => (
              <option key={s} value={s}>
                {CAMERA_SLOT_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        {p.children}
      </div>
    </section>
  )
}
