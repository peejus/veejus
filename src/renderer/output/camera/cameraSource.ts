import {
  DEFAULT_CAMERA_CONFIG,
  pickCamera,
  resolutionSize,
  type CameraConfig,
  type CameraDevice,
  type CameraStatus,
  type SeparationStatus,
} from '@shared/camera'
import type { Stage, StageTexture } from '../stage'

export interface CameraEvents {
  onStatus(status: CameraStatus): void
  onDevices(devices: CameraDevice[]): void
}

/** How often the measured camera frame rate is refreshed in the status, ms. */
const FPS_WINDOW_MS = 1000

/**
 * The live camera: opens the chosen device, keeps a playing <video> of it, and uploads each
 * new camera frame into a texture when the output draws. Capture never blocks the render loop:
 * until a first frame arrives (or after an error) there's simply nothing to draw.
 */
export class CameraSource {
  private config: CameraConfig = { ...DEFAULT_CAMERA_CONFIG }
  private readonly video: HTMLVideoElement
  private stream: MediaStream | null = null
  /** Bumped on every (re)start or stop, so a slow getUserMedia can't revive an old one. */
  private token = 0
  /** The capture the current stream was opened for (device / resolution). */
  private openedKey = ''
  private status: CameraStatus = { state: 'off' }
  private separation: SeparationStatus | null = null
  private devices: CameraDevice[] = []
  private texture: StageTexture | null = null
  private textureGeneration = -1
  private hasTexture = false
  private newFrame = false
  private mipmapped = false
  /** Counts camera frames as they arrive (the segmenter feeds on new ones). */
  frameSeq = 0
  private frameWatch = 0
  private framesInWindow = 0
  private windowStart = 0
  private fps = 0

  constructor(
    private readonly stage: Stage,
    private readonly events: CameraEvents,
  ) {
    this.video = document.createElement('video')
    this.video.muted = true
    this.video.playsInline = true
    navigator.mediaDevices?.addEventListener('devicechange', () => void this.onDeviceChange())
  }

  get currentStatus(): CameraStatus {
    return { ...this.status }
  }

  get currentConfig(): CameraConfig {
    return this.config
  }

  /** The playing camera video (frames for the segmenter). */
  get element(): HTMLVideoElement {
    return this.video
  }

  /** The camera's frame size, once frames arrive. */
  get size(): { width: number; height: number } {
    return { width: this.video.videoWidth, height: this.video.videoHeight }
  }

  /** Apply new settings; reopens the camera only when what is captured changed. */
  setConfig(config: CameraConfig): void {
    this.config = structuredClone(config)
    if (!config.enabled) {
      if (this.stream || this.status.state !== 'off') this.stop()
      return
    }
    // Off → on, or another device / resolution. (After an error, mix changes such as opacity
    // don't retry; turning the camera off and on, or plugging one in, does.)
    if (this.captureKey() !== this.openedKey) void this.start()
  }

  private captureKey(): string {
    const c = this.config
    return JSON.stringify([c.deviceId, c.deviceLabel, c.resolution])
  }

  private setStatus(status: CameraStatus): void {
    const { separation: _drop, ...rest } = status
    void _drop
    this.status = this.separation ? { ...rest, separation: this.separation } : rest
    this.events.onStatus({ ...this.status })
  }

  /** The segmenter's state, reported as part of the camera's status. */
  setSeparation(s: SeparationStatus | null): void {
    this.separation = s
    this.setStatus(this.status)
  }

