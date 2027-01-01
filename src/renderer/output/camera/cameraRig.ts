import {
  DEFAULT_CAMERA_CONFIG,
  assignCameras,
  cameraInputs,
  configForInput,
  type CameraConfig,
  type CameraDevice,
  type CameraProgram,
  type CameraStatus,
} from '@shared/camera'
import { CameraSwitcher, type SwitcherCameras } from '@core/camera/cameraSwitcher'
import type { Stage } from '../stage'
import { CameraSource } from './cameraSource'
import { Segmenter } from './segmenter'
import type { ThumbIn, ThumbOut } from './thumbs.worker'

export interface CameraRigEvents {
  onStatus(input: number, status: CameraStatus): void
  onDevices(devices: CameraDevice[]): void
  onProgram(program: CameraProgram): void
  onThumb(thumb: ThumbOut): void
}

/** Get the next camera's cut-out and delay ready this long before its cut (plus the delay). */
const PREROLL_MS = 400
/** A cut by hand gives a person camera at least this long to find the first cut-out. */
const MASK_LEAD_MS = 150
/** A cut-out that hasn't been fed for this long no longer matches the picture. */
const STALE_MASK_MS = 300
/** A small picture is made this often, the cameras taking turns. */
const THUMB_EVERY_MS = 100
const THUMB_WIDTH = 192
/** Added cameras are asked for 30 fps: several at 60 can be more than a USB bus carries. */
const EXTRA_FRAME_RATE = 30

/** A person finder, and the camera it is working for. */
interface Finder {
  seg: Segmenter
  input: number | null
  lastFedSeq: number
  usedAt: number
}

/** Whether a camera keeps recent frames: for a delay, or to line the picture up with the cut-out. */
const buffers = (c: CameraConfig) =>
  c.enabled && (c.delayMs > 0 || (c.separation === 'person' && c.syncMask))

/**
 * Up to five live cameras feeding one pair of camera layers. All of them keep running, so a cut
 * only changes which one is drawn. `camera` is the one showing, and its `currentConfig` is the
 * shared settings with that camera's own (mirror, separation) filled in.
 */
export class CameraRig {
  private config: CameraConfig = DEFAULT_CAMERA_CONFIG
  private readonly sources = new Map<number, CameraSource>()
  private readonly switcher = new CameraSwitcher()
  /** Two at most: the camera showing, and the one up next. */
  private readonly finders: Finder[]
  private devicesSent = ''
  private programSent = ''
  private maxMasksPerSecond = 30
  private pos = 0
  private beatsPerMs = 0
  thumbsEnabled = false
  /** Set by the watchdog when frames drop. */
  thumbsPaused = false
  private thumbWorker: Worker | null = null
  private thumbBusy = false
  private lastThumbAt = 0
  private lastThumbInput = 0

  constructor(
    private readonly stage: Stage,
    private readonly events: CameraRigEvents,
  ) {
    this.finders = [0, 1].map(() => {
      const f: Finder = {
        seg: new Segmenter(stage, (s) => {
          if (f.input !== null) this.sources.get(f.input)?.setSeparation(s)
        }),
        input: null,
        lastFedSeq: -1,
        usedAt: -Infinity,
      }
      return f
    })
    this.sources.set(1, this.createSource(1))
  }

  /** The camera showing. */
  get camera(): CameraSource {
    return this.sources.get(this.switcher.program.active) ?? this.sources.get(1)!
  }

  /** The person finder working for the camera showing. */
  get seg(): Segmenter {
    const active = this.switcher.program.active
    return (this.finders.find((f) => f.input === active) ?? this.finders[0]!).seg
  }

  get program(): CameraProgram {
    return this.switcher.program
  }

  /** Every camera's number and state (status replies, tests). */
  statuses(): [number, CameraStatus][] {
    return [...this.sources].map(([input, s]) => [input, s.currentStatus])
  }

  source(input: number): CameraSource | undefined {
    return this.sources.get(input)
  }

  set maskRate(perSecond: number) {
    this.maxMasksPerSecond = perSecond
    for (const f of this.finders) f.seg.maxPerSecond = perSecond
  }
  get maskRate(): number {
    return this.maxMasksPerSecond
  }

  /** Bytes of camera pictures on the GPU, roughly. */
  get textureBytes(): number {
    let n = 0
    for (const s of this.sources.values()) n += s.size.width * s.size.height * 4
    return n
  }

