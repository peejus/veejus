/**
 * Live camera ("Live Cam"): a camera pointed at the DJ, drawn as a layer that mixes with the
 * clip layers. Shared by control (settings UI), output (capture + compositing) and tests.
 *
 * Phase A draws the whole camera picture as one layer. Later phases split it into the DJ
 * (foreground) and the room (background), each with its own effects.
 */

import { BLEND_MODES, type BlendMode, type LayerId } from './layers'
import type { FitMode } from './protocol'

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

/** Where the camera sits in the layer stack. */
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
 * The clip layer the camera draws right after, or null to draw before every clip layer.
 * The camera is drawn in the order: Background, Overlay A, Overlay B, Takeover.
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

export interface CameraLayerConfig {
  opacity: number
  blend: BlendMode
  muted: boolean
}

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
  slot: CameraSlot
  layer: CameraLayerConfig
}

export const DEFAULT_CAMERA_CONFIG: CameraConfig = {
  enabled: false,
  deviceId: null,
  deviceLabel: null,
  resolution: '720p',
  mirror: true,
  fit: 'cover',
  slot: 'aboveBackground',
  layer: { opacity: 1, blend: 'normal', muted: false },
}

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

// ---- Guards -----------------------------------------------------------------

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const inRange = (v: unknown, lo: number, hi: number): v is number => isNum(v) && v >= lo && v <= hi
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'
const isShortString = (v: unknown): v is string => typeof v === 'string' && v.length <= 512
const isOptString = (v: unknown) => v === undefined || isShortString(v)
const isOptNum = (v: unknown) => v === undefined || (isNum(v) && v >= 0)

export function isCameraLayerConfig(v: unknown): v is CameraLayerConfig {
  return (
    isObj(v) &&
    inRange(v.opacity, 0, 1) &&
    BLEND_MODES.includes(v.blend as BlendMode) &&
    isBool(v.muted)
  )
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
    CAMERA_SLOTS.includes(v.slot as CameraSlot) &&
    isCameraLayerConfig(v.layer)
  )
}

const CAMERA_STATES: readonly CameraState[] = ['off', 'starting', 'running', 'error']

export function isCameraStatus(v: unknown): v is CameraStatus {
  return (
    isObj(v) &&
    CAMERA_STATES.includes(v.state as CameraState) &&
    isOptString(v.label) &&
    isOptNum(v.width) &&
    isOptNum(v.height) &&
    isOptNum(v.fps) &&
    isOptString(v.error)
  )
}

export function isCameraDeviceList(v: unknown): v is CameraDevice[] {
  return (
    Array.isArray(v) &&
    v.length <= 64 &&
    v.every((d) => isObj(d) && isShortString(d.deviceId) && isShortString(d.label))
  )
}
