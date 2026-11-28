import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import {
  FIXTURES,
  importPaths,
  launchApp,
  near,
  pad,
  readOutput,
  samplePixel,
  sendToOutput,
  type AppHandles,
} from './helpers'
import type { CameraConfig, CameraStatus } from '../../src/shared/camera'
import { defaultParams, emptyFxConfig, type EffectType, type FxConfig } from '../../src/shared/fx'

/**
 * Live Cam: the camera split into you and the room, mixed with the clip layers. Chromium's
 * fake camera stands in for a real one, with its permission prompt answered automatically:
 * a moving test pattern (no person in it), or a green-screen clip with a red "DJ" in the middle.
 */

interface CamLayerState {
  part: 'fg' | 'bg' | 'whole' | null
  opacity: number
  transform: { cx: number; cy: number; w: number; h: number } | null
}
interface CameraTestState {
  status: CameraStatus
  config: CameraConfig
  size: { width: number; height: number }
  layers: { camFg: CamLayerState; camBg: CamLayerState }
  masks: number
  maskSize: { width: number; height: number } | null
  hasMask: boolean
  youDrawn: boolean
  fade: number
  retries: number
  maskRateCap: number
  buffered: number
  shownSeq: number
  maskSeq: number | null
  frameSeq: number
}

const FAKE_CAMERA = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
const MAGENTA = [255, 0, 255]
const RED = [255, 0, 0]
const BLUE = [0, 0, 255]
const GREEN = [0, 255, 0]

const cam = async (output: Page) =>
  ((await readOutput(output)) as unknown as { camera: CameraTestState }).camera

async function turnOn(control: Page) {
  await control.getByTestId('view-livecam').click()
  await control.getByTestId('camera-toggle').click()
  await expect(control.getByTestId('camera-status')).toHaveAttribute('data-state', 'running', {
    timeout: 15_000,
  })
}

