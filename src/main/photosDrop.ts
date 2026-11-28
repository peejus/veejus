import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, extname, join } from 'node:path'
import { promisify } from 'node:util'
import { SUPPORTED_EXTENSIONS, isSupportedMedia } from '@shared/mediaTypes'

/** What the native helper reports (native-src/photodrop/photodrop.mm). */
export type PhotosDropEvent =
  | { type: 'promised'; token: string; previewPath: string; fileType: string }
  | { type: 'received'; token: string; path: string }
  | { type: 'failed'; token: string; error: string }

interface PhotosDropAddon {
  install(
    destinationDir: string,
    onEvent: (event: PhotosDropEvent) => void,
    importableExtensions: readonly string[],
  ): void
}

/** How long a drop's preview path stays matched to its promised file. */
const PENDING_TTL_MS = 30 * 60_000
/** Photos may have to download the original from iCloud first. */
const RECEIVE_TIMEOUT_MS = 10 * 60_000
/** A Photos preview path that arrives before its drop was reported waits this long for it. */
const LATE_PROMISE_WAIT_MS = 1500

const UUID_RE = /[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/i

/** True for files inside a Photos library bundle: what Photos drags out in place of an export. */
export function isPhotosLibraryPath(path: string): boolean {
  return /\.photoslibrary[\\/]/i.test(path)
}

/** The Photos asset id in a preview's file name ("86442640-…_4_5005_c.jpeg"), if any. */
export function assetIdFromPreview(previewPath: string): string | null {
  return basename(previewPath).match(UUID_RE)?.[0].toUpperCase() ?? null
}

interface Pending {
  token: string
  /** UTI of the promised file. */
  fileType: string
  at: number
  done: Promise<string>
  resolve: (path: string) => void
  reject: (err: Error) => void
}

export interface ResolvedPaths {
  paths: string[]
  /** One line per dropped Photos item that could not be fetched. */
  warnings: string[]
}

/** Where kept files go: videos and photos from Photos each get their own folder. */
export interface PhotosDropDirs {
  videos: string
  images: string
}

/** Converts an image Veejus can't decode (HEIC) to a JPEG at `out`. macOS ships `sips`. */
export type ImageConverter = (input: string, out: string) => Promise<void>

const sipsToJpeg: ImageConverter = async (input, out) => {
  await promisify(execFile)('/usr/bin/sips', ['-s', 'format', 'jpeg', input, '--out', out])
}

function isMovieType(uti: string): boolean {
  return /movie|video|mpeg-4|quicktime|avi|m4v/i.test(uti)
}

/**
 * Swaps what Photos drags out for the file Veejus needs:
 * - a video's JPEG preview frame for the video itself;
 * - an edited (e.g. cropped) photo's HEIC render for a JPEG export with the edits applied.
 *
 * During a drop the native helper reports each promised file with the library path the renderer
 * will also see, then reports where Photos wrote the export. `resolve` maps dropped paths through
 * that: each library path is replaced by its export, kept in `<dir>/<asset id>/`. Dropping the
 * same item again replaces the kept file, so a later edit in Photos comes through.
 */
export class PhotosDrop {
  private readonly byPreview = new Map<string, Pending>()
  private readonly byToken = new Map<string, Pending>()
  private readonly waiters = new Map<string, () => void>()

  constructor(
    private readonly dirs: PhotosDropDirs,
    private readonly now: () => number = Date.now,
    private readonly convert: ImageConverter = sipsToJpeg,
  ) {}

  /** Feed one event from the native helper. */
  handle(event: PhotosDropEvent): void {
    if (event.type === 'promised') {
      let resolve!: (path: string) => void
      let reject!: (err: Error) => void
      const done = new Promise<string>((res, rej) => {
        resolve = res
        reject = rej
      })
      done.catch(() => {}) // a drop nobody imports must not raise an unhandled rejection
      const pending: Pending = {
        token: event.token,
        fileType: event.fileType,
        at: this.now(),
        done,
        resolve,
        reject,
      }
      this.prune()
      this.byPreview.set(event.previewPath, pending)
      this.byToken.set(event.token, pending)
      this.waiters.get(event.previewPath)?.()
      return
    }
    const pending = this.byToken.get(event.token)
    if (!pending) return
    this.byToken.delete(event.token)
    if (event.type === 'received') pending.resolve(event.path)
    else pending.reject(new Error(event.error || 'Photos could not export it'))
  }

  /** Replace dropped Photos library files with their exports; other paths pass through. */
  async resolve(paths: string[]): Promise<ResolvedPaths> {
    const out: string[] = []
    const warnings: string[] = []
    // The helper normally reports a drop before the renderer's import arrives; give any Photos
    // path that isn't matched yet a moment (all at once, so a drop of many photos waits once).
    const late = [...new Set(paths)].filter((p) => !this.byPreview.has(p) && isPhotosLibraryPath(p))
    await Promise.all(late.map((p) => this.waitForPromise(p)))
    for (const path of paths) {
      const pending = this.byPreview.get(path)
      if (!pending) {
        out.push(path)
        continue
      }
      this.byPreview.delete(path)
      try {
        out.push(await this.finish(path, pending))
      } catch (err) {
        const what = isMovieType(pending.fileType) ? 'a video' : 'a photo'
        warnings.push(
          `Couldn’t get ${what} from Photos (${err instanceof Error ? err.message : err}). ` +
            'Drag it to the Desktop first, then drop that file.',
        )
      }
    }
    return { paths: out, warnings }
  }

  private waitForPromise(previewPath: string): Promise<void> {
    return new Promise((done) => {
      const finish = () => {
        clearTimeout(timer)
        this.waiters.delete(previewPath)
        done()
      }
      const timer = setTimeout(finish, LATE_PROMISE_WAIT_MS)
      this.waiters.set(previewPath, finish)
    })
  }

  /** Wait for the export, then keep it in its asset's folder (replacing an older export). */
  private async finish(previewPath: string, pending: Pending): Promise<string> {
    const base = isMovieType(pending.fileType) ? this.dirs.videos : this.dirs.images
    const folder = join(base, assetIdFromPreview(previewPath) ?? pending.token)

    let received: string
    try {
      received = await withTimeout(pending.done, RECEIVE_TIMEOUT_MS)
    } catch (err) {
      const earlier = await firstFile(folder)
      if (earlier) return earlier // an earlier drop of the same item already has it
      throw err
    }

    await rm(folder, { recursive: true, force: true })
    await mkdir(folder, { recursive: true })
    try {
      if (isSupportedMedia(received)) return await moveInto(received, folder)
      // Photos exports edited photos as JPEG, but an "originals" export can be HEIC.
      const name = basename(received, extname(received)) + '.jpg'
      const target = join(folder, name)
      await this.convert(received, target)
      return target
    } finally {
      await rm(dirOf(received), { recursive: true, force: true })
    }
  }

  private prune(): void {
    const cutoff = this.now() - PENDING_TTL_MS
    for (const [path, p] of this.byPreview) if (p.at < cutoff) this.byPreview.delete(path)
    for (const [token, p] of this.byToken) if (p.at < cutoff) this.byToken.delete(token)
  }
}

async function moveInto(file: string, folder: string): Promise<string> {
  const target = join(folder, basename(file))
  try {
    await rename(file, target)
  } catch {
    await copyFile(file, target) // a different volume
  }
  return target
}

function dirOf(path: string): string {
  return join(path, '..')
}

async function firstFile(dir: string): Promise<string | null> {
  if (!existsSync(dir)) return null
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const file = entries.find((e) => e.isFile() && !e.name.startsWith('.'))
  return file ? join(dir, file.name) : null
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out')), ms)
    p.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e) => {
        clearTimeout(timer)
        reject(e)
      },
    )
  })
}

/**
 * Load the native helper and hook drops (macOS only). Returns why it isn't active, or null.
 * Call after the app is ready.
 */
export function installPhotosDrop(
  modulePath: string,
  incomingDir: string,
  drop: PhotosDrop,
): string | null {
  if (process.platform !== 'darwin') return 'macOS only'
  if (!existsSync(modulePath)) return 'not built (run npm run build:photodrop)'
  try {
    const addon = createRequire(__filename)(modulePath) as PhotosDropAddon
    addon.install(incomingDir, (event) => drop.handle(event), SUPPORTED_EXTENSIONS)
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

/** native/ at the project root when running from source, resources/native/ when installed. */
export function photosDropModulePath(
  mainDir: string,
  packaged: boolean,
  resourcesPath: string,
): string {
  return packaged
    ? join(resourcesPath, 'native', 'photodrop.node')
    : join(mainDir, '..', '..', 'native', 'photodrop.node')
}
