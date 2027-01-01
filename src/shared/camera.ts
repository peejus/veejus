/**
 * Live camera ("Live Cam"): a camera pointed at the DJ, mixed with the clip layers.
 * Shared by control (settings UI), output (capture + compositing) and tests.
 *
 * The picture is split into two layers: **you** (the DJ, the foreground) and **the room**
 * (the background). Each has its own place in the layer stack, its own mix and its own
 * effects. The split comes from a person-segmentation model, or from a green / blue screen.
 */

import {
  BLEND_MODES,
  DEFAULT_KEY,
  isKeySettings,
  type BlendMode,
  type KeySettings,
  type LayerId,
} from './layers'
import type { FitMode, Rgb } from './protocol'

export const CAMERA_RESOLUTIONS = ['480p', '720p', '1080p'] as const
export type CameraResolution = (typeof CAMERA_RESOLUTIONS)[number]
export const CAMERA_RESOLUTION_LABELS: Record<CameraResolution, string> = {
  '480p': '480p (fastest)',
  '720p': '720p',
  '1080p': '1080p (sharpest)',
}

/** The size asked of the camera; it may deliver another (the status says what it gave). */
export function resolutionSize(r: CameraResolution): { width: number; height: number } {
  switch (r) {
    case '480p':
      return { width: 854, height: 480 }
    case '720p':
      return { width: 1280, height: 720 }
    case '1080p':
      return { width: 1920, height: 1080 }
  }
}

/** Where a camera layer sits in the layer stack. */
export const CAMERA_SLOTS = [
  'bottom',
  'aboveBackground',
  'aboveOverlayA',
  'aboveOverlayB',
  'top',
] as const
export type CameraSlot = (typeof CAMERA_SLOTS)[number]
export const CAMERA_SLOT_LABELS: Record<CameraSlot, string> = {
  bottom: 'Under everything',
  aboveBackground: 'Above Background',
  aboveOverlayA: 'Above Overlay A',
  aboveOverlayB: 'Above Overlay B',
  top: 'On top of everything',
}

/**
 * The clip layer a camera layer draws right after, or null to draw before every clip layer.
 * Clip layers draw in the order: Background, Overlay A, Overlay B, Takeover. In the same slot,
 * the room draws before you.
 */
export function cameraDrawsAfter(slot: CameraSlot): LayerId | null {
  switch (slot) {
    case 'bottom':
      return null
    case 'aboveBackground':
      return 'background'
    case 'aboveOverlayA':
      return 'overlayA'
    case 'aboveOverlayB':
      return 'overlayB'
    case 'top':
      return 'takeover'
  }
}

/** Fits that make sense for a camera ('original' would depend on the camera's resolution). */
export const CAMERA_FITS = ['cover', 'contain', 'stretch'] as const satisfies readonly FitMode[]
export type CameraFit = (typeof CAMERA_FITS)[number]
export const CAMERA_FIT_LABELS: Record<CameraFit, string> = {
  cover: 'Fill the screen (crop)',
  contain: 'Whole picture (bars)',
  stretch: 'Stretch',
}

// ---- Separating you from the room ---------------------------------------------

/** How the picture is split into you and the room. */
export const SEPARATIONS = ['person', 'key', 'off'] as const
export type Separation = (typeof SEPARATIONS)[number]
export const SEPARATION_LABELS: Record<Separation, string> = {
  person: 'Find me automatically',
  key: 'Green / blue screen',
  off: 'Off (the whole picture is the room)',
}

/** Shaping the person mask (separation 'person'). */
export interface MaskSettings {
  /** Confidence (0..1) at which a pixel counts as you; lower keeps more. */
  threshold: number
  /** Width of the soft edge around you (0 = hard edge). */
  feather: number
  /** Grow (+) or shrink (-) the cut-out around you. */
  grow: number
  /** Steadiness: how much each new mask is blended with the last (0 = none). */
  smoothing: number
}

