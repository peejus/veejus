/// <reference lib="webworker" />
/** Reads small camera pictures back to memory, off the render thread. */

export interface ThumbIn {
  input: number
  frame: ImageBitmap
}
export interface ThumbOut {
  input: number
  width: number
  height: number
  pixels: Uint8Array
}

const scope = self as unknown as DedicatedWorkerGlobalScope
const canvas = new OffscreenCanvas(1, 1)
const ctx = canvas.getContext('2d', { willReadFrequently: true })!

scope.onmessage = (e: MessageEvent<ThumbIn>) => {
  const { input, frame } = e.data
  const { width, height } = frame
  canvas.width = width
  canvas.height = height
  ctx.drawImage(frame, 0, 0)
  frame.close()
  const pixels = new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer)
  const out: ThumbOut = { input, width, height, pixels }
  scope.postMessage(out, [pixels.buffer])
}
