import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_CAMERA_CONFIG,
  assignCameras,
  cameraInputs,
  configForInput,
  freeInput,
  type CameraConfig,
  type CameraDevice,
  type CameraLayerConfig,
  type CameraProgram,
  type CameraStatus,
  type CameraSwitching,
  type ExtraCamera,
  type MaskSettings,
  type RoomLayerConfig,
} from '@shared/camera'
import type { KeySettings } from '@shared/layers'
import { isOutputToControl } from '@shared/protocol'
import { bridge } from './bridge'

export interface CameraThumb {
  input: number
  width: number
  height: number
  pixels: Uint8Array
}

const OFF: CameraStatus = { state: 'off' }

export interface CameraLink {
  config: CameraConfig
  /** Camera 1's status. */
  status: CameraStatus
  /** Every camera's status, by its number. */
  statuses: Record<number, CameraStatus>
  /** The status of the camera showing. */
  showing: CameraStatus
  /** Which camera is showing, and which is up next. */
  program: CameraProgram
  /** The device each camera uses (null: none, or for camera 1 the system default). */
  assigned: Record<number, string | null>
  /** Add a camera showing `device`, if there's room for another. */
  addCamera(device: CameraDevice): void
  removeCamera(input: number): void
  setExtra(input: number, patch: Partial<Omit<ExtraCamera, 'input'>>): void
  setSwitching(patch: Partial<CameraSwitching>): void
  /** Cut to a camera on the next beat. */
  cut(input: number | 'next'): void
  /** Ask for small pictures of the cameras (while they're on screen). */
  setThumbs(enabled: boolean): void
  onThumb(listener: (thumb: CameraThumb) => void): () => void
  devices: CameraDevice[]
  set(
    patch: Partial<Omit<CameraConfig, 'fg' | 'bg' | 'mask' | 'key' | 'extras' | 'switching'>>,
  ): void
  /** You (the DJ). */
  setFg(patch: Partial<CameraLayerConfig>): void
  /** The room. */
  setBg(patch: Partial<RoomLayerConfig>): void
  setMask(patch: Partial<MaskSettings>): void
  setKey(patch: Partial<KeySettings>): void
  /** Choose a camera (null = the system default). */
  chooseDevice(device: CameraDevice | null): void
  refreshDevices(): void
  /** Replace the settings (opening a set). The camera is never switched on by this. */
  load(config: CameraConfig | null): void
}

