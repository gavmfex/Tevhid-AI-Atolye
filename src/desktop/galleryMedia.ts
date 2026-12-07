// Media helpers for the asset gallery that need no three.js: the shared thumbnail queue, a small
// persistent cache, a video's poster frame and a sound's waveform. Adapted from Genex Desktop
// (MIT, see THIRD_PARTY_NOTICES.md): src/renderer/panels/AssetThumbnail.tsx (one decoder at a
// time, only once a card is visible) and src/renderer/chat/AudioStrip.tsx (waveform peaks).

export type GalleryKind = 'image' | 'audio' | 'video' | 'model'
export interface GalleryFile { path: string; name: string; kind: GalleryKind; ext: string; size: number; mtime: number; url: string; animated?: boolean; skinned?: boolean; clips?: string[] }
export interface GalleryList { root: string; files: GalleryFile[]; truncated: boolean }
export interface Wave { peaks: number[]; duration: number; channels: number }

/** Thumbnail size in CSS pixels, drawn at 1×: small enough for a GT 730 class GPU. */
export const THUMB_W = 224
export const THUMB_H = 168
/** Files above these sizes get no generated thumbnail or waveform; they still open in the preview. */
export const LIMITS = { modelThumb: 40 * 1024 * 1024, modelView: 200 * 1024 * 1024, wave: 24 * 1024 * 1024 }
export const WAVE_BARS = 96
const DECODE_TIMEOUT_MS = 15000
const STORE_PREFIX = 'atolye.gallery.'
const STORE_INDEX = `${STORE_PREFIX}index`
const STORE_MAX = 400
const MEMORY_MAX = 600

/** A file's identity for caches: the project, its path, size and date (never the service's URL token). */
export const fileKey = (root: string, file: GalleryFile) => `${root}|${file.path}|${file.size}|${Math.round(file.mtime)}`

// ── Cache: memory first, then localStorage (best effort, oldest entries dropped) ──
const memory = new Map<string, string>()
let index: string[] | null = null
const storedIndex = () => {
  if (index) return index
  try { index = JSON.parse(localStorage.getItem(STORE_INDEX) || '[]') as string[] } catch { index = [] }
  return index
}
export function cacheGet(key: string): string | undefined {
  const hit = memory.get(key)
  if (hit !== undefined) return hit
  try { const value = localStorage.getItem(STORE_PREFIX + key); if (value !== null) { remember(key, value); return value } } catch { /* storage unavailable */ }
  return undefined
}
function remember(key: string, value: string) {
  memory.set(key, value)
  if (memory.size > MEMORY_MAX) memory.delete(memory.keys().next().value!)
}
export function cacheSet(key: string, value: string) {
  remember(key, value)
  const list = storedIndex().filter(item => item !== key)
  list.push(key)
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      while (list.length > STORE_MAX) localStorage.removeItem(STORE_PREFIX + list.shift()!)
      localStorage.setItem(STORE_PREFIX + key, value)
      localStorage.setItem(STORE_INDEX, JSON.stringify(list))
      index = list
      return
    } catch {
      // Full: forget the oldest few and try again.
      try { for (const old of list.splice(0, 20)) if (old !== key) localStorage.removeItem(STORE_PREFIX + old) } catch { return }
    }
  }
}

// ── One heavy decode at a time across the whole app ──
let queue: Promise<unknown> = Promise.resolve()
/** Runs `job` after every job queued before it; a job whose signal aborted while waiting is skipped. */
export function enqueue<T>(job: () => Promise<T>, signal: AbortSignal): Promise<T> {
  const run = queue.catch(() => {}).then(() => { signal.throwIfAborted(); return job() })
  queue = run
  return run
}

const withTimeout = <T>(promise: Promise<T>, ms: number, message: string) => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(message)), ms)
  promise.then(value => { clearTimeout(timer); resolve(value) }, error => { clearTimeout(timer); reject(error) })
})