  private createSource(input: number): CameraSource {
    return new CameraSource(
      this.stage,
      {
        onStatus: (status) => {
          // A camera (re)starting: the old mask doesn't fit the new picture.
          if (status.state === 'starting') this.finders.find((f) => f.input === input)?.seg.reset()
          this.events.onStatus(input, status)
        },
        onDevices: (devices) => this.sendDevices(devices),
      },
      {
        pick: (devices) => {
          const inputs = cameraInputs(this.config)
          const wanted = inputs.map((n) => configForInput(this.config, n)!)
          const assigned = assignCameras(devices, wanted)
          const mine = assigned[inputs.indexOf(input)]
          if (mine) return mine
          // Camera 1 on "system default", next to others: one that none of them uses.
          if (input === 1 && inputs.length > 1 && !this.config.deviceId)
            return devices.find((d) => !assigned.includes(d.deviceId))?.deviceId ?? null
          return null
        },
        strict: () => input !== 1 || this.config.extras.length > 0,
        ...(input === 1 ? {} : { frameRate: EXTRA_FRAME_RATE }),
      },
    )
  }

  /** Every camera lists the devices; pass a list on only when it changed. */
  private sendDevices(devices: CameraDevice[]): void {
    const key = JSON.stringify(devices)
    if (key === this.devicesSent) return
    this.devicesSent = key
    this.events.onDevices(devices)
  }

  /** List the devices, and report them even if nothing changed. */
  refreshDevices(): void {
    this.devicesSent = ''
    void this.sources.get(1)!.listDevices()
  }

  setConfig(config: CameraConfig): void {
    this.config = structuredClone(config)
    const inputs = cameraInputs(config)
    for (const [input, source] of this.sources) {
      if (inputs.includes(input)) continue
      for (const f of this.finders) if (f.input === input) f.input = null
      source.dispose()
      this.sources.delete(input)
    }
    for (const input of inputs) {
      let source = this.sources.get(input)
      if (!source) this.sources.set(input, (source = this.createSource(input)))
      source.setConfig(configForInput(config, input)!)
    }
    // Never leave a removed camera showing, even for a frame.
    this.switcher.update(this.pos, this.cameras(), config.switching)
    this.sendProgram()
  }

  /** Cut to a camera on the next beat. */
  cut(input: number | 'next'): void {
    this.switcher.request(input, this.pos, this.cameras(), (n) =>
      configForInput(this.config, n)?.separation === 'person' ? MASK_LEAD_MS * this.beatsPerMs : 0,
    )
    this.sendProgram()
  }

  private cameras(): SwitcherCameras {
    const inputs = cameraInputs(this.config)
    const state = (n: number) => this.sources.get(n)?.currentStatus.state
    return {
      inputs,
      live: inputs.filter((n) => state(n) === 'running'),
      activeFailed: state(this.switcher.program.active) === 'error',
    }
  }

  sendProgram(force = false): void {
    const program = this.switcher.program
    const key = JSON.stringify(program)
    if (!force && key === this.programSent) return
    this.programSent = key
    this.events.onProgram(program)
  }

  /**
   * Once per output frame, before drawing: change cameras if one is due at beat `pos` (counted
   * from bar 1), and keep the cut-outs and delay buffers of the cameras that need them.
   */
  update(now: number, pos: number, beatsPerMs: number): void {
    this.pos = pos
    this.beatsPerMs = beatsPerMs
    for (const s of this.sources.values()) s.checkStall()
    this.switcher.update(pos, this.cameras(), this.config.switching)
    this.sendProgram()

    const { active, next } = this.switcher.program
    const toCut = this.switcher.beatsToCut(pos)
    const soon =
      next !== null && toCut !== null && toCut / beatsPerMs <= PREROLL_MS + this.config.delayMs
        ? next
        : null
    for (const [input, s] of this.sources)
      s.setBuffering((input === active || input === soon) && buffers(s.currentConfig))
    this.updateFinders(now, active, soon)
    this.updateThumbs(now)
  }

  /** Does this camera need a person finder (running, or fading out after it was lost)? */
  private wantsFinder(input: number | null): boolean {
    const s = input === null ? undefined : this.sources.get(input)
    if (!s) return false
    const c = s.currentConfig
    return (
      c.enabled && c.separation === 'person' && (s.currentStatus.state === 'running' || s.fading)
    )
  }