export const DEFAULT_MASK: MaskSettings = { threshold: 0.5, feather: 0.2, grow: 0, smoothing: 0.4 }

export const MASK_RANGES: Record<keyof MaskSettings, { min: number; max: number; step: number }> = {
  threshold: { min: 0.05, max: 0.95, step: 0.01 },
  feather: { min: 0, max: 0.6, step: 0.01 },
  grow: { min: -0.4, max: 0.4, step: 0.01 },
  smoothing: { min: 0, max: 0.9, step: 0.05 },
}

/** The person mask's edges, in confidence: below `lo` is the room, above `hi` is you. */
export function maskEdges(m: MaskSettings): { lo: number; hi: number } {
  const center = Math.min(0.99, Math.max(0.01, m.threshold - m.grow))
  const half = m.feather / 2
  const lo = Math.max(0, center - half)
  return { lo, hi: Math.max(lo + 1e-3, Math.min(1, center + half)) }
}

/** The camera delay's range, ms. */
export const MAX_CAMERA_DELAY_MS = 500

/** What fills the room layer. */
export const ROOM_FILLS = ['camera', 'blur', 'color', 'none'] as const
export type RoomFill = (typeof ROOM_FILLS)[number]
export const ROOM_FILL_LABELS: Record<RoomFill, string> = {
  camera: 'The room as it is',
  blur: 'Blurred',
  color: 'A solid color',
  none: 'Nothing (show the layers below)',
}

export interface CameraLayerConfig {
  opacity: number
  blend: BlendMode
  muted: boolean
  slot: CameraSlot
}

export interface RoomLayerConfig extends CameraLayerConfig {
  fill: RoomFill
  /** Fill color for 'color' (0..1 RGB). */
  color: Rgb
  /** Blur amount for 'blur' (0..1). */
  blur: number
}

/** The two camera layers. They are also effect-chain scopes. */
export const CAMERA_LAYER_IDS = ['camFg', 'camBg'] as const
export type CameraLayerId = (typeof CAMERA_LAYER_IDS)[number]
export const CAMERA_LAYER_NAMES: Record<CameraLayerId, string> = {
  camFg: 'Cam: you',
  camBg: 'Cam: room',
}

// ---- Several cameras ------------------------------------------------------------

/** At most this many cameras, camera 1 included. */
export const MAX_CAMERAS = 5
/** Camera numbers: 1 is the main camera; 2..5 are added ones and keep their number for life. */
export const EXTRA_INPUTS = [2, 3, 4, 5] as const

/**
 * A camera beyond the first (a view of the crowd, say). Resolution, fit, delay, mask, key and
 * both layers' mix are shared by every camera, so effects and looks carry on across a cut.
 */
export interface ExtraCamera {
  /** Its number, 2..5. */
  input: number
  deviceId: string
  deviceLabel: string | null
  mirror: boolean
  separation: Separation
}

/** How often to change cameras, in beats (a bar is 4). */
export const SWITCH_BEATS = [1, 2, 4, 8, 16, 32] as const
export type SwitchBeats = (typeof SWITCH_BEATS)[number]
export const SWITCH_BEATS_LABELS: Record<SwitchBeats, string> = {
  1: 'Every beat',
  2: 'Every 2 beats',
  4: 'Every bar',
  8: 'Every 2 bars',
  16: 'Every 4 bars',
  32: 'Every 8 bars',
}
export const SWITCH_ORDERS = ['inOrder', 'shuffle'] as const
export type SwitchOrder = (typeof SWITCH_ORDERS)[number]

/** Changing cameras on the beat by itself. */
export interface CameraSwitching {
  enabled: boolean
  everyBeats: SwitchBeats
  order: SwitchOrder
  /** Cameras left out of it (they can still be cut to by hand). */
  skip: number[]
}

export const DEFAULT_SWITCHING: CameraSwitching = {
  enabled: false,
  everyBeats: 4,
  order: 'inOrder',
  skip: [],
}

