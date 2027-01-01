import { useEffect, useRef } from 'react'
import {
  MAX_CAMERAS,
  SEPARATIONS,
  SEPARATION_LABELS,
  SWITCH_BEATS,
  SWITCH_BEATS_LABELS,
  cameraInputs,
  configForInput,
  freeInput,
  type Separation,
  type SwitchBeats,
  type SwitchOrder,
} from '@shared/camera'
import { targetKey } from '@shared/midi'
import { cameraSummary } from './LiveCamView'
import type { CameraLink } from './useCamera'

const SEPARATION_SHORT: Record<Separation, string> = {
  person: 'People and room',
  key: SEPARATION_LABELS.key,
  off: 'Whole picture',
}

/**
 * Several cameras: a picture of each (click one to cut to it on the next beat), and changing
 * between them on the beat. They share one pair of camera layers, so the mix, effects and looks
 * below apply to whichever camera is showing.
 */
export function CamerasPanel({ cam }: { cam: CameraLink }) {
  const { config, devices, setThumbs } = cam
  const inputs = cameraInputs(config)
  const several = inputs.length > 1
  const sw = config.switching

  // Pictures are only made while someone can see them.
  const wantThumbs = several && config.enabled
  useEffect(() => {
    if (!wantThumbs) return
    setThumbs(true)
    return () => setThumbs(false)
  }, [wantThumbs, setThumbs])

  const used = new Set(Object.values(cam.assigned))
  // Camera 1 on "system default" has a device too.
  const first = config.deviceId ? null : devices.find((d) => d.label === cam.status.label)
  if (first) used.add(first.deviceId)
  const free = devices.filter((d) => !used.has(d.deviceId))
  const full = freeInput(config) === null

  return (
    <section className="panel livecam-cameras" aria-label="More cameras">
      <div className="livecam-header">
        <h2>
          More cameras{' '}
          <span className="livecam-count">
            {inputs.length} of {MAX_CAMERAS}
          </span>
        </h2>
        <select
          aria-label="Add another camera"
          data-testid="add-camera"
          value=""
          disabled={full || free.length === 0}
          onChange={(e) => {
            const d = devices.find((x) => x.deviceId === e.target.value)
            if (d) cam.addCamera(d)
          }}
        >
          <option value="">
            {full
              ? 'All five in use'
              : free.length === 0
                ? 'No other camera connected'
                : '+ Add a camera…'}
          </option>
          {free.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label}
            </option>
          ))}
        </select>
      </div>

      {several && (
        <>
          <div className="camera-switching" role="group" aria-label="Beat switching">
            <button
              className={`livecam-power${sw.enabled ? ' on' : ''}`}
              aria-pressed={sw.enabled}
              data-testid="camera-switching"
              data-learn={targetKey({ kind: 'camSwitching' })}
              onClick={() => cam.setSwitching({ enabled: !sw.enabled })}
            >
              {sw.enabled ? '● Switching on the beat' : 'Switch on the beat'}
            </button>
            <select
              aria-label="Switch how often"
              value={sw.everyBeats}
              onChange={(e) =>
                cam.setSwitching({ everyBeats: Number(e.target.value) as SwitchBeats })
              }
            >
              {SWITCH_BEATS.map((b) => (
                <option key={b} value={b}>
                  {SWITCH_BEATS_LABELS[b]}
                </option>
              ))}
            </select>
            <select
              aria-label="Switch order"
              value={sw.order}
              onChange={(e) => cam.setSwitching({ order: e.target.value as SwitchOrder })}
            >
              <option value="inOrder">In order</option>
              <option value="shuffle">Shuffle</option>
            </select>
            <button
              data-testid="camera-next"
              data-learn={targetKey({ kind: 'camNext' })}
              disabled={!config.enabled}
              onClick={() => cam.cut('next')}
            >
              Next ▸
            </button>
          </div>
          <div className="camera-tiles">
            {inputs.map((n) => (
              <CameraTile key={n} cam={cam} input={n} />
            ))}
          </div>
        </>
      )}
      <p className="hint">
        {several
          ? 'Click a picture to cut to it on the next beat. The layers, effects and looks below apply to whichever camera is showing.'
          : 'Add up to four more, for views of the crowd or the booth, and cut between them by hand or on the beat.'}
      </p>
    </section>
  )
}