/** A video's poster: a frame a little way in, drawn small. */
export function videoPoster(url: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    let settled = false
    const finish = (error?: unknown, value?: string) => {
      if (settled) return
      settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort)
      video.pause(); video.removeAttribute('src'); video.load()
      if (error) reject(error); else resolve(value!)
    }
    const abort = () => finish(new Error('cancelled'))
    const timer = setTimeout(() => finish(new Error('timeout')), DECODE_TIMEOUT_MS)
    signal.addEventListener('abort', abort, { once: true })
    video.crossOrigin = 'anonymous'; video.muted = true; video.preload = 'metadata'; video.playsInline = true
    video.onloadedmetadata = () => { video.currentTime = Number.isFinite(video.duration) ? Math.min(1, video.duration * 0.1) : 0 }
    video.onseeked = () => {
      try {
        const canvas = document.createElement('canvas'); canvas.width = THUMB_W; canvas.height = THUMB_H
        const context = canvas.getContext('2d')!
        const scale = Math.min(THUMB_W / video.videoWidth, THUMB_H / video.videoHeight)
        const w = video.videoWidth * scale, h = video.videoHeight * scale
        context.drawImage(video, (THUMB_W - w) / 2, (THUMB_H - h) / 2, w, h)
        finish(undefined, canvas.toDataURL('image/webp', 0.8))
      } catch (error) { finish(error) }
    }
    video.onerror = () => finish(new Error('codec'))
    video.src = url
  })
}

/** A sound's loudness in `bars` peaks (0..1), its length and format, decoded without an audio device. */
export async function decodeWave(url: string, signal: AbortSignal, bars = WAVE_BARS): Promise<Wave> {
  const bytes = await (await fetch(url, { signal })).arrayBuffer()
  signal.throwIfAborted()
  const context = new OfflineAudioContext(1, 1, 44100)
  const audio = await withTimeout(context.decodeAudioData(bytes), DECODE_TIMEOUT_MS, 'timeout')
  const data = audio.getChannelData(0), peaks: number[] = []
  for (let bar = 0; bar < bars; bar++) {
    const start = Math.floor(bar * data.length / bars), end = Math.floor((bar + 1) * data.length / bars)
    const step = Math.max(1, Math.floor((end - start) / 256))
    let peak = 0
    for (let sample = start; sample < end; sample += step) peak = Math.max(peak, Math.abs(data[sample] || 0))
    peaks.push(peak)
  }
  const loudest = Math.max(...peaks, 0.001)
  return { peaks: peaks.map(peak => Math.round(peak / loudest * 100) / 100), duration: audio.duration, channels: audio.numberOfChannels }
}

export const waveToText = (wave: Wave) => JSON.stringify(wave)
export const waveFromText = (text: string): Wave | null => { try { return JSON.parse(text) as Wave } catch { return null } }

/** Fewer bars from more: each keeps the loudest of its share. */
export const shrink = (peaks: number[], bars: number) => Array.from({ length: bars }, (_, bar) => Math.max(...peaks.slice(Math.floor(bar * peaks.length / bars), Math.max(Math.floor((bar + 1) * peaks.length / bars), Math.floor(bar * peaks.length / bars) + 1))))

export const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds || 0))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
export const bytes = (size: number) => size >= 1024 * 1024 ? `${(size / 1024 / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(size / 1024)).toLocaleString('tr-TR')} KB`

// ── One sound heard at a time from the tiles ──
type Listener = (url: string | null) => void
let tileAudio: HTMLAudioElement | null = null
let tileUrl: string | null = null
const listeners = new Set<Listener>()
const announce = () => { for (const listener of listeners) listener(tileUrl) }
export function onTileSound(listener: Listener) { listeners.add(listener); return () => { listeners.delete(listener) } }
export function toggleTileSound(url: string) {
  if (tileUrl === url && tileAudio && !tileAudio.paused) { tileAudio.pause(); return }
  stopTileSound()
  tileAudio = new Audio(url); tileUrl = url
  tileAudio.onpause = tileAudio.onended = tileAudio.onerror = () => { if (tileAudio?.src && tileUrl === url) { tileUrl = null; announce() } }
  void tileAudio.play().catch(() => { tileUrl = null; announce() })
  announce()
}
export function stopTileSound() {
  if (tileAudio) { tileAudio.onpause = tileAudio.onended = tileAudio.onerror = null; tileAudio.pause(); tileAudio.removeAttribute('src'); tileAudio.load() }
  tileAudio = null; tileUrl = null; announce()
}
