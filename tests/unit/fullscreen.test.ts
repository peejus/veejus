import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FullscreenControl, moveUntilLanded } from '../../src/main/fullscreen'

/** A window that animates for 500 ms, and turns down or ignores the first few requests. */
class FakeWindow extends EventEmitter {
  on_ = false
  asked: boolean[] = []
  refuse = 0
  ignore = 0
  isDestroyed = () => false
  isFullScreen = () => this.on_
  setFullScreen(v: boolean) {
    this.asked.push(v)
    if (this.ignore > 0) {
      this.ignore--
      return
    }
    const before = this.on_
    this.on_ = v
    if (this.refuse > 0) {
      this.refuse--
      setTimeout(() => (this.on_ = before), 16)
    } else {
      setTimeout(() => this.emit(v ? 'enter-full-screen' : 'leave-full-screen'), 500)
    }
  }
}

describe('fullscreen', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const run = async (p: Promise<boolean>, ms = 20_000) => {
    await vi.advanceTimersByTimeAsync(ms)
    return p
  }

  it('asks once when it works, and not at all when already there', async () => {
    const w = new FakeWindow()
    const f = new FullscreenControl(w)
    expect(await run(f.set(true))).toBe(true)
    expect(await run(f.set(true))).toBe(true)
    expect(w.asked).toEqual([true])
    expect(w.listenerCount('enter-full-screen')).toBe(0)
  })

  it('asks again when the change is turned down or ignored', async () => {
    for (const how of ['refuse', 'ignore'] as const) {
      const w = new FakeWindow()
      w[how] = 2
      expect(await run(new FullscreenControl(w).set(true))).toBe(true)
      expect(w.on_).toBe(true)
      expect(w.asked).toEqual([true, true, true])
    }
  })

  it('gives up in the end', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const w = new FakeWindow()
    w.refuse = 99
    expect(await run(new FullscreenControl(w).set(true))).toBe(false)
    expect(w.asked).toHaveLength(5)
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })

  it('a newer request stops the retries (Esc wins)', async () => {
    const w = new FakeWindow()
    w.refuse = 99
    const f = new FullscreenControl(w)
    const on = f.set(true)
    await vi.advanceTimersByTimeAsync(100)
    w.refuse = 0
    const off = f.set(false)
    expect(await run(off)).toBe(true)
    expect(await on).toBe(false)
    expect(w.on_).toBe(false)
  })

  it('moves again until the window lands on the other display, then stops', async () => {
    let at = 0
    const place = vi.fn(() => void at++)
    expect(await run(moveUntilLanded(place, () => at >= 3))).toBe(true)
    expect(place).toHaveBeenCalledTimes(3)
    expect(await run(moveUntilLanded(place, () => false))).toBe(false)
  })
})
