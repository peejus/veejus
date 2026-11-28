import { describe, expect, it } from 'vitest'
import {
  CAMERA_SLOTS,
  DEFAULT_CAMERA_CONFIG,
  cameraDrawsAfter,
  isCameraConfig,
  isCameraDeviceList,
  isCameraStatus,
  maskEdges,
  pickCamera,
  readCameraConfig,
  resolutionSize,
  type CameraConfig,
} from '@shared/camera'
import { isControlToOutput, isOutputToControl } from '@shared/protocol'
import { SET_FORMAT, SET_VERSION, checkSet, setFingerprint, type VeejusSet } from '@shared/set'
import { DEFAULT_PAD_CONFIG, DEFAULT_TRIGGER_SETTINGS } from '@shared/pads'
import { DEFAULT_LAYERS_CONFIG, DEFAULT_MASTER, LAYER_IDS } from '@shared/layers'
import {
  CAMERA_EFFECTS,
  CAMERA_PRESETS,
  EFFECT_DEFS,
  FX_SCOPES,
  PRESET_IDS,
  emptyFxConfig,
  isFxConfig,
  presetItems,
  withAllScopes,
} from '@shared/fx'
import { effectIsActive } from '@core/modulation/modulation'
import { isContinuous, isMidiTarget, targetLabel } from '@shared/midi'
import { DEFAULT_BEAT_SETTINGS } from '@shared/beat'
import { DEFAULT_MIDI_SETTINGS } from '@shared/midi'
import { DEFAULT_ANALYSIS_SETTINGS } from '@shared/audio'
import { DEFAULT_OUTPUT_OPTIONS } from '@shared/output'

const cfg = (patch: Partial<CameraConfig> = {}): CameraConfig => ({
  ...DEFAULT_CAMERA_CONFIG,
  ...patch,
})

describe('camera config', () => {
  it('starts off, mirrored, filling the screen, finding you, with clips between room and you', () => {
    const d = DEFAULT_CAMERA_CONFIG
    expect(d.enabled).toBe(false)
    expect(d.mirror).toBe(true)
    expect(d.fit).toBe('cover')
    expect(d.separation).toBe('person')
    expect(cameraDrawsAfter(d.bg.slot)).toBe('background')
    expect(cameraDrawsAfter(d.fg.slot)).toBe('overlayB')
    expect(d.bg.fill).toBe('camera')
    expect(isCameraConfig(d)).toBe(true)
  })

  it('maps every slot to a place in the clip-layer order', () => {
    expect(CAMERA_SLOTS.map(cameraDrawsAfter)).toEqual([null, ...LAYER_IDS])
  })

  it('asks the camera for the chosen resolution', () => {
    expect(resolutionSize('480p')).toEqual({ width: 854, height: 480 })
    expect(resolutionSize('720p')).toEqual({ width: 1280, height: 720 })
    expect(resolutionSize('1080p')).toEqual({ width: 1920, height: 1080 })
  })

  it('rejects malformed settings', () => {
    expect(isCameraConfig(null)).toBe(false)
    expect(isCameraConfig({ ...cfg(), resolution: '4k' })).toBe(false)
    expect(isCameraConfig({ ...cfg(), fit: 'original' })).toBe(false)
    expect(isCameraConfig({ ...cfg(), fg: { ...cfg().fg, slot: 'middle' } })).toBe(false)
    expect(isCameraConfig({ ...cfg(), deviceId: 3 })).toBe(false)
    expect(isCameraConfig({ ...cfg(), deviceId: 'x'.repeat(600) })).toBe(false)
    expect(isCameraConfig({ ...cfg(), fg: { ...cfg().fg, opacity: 2 } })).toBe(false)
    expect(isCameraConfig({ ...cfg(), fg: { ...cfg().fg, blend: 'burn' } })).toBe(false)
    expect(isCameraConfig({ ...cfg(), bg: { ...cfg().bg, fill: 'video' } })).toBe(false)
    expect(isCameraConfig({ ...cfg(), bg: { ...cfg().bg, color: [2, 0, 0] } })).toBe(false)
    expect(isCameraConfig({ ...cfg(), separation: 'magic' })).toBe(false)
    expect(isCameraConfig({ ...cfg(), mask: { ...cfg().mask, feather: 5 } })).toBe(false)
    expect(isCameraConfig({ ...cfg(), key: { mode: 'chroma' } })).toBe(false)
  })

  it('shapes the mask edge from threshold, soft edge and grow', () => {
    expect(maskEdges({ threshold: 0.5, feather: 0.2, grow: 0, smoothing: 0 })).toEqual({
      lo: 0.4,
      hi: 0.6,
    })
    // Growing the cut-out lowers the confidence needed to count as you.
    const grown = maskEdges({ threshold: 0.5, feather: 0.2, grow: 0.2, smoothing: 0 })
    expect(grown.lo).toBeCloseTo(0.2)
    expect(grown.hi).toBeCloseTo(0.4)
    // A hard edge still has a (tiny) width, and the edges stay inside 0..1.
    const hard = maskEdges({ threshold: 0.95, feather: 0, grow: -0.4, smoothing: 0 })
    expect(hard.hi).toBeGreaterThan(hard.lo)
    expect(hard.hi).toBeLessThanOrEqual(1)
    const wide = maskEdges({ threshold: 0.05, feather: 0.6, grow: 0.4, smoothing: 0 })
    expect(wide.lo).toBe(0)
    expect(wide.hi).toBeGreaterThan(0)
  })
})

