import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

const WIDTH_KEY = 'veejus.libraryWidth'
const OPEN_KEY = 'veejus.libraryOpen'
/** Room for one clip and its name. */
export const LIBRARY_MIN_WIDTH = 150
/** What the pads and mixer always keep, however far the edge is dragged. */
const MAIN_MIN_WIDTH = 440
/** Arrow keys on the edge resize by this much. */
const KEY_STEP = 40

function load<T>(key: string, ok: (v: unknown) => v is T, fallback: T): T {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    return ok(v) ? v : fallback
  } catch {
    return fallback
  }
}

function remember(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Not remembered between runs; it still works now.
  }
}

const isWidth = (v: unknown): v is number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= LIBRARY_MIN_WIDTH
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'

/**
 * The library's column, left of the pads: open or folded to a slim rail, and as wide as its
 * right edge is dragged (null = the stylesheet's width). Both are remembered.
 */
export function useLibraryColumn() {
  const ref = useRef<HTMLElement>(null)
  const [width, setWidthState] = useState<number | null>(() => load(WIDTH_KEY, isWidth, null))
  const [open, setOpenState] = useState(() => load(OPEN_KEY, isBool, true))
  const drag = useRef<{ x: number; w: number } | null>(null)

  /** The widest it may get now: the pads beside it only give up what they can spare. */
  const maxWidth = () => {
    const main = ref.current?.nextElementSibling
    const spare = main instanceof HTMLElement ? main.offsetWidth - MAIN_MIN_WIDTH : 0
    return Math.max(LIBRARY_MIN_WIDTH, (ref.current?.offsetWidth ?? 0) + spare)
  }

  const setWidth = (w: number | null) => {
    const next =
      w === null ? null : Math.round(Math.min(maxWidth(), Math.max(LIBRARY_MIN_WIDTH, w)))
    setWidthState(next)
    remember(WIDTH_KEY, next)
  }
  const setOpen = (v: boolean) => {
    setOpenState(v)
    remember(OPEN_KEY, v)
  }

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !ref.current) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, w: ref.current.offsetWidth }
  }
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (d) setWidth(d.w + (e.clientX - d.x))
  }
  const onPointerUp = () => {
    drag.current = null
  }
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const cur = ref.current?.offsetWidth ?? LIBRARY_MIN_WIDTH
    let next: number | null | undefined
    if (e.key === 'ArrowRight') next = cur + KEY_STEP
    else if (e.key === 'ArrowLeft') next = cur - KEY_STEP
    else if (e.key === 'End') next = maxWidth()
    else if (e.key === 'Home' || e.key === 'Escape') next = null
    if (next === undefined) return
    e.preventDefault()
    e.stopPropagation()
    setWidth(next)
  }

  return {
    ref,
    open,
    setOpen,
    width: open ? width : null,
    edgeProps: {
      role: 'separator',
      'aria-orientation': 'vertical' as const,
      'aria-label': 'Resize library',
      title: 'Drag to make the library wider or narrower (double-click to reset)',
      tabIndex: 0,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onDoubleClick: () => setWidth(null),
      onKeyDown,
    },
  }
}
