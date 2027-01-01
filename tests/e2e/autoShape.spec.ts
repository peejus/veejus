import { expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  FIXTURES,
  importPaths,
  launchApp,
  openSetup,
  pad,
  readOutput,
  type AppHandles,
} from './helpers'

/** Output shape "Auto": each photo is shown whole, as large as the screen allows. */

let h: AppHandles
let dir: string

test.describe.configure({ mode: 'serial' })

/** A phone photo held upright: 320×240 pixels plus an EXIF "turn me 90°" flag, so 240×320. */
function uprightPhoto(): Buffer {
  const jpeg = readFileSync(join(FIXTURES, 'media', 'photo.jpg'))
  // prettier-ignore
  const tiff = Buffer.from([
    0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, // big-endian TIFF, first directory at 8
    0, 1, // one entry: Orientation (0x0112), SHORT, count 1, value 6
    0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0,
    0, 0, 0, 0,
  ])
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const head = Buffer.from([0xff, 0xe1, 0, body.length + 2])
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)])
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'veejus-shape-'))
  mkdirSync(join(dir, 'pics'))
  writeFileSync(join(dir, 'pics', 'upright.jpg'), uprightPhoto())
  writeFileSync(
    join(dir, 'pics', 'sideways.jpg'),
    readFileSync(join(FIXTURES, 'media', 'photo.jpg')),
  )
  h = await launchApp()
  await importPaths(h.control, [join(dir, 'pics'), join(FIXTURES, 'media', 'countdown.mp4')])
})

test.afterAll(async () => {
  await h?.app.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

const shape = () => h.control.getByLabel('Output shape')
const play = (name: string) => pad(h.control, name).dblclick()

/** Background's drawn size over the output's, once `name` is on. */
async function drawn() {
  const s = await readOutput(h.output)
  const t = s.layers.background.transform
  return t && { w: t.w, h: t.h, outW: s.canvas.width, outH: s.canvas.height }
}

/** Shown whole, in its own shape, touching the screen on at least one axis. */
async function expectWhole(ratio: number) {
  await expect
    .poll(async () => {
      const d = await drawn()
      return d ? Math.abs(d.w / d.h - ratio) < 0.01 : false
    })
    .toBe(true)
  const d = (await drawn())!
  expect(d.w).toBeLessThanOrEqual(d.outW + 0.5)
  expect(d.h).toBeLessThanOrEqual(d.outH + 0.5)
  expect(Math.max(d.w / d.outW, d.h / d.outH)).toBeCloseTo(1, 3)
}

test('with Fill, a photo set to Cover is cropped to the screen', async () => {
  await pad(h.control, 'upright.jpg').click()
  await h.control.getByLabel('Fit', { exact: true }).selectOption('cover')
  await expect(h.control.getByTestId('auto-shape-note')).toHaveCount(0)
  await play('upright.jpg')
  await expect.poll(async () => (await drawn())?.w ?? 0).toBeGreaterThan(0)
  const d = (await drawn())!
  expect(d.h).toBeGreaterThan(d.outH * 1.2)
})

test('Auto shows each one whole in its own shape, live, and reads a phone photo upright', async () => {
  await openSetup(h.control, 'Output')
  await shape().selectOption('auto')
  await expectWhole(3 / 4)
  await h.control.getByRole('button', { name: 'Close setup' }).click()
  await expect(h.control.getByTestId('auto-shape-note')).toBeVisible()
  // The next photo gets its own shape, with no settings touched.
  await play('sideways.jpg')
  await expectWhole(4 / 3)
  await play('countdown.mp4')
  await expect.poll(async () => (await drawn())?.w ?? 0).toBeGreaterThan(0)
  const d = (await drawn())!
  expect(Math.max(d.w / d.outW, d.h / d.outH)).toBeCloseTo(1, 3)
  // The output itself still uses the whole window.
  const window = await h.output.evaluate(() => {
    const g = globalThis as unknown as { innerWidth: number; innerHeight: number }
    return g.innerWidth / g.innerHeight
  })
  expect(d.outW / d.outH).toBeCloseTo(window, 2)
})

test('auto-play’s Cover is overridden too, and going back to Fill restores it', async () => {
  await h.control.getByRole('button', { name: 'Auto-play settings' }).click()
  const panel = h.control.getByTestId('auto-panel')
  await expect(panel.getByLabel('Auto-play fit')).toHaveValue('cover')
  await expect(panel.getByTestId('auto-shape-note')).toBeVisible()
  await panel.getByLabel('Auto-play source').selectOption('images')
  await h.control.getByTestId('auto-play-button').click()
  const onScreen = async () => {
    const s = await readOutput(h.output)
    for (const l of Object.values(s.layers)) {
      const t = (l as { transform: { w: number; h: number } | null; owner?: string | null })
        .transform
      if (t && (l as { owner?: string | null }).owner) return t.h / s.canvas.height
    }
    return 0
  }
  await expect.poll(onScreen).toBeGreaterThan(0.3)
  expect(await onScreen()).toBeLessThan(1.05)
  await openSetup(h.control, 'Output')
  await shape().selectOption('fill')
  await expect.poll(onScreen).toBeGreaterThan(1.2)
})