function CameraTile({ cam, input }: { cam: CameraLink; input: number }) {
  const { config, program, onThumb } = cam
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(
    () =>
      onThumb((t) => {
        const c = canvas.current
        if (!c || t.input !== input) return
        if (c.width !== t.width || c.height !== t.height) {
          c.width = t.width
          c.height = t.height
        }
        const image = new ImageData(new Uint8ClampedArray(t.pixels), t.width, t.height)
        c.getContext('2d')?.putImageData(image, 0, 0)
      }),
    [onThumb, input],
  )

  const own = configForInput(config, input)
  if (!own) return null
  const extra = input === 1 ? null : config.extras.find((e) => e.input === input)
  const status = cam.statuses[input] ?? { state: 'off' as const }
  const running = config.enabled && status.state === 'running'
  const live = config.enabled && program.active === input
  const next = running && program.next === input
  const inRotation = !config.switching.skip.includes(input)
  const name = `Camera ${input}`
  const device = cam.assigned[input] ?? null
  const summary = cameraSummary(status)

  return (
    <div
      className={`camera-tile${live ? ' live' : ''}${next ? ' next' : ''}`}
      data-testid={`camera-tile-${input}`}
      data-state={status.state}
      data-live={live}
    >
      <button
        className="camera-tile-picture"
        aria-label={`Cut to camera ${input}`}
        aria-pressed={live}
        data-learn={targetKey({ kind: 'camCut', input })}
        disabled={!running && !live}
        onClick={() => cam.cut(input)}
      >
        <canvas
          ref={canvas}
          width={16}
          height={9}
          className={`${own.mirror ? 'mirrored' : ''}${running ? '' : ' off'}`}
        />
        <span className="camera-tile-number">{input}</span>
        {(live || next) && <span className="camera-tile-badge">{live ? 'LIVE' : 'NEXT'}</span>}
      </button>
      <div className="camera-tile-name">
        <p className={`camera-tile-status ${summary.state}`} title={summary.text}>
          {status.state === 'running' ? (status.label ?? name) : summary.text}
        </p>
        {extra && (
          <button
            className="subtle"
            aria-label={`Remove camera ${input}`}
            title="Remove this camera"
            onClick={() => cam.removeCamera(input)}
          >
            ✕
          </button>
        )}
      </div>
      {extra ? (
        <>
          <select
            aria-label={`${name} source`}
            value={device ?? ''}
            onChange={(e) => {
              const d = cam.devices.find((x) => x.deviceId === e.target.value)
              if (d) cam.setExtra(input, { deviceId: d.deviceId, deviceLabel: d.label })
            }}
          >
            {device === null && (
              <option value="">{extra.deviceLabel ?? 'Camera'} (not connected)</option>
            )}
            {cam.devices.map((d) => (
              <option
                key={d.deviceId}
                value={d.deviceId}
                disabled={d.deviceId !== device && Object.values(cam.assigned).includes(d.deviceId)}
              >
                {d.label}
              </option>
            ))}
          </select>
          <select
            aria-label={`${name} split`}
            value={extra.separation}
            onChange={(e) => cam.setExtra(input, { separation: e.target.value as Separation })}
          >
            {SEPARATIONS.map((s) => (
              <option key={s} value={s}>
                {SEPARATION_SHORT[s]}
              </option>
            ))}
          </select>
        </>
      ) : (
        <p className="hint camera-tile-note">Set up under Camera 1 above.</p>
      )}
      <div className="camera-tile-row">
        <label className="check" title="Include this camera when switching on the beat">
          <input
            type="checkbox"
            aria-label={`${name} in beat switching`}
            checked={inRotation}
            onChange={(e) =>
              cam.setSwitching({
                skip: e.target.checked
                  ? config.switching.skip.filter((n) => n !== input)
                  : [...config.switching.skip, input],
              })
            }
          />
          On beat
        </label>
        {extra && (
          <>
            <label className="check">
              <input
                type="checkbox"
                aria-label={`${name} mirrored`}
                checked={extra.mirror}
                onChange={(e) => cam.setExtra(input, { mirror: e.target.checked })}
              />
              Mirror
            </label>
          </>
        )}
      </div>
    </div>
  )
}