/** Which camera is showing, and which one is up next (null: nothing is due). */
export interface CameraProgram {
  active: number
  next: number | null
}

/** Small pictures of each camera for the control window, per side at most. */
export const CAMERA_THUMB_MAX_SIDE = 320

export interface CameraConfig {
  /** Capturing. Starts off: the camera light never comes on unasked. */
  enabled: boolean
  /** Chosen camera; null = the system default. */
  deviceId: string | null
  /** Its name, to find it again when the device id changes (another computer, a replug). */
  deviceLabel: string | null
  resolution: CameraResolution
  /** Flip left-right, like a mirror (what a DJ facing the camera expects). */
  mirror: boolean
  fit: CameraFit
  separation: Separation
  mask: MaskSettings
  /** The key for separation 'key' (chroma or luma); what it keys out is the room. */
  key: KeySettings
  /**
   * Show the camera frame the cut-out was made from, so they line up exactly (separation
   * 'person'). Costs about one camera frame of delay.
   */
  syncMask: boolean
  /** Hold the camera picture back this long (ms), to line it up with the music. */
  delayMs: number
  /** You, the DJ. */
  fg: CameraLayerConfig
  /** The room behind you; with separation off, the whole picture. */
  bg: RoomLayerConfig
  /** Cameras 2..5. The capture settings above belong to camera 1. */
  extras: ExtraCamera[]
  switching: CameraSwitching
}

export const DEFAULT_CAMERA_CONFIG: CameraConfig = {
  enabled: false,
  deviceId: null,
  deviceLabel: null,
  resolution: '720p',
  mirror: true,
  fit: 'cover',
  separation: 'person',
  mask: DEFAULT_MASK,
  key: { ...DEFAULT_KEY, mode: 'chroma' },
  syncMask: true,
  delayMs: 0,
  // You over the overlays (under a takeover), the room just above Background: Overlay A and B
  // clips play between the room and you.
  fg: { opacity: 1, blend: 'normal', muted: false, slot: 'aboveOverlayB' },
  bg: {
    opacity: 1,
    blend: 'normal',
    muted: false,
    slot: 'aboveBackground',
    fill: 'camera',
    color: [0, 0, 0],
    blur: 0.5,
  },
  extras: [],
  switching: DEFAULT_SWITCHING,
}

/** The camera numbers in use, in order. */
export function cameraInputs(config: CameraConfig): number[] {
  return [1, ...config.extras.map((e) => e.input)].sort((a, b) => a - b)
}

/** The lowest free camera number, or null when there are already MAX_CAMERAS. */
export function freeInput(config: CameraConfig): number | null {
  return EXTRA_INPUTS.find((n) => !config.extras.some((e) => e.input === n)) ?? null
}

/** The settings camera `input` runs with: the shared ones plus its own, or null if it's gone. */
export function configForInput(config: CameraConfig, input: number): CameraConfig | null {
  if (input === 1) return config
  const extra = config.extras.find((e) => e.input === input)
  if (!extra) return null
  const { deviceId, deviceLabel, mirror, separation } = extra
  // A room fill (nothing, or a color) is there to stand you on its own. A camera that isn't
  // separated would vanish behind it, so it shows its picture.
  const hidden = separation === 'off' && (config.bg.fill === 'none' || config.bg.fill === 'color')
  return {
    ...config,
    deviceId,
    deviceLabel,
    mirror,
    separation,
    bg: hidden ? { ...config.bg, fill: 'camera' } : config.bg,
  }
}

// ---- Status -------------------------------------------------------------------

export type CameraState = 'off' | 'starting' | 'running' | 'error'

export interface CameraStatus {
  state: CameraState
  /** The camera's name, when known. */
  label?: string
  /** The size the camera actually delivers. */
  width?: number
  height?: number
  /** Measured frames per second arriving from the camera. */
  fps?: number
  error?: string
  /** Finding you in the picture (separation 'person', camera on). */
  separation?: SeparationStatus
}