test.describe('the camera in the mix', () => {
  let h: AppHandles
  const px = () => samplePixel(h.output, 0.5, 0.5)

  test.describe.configure({ mode: 'serial' })

  test.beforeAll(async () => {
    h = await launchApp(FAKE_CAMERA)
    // A background no test-pattern pixel matches, so "the camera is drawn" is easy to see.
    await sendToOutput(h.control, { type: 'setBackground', color: [1, 0, 1] })
    await expect.poll(px).toEqual(expect.arrayContaining([255, 0, 255]))
  })

  test.afterAll(async () => {
    await h?.app.close()
  })

  test('the Live Cam tab replaces the show view; the camera starts off', async () => {
    const { control } = h
    await expect(control.getByTestId('livecam-view')).toHaveCount(0)
    await control.getByTestId('view-livecam').click()
    await expect(control.getByTestId('livecam-view')).toBeVisible()
    await expect(control.getByLabel('Mixer')).toBeHidden()
    await expect(control.getByTestId('camera-status')).toHaveAttribute('data-state', 'off')
    await expect(control.getByTestId('cam-dot')).toHaveCount(0)
    // The output preview and tempo stay in view.
    await expect(control.getByTestId('preview-canvas')).toBeVisible()
    expect((await cam(h.output)).status.state).toBe('off')
  })

  test('turning the camera on draws it over the background, mirrored and filling the screen', async () => {
    const { control } = h
    // The whole picture as the room, for now.
    await control.getByLabel('Separation').selectOption('off')
    await control.getByTestId('camera-toggle').click()
    await expect(control.getByTestId('camera-status')).toHaveAttribute('data-state', 'running', {
      timeout: 15_000,
    })
    await expect(control.getByTestId('cam-dot')).toHaveAttribute('aria-label', 'camera running')
    // The fake camera is listed by name now that access is granted.
    await expect
      .poll(async () => control.getByLabel('Camera device').locator('option').count())
      .toBeGreaterThan(1)

    await expect.poll(async () => (await cam(h.output)).layers.camBg.part).toBe('whole')
    const s = await cam(h.output)
    const canvas = (await readOutput(h.output)).canvas
    expect(s.size.width).toBeGreaterThan(0)
    expect(s.config.mirror).toBe(true)
    expect(s.layers.camFg.part).toBeNull()
    // Cover: at least as wide as the picture.
    expect(s.layers.camBg.transform!.w).toBeGreaterThanOrEqual(canvas.width - 1)
    await expect.poll(async () => near(await px(), MAGENTA, 30)).toBe(false)
  })

  test('mute and opacity mix the room like a layer', async () => {
    const { control } = h
    await control.getByRole('button', { name: 'Mute the room' }).click()
    await expect.poll(async () => near(await px(), MAGENTA)).toBe(true)
    await control.getByRole('button', { name: 'Mute the room' }).click()
    await expect.poll(async () => near(await px(), MAGENTA, 30)).toBe(false)
    await expect.poll(async () => (await cam(h.output)).layers.camBg.opacity).toBe(1)
  })

  test('position in the mix puts clips over or under the camera', async () => {
    const { control } = h
    await importPaths(control, [join(FIXTURES, 'keying', 'solid-red.png')])
    await control.getByRole('tab', { name: 'Show', exact: true }).click()
    await expect(pad(control, 'solid-red.png')).toHaveAttribute('data-state', 'ready', {
      timeout: 15_000,
    })
    const id = (await pad(control, 'solid-red.png').getAttribute('data-clip-id'))!
    await sendToOutput(control, {
      type: 'playClip',
      id,
      settings: { loop: true, speed: 1, fit: 'stretch' },
    })
    await control.getByTestId('view-livecam').click()

    // Default: above Background, so the camera covers the red clip.
    const where = control.getByLabel('The room position in the mix')
    await expect.poll(async () => near(await px(), RED, 30)).toBe(false)
    await where.selectOption('bottom')
    await expect.poll(async () => near(await px(), RED)).toBe(true)
    await where.selectOption('aboveBackground')
    await expect.poll(async () => near(await px(), RED, 30)).toBe(false)
    await sendToOutput(control, { type: 'stopClip' })
  })

  test('a solid-color room fill replaces the picture', async () => {
    const { control } = h
    await control.getByLabel('Room fill').selectOption('color')
    await control.getByLabel('Room color').fill('#0000ff')
    await expect.poll(async () => near(await px(), BLUE)).toBe(true)
    await control.getByLabel('Room fill').selectOption('blur')
    await expect.poll(async () => near(await px(), BLUE, 30)).toBe(false)
    await expect.poll(async () => near(await px(), MAGENTA, 30)).toBe(false)
    // Blurred, not black: the test pattern's green still shows (the mipmaps are complete).
    await expect.poll(async () => ((await px()) ?? [0, 0, 0])[1]!).toBeGreaterThan(60)
    await control.getByLabel('Room fill').selectOption('none')
    await expect.poll(async () => near(await px(), MAGENTA)).toBe(true)
    await control.getByLabel('Room fill').selectOption('camera')
  })

  test('finding you: the model loads, and masks arrive at the camera rate', async () => {
    const { control } = h
    await control.getByLabel('Separation').selectOption('person')
    await expect(control.getByTestId('separation-status')).toHaveAttribute(
      'data-state',
      'running',
      { timeout: 30_000 },
    )
    await expect
      .poll(async () => (await cam(h.output)).masks, { timeout: 10_000 })
      .toBeGreaterThan(10)
    const s = await cam(h.output)
    // Frames go to the model 256 wide, keeping the camera's 16:9 shape.
    expect(s.maskSize).toEqual({ width: 256, height: 144 })
    expect(s.status.separation?.state).toBe('running')
    expect(['GPU', 'CPU']).toContain(s.status.separation?.delegate)
    // Both layers draw apart. There's no person in the test pattern, so the room is all of it.
    await expect.poll(async () => (await cam(h.output)).layers.camFg.part).toBe('fg')
    expect(s.layers.camBg.part).toBe('bg')
    await expect.poll(async () => near(await px(), MAGENTA, 30)).toBe(false)
    await expect(control.getByTestId('separation-status')).toContainText('times a second')
    // The output keeps its frame rate with the model running.
    const fps = (await readOutput(h.output)).frameStats.fps
    expect(fps).toBeGreaterThan(50)
  })

  test('switching separation off stops the model', async () => {
    const { control } = h
    await control.getByLabel('Separation').selectOption('off')
    await expect.poll(async () => (await cam(h.output)).status.separation).toBeUndefined()
    await expect(control.getByTestId('separation-status')).toHaveCount(0)
    expect((await cam(h.output)).layers.camFg.part).toBeNull()
  })

  test('camera settings are saved with the set, but never saved as on', async () => {
    const { control } = h
    await control.getByLabel('Mirror the camera').uncheck()
    await control.getByLabel('Camera resolution').selectOption('480p')
    const saved = await control.evaluate(
      () =>
        (
          globalThis as unknown as { __veejusSet: { current(): { camera?: CameraConfig } } }
        ).__veejusSet.current().camera,
    )
    expect(saved).toMatchObject({
      enabled: false,
      mirror: false,
      resolution: '480p',
      separation: 'off',
    })
    await expect(control.getByTestId('camera-status')).toHaveAttribute('data-state', 'running', {
      timeout: 15_000,
    })
    await expect.poll(async () => (await cam(h.output)).config.mirror).toBe(false)
  })

  test('turning the camera off stops capture and clears the layers', async () => {
    const { control } = h
    await control.getByTestId('camera-toggle').click()
    await expect(control.getByTestId('camera-status')).toHaveAttribute('data-state', 'off')
    await expect(control.getByTestId('cam-dot')).toHaveCount(0)
    await expect.poll(async () => near(await px(), MAGENTA)).toBe(true)
    const s = await cam(h.output)
    expect(s.layers.camBg.part).toBeNull()
    expect(s.layers.camFg.part).toBeNull()
  })
})

