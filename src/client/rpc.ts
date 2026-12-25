import type { RpcResultLike, UploadOutcome } from './types'
import { cfg, adoptConfig, setWpUrl, setWpImageUrl, setWpVideoUrl, rWpImage } from './state'
import { adoptHostInfo } from './host-compat/release'

export const RPC_CHANNEL = '/dsh-any-background'
/** Same-origin serve URL of the persisted video (enough for <video src>/fetch). */
export const VIDEO_SERVE_URL = '/dsh-any-background/video'
/** Same-origin serve URL of the persisted wallpaper (native <img> loading). */
export const WALLPAPER_SERVE_URL = '/dsh-any-background/wallpaper'
/** Raw-bytes upload endpoint for the wallpaper slot (no base64 inflation). */
const WALLPAPER_UPLOAD_URL = '/dsh-any-background/wallpaper/upload'
/** HTTP route new videos are POSTed to as raw bytes (see uploadVideo). */
export const VIDEO_UPLOAD_URL = '/dsh-any-background/video/upload'
/** Same-origin serve URL of the persisted custom font (enough for @font-face). */
export const FONT_SERVE_URL = '/dsh-any-background/font'
/** HTTP route custom fonts are POSTed to as raw bytes (see uploadFont). */
export const FONT_UPLOAD_URL = '/dsh-any-background/font/upload'
const RPC_NS = 'dshAnyBackground'
const rpcEndpoint = (method: string): string => `${RPC_NS}/${method}`

let rpcCallFn: ((endpoint: string, payload: unknown) => Promise<RpcResultLike | undefined>) | null = null

/** Serve URL of the persisted custom font, filled by loadPersisted. */
export let fontServeUrl: string | null = null

export function initRpc(call: (endpoint: string, payload: unknown) => Promise<RpcResultLike | undefined>): void {
  rpcCallFn = call
}

async function rpcCall(method: string, payload: unknown): Promise<unknown> {
  if (!rpcCallFn) return undefined
  try {
    const res = await rpcCallFn(rpcEndpoint(method), payload)
    if (res && res.ok === true) return res.value
    console.warn(`dsh-any-background: rpc "${method}" failed`, res?.error)
    return undefined
  } catch (e) {
    console.warn(`dsh-any-background: rpc "${method}" threw`, e)
    return undefined
  }
}

// Slider drags fire dozens of events per second; coalesce writes to a trailing
// debounce and flush the last pending write on pagehide so a quick close never
// loses it.
const SAVE_DEBOUNCE_MS = 250
let saveTimer: number | undefined

/** Write the config and SURFACE a failed persist. The server answers
 *  `ok:true` with `value:false` when the DISK write failed — the transport
 *  succeeded, so `rpcCall` returns the boolean without a word and every caller
 *  used to assume the save had landed. Retry once after a beat (the common
 *  Windows cause is a transient EBUSY from an antivirus scan holding the
 *  file), then say it in the log so a "settings reverted" report has a trail. */
let writeRetryQueued = false
async function writeNow(): Promise<void> {
  const ok = (await rpcCall('writeConfig', { config: cfg })) === true
  if (ok) {
    writeRetryQueued = false
    return
  }
  if (!writeRetryQueued) {
    writeRetryQueued = true
    window.setTimeout(() => { void writeNow() }, 1000)
    return
  }
  writeRetryQueued = false
  console.warn('dsh-any-background: the host could not persist the config — recent settings may be lost on reload (see the host log for the write error)')
}

export function saveConfig(): void {
  if (saveTimer !== undefined) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    saveTimer = undefined
    void writeNow()
  }, SAVE_DEBOUNCE_MS)
}

export function flushSave(): void {
  if (saveTimer === undefined) return
  window.clearTimeout(saveTimer)
  saveTimer = undefined
  void writeNow()
}

/** Persist the current config immediately (import path — no debounce). */
export function persistConfig(): void {
  void writeNow()
}

/** Load the persisted theme (config + wallpaper URL + video URL) from the node
 *  half. Image and video both travel as serve URLs — never bytes — so this RPC
 *  stays tiny. Resolves true when the server advanced a due wallpaper rotation
 *  during the read — the restored wallpaper is then already the new pick.
 *  `firstRun` means the server had no theme-config.json and just materialized
 *  its defaults: the caller should persist the browser side's own defaults and
 *  re-read once so every slider starts from a value that is really on disk. */
