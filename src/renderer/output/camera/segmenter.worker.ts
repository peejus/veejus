/// <reference lib="webworker" />
/**
 * Person segmentation off the render thread. Receives small camera frames, runs MediaPipe's
 * selfie segmenter on them, and posts back an 8-bit "this is you" confidence mask, smoothed
 * over time so the edge doesn't flicker.
 *
 * The model and the WASM runtime come from the app itself (veejus-media://vision/), never
 * from the network.
 */

import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision'
import type { SegmenterIn, SegmenterOut } from './segmenterMessages'

const scope = self as unknown as DedicatedWorkerGlobalScope
let segmenter: ImageSegmenter | null = null
/** Last smoothed mask, 0..1 per pixel. */
let prev: Float32Array | null = null
let lastTs = -1

const post = (msg: SegmenterOut, transfer: Transferable[] = []) => scope.postMessage(msg, transfer)

async function create(base: string, delegate: 'GPU' | 'CPU'): Promise<ImageSegmenter> {
  const fileset = await FilesetResolver.forVisionTasks(base, true)
  return ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${base}/selfie_segmenter.tflite`, delegate },
    runningMode: 'VIDEO',
    outputConfidenceMasks: true,
    outputCategoryMask: false,
    // Workers have no document: the GPU delegate draws into an OffscreenCanvas.
    ...(delegate === 'GPU' ? { canvas: new OffscreenCanvas(1, 1) } : {}),
  })
}

/** The first run is slow (it compiles the model for the GPU): do it before saying we're ready. */
async function warmUp(s: ImageSegmenter): Promise<void> {
  const blank = await createImageBitmap(new ImageData(256, 144))
  lastTs = 0
  try {
    s.segmentForVideo(blank, lastTs, () => {})
  } finally {
    blank.close()
  }
}

async function init(base: string): Promise<void> {
  let firstError: unknown = null
  for (const delegate of ['GPU', 'CPU'] as const) {
    try {
      const made = await create(base, delegate)
      await warmUp(made)
      segmenter = made
      post({ type: 'ready', delegate })
      return
    } catch (err) {
      firstError ??= err
    }
  }
  post({ type: 'error', error: describe(firstError) })
}

function segment(frame: ImageBitmap, ts: number, seq: number, smoothing: number): void {
  if (!segmenter) {
    frame.close()
    return
  }
  const start = performance.now()
  // VIDEO mode needs strictly increasing timestamps.
  const t = Math.max(ts, lastTs + 1)
  lastTs = t
  try {
    segmenter.segmentForVideo(frame, t, (result) => {
      const masks = result.confidenceMasks ?? []
      // One mask (the person), or [background, person].
      const m = masks.length > 1 ? masks[1]! : masks[0]
      if (!m) return
      const conf = m.getAsFloat32Array()
      const { width, height } = m
      const n = width * height
      if (!prev || prev.length !== n) prev = new Float32Array(conf)
      const out = new Uint8Array(n)
      const keepOld = Math.min(0.95, Math.max(0, smoothing))
      for (let i = 0; i < n; i++) {
        const v = prev[i]! * keepOld + conf[i]! * (1 - keepOld)
        prev[i] = v
        out[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255)
      }
      post({ type: 'mask', width, height, data: out, ms: performance.now() - start, seq }, [
        out.buffer,
      ])
    })
  } catch (err) {
    post({ type: 'error', error: describe(err) })
  } finally {
    frame.close()
  }
}

scope.onmessage = (e: MessageEvent<SegmenterIn>) => {
  const msg = e.data
  if (msg.type === 'init') void init(msg.base)
  else if (msg.type === 'frame') segment(msg.frame, msg.ts, msg.seq, msg.smoothing)
  else if (msg.type === 'reset') prev = null
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