test.describe('a green screen splits you from the room', () => {
  let h: AppHandles
  // The fixture: green, with a red square (the "DJ") in the middle.
  const you = () => samplePixel(h.output, 0.5, 0.5)
  const room = () => samplePixel(h.output, 0.1, 0.15)

  test.describe.configure({ mode: 'serial' })

  test.beforeAll(async () => {
    h = await launchApp([
      ...FAKE_CAMERA,
      `--use-file-for-fake-video-capture=${join(FIXTURES, 'camera', 'greenscreen.mjpeg')}`,
    ])
    await sendToOutput(h.control, { type: 'setBackground', color: [1, 0, 1] })
    await turnOn(h.control)
    await h.control.getByLabel('Separation').selectOption('key')
    await expect.poll(async () => (await cam(h.output)).layers.camFg.part).toBe('fg')
  })

  test.afterAll(async () => {
    await h?.app.close()
  })

  test('you are drawn over the room; the room as it is has a hole where you are', async () => {
    await expect.poll(async () => near(await you(), RED, 40)).toBe(true)
    await expect.poll(async () => near(await room(), GREEN, 40)).toBe(true)
    // Muting you shows the hole in the room: the background color.
    await h.control.getByRole('button', { name: 'Mute you' }).click()
    await expect.poll(async () => near(await you(), MAGENTA, 40)).toBe(true)
    await h.control.getByRole('button', { name: 'Mute you' }).click()
  })

  test('the room can be a color, or nothing, while you stay', async () => {
    const { control } = h
    await control.getByLabel('Room fill').selectOption('color')
    await control.getByLabel('Room color').fill('#0000ff')
    await expect.poll(async () => near(await room(), BLUE, 10)).toBe(true)
    await expect.poll(async () => near(await you(), RED, 40)).toBe(true)
    // A solid fill has no hole: muting you shows the fill.
    await control.getByRole('button', { name: 'Mute you' }).click()
    await expect.poll(async () => near(await you(), BLUE, 10)).toBe(true)
    await control.getByRole('button', { name: 'Mute you' }).click()
    await control.getByLabel('Room fill').selectOption('none')
    await expect.poll(async () => near(await room(), MAGENTA, 10)).toBe(true)
    await expect.poll(async () => near(await you(), RED, 40)).toBe(true)
  })

  test('clips play between the room and you', async () => {
    const { control } = h
    await control.getByLabel('Room fill').selectOption('color')
    await importPaths(control, [join(FIXTURES, 'keying', 'solid-gray.png')])
    await control.getByRole('tab', { name: 'Show', exact: true }).click()
    await expect(pad(control, 'solid-gray.png')).toHaveAttribute('data-state', 'ready', {
      timeout: 15_000,
    })
    const id = (await pad(control, 'solid-gray.png').getAttribute('data-clip-id'))!
    await control.getByTestId('view-livecam').click()
    // You above Overlay B, the room under Overlay A: a full-screen gray clip on Overlay A
    // covers the room but not you.
    await control.getByLabel('The room position in the mix').selectOption('bottom')
    await sendToOutput(control, {
      type: 'padPress',
      padId: 'A1',
      spec: {
        source: { kind: 'clip', clipId: id },
        mode: 'toggle',
        quantize: 'off',
        lengthBeats: 2,
        retriggerEvery: 'beat',
        fadeInBeats: 0,
        fadeOutBeats: 0,
        syncBeats: null,
        layer: 'overlayA',
        placement: {
          anchor: 'full',
          fit: 'stretch',
          size: 0.4,
          offsetX: 0,
          offsetY: 0,
          rotationDeg: 0,
          entrance: 'none',
          entranceBeats: 0.5,
        },
        key: {
          mode: 'none',
          color: [0, 1, 0],
          similarity: 0.3,
          smoothness: 0.1,
          spill: 0.5,
          threshold: 0.15,
          softness: 0.1,
          invert: false,
        },
      },
    })
    await expect.poll(async () => near(await room(), [128, 128, 128], 10)).toBe(true)
    await expect.poll(async () => near(await you(), RED, 40)).toBe(true)
    await sendToOutput(control, { type: 'stopAll' })
    await control.getByLabel('The room position in the mix').selectOption('aboveBackground')
  })

  test('effects apply to one camera layer only', async () => {
    // Invert the room: blue becomes yellow, you stay red.
    const config = emptyFxConfig()
    config.camBg.effects.push({ id: 'inv', type: 'invert', enabled: true, params: { amount: 1 } })
    await sendToOutput(h.control, { type: 'setFx', config })
    await expect.poll(async () => near(await room(), [255, 255, 0], 10)).toBe(true)
    await expect.poll(async () => near(await you(), RED, 40)).toBe(true)
    await sendToOutput(h.control, { type: 'setFx', config: emptyFxConfig() })
    await expect.poll(async () => near(await room(), BLUE, 10)).toBe(true)
  })

  test('the room effects button opens its chain in the context panel', async () => {
    const { control } = h
    await control.getByRole('button', { name: 'The room effects' }).click()
    await expect(control.getByTestId('context-panel')).toContainText('Cam: room')
    await control.getByRole('button', { name: 'The room effects' }).click()
  })

  // ---- Live Cam effects (Phase C) ------------------------------------------------
  // The room is a solid dark blue; you are the red square (fx 0.375..0.625, fy 0.25..0.75).

  const NAVY = [0, 0, 128]
  /** One effect on a camera layer, with some parameters changed (beat motion off by default). */
  const withEffect = (
    scope: 'camFg' | 'camBg',
    type: EffectType,
    params: Record<string, number> = {},
  ): FxConfig => {
    const config = emptyFxConfig()
    config[scope].effects.push({
      id: 't1',
      type,
      enabled: true,
      params: { ...defaultParams(type), ...params },
    })
    return config
  }
  const setFx = (config: FxConfig) => sendToOutput(h.control, { type: 'setFx', config })
  const at = (fx: number, fy: number) => samplePixel(h.output, fx, fy)
  const brightness = (p: number[] | null) => (p ? p[0]! + p[1]! + p[2]! : 0)

  test('Live Cam effects: the "you" image is drawn while you are separated', async () => {
    await h.control.getByLabel('Room fill').selectOption('color')
    await h.control.getByLabel('Room color').fill('#000080')
    await expect.poll(async () => near(await room(), NAVY, 10)).toBe(true)
    await expect.poll(async () => (await cam(h.output)).youDrawn).toBe(true)
  })

  test('neon outline glows just outside you, not far away', async () => {
    await setFx(withEffect('camFg', 'outline', { hue: 120, beats: 0 }))
    // Just above your top edge: green glow over the navy room.
    await expect.poll(async () => ((await at(0.5, 0.235)) ?? [0, 0, 0])[1]!).toBeGreaterThan(60)
    expect(near(await room(), NAVY, 10)).toBe(true)
    await expect.poll(async () => near(await you(), RED, 40)).toBe(true)
  })

  test('silhouette fills you with a color', async () => {
    await setFx(withEffect('camFg', 'silhouette', { light: 0 }))
    await expect.poll(async () => near(await you(), [0, 0, 0], 12)).toBe(true)
    await setFx(withEffect('camFg', 'silhouette', { light: 1 }))
    await expect.poll(async () => near(await you(), [255, 255, 255], 12)).toBe(true)
    expect(near(await room(), NAVY, 10)).toBe(true)
  })

  test('clones put copies of you to the sides', async () => {
    // Before: right of you is the room.
    await setFx(emptyFxConfig())
    await expect.poll(async () => near(await at(0.68, 0.5), NAVY, 10)).toBe(true)
    await setFx(withEffect('camFg', 'clones', { count: 1, spread: 0.15, beats: 0, amount: 1 }))
    await expect.poll(async () => near(await at(0.68, 0.5), NAVY, 30)).toBe(false)
    await expect.poll(async () => near(await at(0.32, 0.5), NAVY, 30)).toBe(false)
    await expect.poll(async () => near(await you(), RED, 40)).toBe(true)
  })

  test('aura rises off you, behind you', async () => {
    await setFx(withEffect('camFg', 'aura', { hue: 120 }))
    // Above you, the rising glow builds up.
    await expect.poll(async () => ((await at(0.5, 0.18)) ?? [0, 0, 0])[1]!).toBeGreaterThan(40)
    // You stay untinted on top.
    await expect.poll(async () => near(await you(), RED, 40)).toBe(true)
  })

  test('spotlight on the room darkens it far from you', async () => {
    await setFx(withEffect('camBg', 'spotlight', { amount: 1, beats: 0 }))
    await expect.poll(async () => brightness(await room())).toBeLessThan(25)
    // Right next to you the room stays lit.
    await expect.poll(async () => brightness(await at(0.5, 0.22))).toBeGreaterThan(60)
    await expect.poll(async () => near(await you(), RED, 40)).toBe(true)
  })

  test('Live Cam effects do nothing without separation', async () => {
    await setFx(withEffect('camBg', 'spotlight', { amount: 1, beats: 0 }))
    await h.control.getByLabel('Separation').selectOption('off')
    await expect.poll(async () => (await cam(h.output)).youDrawn).toBe(false)
    // The whole picture is the room (navy fill), and the spotlight has no one to light.
    await expect.poll(async () => near(await you(), NAVY, 10)).toBe(true)
    await h.control.getByLabel('Separation').selectOption('key')
    await setFx(emptyFxConfig())
  })

  test('Looks buttons add their effects to the right camera layer, and take them off', async () => {
    const { control } = h
    await control.getByTestId('look-spotlight').click()
    await expect(control.getByTestId('look-spotlight')).toHaveAttribute('aria-pressed', 'true')
    await expect(control.getByTestId('fx-dot-camBg')).toBeVisible()
    await expect.poll(async () => brightness(await room())).toBeLessThan(40)
    await control.getByTestId('look-neonDj').click()
    await expect(control.getByTestId('fx-dot-camFg')).toBeVisible()
    await control.getByTestId('look-spotlight').click()
    await control.getByTestId('look-neonDj').click()
    await expect(control.getByTestId('fx-dot-camBg')).toHaveCount(0)
    await expect(control.getByTestId('fx-dot-camFg')).toHaveCount(0)
    await expect.poll(async () => near(await room(), NAVY, 10)).toBe(true)
  })
})