/** Live camera settings (owned here, mirrored to the output) and the output's camera status. */
export function useCamera(): CameraLink {
  const [config, setConfig] = useState<CameraConfig>(DEFAULT_CAMERA_CONFIG)
  const [statuses, setStatuses] = useState<Record<number, CameraStatus>>({})
  const [program, setProgram] = useState<CameraProgram>({ active: 1, next: null })
  const thumbListeners = useRef(new Set<(t: CameraThumb) => void>())
  const thumbsOn = useRef(false)
  const [devices, setDevices] = useState<CameraDevice[]>([])
  const latest = useRef(config)
  useEffect(() => {
    latest.current = config
  })

  useEffect(() => {
    const push = () => {
      bridge.sendToOutput({ type: 'setCamera', config: latest.current })
      bridge.sendToOutput({ type: 'requestCameraDevices' })
      bridge.sendToOutput({ type: 'setCameraThumbs', enabled: thumbsOn.current })
    }
    const off = bridge.onOutputMessage((msg) => {
      if (!isOutputToControl(msg)) return
      if (msg.type === 'cameraStatus') setStatuses((s) => ({ ...s, [msg.input ?? 1]: msg.status }))
      else if (msg.type === 'cameraProgram') setProgram(msg.program)
      else if (msg.type === 'cameraThumb') for (const l of thumbListeners.current) l(msg)
      else if (msg.type === 'cameraDevices') setDevices(msg.devices)
      else if (msg.type === 'outputReady') push()
    })
    push()
    return off
  }, [])

  const update = useCallback((fn: (prev: CameraConfig) => CameraConfig) => {
    setConfig((prev) => {
      const next = fn(prev)
      bridge.sendToOutput({ type: 'setCamera', config: next })
      return next
    })
  }, [])

  const set = useCallback(
    (patch: Partial<Omit<CameraConfig, 'fg' | 'bg' | 'mask' | 'key' | 'extras' | 'switching'>>) =>
      update((prev) => ({ ...prev, ...patch })),
    [update],
  )
  const setFg = useCallback(
    (patch: Partial<CameraLayerConfig>) =>
      update((prev) => ({ ...prev, fg: { ...prev.fg, ...patch } })),
    [update],
  )
  const setBg = useCallback(
    (patch: Partial<RoomLayerConfig>) =>
      update((prev) => ({ ...prev, bg: { ...prev.bg, ...patch } })),
    [update],
  )
  const setMask = useCallback(
    (patch: Partial<MaskSettings>) =>
      update((prev) => ({ ...prev, mask: { ...prev.mask, ...patch } })),
    [update],
  )
  const setKey = useCallback(
    (patch: Partial<KeySettings>) =>
      update((prev) => ({ ...prev, key: { ...prev.key, ...patch } })),
    [update],
  )
  const chooseDevice = useCallback(
    (d: CameraDevice | null) =>
      update((prev) => ({ ...prev, deviceId: d?.deviceId ?? null, deviceLabel: d?.label ?? null })),
    [update],
  )
  const refreshDevices = useCallback(
    () => bridge.sendToOutput({ type: 'requestCameraDevices' }),
    [],
  )
  const load = useCallback(
    (c: CameraConfig | null) =>
      update(() => ({ ...structuredClone(c ?? DEFAULT_CAMERA_CONFIG), enabled: false })),
    [update],
  )

  const status = statuses[1] ?? OFF
  const assigned = useMemo(() => {
    const inputs = cameraInputs(config)
    const ids = assignCameras(
      devices,
      inputs.map((n) => configForInput(config, n)!),
    )
    return Object.fromEntries(inputs.map((n, i) => [n, ids[i] ?? null]))
  }, [config, devices])

  const addCamera = useCallback(
    (d: CameraDevice) =>
      update((prev) => {
        const input = freeInput(prev)
        if (input === null) return prev
        // Camera 1 on "system default" is fixed to the device it has, so no camera takes another's.
        const first = prev.deviceId
          ? null
          : (devices.find((x) => x.label === status.label && x.deviceId !== d.deviceId) ??
            devices.find(
              (x) =>
                x.deviceId !== d.deviceId && !prev.extras.some((e) => e.deviceId === x.deviceId),
            ))
        return {
          ...prev,
          ...(first ? { deviceId: first.deviceId, deviceLabel: first.label } : {}),
          extras: [
            ...prev.extras,
            // The crowd isn't looking in a mirror, and is the whole picture.
            {
              input,
              deviceId: d.deviceId,
              deviceLabel: d.label,
              mirror: false,
              separation: 'off' as const,
            },
          ].sort((a, b) => a.input - b.input),
        }
      }),
    [update, devices, status.label],
  )
  const removeCamera = useCallback(
    (input: number) =>
      update((prev) => ({
        ...prev,
        extras: prev.extras.filter((e) => e.input !== input),
        // A camera added later under this number takes part again.
        switching: { ...prev.switching, skip: prev.switching.skip.filter((n) => n !== input) },
      })),
    [update],
  )
  const setExtra = useCallback(
    (input: number, patch: Partial<Omit<ExtraCamera, 'input'>>) =>
      update((prev) => ({
        ...prev,
        extras: prev.extras.map((e) => (e.input === input ? { ...e, ...patch } : e)),
      })),
    [update],
  )
  const setSwitching = useCallback(
    (patch: Partial<CameraSwitching>) =>
      update((prev) => ({ ...prev, switching: { ...prev.switching, ...patch } })),
    [update],
  )
  const cut = useCallback(
    (input: number | 'next') => bridge.sendToOutput({ type: 'cutCamera', input }),
    [],
  )
  const setThumbs = useCallback((enabled: boolean) => {
    thumbsOn.current = enabled
    bridge.sendToOutput({ type: 'setCameraThumbs', enabled })
  }, [])
  const onThumb = useCallback((listener: (t: CameraThumb) => void) => {
    thumbListeners.current.add(listener)
    return () => void thumbListeners.current.delete(listener)
  }, [])

  return {
    config,
    status,
    statuses,
    showing: statuses[program.active] ?? OFF,
    program,
    assigned,
    addCamera,
    removeCamera,
    setExtra,
    setSwitching,
    cut,
    setThumbs,
    onThumb,
    devices,
    set,
    setFg,
    setBg,
    setMask,
    setKey,
    chooseDevice,
    refreshDevices,
    load,
  }
}
