import { describe, expect, it } from 'vitest'
import { CameraSwitcher, type SwitcherCameras } from '../../src/core/camera/cameraSwitcher'
import {
  DEFAULT_CAMERA_CONFIG,
  DEFAULT_SWITCHING,
  assignCameras,
  cameraInputs,
  configForInput,
  freeInput,
  isCameraConfig,
  readCameraConfig,
  type CameraConfig,
  type CameraSwitching,
  type ExtraCamera,
} from '../../src/shared/camera'
import { isMidiTarget } from '../../src/shared/midi'
import { isControlToOutput, isOutputToControl } from '../../src/shared/protocol'

const extra = (input: number, patch: Partial<ExtraCamera> = {}): ExtraCamera => ({
  input,
  deviceId: `id${input}`,
  deviceLabel: `Cam ${input}`,
  mirror: false,
  separation: 'off',
  ...patch,
})
const withExtras = (...extras: ExtraCamera[]): CameraConfig => ({
  ...structuredClone(DEFAULT_CAMERA_CONFIG),
  extras,
})
const all = (...inputs: number[]): SwitcherCameras => ({
  inputs,
  live: inputs,
  activeFailed: false,
})
const auto = (patch: Partial<CameraSwitching> = {}): CameraSwitching => ({
  ...DEFAULT_SWITCHING,
  enabled: true,
  ...patch,
})

/** Play from one beat to another in small steps, returning each cut as [beat, camera]. */
function play(
  s: CameraSwitcher,
  cams: SwitcherCameras,
  settings: CameraSwitching,
  from: number,
  to: number,
  step = 1 / 32,
): [number, number][] {
  const cuts: [number, number][] = []
  let active = s.program.active
  for (let pos = from; pos <= to; pos += step) {
    s.update(pos, cams, settings)
    if (s.program.active !== active) cuts.push([pos, (active = s.program.active)])
  }
  return cuts
}

describe('several cameras: settings', () => {
  it('numbers up to five cameras, reusing freed numbers', () => {
    expect(cameraInputs(DEFAULT_CAMERA_CONFIG)).toEqual([1])
    expect(freeInput(withExtras(extra(2), extra(4)))).toBe(3)
    expect(cameraInputs(withExtras(extra(4), extra(2)))).toEqual([1, 2, 4])
    expect(freeInput(withExtras(extra(2), extra(3), extra(4), extra(5)))).toBeNull()
  })

  it('a camera runs with the shared settings plus its own', () => {
    const c = withExtras(extra(2, { separation: 'key' }))
    expect(configForInput(c, 1)).toBe(c)
    expect(configForInput(c, 3)).toBeNull()
    expect(configForInput(c, 2)).toMatchObject({
      deviceId: 'id2',
      mirror: false,
      separation: 'key',
      resolution: c.resolution,
      fg: c.fg,
      bg: c.bg,
    })
  })

  it('an unsplit crowd camera still shows when the room is set to nothing or a color', () => {
    const c = withExtras(extra(2), extra(3, { separation: 'person' }))
    c.bg.fill = 'none'
    expect(configForInput(c, 2)!.bg.fill).toBe('camera')
    expect(configForInput(c, 3)!.bg.fill).toBe('none')
    c.bg.fill = 'blur'
    expect(configForInput(c, 2)!.bg.fill).toBe('blur')
  })

  it('rejects damaged lists; older sets open with one camera and switching off', () => {
    expect(isCameraConfig(withExtras(extra(2), extra(5)))).toBe(true)
    expect(isCameraConfig(withExtras(extra(2), extra(2)))).toBe(false)
    expect(isCameraConfig(withExtras(extra(1)))).toBe(false)
    expect(isCameraConfig(withExtras(extra(6)))).toBe(false)
    const bad = { ...withExtras(), switching: { ...DEFAULT_SWITCHING, everyBeats: 3 } }
    expect(isCameraConfig(bad)).toBe(false)
    const old: Record<string, unknown> = { ...structuredClone(DEFAULT_CAMERA_CONFIG) }
    delete old.extras
    delete old.switching
    expect(readCameraConfig(old)).toEqual(DEFAULT_CAMERA_CONFIG)
  })

  it('never gives one device to two cameras, even two of the same model', () => {
    const devices = [
      { deviceId: 'a', label: 'C920' },
      { deviceId: 'b', label: 'C920' },
    ]
    const want = (deviceId: string | null, deviceLabel: string | null) => ({
      deviceId,
      deviceLabel,
    })
    // Ids gone (another computer): the names match two different devices.
    expect(assignCameras(devices, [want('x', 'C920'), want('y', 'C920')])).toEqual(['a', 'b'])
    // An exact id wins over an earlier camera's name match.
    expect(assignCameras(devices, [want('x', 'C920'), want('a', 'C920')])).toEqual(['b', 'a'])
    expect(assignCameras(devices, [want('a', null), want('a', null)])).toEqual(['a', null])
    expect(assignCameras(devices, [want(null, null), want('z', 'Gone')])).toEqual([null, null])
  })

  it('checks the new messages and MIDI targets', () => {
    expect(isControlToOutput({ type: 'cutCamera', input: 5 })).toBe(true)
    expect(isControlToOutput({ type: 'cutCamera', input: 'next' })).toBe(true)
    expect(isControlToOutput({ type: 'cutCamera', input: 6 })).toBe(false)
    expect(isOutputToControl({ type: 'cameraProgram', program: { active: 2, next: null } })).toBe(
      true,
    )
    expect(isOutputToControl({ type: 'cameraStatus', input: 9, status: { state: 'off' } })).toBe(
      false,
    )
    const thumb = { type: 'cameraThumb', input: 2, width: 2, height: 1, pixels: new Uint8Array(8) }
    expect(isOutputToControl(thumb)).toBe(true)
    expect(isOutputToControl({ ...thumb, height: 2 })).toBe(false)
    expect(isMidiTarget({ kind: 'camCut', input: 3 })).toBe(true)
    expect(isMidiTarget({ kind: 'camCut', input: 0 })).toBe(false)
    expect(isMidiTarget({ kind: 'camNext' })).toBe(true)
    expect(isMidiTarget({ kind: 'camSwitching' })).toBe(true)
  })
})