export async function loadPersisted(): Promise<{ rotated: boolean; firstRun: boolean; wallpaperKey: string | null }> {
  const data = await rpcCall('read', {})
  if (data && typeof data === 'object') {
    const d = data as { config?: unknown; wallpaperUrl?: unknown; wallpaperKey?: unknown; videoUrl?: unknown; fontUrl?: unknown; rotated?: unknown; firstRun?: unknown; host?: unknown }
    // Host release verdict first: feature gates read it before any appearance
    // work runs, and it is the only source of the real version string.
    adoptHostInfo(d.host)
    if (d.config) adoptConfig(d.config)
    // Uploaded image and video keep their own slots so type switches never
    // discard them; in image mode the caller points wpUrl at it.
    if (typeof d.wallpaperUrl === 'string') setWpImageUrl(d.wallpaperUrl)
    else if (d.wallpaperUrl === null) setWpImageUrl(null)
    // The video travels as a serve URL; the frame snapshot is re-captured by
    // the boot restore in index.tsx when needed.
    if (typeof d.videoUrl === 'string') setWpVideoUrl(d.videoUrl, cfg.videoMime)
    else if (d.videoUrl === null) setWpVideoUrl(null, null)
    // The custom font travels as a serve URL too; the caller applies the
    // @font-face from it (config.fontEnabled decides whether it is active).
    if (typeof d.fontUrl === 'string') fontServeUrl = d.fontUrl
    else if (d.fontUrl === null) fontServeUrl = null
    // Mirror the same rev'd URL setWpImageUrl stored, so wpUrl never diverges.
    if (cfg.backgroundType === 'image') setWpUrl(rWpImage())
    return { rotated: d.rotated === true, firstRun: d.firstRun === true, wallpaperKey: typeof d.wallpaperKey === 'string' ? d.wallpaperKey : null }
  }
  return { rotated: false, firstRun: false, wallpaperKey: null }
}

/** Persist a wallpaper (null removes it); one-shot, no debounce. */
export function persistWallpaper(dataUrl: string | null): void {
  void rpcCall('setWallpaper', { dataUrl })
}

/** Persist a background video (null removes it); resolves true once on disk,
 *  so callers only switch playback to the serve URL after acceptance. */
export async function persistVideo(dataUrl: string | null): Promise<boolean> {
  const res = await rpcCall('setVideo', { dataUrl })
  return res === true
}

/** Download a wallpaper from a network URL and persist it into the local slot
 *  (the host replaces wallpaper.jpg). Returns the freshly stored serve URL on
 *  success, or the host's failure message. */
