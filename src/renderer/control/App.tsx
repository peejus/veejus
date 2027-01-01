import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DisplayInfo, LayerSettings } from '@shared/protocol'
import type { FxScope } from '@shared/fx'
import { hexToRgb } from '@shared/color'
import { NUDGE_MS } from '@shared/beat'
import { BeatPanel } from './BeatPanel'
import { Mixer, PreviewMonitor } from './LayersPanel'
import { PadEditor } from './PadEditor'
import { AutoShapeContext } from './AutoShapeNote'
import { FxPanel } from './FxPanel'
import { ShowFx, useShowFx } from './ShowFx'
import { useFx } from './useFx'
import { useBlackoutShortcut, useLayers } from './useLayers'
import { PadGrid } from './PadGrid'
import { usePads, usePadShortcuts } from './usePads'
import { bridge, request } from './bridge'
import { LibraryPanel } from './LibraryPanel'
import { ClipInspector } from './PlaybackPanel'
import { SetupDrawer, type SetupTab } from './SetupDrawer'
import { ShortcutSheet, useShortcutSheet } from './ShortcutSheet'
import { FirstRun } from './FirstRun'
import { useAudio } from './useAudio'
import { useBeat, useBeatShortcuts } from './useBeat'
import { useLibrary } from './useLibrary'
import { useMidi, type MidiActions, type PadLeds } from './useMidi'
import { LearnBanner } from './MidiSetup'
import { RelinkDialog, SetMenu } from './SetMenu'
import { useSet } from './useSet'
import { DEFAULT_OUTPUT_OPTIONS, type OutputOptions } from '@shared/output'
import { isOutputToControl, type OutputHealth } from '@shared/protocol'
import { LEVEL_LABELS } from '@core/watchdog'
import { CAMERA_PRESETS, EFFECT_DEFS } from '@shared/fx'
import { padId } from '@shared/pads'
import { useOutputLink } from './useOutputLink'
import { autoClips, useAutoPlay } from './useAutoPlay'
import {
  AutoPlayButton,
  AutoPlayPanel,
  QuickStart,
  importSummary,
  photosWaitNotice,
} from './AutoPlay'
import type { ImportResult } from '@shared/protocol'
import { useCamera } from './useCamera'
import { LiveCamView } from './LiveCamView'

/** The two halves of the control window: the clip show, and the live camera. */
type View = 'show' | 'cam'

/** What the context panel (right column, under the beat strip) is showing. */
type Context =
  | { kind: 'none' }
  | { kind: 'pad' }
  | { kind: 'fx'; scope: FxScope }
  | { kind: 'clip' }
  | { kind: 'auto' }

