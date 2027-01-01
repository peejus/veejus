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

/** How one of several cameras is opened. */
export interface CameraOptions {
  /** The device to open, out of those present (so no two cameras take the same one). */
  pick?(devices: CameraDevice[]): string | null
  /** Open only the picked camera: without it, say so rather than show the system default. */
  strict?(): boolean
  /** Frame rate asked of the camera. */
  frameRate?: number
}

/** How often the measured camera frame rate is refreshed in the status, ms. */
const FPS_WINDOW_MS = 1000
/** A running camera that sends nothing for this long counts as lost. */
const STALL_MS = 2000
/** When the camera is lost, its last frame stays this long, then fades out over FADE_MS. */
const HOLD_MS = 500
const FADE_MS = 1000
/** Buffered frames kept at most (half a second of delay at 60 fps, plus some). */
const MAX_BUFFERED = 40
/** When showing the frame the cut-out was made from, never fall further behind than this. */
const MAX_SYNC_LAG_FRAMES = 3

/** A copy of one camera frame, numbered like frameSeq, with when it arrived. */
interface BufferedFrame {
  seq: number
  at: number
  bitmap: ImageBitmap
}

/** How to choose the frame to show from the buffer. */
export interface FramePick {
  /** Show the frame from this long ago. */
  delayMs: number
  /** Show the frame the latest cut-out was made from (null: there is none yet). */
  syncSeq: number | null
}

