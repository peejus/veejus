import { useCallback, useState, type CSSProperties } from 'react'
import { LAYER_IDS } from '@shared/layers'
import { SCOPE_NAMES, type FxScope } from '@shared/fx'
import { ChainEditor, LookButtons, chainActive } from './FxPanel'
import { LAYER_COLORS } from './layerColors'
import type { FxLink } from './useFx'

const STORAGE_KEY = 'veejus.showFx.open'
/** The chains edited here; the Live Cam layers have theirs in the Live Cam tab. */
const SHOW_SCOPES: readonly FxScope[] = [...LAYER_IDS, 'master']
const SECTION_ID = 'show-fx'

const colorOf = (scope: FxScope) =>
  scope === 'master' || scope === 'camFg' || scope === 'camBg' ? '#ffffff' : LAYER_COLORS[scope]

export interface ShowFxLink {
  scope: FxScope
  open: boolean
  /** Show a layer's looks. */
  select(scope: FxScope): void
  setOpen(open: boolean): void
  /** The mixer's FX buttons: bring a layer's looks into view. */
  reveal(scope: FxScope): void
}

/** Which layer's looks the Show tab is showing, and whether the section is open (remembered). */
export function useShowFx(): ShowFxLink {
  const [scope, setScope] = useState<FxScope>('background')
  const [open, setOpenState] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) !== '0'
    } catch {
      return true
    }
  })
  const setOpen = useCallback((v: boolean) => {
    setOpenState(v)
    try {
      localStorage.setItem(STORAGE_KEY, v ? '1' : '0')
    } catch {
      // Not remembered; nothing else depends on it.
    }
  }, [])
  const select = (s: FxScope) => {
    setScope(s)
    setOpen(true)
  }
  return {
    scope,
    open,
    select,
    setOpen,
    reveal: (s) => {
      select(s)
      requestAnimationFrame(() =>
        document.getElementById(SECTION_ID)?.scrollIntoView({ block: 'nearest' }),
      )
    },
  }
}

/**
 * Looks and effects for what's playing (photos, videos, GIFs), above the library: a tab per
 * layer, one-click looks, and the settings of whatever is on underneath.
 */
export function ShowFx({ fx, show }: { fx: FxLink; show: ShowFxLink }) {
  const { scope, open } = show
  return (
    <section
      id={SECTION_ID}
      className={`panel show-fx${open ? '' : ' closed'}`}
      aria-label="Looks and effects"
      data-testid={`fx-panel-${scope}`}
      style={{ '--layer-color': colorOf(scope) } as CSSProperties}
    >
      <div className="show-fx-header">
        <h2>Looks</h2>
        <div className="segmented" role="tablist" aria-label="Layer for looks">
          {SHOW_SCOPES.map((s) => {
            const active = chainActive(fx.config[s])
            return (
              <button
                key={s}
                role="tab"
                aria-selected={open && s === scope}
                className={open && s === scope ? 'on' : ''}
                title={`Looks and effects on ${SCOPE_NAMES[s]}${active ? ' (active)' : ''}`}
                style={{ '--layer-color': colorOf(s) } as CSSProperties}
                onClick={() => show.select(s)}
              >
                {SCOPE_NAMES[s]}
                {active && <span className="show-fx-dot" aria-label="active" />}
              </button>
            )
          })}
        </div>
        <button
          className="subtle"
          aria-expanded={open}
          aria-controls="show-fx-body"
          onClick={() => show.setOpen(!open)}
        >
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      {open && (
        <div id="show-fx-body">
          <LookButtons fx={fx} scope={scope} />
          <ChainEditor fx={fx} scope={scope} />
          <p className="hint">
            {scope === 'master'
              ? 'Master looks change the whole picture.'
              : `These apply to whatever plays on ${SCOPE_NAMES[scope]}: photos, GIFs and videos.`}{' '}
            Looks stack, and follow the beat on their own.
          </p>
        </div>
      )}
    </section>
  )
}
