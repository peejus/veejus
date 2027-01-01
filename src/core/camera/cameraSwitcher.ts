import type { CameraProgram, CameraSwitching } from '@shared/camera'

/** What the switcher needs to know about the cameras on this frame. */
export interface SwitcherCameras {
  /** Every camera's number, in order. */
  inputs: readonly number[]
  /** The ones sending a picture. */
  live: readonly number[]
  /** The camera showing has failed (not merely starting). */
  activeFailed: boolean
}

/**
 * Decides which camera shows. Positions are in beats counted from bar 1, so a multi-beat
 * interval changes on bar lines. The next camera is chosen ahead of its cut, so the output can
 * get its cut-out and delay ready.
 */
export class CameraSwitcher {
  private active = 1
  /** A camera asked for by hand, and the beat it lands on. */
  private manual: { input: number; at: number } | null = null
  /** When the next automatic change lands. */
  private nextAt: number | null = null
  private every = 0
  private upcoming: number | null = null
  /** Shuffle: cameras not shown yet in this round, so none is left out for long. */
  private bag: number[] = []

  constructor(private readonly random: () => number = Math.random) {}

  /** The camera showing and the one up next. */
  get program(): CameraProgram {
    return { active: this.active, next: this.manual?.input ?? this.upcoming }
  }

  /** Beats until the next cut, or null when none is due. */
  beatsToCut(pos: number): number | null {
    const at = this.manual?.at ?? (this.upcoming === null ? null : this.nextAt)
    return at === null ? null : Math.max(0, at - pos)
  }

  /**
   * Cut to `input` on the next beat ('next': the camera after the one showing, or waiting).
   * `lead` is how many beats that camera needs to get ready; a beat sooner than that is passed up.
   */
  request(
    input: number | 'next',
    pos: number,
    cams: SwitcherCameras,
    lead: (input: number) => number = () => 0,
  ): void {
    const target =
      input === 'next' ? this.after(this.manual?.input ?? this.active, cams.live) : input
    if (target === null || !cams.inputs.includes(target)) return
    // Never cut from a picture to a camera that isn't sending one.
    if (target !== this.active && !cams.live.includes(target) && cams.live.includes(this.active))
      return
    if (target === this.active) {
      this.manual = null // changed their mind: stay here
      return
    }
    // Nothing is on screen to cut from: no need to wait for the beat.
    if (!cams.live.includes(this.active)) this.cutTo(target)
    else this.manual = { input: target, at: Math.floor(pos + lead(target)) + 1 }
  }

  /** Advance to beat position `pos`; `program.active` is the camera to show on this frame. */
  update(pos: number, cams: SwitcherCameras, s: CameraSwitching): void {
    if (!cams.inputs.includes(this.active)) this.cutTo(cams.inputs[0] ?? 1) // it was removed
    // The camera waiting for its cut was removed or has died: stay on the one showing.
    if (this.manual && !cams.live.includes(this.manual.input)) this.manual = null

    const rotation = cams.live.filter((n) => !s.skip.includes(n))
    const auto = s.enabled && rotation.some((n) => n !== this.active)

    // (Re)aim the next change when switching starts, its interval changes, or the clock jumps back.
    if (!auto) {
      this.nextAt = null
      this.upcoming = null
    } else if (
      this.nextAt === null ||
      this.every !== s.everyBeats ||
      this.nextAt - pos > s.everyBeats * 1.5 + 0.5
    ) {
      this.every = s.everyBeats
      this.nextAt = (Math.floor(pos / s.everyBeats) + 1) * s.everyBeats
    }

    const due = this.nextAt !== null && pos >= this.nextAt
    if (due) this.nextAt = (Math.floor(pos / s.everyBeats) + 1) * s.everyBeats

    // By hand wins over automatic when both land together.
    if (this.manual) {
      if (this.manual.at - pos > 2) this.manual.at = Math.floor(pos) + 1
      if (pos >= this.manual.at) {
        this.cutTo(this.manual.input)
        // Let a camera chosen by hand stay a while: skip a change that is almost due.
        while (this.nextAt !== null && this.nextAt - pos < s.everyBeats / 2)
          this.nextAt += s.everyBeats
      }
    } else if (due || (auto && cams.activeFailed)) {
      const to = this.valid(this.upcoming, rotation) ? this.upcoming : this.choose(rotation, s)
      if (to !== null) this.cutTo(to)
    }

    if (!auto) return
    if (!this.valid(this.upcoming, rotation)) this.upcoming = this.choose(rotation, s)
  }

  private valid(input: number | null, rotation: readonly number[]): boolean {
    return input !== null && input !== this.active && rotation.includes(input)
  }

  private cutTo(input: number): void {
    this.active = input
    this.manual = null
    this.upcoming = null
    this.bag = this.bag.filter((n) => n !== input)
  }

  private choose(rotation: readonly number[], s: CameraSwitching): number | null {
    if (s.order === 'inOrder') return this.after(this.active, rotation)
    const others = rotation.filter((n) => n !== this.active)
    let left = this.bag.filter((n) => others.includes(n))
    if (left.length === 0) left = this.bag = [...others]
    return left[Math.floor(this.random() * left.length)] ?? null
  }

  /** The next camera in number order, wrapping round; null if there's no other. */
  private after(input: number, among: readonly number[]): number | null {
    const others = among.filter((n) => n !== input)
    return others.find((n) => n > input) ?? others[0] ?? null
  }
}