describe('switching cameras on the beat', () => {
  it('changes on bar lines, in order, wrapping round', () => {
    const cuts = play(new CameraSwitcher(), all(1, 2, 3), auto(), 1.5, 17)
    expect(cuts).toEqual([
      [4, 2],
      [8, 3],
      [12, 1],
      [16, 2],
    ])
  })

  it('can change on every beat, and follows a change of interval', () => {
    const s = new CameraSwitcher()
    expect(play(s, all(1, 2), auto({ everyBeats: 1 }), 0.5, 3.5).map((c) => c[0])).toEqual([
      1, 2, 3,
    ])
    expect(play(s, all(1, 2), auto({ everyBeats: 8 }), 3.5, 17).map((c) => c[0])).toEqual([8, 16])
  })

  it('stays put when off, or with one camera to choose from', () => {
    expect(play(new CameraSwitcher(), all(1, 2), DEFAULT_SWITCHING, 0, 20)).toEqual([])
    expect(play(new CameraSwitcher(), all(1), auto(), 0, 20)).toEqual([])
    expect(play(new CameraSwitcher(), all(1, 2), auto({ skip: [2] }), 0, 20)).toEqual([])
  })

  it('shuffle shows every camera, never the same one twice running', () => {
    let n = 7
    const random = () => (n = (n * 16807) % 2147483647) / 2147483647
    const cuts = play(
      new CameraSwitcher(random),
      all(1, 2, 3, 4, 5),
      auto({ order: 'shuffle', everyBeats: 1 }),
      0,
      200,
    )
    expect(cuts).toHaveLength(200)
    const shown = cuts.map((c) => c[1])
    for (let i = 1; i < shown.length; i++) expect(shown[i]).not.toBe(shown[i - 1])
    for (let i = 0; i + 10 <= shown.length; i++)
      expect(new Set(shown.slice(i, i + 10)).size).toBe(5)
  })

  it('announces the next camera ahead of its cut, and keeps to it', () => {
    const s = new CameraSwitcher()
    s.update(1, all(1, 2, 3), auto({ order: 'shuffle' }))
    const { next } = s.program
    expect(next).not.toBeNull()
    expect(s.beatsToCut(1)).toBe(3)
    expect(play(s, all(1, 2, 3), auto({ order: 'shuffle' }), 1, 4)).toEqual([[4, next]])
  })

  it('skips cameras without a picture, and leaves one that fails at once', () => {
    const s = new CameraSwitcher()
    const cams = { inputs: [1, 2, 3], live: [1, 3], activeFailed: false }
    expect(play(s, cams, auto(), 0, 5)).toEqual([[4, 3]])
    s.update(5, { inputs: [1, 2, 3], live: [1, 2], activeFailed: true }, auto())
    expect(s.program.active).toBe(1)
  })

  it('a cut by hand lands on the next beat, and then stays a while', () => {
    const s = new CameraSwitcher()
    const cams = all(1, 2, 3)
    s.update(2.2, cams, auto())
    s.request(3, 2.2, cams)
    expect(s.program).toEqual({ active: 1, next: 3 })
    // Cut at beat 3; the change due at beat 4 is skipped.
    expect(play(s, cams, auto(), 2.25, 9)).toEqual([
      [3, 3],
      [8, 1],
    ])
  })

  it('a camera that needs time to get ready waits for the beat after', () => {
    const s = new CameraSwitcher()
    const cams = all(1, 2)
    s.request(2, 2.9, cams, () => 0.3)
    expect(play(s, cams, DEFAULT_SWITCHING, 2.90625, 6)).toEqual([[4, 2]])
    s.request(1, 6.5, cams, () => 0.3)
    expect(play(s, cams, DEFAULT_SWITCHING, 6.5, 8)).toEqual([[7, 1]])
  })

  it('"next" pressed twice goes two cameras on; picking the one showing cancels', () => {
    const s = new CameraSwitcher()
    const cams = all(1, 2, 3)
    s.request('next', 0.5, cams)
    s.request('next', 0.6, cams)
    expect(s.program.next).toBe(3)
    s.request(1, 0.7, cams)
    expect(play(s, cams, DEFAULT_SWITCHING, 0.7, 4)).toEqual([])
  })

  it('never cuts by hand to a camera without a picture', () => {
    const s = new CameraSwitcher()
    const cams = { inputs: [1, 2], live: [1], activeFailed: false }
    s.request(2, 0.5, cams)
    expect(play(s, cams, DEFAULT_SWITCHING, 0.5, 4)).toEqual([])
    // It was fine when asked for, and died before its beat.
    s.request(2, 4.5, all(1, 2))
    expect(play(s, cams, DEFAULT_SWITCHING, 4.6, 8)).toEqual([])
  })

  it('a removed camera stops showing; the beat clock jumping back doesn’t stall it', () => {
    const s = new CameraSwitcher()
    play(s, all(1, 2), auto(), 0, 101)
    s.update(101, all(1), auto())
    expect(s.program.active).toBe(1)
    expect(play(s, all(1, 2), auto(), 1, 9).length).toBeGreaterThanOrEqual(2)
  })
})
