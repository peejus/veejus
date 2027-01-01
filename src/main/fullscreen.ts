/** The parts of a BrowserWindow this needs (so it can be tested without one). */
export interface FullscreenWindow {
  isDestroyed(): boolean
  isFullScreen(): boolean
  setFullScreen(on: boolean): void
  once(event: 'enter-full-screen' | 'leave-full-screen', listener: () => void): unknown
  removeListener(event: 'enter-full-screen' | 'leave-full-screen', listener: () => void): unknown
}

const ATTEMPTS = 5
const POLL_MS = 50
/** A change usually takes about half a second on macOS; longer than this and it was ignored. */
const ATTEMPT_MS = 2000
/** Time for the window to settle before asking again. */
const RETRY_DELAY_MS = 250

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * Puts a window in and out of fullscreen, and makes sure it happened. macOS can turn a change
 * down without saying so while the window is still settling (just moved to another display, or
 * just shown): it starts, goes straight back, and never sends the event. Then it's asked again.
 * A newer request always wins over one still being retried.
 */
export class FullscreenControl {
  private latest = 0

  constructor(private readonly win: FullscreenWindow) {}

  /** Resolves true once the window is as asked; false if it couldn't be, or was overruled. */
  async set(target: boolean): Promise<boolean> {
    const request = ++this.latest
    const stale = () => request !== this.latest || this.win.isDestroyed()
    for (let i = 0; i < ATTEMPTS; i++) {
      if (i > 0) await sleep(RETRY_DELAY_MS)
      if (stale()) return false
      if (await this.attempt(target, stale)) return true
      if (stale()) return false
    }
    console.warn(`[veejus] fullscreen ${target ? 'on' : 'off'} did not take`)
    return false
  }

  toggle(): Promise<boolean> {
    return this.set(!this.win.isFullScreen())
  }

  /** Ask once, and wait until it's done (the event), undone, ignored or overruled. */
  private attempt(target: boolean, stale: () => boolean): Promise<boolean> {
    const { win } = this
    if (win.isFullScreen() === target) return Promise.resolve(true)
    const event = target ? 'enter-full-screen' : 'leave-full-screen'
    return new Promise((resolve) => {
      let changing = false
      let waited = 0
      const finish = (ok: boolean) => {
        clearInterval(timer)
        if (!win.isDestroyed()) win.removeListener(event, done)
        resolve(ok)
      }
      const done = () => finish(true)
      const timer = setInterval(() => {
        waited += POLL_MS
        if (stale()) return finish(false)
        // The window already reads as changed while it animates; reading as before again
        // means the change was turned down.
        const now = win.isFullScreen() === target
        if (changing && !now) return finish(false)
        changing = now
        if (waited >= ATTEMPT_MS) finish(now)
      }, POLL_MS)
      win.once(event, done)
      win.setFullScreen(target)
      changing = win.isFullScreen() === target
    })
  }
}

const LAND_TRIES = 30
const LAND_RETRY_MS = 100

/**
 * Moves a window with `place` until `landed`. Just after leaving fullscreen macOS keeps the
 * window on its old display for a moment, so a move then ends at that display's edge.
 */
export async function moveUntilLanded(place: () => void, landed: () => boolean): Promise<boolean> {
  for (let i = 0; i < LAND_TRIES; i++) {
    if (i > 0) await sleep(LAND_RETRY_MS)
    place()
    if (landed()) return true
  }
  return false
}
