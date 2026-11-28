/** Messages between the output window and the segmentation worker. */

export type SegmenterIn =
  /** Load the model from `base` (a URL folder holding the WASM runtime and the model). */
  | { type: 'init'; base: string }
  /** A small camera frame to find the person in; `smoothing` 0..1 blends with the last mask. */
  | { type: 'frame'; frame: ImageBitmap; ts: number; smoothing: number }
  /** Forget the last mask (a new camera, or a jump), so smoothing starts fresh. */
  | { type: 'reset' }

export type SegmenterOut =
  | { type: 'ready'; delegate: 'GPU' | 'CPU' }
  | { type: 'error'; error: string }
  /** Person confidence, 0..255, row 0 at the top; `ts` is the frame's timestamp. */
  | { type: 'mask'; width: number; height: number; data: Uint8Array; ms: number; ts: number }
