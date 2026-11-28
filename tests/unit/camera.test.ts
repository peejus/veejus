import { describe, expect, it } from 'vitest'
import {
  CAMERA_SLOTS,
  DEFAULT_CAMERA_CONFIG,
  cameraDrawsAfter,
  isCameraConfig,
  isCameraDeviceList,
  isCameraStatus,
  pickCamera,
  resolutionSize,
  type CameraConfig,
} from '@shared/camera'
import { isControlToOutput, isOutputToControl } from '@shared/protocol'
import { SET_FORMAT, SET_VERSION, checkSet, setFingerprint, type VeejusSet } from '@shared/set'
import { DEFAULT_PAD_CONFIG, DEFAULT_TRIGGER_SETTINGS } from '@shared/pads'
import { DEFAULT_LAYERS_CONFIG, DEFAULT_MASTER, LAYER_IDS } from '@shared/layers'
import { emptyFxConfig } from '@shared/fx'
import { DEFAULT_BEAT_SETTINGS } from '@shared/beat'
import { DEFAULT_MIDI_SETTINGS } from '@shared/midi'
import { DEFAULT_ANALYSIS_SETTINGS } from '@shared/audio'
import { DEFAULT_OUTPUT_OPTIONS } from '@shared/output'

const cfg = (patch: Partial<CameraConfig> = {}): CameraConfig => ({
  ...DEFAULT_CAMERA_CONFIG,
  ...patch,
})

describe('camera config', () => {
  it('starts off, mirrored, filling the screen above the Background layer', () => {
    expect(DEFAULT_CAMERA_CONFIG.enabled).toBe(false)
    expect(DEFAULT_CAMERA_CONFIG.mirror).toBe(true)
    expect(DEFAULT_CAMERA_CONFIG.fit).toBe('cover')
    expect(cameraDrawsAfter(DEFAULT_CAMERA_CONFIG.slot)).toBe('background')
    expect(isCameraConfig(DEFAULT_CAMERA_CONFIG)).toBe(true)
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
    expect(isCameraConfig({ ...cfg(), slot: 'middle' })).toBe(false)
    expect(isCameraConfig({ ...cfg(), deviceId: 3 })).toBe(false)
    expect(isCameraConfig({ ...cfg(), deviceId: 'x'.repeat(600) })).toBe(false)
    expect(isCameraConfig({ ...cfg(), layer: { opacity: 2, blend: 'normal', muted: false } })).toBe(
      false,
    )
    expect(isCameraConfig({ ...cfg(), layer: { opacity: 1, blend: 'burn', muted: false } })).toBe(
      false,
    )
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
    const s = { ...base(), camera: cfg({ slot: 'top', mirror: false }) }
    const back = checkSet(JSON.parse(JSON.stringify(s)))
    expect(back.ok).toBe(true)
    expect(back.ok && back.set.camera?.slot).toBe('top')
    expect(checkSet({ ...base(), camera: { enabled: 'yes' } })).toEqual({
      ok: false,
      reason: expect.stringContaining('camera settings') as unknown as string,
    })
  })

  it('switching the camera on or off is not an unsaved change; its settings are', () => {
    const off = { ...base(), camera: cfg() }
    const on = { ...base(), camera: cfg({ enabled: true }) }
    const moved = { ...base(), camera: cfg({ slot: 'top' }) }
    expect(setFingerprint(on)).toBe(setFingerprint(off))
    expect(setFingerprint(moved)).not.toBe(setFingerprint(off))
  })
})