test.describe('staying in sync, recovering, and MIDI', () => {
  let h: AppHandles

  test.describe.configure({ mode: 'serial' })

  test.beforeAll(async () => {
    h = await launchApp(FAKE_CAMERA)
    await turnOn(h.control)
    await expect(h.control.getByTestId('separation-status')).toHaveAttribute(
      'data-state',
      'running',
      { timeout: 30_000 },
    )
  })

  test.afterAll(async () => {
    await h?.app.close()
  })

  test('the picture shown is the frame the cut-out was made from', async () => {
    await expect.poll(async () => (await cam(h.output)).maskSeq).not.toBeNull()
    let matched = 0
    for (let i = 0; i < 10; i++) {
      const s = await cam(h.output)
      expect(s.buffered).toBeGreaterThan(0)
      // Never a newer picture than the cut-out (it keeps up with this camera).
      expect(s.shownSeq).toBeLessThanOrEqual(s.maskSeq!)
      if (s.shownSeq === s.maskSeq) matched++
      await h.control.waitForTimeout(100)
    }
    expect(matched).toBeGreaterThan(5)
    // Off: the live picture, no buffer.
    await h.control.getByLabel('Line up the cut-out with the picture').uncheck()
    await expect.poll(async () => (await cam(h.output)).buffered).toBe(0)
    expect((await cam(h.output)).shownSeq).toBe(-1)
  })

  test('a camera delay holds the picture back by that long', async () => {
    await h.control.getByLabel('Camera delay').fill('300')
    await expect.poll(async () => (await cam(h.output)).config.delayMs).toBe(300)
    await h.control.waitForTimeout(800)
    const s = await cam(h.output)
    const fps = s.status.fps ?? 20
    const lag = s.frameSeq - s.shownSeq
    // 300 ms at the camera's rate, give or take a frame or two.
    expect(lag).toBeGreaterThanOrEqual(Math.floor(0.3 * fps - 2))
    expect(lag).toBeLessThanOrEqual(Math.ceil(0.3 * fps + 2))
    await h.control.getByLabel('Camera delay').fill('0')
    await h.control.getByLabel('Line up the cut-out with the picture').check()
    await expect.poll(async () => (await cam(h.output)).config.delayMs).toBe(0)
  })

  test('a lost camera holds its last frame, fades out, and comes back by itself', async () => {
    await h.output.evaluate(() =>
      (
        globalThis as unknown as { __veejusOutput: { simulateCameraLoss(): void } }
      ).__veejusOutput.simulateCameraLoss(),
    )
    await expect(h.control.getByTestId('camera-status')).toHaveAttribute('data-state', 'error')
    await expect(h.control.getByTestId('camera-status')).toContainText('Trying again')
    // Still on screen for a moment, then gone.
    expect((await cam(h.output)).layers.camBg.opacity).toBeGreaterThan(0.5)
    await expect.poll(async () => (await cam(h.output)).fade, { timeout: 3000 }).toBe(0)
    // Back on its own after a few seconds.
    await expect(h.control.getByTestId('camera-status')).toHaveAttribute('data-state', 'running', {
      timeout: 10_000,
    })
    await expect.poll(async () => (await cam(h.output)).layers.camBg.opacity).toBe(1)
    await expect(h.control.getByTestId('separation-status')).toHaveAttribute(
      'data-state',
      'running',
    )
  })

  test('when frames drop, finding you slows down first', async () => {
    const setLevel = (level: number | null) =>
      h.output.evaluate(
        (l) =>
          (
            globalThis as unknown as { __veejusOutput: { setDegradeLevel(l: number | null): void } }
          ).__veejusOutput.setDegradeLevel(l),
        level,
      )
    expect((await cam(h.output)).maskRateCap).toBe(30)
    await setLevel(2)
    expect((await cam(h.output)).maskRateCap).toBe(10)
    // The reported rate follows within a couple of seconds.
    await expect
      .poll(async () => (await cam(h.output)).status.separation?.fps ?? 99, { timeout: 5000 })
      .toBeLessThanOrEqual(11)
    expect((await readOutput(h.output)).canvas.width).toBeGreaterThan(0)
    await setLevel(null)
    expect((await cam(h.output)).maskRateCap).toBe(30)
  })

  test('MIDI learn maps the camera switch, the room fader and a look', async () => {
    const { control } = h
    const inject = (bytes: number[]) =>
      control.evaluate(
        (b) =>
          (
            globalThis as unknown as { __veejusMidi: { inject(d: string, b: number[]): void } }
          ).__veejusMidi.inject('Test Pad', b),
        bytes,
      )
    const learn = () => control.getByRole('banner').getByRole('button', { name: 'MIDI learn' })
    await learn().click()
    await control.getByTestId('camera-toggle').click()
    await inject([0x90, 40, 100])
    await expect(control.getByTestId('learn-banner')).toContainText('Mapped: ● Camera on')
    await control.locator('[data-testid=camera-layer-camBg] .smart-slider').first().click()
    await inject([0xb0, 22, 10])
    await expect(control.getByTestId('learn-banner')).toContainText('Mapped: The room opacity')
    await control.getByTestId('look-spotlight').click()
    await inject([0x90, 41, 100])
    await expect(control.getByTestId('learn-banner')).toContainText('Mapped: Spotlight')
    await learn().click()

    // The fader sets the room's opacity; the note toggles the look; the other note the camera.
    await inject([0xb0, 22, 64])
    await expect.poll(async () => (await cam(h.output)).config.bg.opacity).toBeCloseTo(64 / 127, 2)
    await inject([0x90, 41, 100])
    await expect(control.getByTestId('look-spotlight')).toHaveAttribute('aria-pressed', 'true')
    await inject([0x90, 41, 100])
    await expect(control.getByTestId('look-spotlight')).toHaveAttribute('aria-pressed', 'false')
    await inject([0x90, 40, 100])
    await expect(control.getByTestId('camera-status')).toHaveAttribute('data-state', 'off')
    await inject([0x90, 40, 100])
    await expect(control.getByTestId('camera-status')).toHaveAttribute('data-state', 'running', {
      timeout: 15_000,
    })
  })
})