export function App() {
  const link = useOutputLink()
  const library = useLibrary()
  const audio = useAudio()
  const beat = useBeat()
  // First, so Esc can close the sheet without reaching "Stop all".
  const keys = useShortcutSheet()
  useBeatShortcuts(beat.command, NUDGE_MS)
  const pads = usePads()
  usePadShortcuts(pads)
  const layers = useLayers()
  const fx = useFx()
  const auto = useAutoPlay()
  const cam = useCamera()
  const [view, setView] = useState<View>('show')
  const showFx = useShowFx()
  useBlackoutShortcut(layers)
  const { setBackground, send } = link
  const [color, setColor] = useState('#000000')
  // The overlay is visible to the audience, so it starts off.
  const [overlay, setOverlay] = useState(false)
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [error, setError] = useState<string | null>(null)
  const [layerSettings, setLayerSettings] = useState<LayerSettings>({
    loop: true,
    speed: 1,
    fit: 'contain',
  })
  const [setupOpen, setSetupOpen] = useState(false)
  const [setupTab, setSetupTab] = useState<SetupTab>('audio')
  const [context, setContext] = useState<Context>({ kind: 'none' })
  const [selectedClip, setSelectedClip] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const refreshDisplays = useCallback(() => {
    request({ type: 'listDisplays' }, 'displays')
      .then((res) => setDisplays(res.displays))
      .catch((e: Error) => setError(e.message))
  }, [])

  // Displays can be plugged in or removed at any time; main re-broadcasts state when they are.
  useEffect(refreshDisplays, [refreshDisplays, link.state])

  // Selecting a pad (right-click, ✎, or dropping a clip on it) shows it in the context panel.
  const { selected: selectedPad, select: selectPad } = pads
  const [seenPad, setSeenPad] = useState(selectedPad)
  if (selectedPad !== seenPad) {
    setSeenPad(selectedPad)
    if (selectedPad) setContext({ kind: 'pad' })
  }

  const showContext = (next: Context) => {
    if (next.kind !== 'pad') selectPad(null)
    setContext(next)
  }

  const selectClip = useCallback(
    (id: string | null) => {
      setSelectedClip(id)
      if (id) {
        selectPad(null)
        setContext({ kind: 'clip' })
      }
    },
    [selectPad],
  )

  const toggleFx = (scope: FxScope) =>
    showContext(
      context.kind === 'fx' && context.scope === scope ? { kind: 'none' } : { kind: 'fx', scope },
    )

  const openSetup = (tab: SetupTab) => {
    setSetupTab(tab)
    setSetupOpen(true)
    if (tab === 'audio') {
      // Put the input picker under the keyboard once the drawer has rendered.
      requestAnimationFrame(() =>
        document.querySelector<HTMLSelectElement>('#audio-panel select')?.focus(),
      )
    }
  }

  const { markPlayRequested } = library
  const playClip = useCallback(
    (id: string) => {
      markPlayRequested(id)
      bridge.sendToOutput({ type: 'playClip', id, settings: layerSettings })
    },
    [markPlayRequested, layerSettings],
  )

  const changeLayerSettings = (settings: LayerSettings) => {
    setLayerSettings(settings)
    send({ type: 'setLayerSettings', settings })
  }

  const applyColor = (hex: string) => {
    const rgb = hexToRgb(hex)
    if (!rgb) return
    setColor(hex)
    setBackground(rgb)
  }

  const run = (p: Promise<unknown>) => {
    setError(null)
    p.catch((e: Error) => setError(e.message))
  }

  const toggleOverlay = () => {
    const next = !overlay
    setOverlay(next)
    send({ type: 'setDebugOverlay', visible: next })
  }

  const setFullscreen = (fullscreen: boolean) =>
    run(request({ type: 'setOutputFullscreen', fullscreen }, 'outputState'))

  // ---- Auto-play and quick start -------------------------------------------------
  const showOutputIfHidden = () => {
    if (link.connected && !link.state.visible) run(request({ type: 'showOutput' }, 'outputState'))
  }
  /** Import, then start auto-play on what was added. */
  const importAndPlay = (p: Promise<{ result: ImportResult }>) => {
    setError(null)
    const wasEmpty = library.clips.length === 0
    p.then(({ result }) => {
      if (result.added === 0 && result.skipped === 0) return // picker canceled
      setNotice(importSummary(result))
      if (result.added === 0) return
      // A collection, favorites or one kind (when starting from an empty library) might not
      // include what was just added.
      const kind = auto.settings.source.kind
      const narrow =
        kind === 'collection' ||
        kind === 'favorites' ||
        (wasEmpty && (kind === 'images' || kind === 'videos'))
      auto.set({ enabled: true, ...(narrow ? { source: { kind: 'all' } } : {}) })
      showOutputIfHidden()
    }).catch((e: Error) => setError(e.message))
  }
  const importFor = (mode: 'files' | 'folder') =>
    importAndPlay(request({ type: 'pickAndImport', mode }, 'imported'))
  const importPathsFor = (paths: string[]) => {
    const wait = photosWaitNotice(paths)
    if (wait) setNotice(wait)
    importAndPlay(request({ type: 'importPaths', paths }, 'imported'))
  }

  const toggleAuto = () => {
    if (auto.settings.enabled) return auto.setEnabled(false)
    if (autoClips(library.clips, auto.settings.source).length > 0) {
      auto.setEnabled(true)
      showOutputIfHidden()
    } else if (library.clips.length === 0) {
      importFor('files') // nothing loaded yet: pick some, then go
    } else {
      // Clips, but none the chosen source covers: show the settings to pick another.
      auto.setEnabled(true)
      showContext({ kind: 'auto' })
    }
  }
  const latestToggle = useRef(toggleAuto)
  useEffect(() => {
    latestToggle.current = toggleAuto
  })
  // P toggles auto-play (not while typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyP' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target
      if (
        t instanceof HTMLElement &&
        (t.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName))
      )
        return
      e.preventDefault()
      latestToggle.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(t)
  }, [notice])

  // ---- MIDI -------------------------------------------------------------------
  const midiActions: MidiActions = {
    press: (index, velocity) => pads.press({ bank: pads.bank, index }, velocity),
    release: (index) => pads.release({ bank: pads.bank, index }),
    arm: (index) => pads.arm({ bank: pads.bank, index }),
    bank: pads.bank,
    setBank: pads.setBank,
    quantize: pads.settings.quantize,
    setQuantize: (q) => pads.setSettings({ ...pads.settings, quantize: q }),
    beat: beat.command,
    stopAll: pads.stopAll,
    blackout: layers.master.blackout,
    setBlackout: (on) => layers.setMaster({ blackout: on }),
    dropNow: () => send({ type: 'dropNow' }),
    layerOpacity: (layer) => layers.config.layers[layer].opacity,
    setLayerOpacity: (layer, v) => layers.setLayer(layer, { opacity: v }),
    master: layers.master.brightness,
    setMaster: (v) => layers.setMaster({ brightness: v }),
    effectParam: (scope, effectId, param) => {
      const e = fx.config[scope].effects.find((x) => x.id === effectId)
      const spec = e && EFFECT_DEFS[e.type].params.find((p) => p.name === param)
      return e && spec ? { value: e.params[param]!, min: spec.min, max: spec.max } : null
    },
    setEffectParam: (scope, effectId, param, v) => fx.setEffectParam(scope, effectId, param, v),
    toggleCamera: () => cam.set({ enabled: !cam.config.enabled }),
    camOpacity: (l) => (l === 'camFg' ? cam.config.fg : cam.config.bg).opacity,
    setCamOpacity: (l, v) =>
      l === 'camFg' ? cam.setFg({ opacity: v }) : cam.setBg({ opacity: v }),
    toggleCamMute: (l) =>
      l === 'camFg'
        ? cam.setFg({ muted: !cam.config.fg.muted })
        : cam.setBg({ muted: !cam.config.bg.muted }),
    toggleLook: (look) => {
      const scope = CAMERA_PRESETS[look]
      if (scope) fx.togglePreset(scope, look)
    },
    cutCamera: cam.cut,
    toggleCameraSwitching: () => cam.setSwitching({ enabled: !cam.config.switching.enabled }),
  }
  const padLeds = useMemo<PadLeds>(
    () => ({
      bank: pads.bank,
      pads: pads.banks[pads.bank]!.map((config, index) => ({
        empty: !config.source,
        state: pads.runtime?.pads[padId(pads.bank, index)]?.state ?? 'idle',
      })),
    }),
    [pads.bank, pads.banks, pads.runtime],
  )
  const midi = useMidi(midiActions, padLeds)

  // ---- Output options and health -----------------------------------------------
  const [outputOptions, setOutputOptions] = useState<OutputOptions>(DEFAULT_OUTPUT_OPTIONS)
  const [health, setHealth] = useState<OutputHealth>({ level: 0, gpuMB: 0 })
  const latestOptions = useRef(outputOptions)
  useEffect(() => {
    latestOptions.current = outputOptions
    send({ type: 'setOutputOptions', options: outputOptions })
  }, [outputOptions, send])
  useEffect(
    () =>
      bridge.onOutputMessage((msg) => {
        if (!isOutputToControl(msg)) return
        if (msg.type === 'health') setHealth(msg.health)
        else if (msg.type === 'outputReady')
          bridge.sendToOutput({ type: 'setOutputOptions', options: latestOptions.current })
      }),
    [],
  )

  // ---- Sets ---------------------------------------------------------------------
  const set = useSet(
    {
      clips: library.clips,
      pads: { banks: pads.banks, settings: pads.settings, bank: pads.bank },
      layers: layers.config,
      master: layers.master,
      fx: fx.config,
      beat: beat.state?.settings ?? null,
      midi: midi.settings,
      background: color,
      libraryPlay: layerSettings,
      audio: { source: audio.status.source, settings: audio.settings },
      output: outputOptions,
      autoPlay: auto.settings,
      camera: cam.config,
    },
    {
      pads: pads.load,
      layers: layers.load,
      fx: fx.load,
      beat: beat.command,
      midi: midi.load,
      background: (hex) => applyColor(hex),
      libraryPlay: (s) => changeLayerSettings(s),
      audio: (source, settings) => {
        audio.setSettings(settings)
        audio.setSource(source)
      },
      output: setOutputOptions,
      autoPlay: (s) => auto.load(s ?? { ...auto.settings, enabled: false }),
      camera: cam.load,
    },
  )
  useEffect(() => {
    ;(window as unknown as { __veejusSet: unknown }).__veejusSet = {
      current: set.current,
      open: (path: string) => set.open(path),
      save: () => set.save(),
      saveTo: (p: string) => set.saveTo(p),
      relink: (folder: string) => set.relink(folder),
      missing: () => set.missing.map((c) => c.name),
      newSet: () => set.newSet(),
      path: () => set.path,
      dirty: () => set.dirty,
    }
  })

  const { stats } = link
  const outputDisplay = displays.find((d) => d.id === link.state.displayId)
  const outputPill = !link.connected
    ? { state: 'bad', text: 'Output: waiting…' }
    : !link.state.visible
      ? { state: 'warn', text: 'Output hidden' }
      : {
          state: 'ok',
          text: `Output: ${outputDisplay?.label ?? 'window'}${link.state.fullscreen ? ' · fullscreen' : ''}`,
        }
  const a = audio.status
  const audioPill =
    a.state === 'running'
      ? { state: 'ok', text: `Audio: ${a.label ?? 'on'}` }
      : a.state === 'starting'
        ? { state: 'warn', text: 'Audio: starting…' }
        : a.state === 'error'
          ? { state: 'bad', text: 'Audio: error' }
          : { state: 'warn', text: 'Audio: off' }

  const clip = library.clips.find((c) => c.id === selectedClip)
  /** How many pads (all banks) play each clip. */
  const assigned = useMemo(() => {
    const n: Record<string, number> = {}
    for (const bank of pads.banks)
      for (const p of bank)
        if (p.source?.kind === 'clip') n[p.source.clipId] = (n[p.source.clipId] ?? 0) + 1
    return n
  }, [pads.banks])
  const sel = pads.selected

  return (
    <div className="app">
      <header className="topbar">
        <h1>Veejus</h1>
        <div className="segmented view-tabs" role="tablist" aria-label="Views">
          <button
            role="tab"
            aria-selected={view === 'show'}
            className={view === 'show' ? 'on' : ''}
            onClick={() => {
              setView('show')
              // The camera layers' effects belong to the Live Cam tab.
              if (context.kind === 'fx') showContext({ kind: 'none' })
            }}
          >
            Show
          </button>
          <button
            role="tab"
            aria-selected={view === 'cam'}
            className={view === 'cam' ? 'on' : ''}
            data-testid="view-livecam"
            title={cam.config.enabled ? 'Live camera (on)' : 'Live camera'}
            onClick={() => setView('cam')}
          >
            Live Cam
            {cam.config.enabled && (
              <span
                className={`cam-dot ${cam.showing.state}`}
                data-testid="cam-dot"
                aria-label={`camera ${cam.showing.state}`}
              />
            )}
          </button>
        </div>
        <SetMenu set={set} />
        <AutoPlayButton
          auto={auto}
          status={pads.runtime?.auto ?? null}
          onToggle={toggleAuto}
          settingsOpen={context.kind === 'auto'}
          onSettings={() =>
            showContext(context.kind === 'auto' ? { kind: 'none' } : { kind: 'auto' })
          }
        />
        <button
          className={`pill ${outputPill.state}`}
          data-testid="output-status"
          data-state={link.connected ? 'connected' : 'waiting'}
          title="Output window and display"
          onClick={() => openSetup('output')}
        >
          {outputPill.text}
        </button>
        <button
          className={`pill ${audioPill.state}`}
          data-testid="audio-status"
          title="Audio input for beat detection"
          onClick={() => openSetup('audio')}
        >
          {audioPill.text}
        </button>
        {link.connected && (
          <button
            className="subtle"
            onClick={() =>
              link.state.visible
                ? setFullscreen(!link.state.fullscreen)
                : run(request({ type: 'showOutput' }, 'outputState'))
            }
          >
            {!link.state.visible
              ? 'Show output'
              : link.state.fullscreen
                ? 'Exit fullscreen'
                : 'Fullscreen'}
          </button>
        )}
        <span className="spacer" />
        {health.level > 0 && (
          // A pill, not a banner: nothing on screen moves when quality changes mid-show.
          <span
            className="pill warn health-pill"
            role="status"
            data-testid="health-banner"
            title="The output was dropping frames, so Veejus reduced quality. It recovers automatically when the frame rate does."
          >
            Quality reduced: {LEVEL_LABELS[health.level]}
          </span>
        )}
        <span className="metric" data-testid="output-fps" title="Output frames per second">
          {stats ? `${stats.fps.toFixed(0)} fps` : '-- fps'}
        </span>
        <button
          className={`learn-button${midi.learn.active ? ' on' : ''}`}
          aria-pressed={midi.learn.active}
          title="Map controls to your MIDI controller"
          onClick={() => midi.setLearn(!midi.learn.active)}
        >
          MIDI learn
        </button>
        <button
          className="subtle"
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          onClick={() => keys.setOpen(!keys.open)}
        >
          ?
        </button>
        <button
          className={`setup-button${setupOpen ? ' on' : ''}`}
          aria-label="Setup"
          aria-pressed={setupOpen}
          title="Audio, output, clock and diagnostics"
          onClick={() => setSetupOpen(!setupOpen)}
        >
          ⚙ Setup
        </button>
      </header>
      <LearnBanner midi={midi} />
      {set.error && (
        <div className="error-banner" role="alert" onClick={set.dismissError}>
          {set.error}
        </div>
      )}
      <RelinkDialog set={set} />

      <div className={`workspace${view === 'show' ? ' with-library' : ''}`}>
        <LibraryPanel
          hidden={view !== 'show'}
          library={library}
          onPlay={playClip}
          selectedId={selectedClip}
          onSelect={selectClip}
          assigned={assigned}
        />
        <main className="main-area" hidden={view !== 'show'}>
          {library.clips.length === 0 && (
            <QuickStart onImport={importFor} onImportPaths={importPathsFor} />
          )}
          <FirstRun
            steps={[
              {
                done: library.clips.length > 0,
                label: 'Clips added',
                action: 'Add a folder of clips',
                onAction: () => run(request({ type: 'pickAndImport', mode: 'folder' }, 'imported')),
              },
              {
                done: audio.status.state === 'running',
                label: 'Audio input on',
                action: 'Choose the audio input',
                onAction: () => openSetup('audio'),
              },
              {
                done: link.state.fullscreen || (!!outputDisplay && !outputDisplay.primary),
                label: 'Output screen set',
                action: 'Choose the output screen',
                onAction: () => openSetup('output'),
              },
            ]}
          />
          <PadGrid
            pads={pads}
            beat={beat}
            clips={library.clips}
            probes={library.probes}
            onShowKeys={() => keys.setOpen(true)}
          />
          <Mixer
            layers={layers}
            fx={fx}
            clips={library.clips}
            fxOpen={showFx.open ? showFx.scope : null}
            onFx={showFx.reveal}
          />
          <ShowFx fx={fx} show={showFx} />
        </main>
        {view === 'cam' && (
          <main className="main-area">
            <LiveCamView
              cam={cam}
              fx={fx}
              fxOpen={context.kind === 'fx' ? context.scope : null}
              onFx={toggleFx}
            />
          </main>
        )}

        <aside className="right-column">
          <PreviewMonitor layers={layers} />
          <BeatPanel
            beat={beat}
            audioState={audio.status.state}
            onAudioSetup={() => openSetup('audio')}
          />
          <AutoShapeContext.Provider value={outputOptions.aspect === 'auto'}>
            <section className="panel context-panel" data-testid="context-panel">
              {context.kind !== 'none' && (
                <button
                  className="close"
                  aria-label="Close panel"
                  onClick={() => showContext({ kind: 'none' })}
                >
                  ✕
                </button>
              )}
              {context.kind === 'pad' && sel ? (
                <PadEditor pads={pads} clips={library.clips} />
              ) : context.kind === 'fx' ? (
                <FxPanel fx={fx} scope={context.scope} />
              ) : context.kind === 'auto' ? (
                <AutoPlayPanel
                  auto={auto}
                  status={pads.runtime?.auto ?? null}
                  clips={library.clips}
                  bpm={beat.state?.bpm ?? null}
                  audioOn={audio.status.state === 'running'}
                  onToggle={toggleAuto}
                  onImport={importFor}
                />
              ) : context.kind === 'clip' && clip ? (
                <ClipInspector
                  clip={clip}
                  settings={layerSettings}
                  onChange={changeLayerSettings}
                  library={library}
                  onPlay={playClip}
                  onStop={() => send({ type: 'stopClip' })}
                />
              ) : (
                <div className="context-empty">
                  <h2>Nothing selected</h2>
                  <p className="hint">
                    Right-click a pad (or ✎) to edit it, or click a library clip to inspect and play
                    it. Looks and effects are under the mixer.
                  </p>
                </div>
              )}
            </section>
          </AutoShapeContext.Provider>
        </aside>

        <SetupDrawer
          open={setupOpen}
          tab={setupTab}
          onTab={setSetupTab}
          onClose={() => setSetupOpen(false)}
          audio={audio}
          beat={beat}
          link={link}
          displays={displays}
          color={color}
          onColor={applyColor}
          overlay={overlay}
          onToggleOverlay={toggleOverlay}
          onFullscreen={setFullscreen}
          onShowOutput={() => run(request({ type: 'showOutput' }, 'outputState'))}
          midi={midi}
          fx={fx.config}
          outputOptions={outputOptions}
          onOutputOptions={setOutputOptions}
          health={health}
          onMoveOutput={(displayId) =>
            run(request({ type: 'moveOutputToDisplay', displayId }, 'outputState'))
          }
        />
      </div>

      {keys.open && (
        <ShortcutSheet
          onClose={() => keys.setOpen(false)}
          pads={pads}
          clips={library.clips}
          bindings={midi.settings.bindings}
        />
      )}
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="toast" role="status" data-testid="app-notice">
          {notice}
        </div>
      )}
    </div>
  )
}
