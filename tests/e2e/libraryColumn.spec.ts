import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { FIXTURES, importPaths, launchApp, type AppHandles } from './helpers'

/** The library's column, left of the pads: drag across, resize it, fold it away. */

let h: AppHandles

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launchApp()
  await importPaths(h.control, [join(FIXTURES, 'media'), join(FIXTURES, 'keying')])
})

test.afterAll(async () => {
  await h?.app.close()
})

const box = async (sel: string) => (await h.control.locator(sel).boundingBox())!
const width = async () => (await box('.library')).width
const stored = (key: string) => h.control.evaluate((k) => localStorage.getItem(k), key)
const edge = () => h.control.getByRole('separator', { name: 'Resize library' })

async function resize(w: number, height: number) {
  await h.app.evaluate(
    ({ BrowserWindow }, [cw, ch]) => {
      const win = BrowserWindow.getAllWindows().find((x) => x.getTitle() !== 'Veejus Output')!
      win.setContentSize(cw!, ch!)
    },
    [w, height],
  )
  await expect
    .poll(() =>
      h.control.evaluate(() => (globalThis as unknown as { innerWidth: number }).innerWidth),
    )
    .toBe(w)
}

for (const [w, height] of [
  [1366, 768],
  [1024, 700],
] as const) {
  test(`at ${w} px wide, the library is beside the pads, and a clip far down drags across`, async () => {
    await resize(w, height)
    const [lib, pads] = [await box('.library'), await box('.pad-panel')]
    expect(lib.x + lib.width).toBeLessThanOrEqual(pads.x)
    expect(lib.height).toBeGreaterThan(height * 0.7)
    // The last clip that can be dragged, which needs the library scrolled.
    const clip = h.control.locator('.library .pad[draggable=true]').last()
    const name = (await clip.getAttribute('data-clip-name'))!
    await clip.scrollIntoViewIfNeeded()
    const target = h.control.locator(`[data-pad="${w === 1366 ? 'A32' : 'A1'}"]`)
    // Both are on screen at once: scrolling the library never moves the pads.
    await expect(clip).toBeInViewport()
    await expect(target).toBeInViewport()
    await clip.dragTo(target)
    await expect(target).toContainText(name)
    // Passing over the library with a clip doesn't look like adding files.
    await expect(h.control.locator('.drop-overlay')).toHaveCount(0)
  })
}

test('dragging the edge resizes the library, and the pads keep their room', async () => {
  await resize(1366, 768)
  const before = await width()
  const grip = (await edge().boundingBox())!
  const [x, y] = [grip.x + grip.width / 2, grip.y + grip.height / 2]
  await h.control.mouse.move(x, y)
  await h.control.mouse.down()
  await h.control.mouse.move(x + 50, y, { steps: 5 })
  await h.control.mouse.up()
  await expect.poll(width).toBeCloseTo(before + 50, 0)
  await h.control.mouse.move(x + 50, y)
  await h.control.mouse.down()
  await h.control.mouse.move(x + 900, y, { steps: 5 })
  await h.control.mouse.up()
  expect((await box('.main-area')).width).toBeGreaterThanOrEqual(430)
})

test('the edge works from the keyboard, and the width is remembered', async () => {
  await edge().dblclick()
  await expect.poll(() => stored('veejus.libraryWidth')).toBe('null')
  const before = await width()
  await edge().focus()
  await edge().press('ArrowRight')
  await expect.poll(width).toBeCloseTo(before + 40, 0)
  expect(Number(await stored('veejus.libraryWidth'))).toBeCloseTo(before + 40, 0)
  await edge().press('Escape')
  await expect.poll(width).toBe(before)
})

test('it folds to a rail, giving the pads the room, and remembers that', async () => {
  const pads = (await box('.pad-panel')).width
  await h.control.getByRole('button', { name: 'Hide library' }).click()
  await expect.poll(width).toBeLessThan(45)
  expect((await box('.pad-panel')).width).toBeGreaterThan(pads + 150)
  expect(await stored('veejus.libraryOpen')).toBe('false')
  await h.control.getByRole('button', { name: 'Show library' }).click()
  await expect.poll(width).toBeGreaterThan(200)
  expect(await stored('veejus.libraryOpen')).toBe('true')
})

test('files dropped on the folded rail open the library', async () => {
  await h.control.getByRole('button', { name: 'Hide library' }).click()
  await h.control.getByTestId('library').evaluate((el) => {
    const g = globalThis as unknown as {
      DataTransfer: new () => { items: { add(f: unknown): void } }
      File: new (parts: string[], name: string) => unknown
      DragEvent: new (type: string, init: object) => Event
    }
    const dataTransfer = new g.DataTransfer()
    dataTransfer.items.add(new g.File(['x'], 'x.png'))
    for (const type of ['dragover', 'drop'])
      (el as unknown as EventTarget).dispatchEvent(
        new g.DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
      )
  })
  await expect(h.control.getByRole('button', { name: 'Hide library' })).toBeVisible()
})

test('the library is out of the way in Live Cam, and keeps its search', async () => {
  const search = h.control.getByRole('searchbox', { name: 'Search clips' })
  await search.fill('photo')
  await h.control.getByTestId('view-livecam').click()
  await expect(h.control.getByTestId('library')).toBeHidden()
  await h.control.getByRole('tab', { name: 'Show', exact: true }).click()
  await expect(search).toHaveValue('photo')
})