/** How often a lost (or busy, or missing) camera is tried again, ms. */
export const RETRY_MS = 3000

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
  /** When the camera was lost (its last frame is held, then faded); null while it's fine. */
  private lostAt: number | null = null
  private lastFrameAt = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  /** Tries since the camera was last running (tests and diagnostics). */
  retries = 0
  /** Recent frames, oldest first, while buffering (camera delay, or cut-out sync). */
  private buffer: BufferedFrame[] = []
  private buffering = false
  /** The buffered frame the texture holds (-1: the texture holds the live video). */
  shownSeq = -1
  /** Counts camera frames as they arrive (the segmenter feeds on new ones). */
  frameSeq = 0
  private frameWatch = 0
  private framesInWindow = 0
  private windowStart = 0
  private fps = 0

  constructor(
    private readonly stage: Stage,
    private readonly events: CameraEvents,
    private readonly options: CameraOptions = {},
  ) {
    this.video = document.createElement('video')
    this.video.muted = true
    this.video.playsInline = true
    navigator.mediaDevices?.addEventListener('devicechange', this.onDeviceChange)
  }

  /** Stop for good and free everything (a camera that was removed). */
  dispose(): void {
    navigator.mediaDevices?.removeEventListener('devicechange', this.onDeviceChange)
    this.config = { ...this.config, enabled: false }
    this.stop()
    if (this.texture && this.textureGeneration === this.stage.generation)
      this.stage.deleteTexture(this.texture)
    this.texture = null
  }

  private pick(): string | null {
    return this.options.pick
      ? this.options.pick(this.devices)
      : pickCamera(this.devices, this.config)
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

  /**
   * Keep copies of recent frames (for the camera delay, or to show the frame the cut-out was
   * made from). Off, the texture always shows the live video.
   */
  setBuffering(on: boolean): void {
    if (on === this.buffering) return
    this.buffering = on
    if (!on) this.clearBuffer()
  }

  /** The newest buffered frame (what the segmenter should look at while buffering). */
  get newestBuffered(): BufferedFrame | null {
    return this.buffer[this.buffer.length - 1] ?? null
  }

  /** How many frames are buffered (tests). */
  get bufferedCount(): number {
    return this.buffer.length
  }

  private clearBuffer(): void {
    for (const f of this.buffer) f.bitmap.close()
    this.buffer = []
    this.shownSeq = -1
  }

  private bufferFrame(token: number, seq: number, at: number): void {
    createImageBitmap(this.video)
      .then((bitmap) => {
        if (token !== this.token || !this.buffering) return bitmap.close()
        this.buffer.push({ seq, at, bitmap })
        // Frames copied out of order (rare) are put back in order.
        if (this.buffer.length > 1 && this.buffer[this.buffer.length - 2]!.seq > seq)
          this.buffer.sort((a, b) => a.seq - b.seq)
        while (this.buffer.length > MAX_BUFFERED) this.buffer.shift()!.bitmap.close()
      })
      .catch(() => {})
  }

  /** The buffered frame to show for `pick`, dropping frames older than it. */
  private pickBuffered(pick: FramePick, now: number): BufferedFrame | null {
    const b = this.buffer
    if (b.length === 0) return null
    const newest = b[b.length - 1]!
    let chosen: BufferedFrame | null = null
    for (let i = b.length - 1; i >= 0; i--) {
      const f = b[i]!
      if (now - f.at < pick.delayMs) continue
      // Line up with the cut-out: its frame, unless the cut-out has fallen too far behind.
      if (pick.syncSeq !== null && newest.seq - pick.syncSeq <= MAX_SYNC_LAG_FRAMES)
        if (f.seq > pick.syncSeq) continue
      chosen = f
      break
    }
    // Not delayed enough yet (the delay just went up): hold the oldest.
    chosen ??= b[0]!
    // Older frames will never be shown again.
    while (b.length > 1 && b[0] !== chosen) b.shift()!.bitmap.close()
    return chosen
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

  /**
   * The camera stopped (unplugged, or no frames): keep its last frame on screen for a moment and
   * fade it out, report it, and try again every few seconds while it's switched on.
   */
  private lose(error: string, label?: string): void {
    this.token++
    if (this.frameWatch) this.video.cancelVideoFrameCallback(this.frameWatch)
    this.frameWatch = 0
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    // The texture keeps the last frame; the video element is left alone until the retry.
    this.lostAt = this.hasTexture ? performance.now() : null
    this.setStatus({ state: 'error', ...(label ? { label } : {}), error })
    this.scheduleRetry()
  }

  private scheduleRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      if (this.config.enabled && this.status.state === 'error') {
        this.retries++
        void this.start()
      }
    }, RETRY_MS)
  }

  /**
   * How much of the camera to show: 1 while it runs, and after it's lost 1 for a moment, then
   * fading to 0. Multiply the camera layers' opacity by it.
   */
  fade(now = performance.now()): number {
    if (this.status.state === 'running') return 1
    if (this.lostAt === null || !this.hasTexture) return 0
    const t = now - this.lostAt - HOLD_MS
    return t <= 0 ? 1 : Math.max(0, 1 - t / FADE_MS)
  }

  /** The camera was lost and its last frame is still on screen. */
  get fading(): boolean {
    return this.status.state !== 'running' && this.fade() > 0
  }

  private async start(retried = false): Promise<void> {
    const token = ++this.token
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.release()
    this.openedKey = this.captureKey()
    this.setStatus({ state: 'starting' })
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('No camera support')
      await this.listDevices()
      if (token !== this.token) return
      // Found by id or name: open exactly that one. Otherwise prefer the saved id, falling back
      // to the default (before permission, device names and ids may not be readable yet).
      const picked = this.pick()
      const wanted = picked ?? this.config.deviceId
      const strict = this.options.strict?.() ?? false
      if (strict && !picked && this.devices.length > 0)
        throw new DOMException('not connected', 'OverconstrainedError')
      const { width, height } = resolutionSize(this.config.resolution)
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          deviceId: picked
            ? { exact: picked }
            : wanted
              ? strict
                ? { exact: wanted }
                : { ideal: wanted }
              : undefined,
          width: { ideal: width },
          height: { ideal: height },
          frameRate: { ideal: this.options.frameRate ?? 60 },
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
        this.lose('Camera disconnected. Trying again…', track.label)
      })
      this.video.srcObject = stream
      await this.video.play()
      if (token !== this.token) return
      this.watchFrames(token)
      this.retries = 0
      this.lastFrameAt = performance.now()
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
      const better = this.pick()
      if (!retried && !picked && better && better !== s.deviceId) void this.start(true)
    } catch (err) {
      if (token !== this.token) return
      this.release()
      const { message, retry } = describeError(err)
      this.setStatus({ state: 'error', error: retry ? `${message}. Trying again…` : message })
      // A busy or missing camera may come back; a refused permission won't by itself.
      if (retry) this.scheduleRetry()
    }
  }

  private stop(): void {
    this.token++
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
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
    this.lostAt = null
    this.clearBuffer()
  }

  /** Mark new camera frames for upload and measure the rate they arrive at. */
  private watchFrames(token: number): void {
    this.windowStart = performance.now()
    this.framesInWindow = 0
    const onFrame = (now: number) => {
      if (token !== this.token) return
      this.newFrame = true
      this.lastFrameAt = performance.now()
      this.frameSeq++
      if (this.buffering) this.bufferFrame(token, this.frameSeq, this.lastFrameAt)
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
  frameTexture(mipmaps = false, pick: FramePick | null = null): StageTexture | null {
    if (!this.stage.ready) return null
    if (this.status.state !== 'running') {
      // Lost: the last frame, as it was, while it fades.
      return this.fade() > 0 && this.texture && this.textureGeneration === this.stage.generation
        ? this.texture
        : null
    }
    if (this.checkStall()) return this.frameTexture(mipmaps, pick)
    if (!this.texture || this.textureGeneration !== this.stage.generation) {
      this.texture = this.stage.createTexture()
      this.textureGeneration = this.stage.generation
      this.hasTexture = false
      this.mipmapped = false
    }
    const tex = this.texture
    if (!tex) return null
    let uploaded = false
    const frame = this.buffering && pick ? this.pickBuffered(pick, performance.now()) : null
    if (frame) {
      if (frame.seq !== this.shownSeq || !this.hasTexture) {
        this.stage.upload(tex, frame.bitmap, frame.bitmap.width, frame.bitmap.height)
        this.shownSeq = frame.seq
        this.hasTexture = true
        uploaded = true
      }
    } else if (!this.buffering || this.buffer.length === 0) {
      // Live (or buffering just started): the video's current frame.
      const w = this.video.videoWidth
      const h = this.video.videoHeight
      uploaded = w > 0 && h > 0 && (this.newFrame || !this.hasTexture || this.shownSeq !== -1)
      if (uploaded) {
        this.stage.upload(tex, this.video, w, h)
        this.newFrame = false
        this.hasTexture = true
        this.shownSeq = -1
      }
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

  /** Running, but no frames for a while (a capture card with no signal, a stuck driver)? */
  checkStall(): boolean {
    if (this.status.state !== 'running' || performance.now() - this.lastFrameAt <= STALL_MS)
      return false
    this.lose('No picture from the camera. Trying again…', this.status.label)
    return true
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
  private readonly onDeviceChange = async (): Promise<void> => {
    await this.listDevices()
    if (this.config.enabled && this.status.state === 'error') void this.start()
  }

  /** Tests: act as if the camera had been unplugged. */
  simulateLoss(): void {
    if (this.status.state === 'running') this.lose('Camera disconnected. Trying again…')
  }
}

const isMac = /Mac/.test(navigator.userAgent)

function describeError(err: unknown): { message: string; retry: boolean } {
  if (err instanceof DOMException) {
    switch (err.name) {
      case 'NotAllowedError':
      case 'SecurityError':
        return {
          message: isMac
            ? 'Camera access is off. Allow Veejus in System Settings → Privacy & Security → Camera, then try again.'
            : 'Camera access was denied. Check Windows Settings → Privacy & security → Camera.',
          retry: false,
        }
      case 'NotFoundError':
        return { message: 'No camera found', retry: true }
      case 'OverconstrainedError':
        return { message: 'That camera is not available', retry: true }
      case 'NotReadableError':
      case 'AbortError':
        return {
          message: 'The camera is busy (another app may be using it) or unavailable',
          retry: true,
        }
    }
  }
  return { message: err instanceof Error ? err.message : String(err), retry: false }
}