describe('choosing a camera', () => {
  const devices = [
    { deviceId: 'id-a', label: 'FaceTime HD Camera' },
    { deviceId: 'id-b', label: 'Cam Link 4K' },
  ]

  it('uses the saved device id when that camera is present', () => {
    expect(pickCamera(devices, cfg({ deviceId: 'id-b', deviceLabel: 'Cam Link 4K' }))).toBe('id-b')
  })

  it('finds the camera by name when its id changed (another computer, a replug)', () => {
    expect(pickCamera(devices, cfg({ deviceId: 'old', deviceLabel: 'Cam Link 4K' }))).toBe('id-b')
  })

  it('falls back to the system default when the camera is gone, or none was chosen', () => {
    expect(pickCamera(devices, cfg({ deviceId: 'old', deviceLabel: 'Gone' }))).toBeNull()
    expect(pickCamera(devices, cfg())).toBeNull()
    expect(pickCamera([], cfg({ deviceId: 'id-a', deviceLabel: 'FaceTime HD Camera' }))).toBeNull()
  })
})

describe('camera messages', () => {
  it('accepts well-formed camera messages', () => {
    expect(isControlToOutput({ type: 'setCamera', config: cfg({ enabled: true }) })).toBe(true)
    expect(isControlToOutput({ type: 'requestCameraDevices' })).toBe(true)
    expect(
      isOutputToControl({
        type: 'cameraStatus',
        status: { state: 'running', label: 'Cam', width: 1280, height: 720, fps: 30 },
      }),
    ).toBe(true)
    expect(isOutputToControl({ type: 'cameraStatus', status: { state: 'off' } })).toBe(true)
    expect(
      isOutputToControl({ type: 'cameraDevices', devices: [{ deviceId: 'a', label: 'Cam' }] }),
    ).toBe(true)
  })

  it('rejects malformed camera messages', () => {
    expect(isControlToOutput({ type: 'setCamera', config: { enabled: true } })).toBe(false)
    expect(isCameraStatus({ state: 'recording' })).toBe(false)
    expect(isCameraStatus({ state: 'running', fps: -1 })).toBe(false)
    expect(isCameraStatus({ state: 'error', error: 5 })).toBe(false)
    expect(isCameraDeviceList([{ deviceId: 'a' }])).toBe(false)
    expect(
      isCameraDeviceList(Array.from({ length: 65 }, () => ({ deviceId: 'a', label: 'b' }))),
    ).toBe(false)
  })
})