export interface SeparationStatus {
  state: 'loading' | 'running' | 'error'
  /** Masks per second. */
  fps?: number
  /** Time per mask in the worker, ms. */
  ms?: number
  /** Where the model runs. */
  delegate?: 'GPU' | 'CPU'
  error?: string
}

export interface CameraDevice {
  deviceId: string
  label: string
}

/**
 * The device to open for a config: the chosen id if it's present, else a camera with the same
 * name, else null (the system default). Device ids differ between machines and after replugs.
 */
export function pickCamera(devices: CameraDevice[], config: CameraConfig): string | null {
  if (config.deviceId && devices.some((d) => d.deviceId === config.deviceId)) return config.deviceId
  if (config.deviceLabel) {
    const byName = devices.find((d) => d.label === config.deviceLabel)
    if (byName) return byName.deviceId
  }
  return null
}

/**
 * The device for each of several cameras, never giving one device to two of them: ids first,
 * then names (two cameras of the same model share a name). null = not connected, or for
 * camera 1, the system default.
 */
export function assignCameras(
  devices: CameraDevice[],
  wanted: readonly Pick<CameraConfig, 'deviceId' | 'deviceLabel'>[],
): (string | null)[] {
  const used = new Set<string>()
  const out = wanted.map((w) => {
    if (!w.deviceId || used.has(w.deviceId)) return null
    if (!devices.some((d) => d.deviceId === w.deviceId)) return null
    used.add(w.deviceId)
    return w.deviceId
  })
  wanted.forEach((w, i) => {
    if (out[i] !== null || !w.deviceLabel) return
    const d = devices.find((x) => x.label === w.deviceLabel && !used.has(x.deviceId))
    if (!d) return
    used.add(d.deviceId)
    out[i] = d.deviceId
  })
  return out
}

// ---- Guards -----------------------------------------------------------------

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const inRange = (v: unknown, lo: number, hi: number): v is number => isNum(v) && v >= lo && v <= hi
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'
const isShortString = (v: unknown): v is string => typeof v === 'string' && v.length <= 512
const isOptString = (v: unknown) => v === undefined || isShortString(v)
const isOptNum = (v: unknown) => v === undefined || (isNum(v) && v >= 0)
const isRgb01 = (v: unknown): v is Rgb =>
  Array.isArray(v) && v.length === 3 && v.every((c) => inRange(c, 0, 1))

export function isCameraLayerConfig(v: unknown): v is CameraLayerConfig {
  return (
    isObj(v) &&
    inRange(v.opacity, 0, 1) &&
    BLEND_MODES.includes(v.blend as BlendMode) &&
    isBool(v.muted) &&
    CAMERA_SLOTS.includes(v.slot as CameraSlot)
  )
}

export function isRoomLayerConfig(v: unknown): v is RoomLayerConfig {
  return (
    isCameraLayerConfig(v) &&
    ROOM_FILLS.includes((v as unknown as Obj).fill as RoomFill) &&
    isRgb01((v as unknown as Obj).color) &&
    inRange((v as unknown as Obj).blur, 0, 1)
  )
}

export function isMaskSettings(v: unknown): v is MaskSettings {
  return (
    isObj(v) &&
    (Object.keys(MASK_RANGES) as (keyof MaskSettings)[]).every((k) =>
      inRange(v[k], MASK_RANGES[k].min, MASK_RANGES[k].max),
    )
  )
}

const isInput = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_CAMERAS
export const isCameraInput = isInput

function isExtraCameras(v: unknown): v is ExtraCamera[] {
  return (
    Array.isArray(v) &&
    v.length < MAX_CAMERAS &&
    v.every(
      (e) =>
        isObj(e) &&
        isInput(e.input) &&
        e.input !== 1 &&
        isShortString(e.deviceId) &&
        (e.deviceLabel === null || isShortString(e.deviceLabel)) &&
        isBool(e.mirror) &&
        SEPARATIONS.includes(e.separation as Separation),
    ) &&
    new Set(v.map((e: ExtraCamera) => e.input)).size === v.length
  )
}

