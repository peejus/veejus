import { expect, test } from '@playwright/test'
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

/**
 * Live Cam, Phase A: the camera as a layer in the mix. Chromium's fake camera stands in for a
 * real one (a moving test pattern), with its permission prompt answered automatically.
 */

interface CameraTestState {
  status: CameraStatus
  config: CameraConfig
  size: { width: number; height: number }
  transform: { cx: number; cy: number; w: number; h: number } | null
  opacity: number
}

let h: AppHandles
const MAGENTA = [255, 0, 255]
const RED = [255, 0, 0]

const cam = async () =>
  (await readOutput(h.output)) as unknown as { camera: CameraTestState; canvas: { width: number } }
const px = () => samplePixel(h.output, 0.5, 0.5)

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launchApp(['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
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
  expect((await cam()).camera.status.state).toBe('off')
})

test('turning the camera on draws it over the background, mirrored and filling the screen', async () => {
  const { control } = h
  await control.getByTestId('camera-toggle').click()
  await expect(control.getByTestId('camera-status')).toHaveAttribute('data-state', 'running', {
    timeout: 15_000,
  })
  await expect(control.getByTestId('cam-dot')).toHaveAttribute('aria-label', 'camera running')
  // The fake camera is listed by name now that access is granted.
  await expect
    .poll(async () => control.getByLabel('Camera device').locator('option').count())
    .toBeGreaterThan(1)

  await expect.poll(async () => (await cam()).camera.transform).not.toBeNull()
  const s = await cam()
  expect(s.camera.size.width).toBeGreaterThan(0)
  expect(s.camera.config.mirror).toBe(true)
  // Cover: at least as wide as the picture.
  expect(s.camera.transform!.w).toBeGreaterThanOrEqual(s.canvas.width - 1)
  await expect.poll(async () => near(await px(), MAGENTA, 30)).toBe(false)
})

test('mute and opacity mix the camera like a layer', async () => {
  const { control } = h
  await control.getByRole('button', { name: 'Mute camera layer' }).click()
  await expect.poll(async () => near(await px(), MAGENTA)).toBe(true)
  await control.getByRole('button', { name: 'Mute camera layer' }).click()
  await expect.poll(async () => near(await px(), MAGENTA, 30)).toBe(false)
  await expect.poll(async () => (await cam()).camera.opacity).toBe(1)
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
  await expect.poll(async () => near(await px(), RED, 30)).toBe(false)
  await control.getByLabel('Camera position in the mix').selectOption('bottom')
  await expect.poll(async () => near(await px(), RED)).toBe(true)
  await control.getByLabel('Camera position in the mix').selectOption('aboveBackground')
  await expect.poll(async () => near(await px(), RED, 30)).toBe(false)
  await sendToOutput(control, { type: 'stopClip' })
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
  expect(saved).toMatchObject({ enabled: false, mirror: false, resolution: '480p' })
  await expect(control.getByTestId('camera-status')).toHaveAttribute('data-state', 'running', {
    timeout: 15_000,
  })
  await expect.poll(async () => (await cam()).camera.config.mirror).toBe(false)
})

test('turning the camera off stops capture and clears the layer', async () => {
  const { control } = h
  await control.getByTestId('camera-toggle').click()
  await expect(control.getByTestId('camera-status')).toHaveAttribute('data-state', 'off')
  await expect(control.getByTestId('cam-dot')).toHaveCount(0)
  await expect.poll(async () => near(await px(), MAGENTA)).toBe(true)
  expect((await cam()).camera.transform).toBeNull()
})