describe('camera settings in sets', () => {
  const base = (): VeejusSet => ({
    format: SET_FORMAT,
    version: SET_VERSION,
    savedAt: '2026-11-28T10:00:00.000Z',
    clips: [],
    pads: {
      banks: Array.from({ length: 4 }, () =>
        Array.from({ length: 32 }, () => ({ ...DEFAULT_PAD_CONFIG, source: null })),
      ),
      settings: DEFAULT_TRIGGER_SETTINGS,
      bank: 0,
    },
    layers: DEFAULT_LAYERS_CONFIG,
    master: DEFAULT_MASTER,
    fx: emptyFxConfig(),
    beat: DEFAULT_BEAT_SETTINGS,
    midi: DEFAULT_MIDI_SETTINGS,
    background: '#000000',
    libraryPlay: { loop: true, speed: 1, fit: 'contain' },
    audio: { source: null, settings: DEFAULT_ANALYSIS_SETTINGS },
    output: DEFAULT_OUTPUT_OPTIONS,
  })

  it('older sets without camera settings still open', () => {
    expect(checkSet(base()).ok).toBe(true)
  })

  it('camera settings are checked and kept', () => {
    const s = { ...base(), camera: cfg({ fg: { ...cfg().fg, slot: 'top' }, mirror: false }) }
    const back = checkSet(JSON.parse(JSON.stringify(s)))
    expect(back.ok).toBe(true)
    expect(back.ok && back.set.camera?.fg.slot).toBe('top')
    expect(checkSet({ ...base(), camera: { enabled: 'yes' } })).toEqual({
      ok: false,
      reason: expect.stringContaining('camera settings') as unknown as string,
    })
  })

  it('switching the camera on or off is not an unsaved change; its settings are', () => {
    const off = { ...base(), camera: cfg() }
    const on = { ...base(), camera: cfg({ enabled: true }) }
    const moved = { ...base(), camera: cfg({ bg: { ...cfg().bg, slot: 'top' } }) }
    expect(setFingerprint(on)).toBe(setFingerprint(off))
    expect(setFingerprint(moved)).not.toBe(setFingerprint(off))
  })

  it('sets from Live Cam phase A (one camera layer) open with that layer as the room, separation off', () => {
    const old = {
      enabled: false,
      deviceId: 'id-b',
      deviceLabel: 'Cam Link 4K',
      resolution: '1080p',
      mirror: false,
      fit: 'contain',
      slot: 'top',
      layer: { opacity: 0.5, blend: 'screen', muted: false },
    }
    const up = readCameraConfig(old)!
    expect(up).not.toBeNull()
    expect(up.separation).toBe('off')
    expect(up.bg).toMatchObject({ opacity: 0.5, blend: 'screen', slot: 'top', fill: 'camera' })
    expect(up).toMatchObject({ deviceLabel: 'Cam Link 4K', resolution: '1080p', mirror: false })
    expect(isCameraConfig(up)).toBe(true)
    const r = checkSet({ ...base(), camera: old })
    expect(r.ok && r.set.camera?.bg.slot).toBe('top')
    expect(readCameraConfig({ ...old, layer: { opacity: 9 } })).toBeNull()
    expect(readCameraConfig({ nope: 1 })).toBeNull()
  })

  it('effects: older sets without camera-layer chains still load, and get empty ones', () => {
    const full = emptyFxConfig()
    expect(FX_SCOPES).toContain('camFg')
    expect(FX_SCOPES).toContain('camBg')
    const older: Record<string, unknown> = { ...full }
    delete older.camFg
    delete older.camBg
    expect(isFxConfig(older)).toBe(true)
    expect(checkSet({ ...base(), fx: older }).ok).toBe(true)
    const filled = withAllScopes(older as never)
    expect(filled.camFg).toEqual({ effects: [], mods: [] })
    expect(isFxConfig({ ...full, camBg: { effects: 'x', mods: [] } })).toBe(false)
    // Only the new chains may be missing.
    const noBackground: Record<string, unknown> = { ...full }
    delete noBackground.background
    expect(isFxConfig(noBackground)).toBe(false)
  })
})