export async function setWallpaperFromUrl(url: string): Promise<{ ok: boolean; wallpaperUrl?: string | null; wallpaperKey?: string | null; error?: string }> {
  if (!rpcCallFn) return { ok: false, error: 'rpc not ready' }
  let res: RpcResultLike | undefined
  try {
    res = await rpcCallFn(rpcEndpoint('setWallpaperUrl'), { url })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
  if (!res) return { ok: false, error: 'no response' }
  if (res.ok !== true) {
    const err = (res as { error?: { message?: string } }).error
    return { ok: false, error: err?.message ?? 'request failed' }
  }
  const v = res.value as { ok?: boolean; wallpaperUrl?: string | null; wallpaperKey?: string | null; error?: string }
  return v?.ok === true
    ? { ok: true, wallpaperUrl: v.wallpaperUrl ?? null, wallpaperKey: typeof v.wallpaperKey === 'string' ? v.wallpaperKey : null }
    : { ok: false, error: v?.error ?? 'failed' }
}

/** Download a background video from a network URL. The server streams it into
 *  the video slot and returns the resolved MIME for playback via the serve URL. */
export async function setVideoFromUrl(url: string): Promise<{ ok: boolean; mime?: string; error?: string }> {
  if (!rpcCallFn) return { ok: false, error: 'rpc not ready' }
  let res: RpcResultLike | undefined
  try {
    res = await rpcCallFn(rpcEndpoint('setVideoUrl'), { url })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
  if (!res) return { ok: false, error: 'no response' }
  if (res.ok !== true) {
    const err = (res as { error?: { message?: string } }).error
    return { ok: false, error: err?.message ?? 'request failed' }
  }
  const v = res.value as { ok?: boolean; mime?: string; error?: string }
  return v?.ok === true
    ? { ok: true, mime: v.mime ?? 'video/mp4' }
    : { ok: false, error: v?.error ?? 'failed' }
}

/** Map a refused upload response onto an outcome. The body has to be read: the
 *  node half names the reason there, and an oversized transfer answers
 *  `413 { ok:false, error:'too large', limit:'100 MB' }`. Checking `res.ok`
 *  alone threw that away, so an oversized upload surfaced as a bare failure —
 *  or, on the wallpaper path, as nothing at all. */
async function refusedUpload(res: Response): Promise<UploadOutcome> {
  const body = await res.json().catch(() => null) as { error?: unknown; limit?: unknown } | null
  if (body?.error === 'too large') {
    return {
      ok: false,
      refusal: {
        kind: 'too-large',
        status: res.status,
        limit: typeof body.limit === 'string' ? body.limit : undefined,
      },
    }
  }
  return { ok: false, refusal: { kind: 'http', status: res.status } }
}

/** Localized description of a refusal for the panel's toast. `fallbackKey` is
 *  the caller's own "…upload failed" string, used for anything that is not a
 *  size refusal. */
export function uploadRefusalText(o: UploadOutcome, t: (key: string) => string, fallbackKey: string): string {
  if (o.refusal?.kind === 'too-large') {
    const limit = o.refusal.limit ?? ''
    return t('uploadTooLarge').split('{limit}').join(limit)
  }
  if (o.refusal !== undefined) return `${t(fallbackKey)} (http ${o.refusal.status})`
  return t(fallbackKey)
}

/** Upload a video's raw bytes over HTTP (MIME in Content-Type, body untouched
 *  — no base64 inflation that would blow the RPC body limit on large clips). */
export async function uploadVideo(blob: Blob, mime: string): Promise<UploadOutcome> {
  try {
    const res = await fetch(VIDEO_UPLOAD_URL, {
      method: 'POST',
      headers: { 'Content-Type': mime || 'application/octet-stream' },
      body: blob,
    })
    return res.ok ? { ok: true } : await refusedUpload(res)
  } catch (e) {
    console.warn('dsh-any-background: video upload failed', e)
    return { ok: false }
  }
}

/** Upload a wallpaper's raw bytes over HTTP — same streaming model as videos,
 *  original pixels preserved, zero base64 round-trips. */
export async function uploadWallpaper(blob: Blob): Promise<UploadOutcome> {
  try {
    const res = await fetch(WALLPAPER_UPLOAD_URL, {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'image/jpeg' },
      body: blob,
    })
    if (!res.ok) return await refusedUpload(res)
    // The host also returns the content key of the bytes it just stored; the
    // caller uses it to restore that picture's framing (issue #42). A missing or
    // malformed key only means "no identity", never a failed upload.
    const body = await res.json().catch(() => null) as { wallpaperKey?: unknown } | null
    return typeof body?.wallpaperKey === 'string' ? { ok: true, wallpaperKey: body.wallpaperKey } : { ok: true }
  } catch (e) {
    console.warn('dsh-any-background: wallpaper upload failed', e)
    return { ok: false }
  }
}

/** Upload a custom font's raw bytes over HTTP; resolves the sniffed MIME on
 *  success, or a refusal the caller can report (an oversized font used to be
 *  indistinguishable from a corrupt one). */
export async function uploadFont(blob: Blob): Promise<UploadOutcome & { mime?: string }> {
  try {
    const res = await fetch(FONT_UPLOAD_URL, {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'application/octet-stream' },
      body: blob,
    })
    if (!res.ok) return await refusedUpload(res)
    const data = await res.json().catch(() => null) as { mime?: string } | null
    return { ok: true, mime: typeof data?.mime === 'string' ? data.mime : 'font/ttf' }
  } catch (e) {
    console.warn('dsh-any-background: font upload failed', e)
    return { ok: false }
  }
}

/** Remove the stored custom font (server deletes every variant + clears the
 *  recorded MIME); resolves true once the slot is empty. */
export async function removeFont(): Promise<boolean> {
  const res = await rpcCall('removeFont', {})
  return res === true
}

// ── Wallpaper rotation RPCs ──────────────────────────────────────────────────

/** Serve URL of one rotation-pool image (the export path fetches its bytes). */
export function rotationFileUrl(file: string): string {
  return `/dsh-any-background/rotation/file?f=${encodeURIComponent(file)}`
}

export interface RotationAddResult { ok: boolean; index?: number; items?: Array<{ file: string; thumb: string }>; error?: string }