  private updateFinders(now: number, active: number, soon: number | null): void {
    // Loading the model takes seconds, so finders stay loaded while cameras may need them (going
    // by the settings: a camera that keeps dropping out mustn't reload the model each time).
    const inputs = [...this.sources.keys()]
    const wanting = inputs.some((n) => this.wantsFinder(n))
      ? inputs.filter((n) => this.sources.get(n)!.currentConfig.separation === 'person').length
      : 0
    const loaded = this.finders.filter((f) => f.seg.running)
    // Let go of ones no longer needed, the showing camera's last.
    loaded.sort((a, b) => Number(a.input === active) - Number(b.input === active))
    for (const f of loaded.slice(0, Math.max(0, loaded.length - wanting))) {
      f.seg.stop()
      f.input = null
    }
    if (wanting === 0) return
    for (const input of [active, soon]) {
      if (input === null || !this.wantsFinder(input)) continue
      const f = this.finderFor(input, active, now)
      if (!f) continue
      f.usedAt = now
      this.feed(f, this.sources.get(input)!, now)
    }
    // With two person cameras, load the second finder before it's first needed.
    if (wanting > 1) for (const f of this.finders) if (!f.seg.running) f.seg.start()
  }

  /** The finder for a camera: its own if its cut-out is fresh, else a free one, started over. */
  private finderFor(input: number, active: number, now: number): Finder | null {
    let f = this.finders.find((x) => x.input === input)
    if (f) {
      if (now - f.usedAt > STALE_MASK_MS) f.seg.reset()
    } else {
      const free = this.finders.filter((x) => x.input === null || x.input !== active)
      f = free.find((x) => x.seg.running) ?? free[0]
      if (!f) return null
      if (f.input !== null) this.sources.get(f.input)?.setSeparation(null)
      f.input = input
      f.lastFedSeq = -1
      f.seg.reset()
      if (f.seg.running) this.sources.get(input)!.setSeparation(f.seg.currentStatus)
    }
    if (!f.seg.running) f.seg.start()
    return f
  }

  private feed(f: Finder, source: CameraSource, now: number): void {
    if (source.currentStatus.state !== 'running') return
    f.seg.smoothing = source.currentConfig.mask.smoothing
    // Buffering: feed the newest copied frame, so each mask names the exact frame it came from.
    const buffered = source.newestBuffered
    const seq = buffered ? buffered.seq : source.frameSeq
    const picture = buffered ? buffered.bitmap : source.element
    if (f.seg.feed(picture, seq, seq !== f.lastFedSeq, now)) f.lastFedSeq = seq
  }

  /** Send the control window a small picture of one camera at a time. */
  private updateThumbs(now: number): void {
    if (!this.thumbsEnabled || this.thumbsPaused || this.thumbBusy) return
    if (now - this.lastThumbAt < THUMB_EVERY_MS) return
    const { live } = this.cameras()
    const input = live.find((n) => n > this.lastThumbInput) ?? live[0]
    if (input === undefined) return
    this.lastThumbAt = now
    this.lastThumbInput = input
    const { width, height } = this.sources.get(input)!.size
    if (width <= 0 || height <= 0) return
    if (!this.thumbWorker) {
      this.thumbWorker = new Worker(new URL('./thumbs.worker.ts', import.meta.url), {
        type: 'module',
        name: 'veejus-camera-thumbs',
      })
      this.thumbWorker.onmessage = (e: MessageEvent<ThumbOut>) => {
        this.thumbBusy = false
        this.events.onThumb(e.data)
      }
      this.thumbWorker.onerror = () => (this.thumbBusy = false)
    }
    this.thumbBusy = true
    // Tall (phone) pictures keep the same width as others; their height stays within bounds.
    const scale = Math.min(THUMB_WIDTH / width, THUMB_WIDTH / height)
    createImageBitmap(this.sources.get(input)!.element, {
      resizeWidth: Math.max(1, Math.round(width * scale)),
      resizeHeight: Math.max(1, Math.round(height * scale)),
      resizeQuality: 'low',
    })
      .then((frame) => {
        const msg: ThumbIn = { input, frame }
        this.thumbWorker!.postMessage(msg, [frame])
      })
      .catch(() => (this.thumbBusy = false))
  }

  /** How many person finders are loaded, and who each works for (tests). */
  get finderInputs(): (number | null)[] {
    return this.finders.filter((f) => f.seg.running).map((f) => f.input)
  }
}
