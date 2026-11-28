import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DEFAULT_CAMERA_CONFIG,
  type CameraConfig,
  type CameraDevice,
  type CameraLayerConfig,
  type CameraStatus,
  type MaskSettings,
  type RoomLayerConfig,
} from '@shared/camera'
import type { KeySettings } from '@shared/layers'
import { isOutputToControl } from '@shared/protocol'
import { bridge } from './bridge'

export interface CameraLink {
  config: CameraConfig
  status: CameraStatus
  devices: CameraDevice[]
  set(patch: Partial<Omit<CameraConfig, 'fg' | 'bg' | 'mask' | 'key'>>): void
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
  const [status, setStatus] = useState<CameraStatus>({ state: 'off' })
  const [devices, setDevices] = useState<CameraDevice[]>([])
  const latest = useRef(config)
  useEffect(() => {
    latest.current = config
  })

  useEffect(() => {
    const push = () => {
      bridge.sendToOutput({ type: 'setCamera', config: latest.current })
      bridge.sendToOutput({ type: 'requestCameraDevices' })
    }
    const off = bridge.onOutputMessage((msg) => {
      if (!isOutputToControl(msg)) return
      if (msg.type === 'cameraStatus') setStatus(msg.status)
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
    (patch: Partial<Omit<CameraConfig, 'fg' | 'bg' | 'mask' | 'key'>>) =>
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

  return {
    config,
    status,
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