function isCameraSwitching(v: unknown): v is CameraSwitching {
  return (
    isObj(v) &&
    isBool(v.enabled) &&
    SWITCH_BEATS.includes(v.everyBeats as SwitchBeats) &&
    SWITCH_ORDERS.includes(v.order as SwitchOrder) &&
    Array.isArray(v.skip) &&
    v.skip.length <= MAX_CAMERAS &&
    v.skip.every(isInput)
  )
}

export function isCameraProgram(v: unknown): v is CameraProgram {
  return isObj(v) && isInput(v.active) && (v.next === null || isInput(v.next))
}

export function isCameraConfig(v: unknown): v is CameraConfig {
  return (
    isObj(v) &&
    isBool(v.enabled) &&
    (v.deviceId === null || isShortString(v.deviceId)) &&
    (v.deviceLabel === null || isShortString(v.deviceLabel)) &&
    CAMERA_RESOLUTIONS.includes(v.resolution as CameraResolution) &&
    isBool(v.mirror) &&
    CAMERA_FITS.includes(v.fit as CameraFit) &&
    SEPARATIONS.includes(v.separation as Separation) &&
    isMaskSettings(v.mask) &&
    isKeySettings(v.key) &&
    isBool(v.syncMask) &&
    inRange(v.delayMs, 0, MAX_CAMERA_DELAY_MS) &&
    isCameraLayerConfig(v.fg) &&
    isRoomLayerConfig(v.bg) &&
    isExtraCameras(v.extras) &&
    isCameraSwitching(v.switching)
  )
}

/**
 * Camera settings from a set file, upgraded from older shapes, or null if damaged. Sets from
 * before the you / room split (Live Cam phase A) had one camera layer: it becomes the room, with
 * separation off, so the set looks the same as before.
 */
export function readCameraConfig(v: unknown): CameraConfig | null {
  if (isCameraConfig(v)) return v
  if (!isObj(v)) return null
  if (v.fg === undefined && isObj(v.layer)) {
    const { layer, slot, ...rest } = v
    const upgraded = {
      ...DEFAULT_CAMERA_CONFIG,
      ...rest,
      separation: 'off',
      bg: { ...DEFAULT_CAMERA_CONFIG.bg, ...layer, slot },
    }
    return isCameraConfig(upgraded) ? upgraded : null
  }
  // Sets from before sync and delay, or before several cameras: the newer settings take defaults.
  if (!isObj(v.fg) || !isObj(v.bg)) return null
  const filled = { ...DEFAULT_CAMERA_CONFIG, ...v }
  return isCameraConfig(filled) ? filled : null
}

const CAMERA_STATES: readonly CameraState[] = ['off', 'starting', 'running', 'error']

function isSeparationStatus(v: unknown): v is SeparationStatus {
  return (
    isObj(v) &&
    (v.state === 'loading' || v.state === 'running' || v.state === 'error') &&
    isOptNum(v.fps) &&
    isOptNum(v.ms) &&
    (v.delegate === undefined || v.delegate === 'GPU' || v.delegate === 'CPU') &&
    isOptString(v.error)
  )
}

export function isCameraStatus(v: unknown): v is CameraStatus {
  return (
    isObj(v) &&
    CAMERA_STATES.includes(v.state as CameraState) &&
    isOptString(v.label) &&
    isOptNum(v.width) &&
    isOptNum(v.height) &&
    isOptNum(v.fps) &&
    isOptString(v.error) &&
    (v.separation === undefined || isSeparationStatus(v.separation))
  )
}

export function isCameraDeviceList(v: unknown): v is CameraDevice[] {
  return (
    Array.isArray(v) &&
    v.length <= 64 &&
    v.every((d) => isObj(d) && isShortString(d.deviceId) && isShortString(d.label))
  )
}