  private async start(retried = false): Promise<void> {
    const token = ++this.token
    this.release()
    this.openedKey = this.captureKey()
    this.setStatus({ state: 'starting' })
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('No camera support')
      await this.listDevices()
      if (token !== this.token) return
      // Found by id or name: open exactly that one. Otherwise prefer the saved id, falling back
      // to the default (before permission, device names and ids may not be readable yet).
      const picked = pickCamera(this.devices, this.config)
      const wanted = picked ?? this.config.deviceId
      const { width, height } = resolutionSize(this.config.resolution)
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          deviceId: picked ? { exact: picked } : wanted ? { ideal: wanted } : undefined,
          width: { ideal: width },
          height: { ideal: height },
          frameRate: { ideal: 60 },
        },
      })
      if (token !== this.token) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      this.stream = stream
      const track = stream.getVideoTracks()[0]
      track?.addEventListener('ended', () => {
        if (token !== this.token) return
        this.release()
        this.setStatus({ state: 'error', label: track.label, error: 'Camera disconnected' })
      })
      this.video.srcObject = stream
      await this.video.play()
      if (token !== this.token) return
      this.watchFrames(token)
      const s = track?.getSettings() ?? {}
      this.setStatus({
        state: 'running',
        label: track?.label || 'Camera',
        width: s.width ?? this.video.videoWidth,
        height: s.height ?? this.video.videoHeight,
        fps: s.frameRate !== undefined ? Math.round(s.frameRate) : undefined,
      })
      // Now that permission is granted, device names are readable: if that shows the chosen
      // camera is another one than we got, open it instead (once).
      await this.listDevices()
      if (token !== this.token) return
      const better = pickCamera(this.devices, this.config)
      if (!retried && !picked && better && better !== s.deviceId) void this.start(true)
    } catch (err) {
      if (token !== this.token) return
      this.release()
      this.setStatus({ state: 'error', error: describeError(err) })
    }
  }

  private stop(): void {
    this.token++
    this.release()
    this.openedKey = ''
    this.setStatus({ state: 'off' })
  }

  private release(): void {
    if (this.frameWatch) this.video.cancelVideoFrameCallback(this.frameWatch)
    this.frameWatch = 0
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.video.srcObject = null
    this.hasTexture = false
    this.newFrame = false
    this.fps = 0
  }

  /** Mark new camera frames for upload and measure the rate they arrive at. */
  private watchFrames(token: number): void {
    this.windowStart = performance.now()
    this.framesInWindow = 0
    const onFrame = (now: number) => {
      if (token !== this.token) return
      this.newFrame = true
      this.frameSeq++
      this.framesInWindow++
      const elapsed = now - this.windowStart
      if (elapsed >= FPS_WINDOW_MS) {
        const fps = Math.round((this.framesInWindow * 1000) / elapsed)
        this.windowStart = now
        this.framesInWindow = 0
        if (fps !== this.fps && this.status.state === 'running') {
          this.fps = fps
          this.setStatus({
            ...this.status,
            fps,
            width: this.video.videoWidth,
            height: this.video.videoHeight,
          })
        }
      }
      this.frameWatch = this.video.requestVideoFrameCallback(onFrame)
    }
    this.frameWatch = this.video.requestVideoFrameCallback(onFrame)
  }

  /**
   * The texture holding the latest camera frame, uploading a new one if it arrived since the
   * last call; null when there's nothing to show yet. Call once per drawn frame. With
   * `mipmaps`, the texture also gets mipmaps (for blurring the room).
   */
  frameTexture(mipmaps = false): StageTexture | null {
    if (this.status.state !== 'running' || !this.stage.ready) return null
    if (!this.texture || this.textureGeneration !== this.stage.generation) {
      this.texture = this.stage.createTexture()
      this.textureGeneration = this.stage.generation
      this.hasTexture = false
      this.mipmapped = false
    }
    const tex = this.texture
    if (!tex) return null
    const w = this.video.videoWidth
    const h = this.video.videoHeight
    const uploaded = w > 0 && h > 0 && (this.newFrame || !this.hasTexture)
    if (uploaded) {
      this.stage.upload(tex, this.video, w, h)
      this.newFrame = false
      this.hasTexture = true
    }
    // A new frame replaces level 0, so its mipmaps are rebuilt; switching off goes back to
    // plain sampling (stale mip levels would make the texture incomplete).
    if (this.hasTexture && mipmaps && (uploaded || !this.mipmapped)) {
      this.stage.setMipmaps(tex, true)
      this.mipmapped = true
    } else if (this.mipmapped && (!mipmaps || uploaded)) {
      this.stage.setMipmaps(tex, false)
      this.mipmapped = false
    }
    return this.hasTexture ? tex : null
  }

  async listDevices(): Promise<CameraDevice[]> {
    try {
      const all = await navigator.mediaDevices.enumerateDevices()
      this.devices = all
        .filter((d) => d.kind === 'videoinput' && d.deviceId)
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }))
    } catch {
      this.devices = []
    }
    this.events.onDevices(this.devices)
    return this.devices
  }

  /** A camera was plugged in or removed: refresh the list, and retry if ours came back. */
  private async onDeviceChange(): Promise<void> {
    await this.listDevices()
    if (this.config.enabled && this.status.state === 'error') void this.start()
  }
}

const isMac = /Mac/.test(navigator.userAgent)

function describeError(err: unknown): string {
  if (err instanceof DOMException) {
    switch (err.name) {
      case 'NotAllowedError':
      case 'SecurityError':
        return isMac
          ? 'Camera access is off. Allow Veejus in System Settings → Privacy & Security → Camera, then try again.'
          : 'Camera access was denied. Check Windows Settings → Privacy & security → Camera.'
      case 'NotFoundError':
        return 'No camera found'
      case 'OverconstrainedError':
        return 'That camera is not available'
      case 'NotReadableError':
      case 'AbortError':
        return 'The camera is busy (another app may be using it) or unavailable'
    }
  }
  return err instanceof Error ? err.message : String(err)
}
