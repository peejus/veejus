import { expect, test, type Page } from '@playwright/test'
import { launchApp, readOutput, sendToOutput, type AppHandles } from './helpers'
import type { CameraConfig, CameraProgram, CameraStatus } from '../../src/shared/camera'

/** Up to five cameras, cut by hand and on the beat. Chromium stands in five fake ones. */

interface MultiCamState {
  status: CameraStatus
  config: CameraConfig
  layers: { camBg: { part: string | null; opacity: number } }
  program: CameraProgram
  cameras: Record<string, { status: CameraStatus; mirror: boolean }>
  finders: (number | null)[]
  cuts: { input: number; beat: number; hadMask: boolean; hadPicture: boolean }[]
}

const cam = async (output: Page) =>
  ((await readOutput(output)) as unknown as { camera: MultiCamState }).camera

const addAnother = async (control: Page) => {
  const select = control.getByTestId('add-camera')
  await expect(select).toBeEnabled()
  await select.selectOption({ index: 1 })
}

test.describe('several cameras', () => {
  let h: AppHandles
  const tile = (n: number) => h.control.getByTestId(`camera-tile-${n}`)
  const loseCamera = (n: number) =>
    h.output.evaluate(
      (x) =>
        (
          globalThis as unknown as { __veejusOutput: { simulateCameraLoss(n: number): void } }
        ).__veejusOutput.simulateCameraLoss(x),
      n,
    )

  test.describe.configure({ mode: 'serial' })

  test.beforeAll(async () => {
    h = await launchApp([
      '--use-fake-device-for-media-stream=device-count=5',
      '--use-fake-ui-for-media-stream',
    ])
    await sendToOutput(h.control, { type: 'beatCommand', command: { type: 'setBpm', bpm: 120 } })
    await h.control.getByTestId('view-livecam').click()
    await h.control.getByLabel('Separation').selectOption('off')
    await h.control.getByTestId('camera-toggle').click()
    await expect(h.control.getByTestId('camera-status')).toHaveAttribute('data-state', 'running', {
      timeout: 15_000,
    })
  })

  test.afterAll(async () => {
    await h?.app.close()
  })

  test('five cameras run at once, each on its own device', async () => {
    const { control, output } = h
    for (let n = 2; n <= 5; n++) {
      await addAnother(control)
      await expect(tile(n)).toHaveAttribute('data-state', 'running', { timeout: 15_000 })
    }
    await expect(control.getByTestId('add-camera')).toBeDisabled()
    const s = await cam(output)
    const labels = Object.values(s.cameras).map((c) => c.status.label)
    expect(Object.values(s.cameras).every((c) => c.status.state === 'running')).toBe(true)
    expect(new Set(labels).size).toBe(5)
    await expect(tile(1)).toHaveAttribute('data-live', 'true')
    await expect.poll(async () => (await readOutput(output)).frameStats.fps).toBeGreaterThan(50)
  })

  test('each tile shows its camera’s picture', async () => {
    for (let n = 1; n <= 5; n++) {
      await expect
        .poll(() =>
          tile(n)
            .locator('canvas')
            .evaluate((el) => {
              const c = el as unknown as {
                width: number
                height: number
                getContext(k: '2d'): {
                  getImageData(x: number, y: number, w: number, h: number): { data: Uint8Array }
                }
              }
              const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
              return c.width > 100 && d.some((v, i) => i % 4 !== 3 && v > 60)
            }),
        )
        .toBe(true)
    }
  })

  test('clicking a picture cuts to it on a beat; the layers carry on', async () => {
    await h.control.getByRole('button', { name: 'Cut to camera 3' }).click()
    await expect(tile(3)).toHaveAttribute('data-live', 'true')
    const s = await cam(h.output)
    const cut = s.cuts.at(-1)!
    expect(cut.input).toBe(3)
    expect(cut.hadPicture).toBe(true)
    expect(cut.beat - Math.floor(cut.beat)).toBeLessThan(0.15)
    expect(s.layers.camBg).toMatchObject({ part: 'whole', opacity: 1 })
    expect(s.config.mirror).toBe(false) // camera 3's own; camera 1 is mirrored
    await h.control.getByTestId('camera-next').click()
    await expect(tile(4)).toHaveAttribute('data-live', 'true')
  })

  test('switching on the beat goes round the cameras that take part', async () => {
    const { control, output } = h
    await control.getByLabel('Camera 2 in beat switching').uncheck()
    await control.getByLabel('Switch how often').selectOption('2')
    const before = (await cam(output)).cuts.length
    await control.getByTestId('camera-switching').click()
    await expect
      .poll(async () => (await cam(output)).cuts.length - before, { timeout: 15_000 })
      .toBeGreaterThanOrEqual(5)
    await control.getByTestId('camera-switching').click()
    const cuts = (await cam(output)).cuts.slice(before)
    expect(cuts.slice(0, 5).map((c) => c.input)).toEqual([5, 1, 3, 4, 5])
    for (const c of cuts) {
      expect(c.hadPicture).toBe(true)
      expect(c.beat % 2).toBeLessThan(0.15)
    }
  })

  test('a lost camera is left at once while switching, and comes back', async () => {
    const { control, output } = h
    await control.getByLabel('Switch how often').selectOption('32')
    await control.getByTestId('camera-switching').click()
    const active = (await cam(output)).program.active
    await loseCamera(active)
    await expect.poll(async () => (await cam(output)).program.active).not.toBe(active)
    await expect(tile(active)).toHaveAttribute('data-state', 'running', { timeout: 15_000 })
    await control.getByTestId('camera-switching').click()
  })

  test('a split camera has its cut-out ready when it is cut to', async () => {
    test.setTimeout(90_000)
    const { control, output } = h
    await control.getByLabel('Camera 2 split').selectOption('person')
    await control.getByLabel('Camera 4 split').selectOption('person')
    await expect.poll(async () => (await cam(output)).finders.length).toBe(2)
    // The first visit to each loads the model; after that every cut must be clean.
    for (const n of [2, 4]) {
      await control.getByRole('button', { name: `Cut to camera ${n}` }).click()
      await expect(tile(n)).toHaveAttribute('data-live', 'true')
      await expect
        .poll(async () => (await cam(output)).status.separation?.state, { timeout: 30_000 })
        .toBe('running')
    }
    const before = (await cam(output)).cuts.length
    for (const n of [1, 3, 5]) await control.getByLabel(`Camera ${n} in beat switching`).uncheck()
    await control.getByLabel('Camera 2 in beat switching').check()
    await control.getByLabel('Switch how often').selectOption('4')
    await control.getByTestId('camera-switching').click()
    await expect
      .poll(async () => (await cam(output)).cuts.length - before, { timeout: 20_000 })
      .toBeGreaterThanOrEqual(3)
    await control.getByTestId('camera-switching').click()
    const cuts = (await cam(output)).cuts.slice(before)
    expect(cuts.map((c) => c.hadMask)).toEqual(cuts.map(() => true))
    expect((await readOutput(output)).frameStats.fps).toBeGreaterThan(50)
  })

  test('removing the camera showing goes back to camera 1; its number is free again', async () => {
    const { control, output } = h
    const active = (await cam(output)).program.active
    await control.getByRole('button', { name: `Remove camera ${active}` }).click()
    await expect(tile(active)).toHaveCount(0)
    await expect(tile(1)).toHaveAttribute('data-live', 'true')
    expect(Object.keys((await cam(output)).cameras)).toHaveLength(4)
    await addAnother(control)
    await expect(tile(active)).toHaveAttribute('data-state', 'running', { timeout: 15_000 })
  })

  test('the cameras and switching are saved with the set; one switch turns all off', async () => {
    const { control, output } = h
    const saved = await control.evaluate(() =>
      (
        globalThis as unknown as { __veejusSet: { current(): { camera: unknown } } }
      ).__veejusSet.current(),
    )
    expect(saved.camera).toMatchObject({ enabled: false, switching: { everyBeats: 4 } })
    expect((saved.camera as CameraConfig).extras.map((e) => e.input)).toEqual([2, 3, 4, 5])
    await control.getByTestId('camera-toggle').click()
    await expect
      .poll(async () =>
        Object.values((await cam(output)).cameras).every((c) => c.status.state === 'off'),
      )
      .toBe(true)
    await expect.poll(async () => (await cam(output)).finders).toEqual([])
  })
})