describe('Live Cam effects and looks', () => {
  it('each camera effect has at most four parameters (one shader vec4) and sane defaults', () => {
    for (const t of CAMERA_EFFECTS) {
      const params = EFFECT_DEFS[t].params
      expect(params.length).toBeLessThanOrEqual(4)
      expect(params[0]!.name).toBe('amount')
      for (const p of params) {
        expect(p.default).toBeGreaterThanOrEqual(p.min)
        expect(p.default).toBeLessThanOrEqual(p.max)
      }
      expect(EFFECT_DEFS[t].label).toContain('Live Cam')
    }
  })

  it('camera effects are skipped at zero amount, except the aura, which keeps its history', () => {
    for (const t of CAMERA_EFFECTS) {
      const fx = { id: 'x', type: t, params: { amount: 0 } }
      expect(effectIsActive(fx)).toBe(t === 'aura')
    }
  })

  it('each look targets a camera layer and adds effects that are valid there', () => {
    const looks = Object.entries(CAMERA_PRESETS)
    expect(looks.map(([id]) => id)).toEqual([
      'neonDj',
      'ghostTrails',
      'shadowDj',
      'cloneArmy',
      'auraRise',
      'spotlight',
    ])
    for (const [id, scope] of looks) {
      expect(PRESET_IDS).toContain(id)
      expect(['camFg', 'camBg']).toContain(scope)
      const items = presetItems(id as (typeof PRESET_IDS)[number], 'p')
      expect(items.effects.length).toBeGreaterThan(0)
      const config = emptyFxConfig()
      config[scope!] = items
      expect(isFxConfig(config)).toBe(true)
    }
    expect(CAMERA_PRESETS.spotlight).toBe('camBg')
    expect(presetItems('shadowDj', 'p').effects.map((e) => e.type)).toEqual([
      'silhouette',
      'outline',
    ])
  })
})

describe('Live Cam phase D', () => {
  it('settings from before sync and delay open with their defaults', () => {
    const phaseB: Record<string, unknown> = { ...DEFAULT_CAMERA_CONFIG, separation: 'key' }
    delete phaseB.syncMask
    delete phaseB.delayMs
    expect(isCameraConfig(phaseB)).toBe(false)
    const up = readCameraConfig(phaseB)!
    expect(up).toMatchObject({ separation: 'key', syncMask: true, delayMs: 0 })
    expect(isCameraConfig({ ...DEFAULT_CAMERA_CONFIG, delayMs: 501 })).toBe(false)
    expect(isCameraConfig({ ...DEFAULT_CAMERA_CONFIG, delayMs: -1 })).toBe(false)
    expect(isCameraConfig({ ...DEFAULT_CAMERA_CONFIG, syncMask: 'yes' })).toBe(false)
  })

  it('camera MIDI targets: switch, faders, mutes and looks', () => {
    expect(isMidiTarget({ kind: 'camToggle' })).toBe(true)
    expect(isMidiTarget({ kind: 'camOpacity', layer: 'camFg' })).toBe(true)
    expect(isMidiTarget({ kind: 'camMute', layer: 'camBg' })).toBe(true)
    expect(isMidiTarget({ kind: 'camLook', look: 'spotlight' })).toBe(true)
    expect(isMidiTarget({ kind: 'camOpacity', layer: 'background' })).toBe(false)
    // Only the Live Cam looks, not every preset.
    expect(isMidiTarget({ kind: 'camLook', look: 'kickBump' })).toBe(false)
    expect(isContinuous({ kind: 'camOpacity', layer: 'camBg' })).toBe(true)
    expect(isContinuous({ kind: 'camToggle' })).toBe(false)
    expect(targetLabel({ kind: 'camOpacity', layer: 'camBg' })).toBe('Cam: room opacity')
    expect(targetLabel({ kind: 'camLook', look: 'neonDj' })).toBe('Look: Neon Outline')
    expect(targetLabel({ kind: 'camToggle' })).toBe('Camera on / off')
  })
})
