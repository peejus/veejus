import type { SeparationStatus } from '@shared/camera'
import type { Stage, StageTexture } from '../stage'
import type { SegmenterIn, SegmenterOut } from './segmenterMessages'

/** Where the bundled model and WASM runtime are served from (see main/mediaProtocol.ts). */
export const VISION_BASE = 'veejus-media://vision'
/** Width of the frames sent to the model (its input is 256×256); height keeps the aspect. */
const MASK_WIDTH = 256
/** At most this many masks a second (the camera's own rate also caps it). */
const MAX_MASKS_PER_S = 30
const STATS_EVERY_MS = 1000

/**
 * Finds you in the camera picture: sends small frames to the segmentation worker (one at a
 * time, so it never queues up) and keeps the latest mask in a texture for the compositor.
 * Everything is asynchronous; the render loop only ever uses the newest mask it has.
 */
export class Segmenter {
  private worker: Worker | null = null
  private status: SeparationStatus | null = null
  private inFlight = false
  /** Counts resets: a mask of a frame sent before the last one belongs to another picture. */
  private epoch = 0
  private sentEpoch = 0
  private lastSentAt = -Infinity
  private texture: StageTexture | null = null
  private textureGeneration = -1
  private pending: { data: Uint8Array; width: number; height: number; seq: number } | null = null
  /** The camera frame (CameraSource.frameSeq) the mask in the texture was made from. */
  maskSeq: number | null = null
  private hasMask = false
  smoothing = 0.4
  /** At most this many masks a second (the watchdog lowers it when frames drop). */
  maxPerSecond = MAX_MASKS_PER_S
  // Stats.
  private masksInWindow = 0
  private msInWindow = 0
  private windowStart = 0
  /** Masks received since start (tests). */
  masksReceived = 0
  lastMaskSize: { width: number; height: number } | null = null

  constructor(
    private readonly stage: Stage,
    private readonly onStatus: (status: SeparationStatus | null) => void,
  ) {}

  get running(): boolean {
    return this.worker !== null
  }

  get currentStatus(): SeparationStatus | null {
    return this.status ? { ...this.status } : null
  }

  private setStatus(s: SeparationStatus | null): void {
    this.status = s
    this.onStatus(s ? { ...s } : null)
  }

  start(): void {
    if (this.worker) return
    this.setStatus({ state: 'loading' })
    const worker = new Worker(new URL('./segmenter.worker.ts', import.meta.url), {
      type: 'module',
      name: 'veejus-segmenter',
    })
    worker.onmessage = (e: MessageEvent<SegmenterOut>) => this.onMessage(worker, e.data)
    worker.onerror = (e) => {
      if (worker !== this.worker) return
      this.setStatus({ state: 'error', error: e.message || 'The segmentation worker failed' })
    }
    this.worker = worker
    this.inFlight = false
    this.post({ type: 'init', base: VISION_BASE })
  }

  stop(): void {
    if (!this.worker) return
    this.worker.terminate()
    this.worker = null
    this.inFlight = false
    this.pending = null
    this.hasMask = false
    this.maskSeq = null
    this.lastMaskSize = null
    this.setStatus(null)
  }

  /** Forget the mask (new camera): you show again once the next one arrives. */
  reset(): void {
    this.epoch++
    this.hasMask = false
    this.pending = null
    this.maskSeq = null
    this.post({ type: 'reset' })
  }

  private post(msg: SegmenterIn, transfer: Transferable[] = []): void {
    this.worker?.postMessage(msg, transfer)
  }

  private onMessage(worker: Worker, msg: SegmenterOut): void {
    if (worker !== this.worker) return
    switch (msg.type) {
      case 'ready':
        this.windowStart = performance.now()
        this.masksInWindow = 0
        this.msInWindow = 0
        // The rate is reported once it has been measured.
        this.setStatus({ state: 'running', delegate: msg.delegate })
        break
      case 'error':
        this.inFlight = false
        this.setStatus({ ...this.status, state: 'error', error: msg.error })
        break
      case 'mask': {
        this.inFlight = false
        if (this.sentEpoch !== this.epoch) break
        this.pending = { data: msg.data, width: msg.width, height: msg.height, seq: msg.seq }
        this.masksReceived++
        this.lastMaskSize = { width: msg.width, height: msg.height }
        this.masksInWindow++
        this.msInWindow += msg.ms
        const now = performance.now()
        if (now - this.windowStart >= STATS_EVERY_MS && this.status?.state === 'running') {
          const fps = Math.round((this.masksInWindow * 1000) / (now - this.windowStart))
          const ms = Math.round((this.msInWindow / Math.max(1, this.masksInWindow)) * 10) / 10
          this.windowStart = now
          this.masksInWindow = 0
          this.msInWindow = 0
          this.setStatus({ ...this.status, fps, ms })
        }
        break
      }
    }
  }

  /**
   * Called each output frame with the newest camera frame (`seq` numbers it): sends it to the
   * model when the worker is free and the frame is new. Returns true if it sent the frame.
   */
  feed(
    source: HTMLVideoElement | ImageBitmap,
    seq: number,
    newCameraFrame: boolean,
    now: number,
  ): boolean {
    if (!this.worker || this.status?.state !== 'running' || this.inFlight || !newCameraFrame)
      return false
    if (now - this.lastSentAt < 1000 / this.maxPerSecond - 2) return false
    const w = source instanceof HTMLVideoElement ? source.videoWidth : source.width
    const h = source instanceof HTMLVideoElement ? source.videoHeight : source.height
    if (w <= 0 || h <= 0) return false
    this.inFlight = true
    this.lastSentAt = now
    const epoch = (this.sentEpoch = this.epoch)
    const worker = this.worker
    const height = Math.max(16, Math.round((MASK_WIDTH * h) / w))
    createImageBitmap(source, {
      resizeWidth: MASK_WIDTH,
      resizeHeight: height,
      resizeQuality: 'low',
    })
      .then((frame) => {
        if (worker !== this.worker) return frame.close()
        if (epoch !== this.epoch) {
          this.inFlight = false
          return frame.close()
        }
        this.post({ type: 'frame', frame, ts: now, seq, smoothing: this.smoothing }, [frame])
      })
      .catch(() => {
        if (worker === this.worker) this.inFlight = false
      })
    return true
  }

  /** The latest mask as a texture (uploading a new one if it arrived), or null if none yet. */
  maskTexture(): StageTexture | null {
    if (!this.worker || !this.stage.ready) return null
    if (!this.texture || this.textureGeneration !== this.stage.generation) {
      this.texture = this.stage.createMaskTexture()
      this.textureGeneration = this.stage.generation
      this.hasMask = false
    }
    const tex = this.texture
    if (!tex) return null
    if (this.pending) {
      const p = this.pending
      this.pending = null
      this.stage.uploadMask(tex, p.data, p.width, p.height)
      this.hasMask = true
      this.maskSeq = p.seq
    }
    return this.hasMask ? tex : null
  }
}