/** Add an image (data URL + small thumbnail) to the server-side rotation pool. */
export async function rotationAdd(dataUrl: string, thumb: string): Promise<RotationAddResult> {
  if (!rpcCallFn) return { ok: false, error: 'rpc not ready' }
  try {
    const res = await rpcCallFn(rpcEndpoint('rotationAdd'), { dataUrl, thumb })
    if (res && res.ok === true) return (res.value ?? { ok: false, error: 'no value' }) as RotationAddResult
    return { ok: false, error: (res as { error?: { message?: string } })?.error?.message ?? 'request failed' }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Remove a rotation item by index. Returns the updated items list. */
export async function rotationRemove(index: number): Promise<{ ok: boolean; items?: Array<{ file: string; thumb: string }>; error?: string }> {
  if (!rpcCallFn) return { ok: false, error: 'rpc not ready' }
  try {
    const res = await rpcCallFn(rpcEndpoint('rotationRemove'), { index })
    if (res && res.ok === true) return (res.value ?? { ok: false, error: 'no value' }) as { ok: boolean; items?: Array<{ file: string; thumb: string }>; error?: string }
    return { ok: false, error: (res as { error?: { message?: string } })?.error?.message ?? 'request failed' }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Activate a rotation item: the server copies its bytes into the wallpaper
 *  slot and returns the serve URL for immediate display. */
export async function rotationActivate(index: number): Promise<{ ok: boolean; wallpaperUrl?: string; wallpaperKey?: string | null; error?: string }> {
  if (!rpcCallFn) return { ok: false, error: 'rpc not ready' }
  try {
    const res = await rpcCallFn(rpcEndpoint('rotationSet'), { index })
    if (res && res.ok === true) return (res.value ?? { ok: false, error: 'no value' }) as { ok: boolean; wallpaperUrl?: string; wallpaperKey?: string | null; error?: string }
    return { ok: false, error: (res as { error?: { message?: string } })?.error?.message ?? 'request failed' }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** One rotation-pool image travelling inside a v3 theme export. */
export interface RotationPoolEntry { file: string; thumb: string; dataUrl: string }

/** Replace the whole server-side rotation pool (theme-import path): the bytes
 *  land under their exported file names, so the imported config's pool
 *  metadata is live on this machine instead of pointing at files it does not
 *  have. */
export async function rotationRestore(items: RotationPoolEntry[]): Promise<{ ok: boolean; items?: Array<{ file: string; thumb: string }>; error?: string }> {
  if (!rpcCallFn) return { ok: false, error: 'rpc not ready' }
  try {
    const res = await rpcCallFn(rpcEndpoint('rotationRestore'), { items })
    if (res && res.ok === true) return (res.value ?? { ok: false, error: 'no value' }) as { ok: boolean; items?: Array<{ file: string; thumb: string }>; error?: string }
    return { ok: false, error: (res as { error?: { message?: string } })?.error?.message ?? 'request failed' }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export function profileAssetUrl(file: string): string {
  return `/dsh-any-background/profile-asset?f=${encodeURIComponent(file)}`
}

export async function captureProfileBackground(type: string): Promise<{ ok: boolean; asset?: string | null; videoMime?: string | null; error?: string }> {
  if (!rpcCallFn) return { ok: false, error: 'rpc not ready' }
  try {
    const res = await rpcCallFn(rpcEndpoint('profileCapture'), { type })
    if (res && res.ok === true) return (res.value ?? { ok: false, error: 'no value' }) as { ok: boolean; asset?: string | null; videoMime?: string | null; error?: string }
    return { ok: false, error: (res as { error?: { message?: string } })?.error?.message ?? 'request failed' }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export async function activateProfileBackground(kind: 'image' | 'video' | 'none', asset: string | null): Promise<{
  ok: boolean
  wallpaperUrl?: string | null
  wallpaperKey?: string | null
  videoUrl?: string | null
  videoMime?: string | null
  error?: string
}> {
  if (!rpcCallFn) return { ok: false, error: 'rpc not ready' }
  try {
    const res = await rpcCallFn(rpcEndpoint('profileActivate'), { kind, asset })
    if (res && res.ok === true) return (res.value ?? { ok: false, error: 'no value' }) as {
      ok: boolean
      wallpaperUrl?: string | null
      wallpaperKey?: string | null
      videoUrl?: string | null
      videoMime?: string | null
      error?: string
    }
    return { ok: false, error: (res as { error?: { message?: string } })?.error?.message ?? 'request failed' }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export async function pruneProfileAssets(keep: string[]): Promise<void> {
  await rpcCall('profileAssetsPrune', { keep })
}

export async function restoreProfileAssets(assets: Record<string, string>): Promise<{ ok: boolean; restored?: number; error?: string }> {
  if (!rpcCallFn) return { ok: false, error: 'rpc not ready' }
  try {
    const res = await rpcCallFn(rpcEndpoint('profileAssetsRestore'), { assets })
    if (res && res.ok === true) return (res.value ?? { ok: false, error: 'no value' }) as { ok: boolean; restored?: number; error?: string }
    return { ok: false, error: (res as { error?: { message?: string } })?.error?.message ?? 'request failed' }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
