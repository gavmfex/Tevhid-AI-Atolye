import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceEntity } from '../types'
import type { LoadedModel, ModelViewer } from './assetViewer'
import { api, reportError, uploadImage } from './client'
import { onAssetsChanged } from './assetEvents'
import { Icon } from './Icons'
import AssetImagePreview from './AssetImagePreview'
import { t } from '../i18n'
import { PickBar, PickMark, PickToggle } from './AssetDelete'
import { deleteAssetFiles, useAssetPick } from './assetRemoval'
import { dragFiles, openFileMenu, sendingOpen, sendToChat } from './sendToChat'
import { LIMITS, THUMB_H, THUMB_W, WAVE_BARS, bytes, cacheGet, cacheSet, clock, decodeWave, enqueue, fileKey, onTileSound, shrink, stopTileSound, toggleTileSound, videoPoster, waveFromText, waveToText } from './galleryMedia'
import type { GalleryFile, GalleryKind, GalleryList, Wave } from './galleryMedia'
import './asset-gallery.css'

// The asset gallery on a project page: every image, sound, video and 3D file in the project folder
// as a grid of tiles with lazy thumbnails, type filters and search, and a preview over the window:
// image zoom, a waveform audio player, video, and a three.js orbit viewer that plays a model's
// animation clips and shows its budget facts. Files can be chosen and deleted for good; nothing here
// costs AI tokens.
// Adapted from Genex Desktop (MIT, see THIRD_PARTY_NOTICES.md): src/renderer/panels/AssetsCanvas.tsx,
// AssetTile.tsx, AssetThumbnail.tsx, AssetPreview.tsx, src/renderer/ui/Lightbox.tsx and
// src/renderer/chat/AudioStrip.tsx.

type Filter = 'all' | GalleryKind | 'animated'
type Sort = 'name' | 'new' | 'big'
const FILTERS: { id: Filter; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'image', label: 'Images' }, { id: 'audio', label: 'Sound' }, { id: 'video', label: 'Video' }, { id: 'model', label: '3D' }, { id: 'animated', label: 'Animation' }]
const KIND_LABEL: Record<GalleryKind, string> = { image: 'Image', audio: 'Sound', video: 'Video', model: '3D' }
const PAGE = 120
const TILE_BARS = 28
const SPEEDS = [1, 2, 0.5]
const folderOf = (path: string) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
const fullPath = (root: string, file: GalleryFile) => `${root.replace(/[\\/]+$/, '')}\\${file.path.replace(/\//g, '\\')}`
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const metaKey = (root: string, file: GalleryFile) => `meta:${fileKey(root, file)}`
const readMeta = (root: string, file: GalleryFile): { clips: number; triangles: number } | null => { const text = cacheGet(metaKey(root, file)); if (!text) return null; try { return JSON.parse(text) } catch { return null } }
const compact = (value: number) => value >= 1000 ? `${(value / 1000).toLocaleString('tr-TR', { maximumFractionDigits: value >= 10000 ? 0 : 1 })}k` : String(value)

function PauseGlyph({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3v14H7zM14 5h3v14h-3z" fill="currentColor" /></svg>
}
function PlayGlyph({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor" /></svg>
}

/** True once the element has come near the screen; stays true. */
function useSeen(ref: RefObject<HTMLElement | null>, enabled: boolean) {
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (!enabled || seen || !ref.current) return
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setSeen(true); observer.disconnect() } }, { rootMargin: '200px' })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [ref, enabled, seen])
  return seen
}

/** A generated still (video poster or 3D render), made once visible, one at a time, and cached. */
function useStill(root: string, file: GalleryFile, onLearn: (path: string, clips: number) => void) {
  const key = `thumb:${fileKey(root, file)}`
  const ref = useRef<HTMLSpanElement>(null)
  const supported = file.kind === 'video' || (file.kind === 'model' && file.size <= LIMITS.modelThumb)
  const [made, setMade] = useState<{ key: string; src: string | null }>(() => ({ key, src: cacheGet(key) ?? null }))
  const current = made.key === key ? made.src : cacheGet(key) ?? null
  const [failed, setFailed] = useState<string | null>(null)
  const seen = useSeen(ref, supported && !current && failed !== key)
  useEffect(() => {
    if (!seen || current || failed === key || !supported) return
    const controller = new AbortController()
    void enqueue(async () => {
      if (file.kind === 'video') return { image: await videoPoster(file.url, controller.signal) }
      const { modelThumbnail } = await import('./assetViewer')
      return modelThumbnail(file.url, file.ext, THUMB_W, THUMB_H, controller.signal)
    }, controller.signal).then(value => {
      cacheSet(key, value.image)
      if ('clips' in value) { cacheSet(metaKey(root, file), JSON.stringify({ clips: value.clips, triangles: value.triangles })); onLearn(file.path, value.clips) }
      if (!controller.signal.aborted) setMade({ key, src: value.image })
    }).catch(() => { if (!controller.signal.aborted) setFailed(key) })
    return () => controller.abort()
  }, [seen, current, failed, key, supported, file, root, onLearn])
  return { ref, src: current, failed: failed === key || !supported }
}

/** A sound's waveform: decoded when visible through the shared queue (or at once when `eager`), cached. */
function useWave(root: string, file: GalleryFile, eager: boolean, ref?: RefObject<HTMLElement | null>) {
  const key = `wave:${fileKey(root, file)}`
  const cached = () => { const text = cacheGet(key); return text ? waveFromText(text) : null }
  const [state, setState] = useState<{ key: string; wave: Wave | null; failed: boolean }>(() => ({ key, wave: cached(), failed: false }))
  const current = state.key === key ? state : { key, wave: cached(), failed: false }
  const tooLarge = file.size > LIMITS.wave
  const seen = useSeen(ref || { current: null }, !eager && !current.wave && !tooLarge)
  const start = eager || seen
  const missing = !current.wave && !current.failed && !tooLarge
  useEffect(() => {
    if (!start || !missing) return
    const controller = new AbortController()
    const job = () => decodeWave(file.url, controller.signal)
    void (eager ? job() : enqueue(job, controller.signal)).then(wave => {
      cacheSet(key, waveToText(wave))
      if (!controller.signal.aborted) setState({ key, wave, failed: false })
    }).catch(() => { if (!controller.signal.aborted) setState({ key, wave: null, failed: true }) })
    return () => controller.abort()
  }, [start, missing, eager, key, file.url])
  return { wave: current.wave, failed: current.failed || tooLarge }
}

function Bars({ peaks, progress = 0, className }: { peaks: number[]; progress?: number; className?: string }) {
  return <span className={`gallery-bars ${className || ''}`} aria-hidden="true">{peaks.map((peak, index) => <i key={index} data-played={index / peaks.length < progress || undefined} style={{ height: `${Math.max(10, peak * 100)}%` }} />)}</span>
}

function TileThumb({ root, file, onLearn }: { root: string; file: GalleryFile; onLearn: (path: string, clips: number) => void }) {
  const [broken, setBroken] = useState(false)
  if (file.kind === 'image') return broken ? <span className="gallery-placeholder"><Icon name="files" size={22} /><small>{t('No preview')}</small></span> : <img src={file.url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} />
  if (file.kind === 'audio') return <WaveThumb root={root} file={file} />
  return <StillThumb root={root} file={file} onLearn={onLearn} />
}

function StillThumb({ root, file, onLearn }: { root: string; file: GalleryFile; onLearn: (path: string, clips: number) => void }) {
  const { ref, src, failed } = useStill(root, file, onLearn)
  return <span ref={ref} className="gallery-still" data-state={src ? 'ready' : failed ? 'unavailable' : 'loading'}>
    {src ? <img src={src} alt="" draggable={false} /> : <span className="gallery-placeholder"><b className="gallery-glyph">{file.kind === 'model' ? '3D' : <PlayGlyph size={18} />}</b><small>{failed ? (file.kind === 'model' && file.size > LIMITS.modelThumb ? t('Large file') : t('No preview')) : t('Preparing…')}</small></span>}
  </span>
}

function WaveThumb({ root, file }: { root: string; file: GalleryFile }) {
  const ref = useRef<HTMLSpanElement>(null)
  const { wave, failed } = useWave(root, file, false, ref)
  return <span ref={ref} className="gallery-wave-thumb" data-state={wave ? 'ready' : failed ? 'unavailable' : 'loading'}>
    <Bars peaks={wave ? shrink(wave.peaks, TILE_BARS) : Array.from({ length: TILE_BARS }, () => 0.12)} />
    {wave && <small className="gallery-duration">{clock(wave.duration)}</small>}
  </span>
}

function TilePlay({ file }: { file: GalleryFile }) {
  const [playing, setPlaying] = useState<string | null>(null)
  useEffect(() => onTileSound(setPlaying), [])
  const on = playing === file.url
  return <button type="button" className="gallery-tile-play" onClick={() => toggleTileSound(file.url)} aria-label={on ? t('Pause {name}', { name: file.name }) : t('Play {name}', { name: file.name })} title={on ? t('Pause') : t('Play')}>{on ? <PauseGlyph size={12} /> : <PlayGlyph size={12} />}</button>
}

const Tile = memo(function Tile({ root, file, clips, triangles, selected, picking, picked, onOpen, onLearn, onMenu, onDrag }: { root: string; file: GalleryFile; clips: number; triangles?: number; selected: boolean; picking: boolean; picked: boolean; onOpen: (path: string) => void; onLearn: (path: string, clips: number) => void; onMenu: (event: ReactMouseEvent, file: GalleryFile) => void; onDrag: (event: DragEvent<HTMLElement>, file: GalleryFile) => void }) {
  const folder = folderOf(file.path)
  return <div className={`gallery-tile${selected ? ' selected' : ''}${picked ? ' picked' : ''}`} data-kind={file.kind} data-path={file.path} draggable onDragStart={event => onDrag(event, file)} onContextMenu={event => onMenu(event, file)}>
    {picking && <PickMark on={picked} />}
    <button type="button" className="gallery-open" onClick={() => onOpen(file.path)} title={file.path} aria-label={picking ? file.name : t('Preview {name}', { name: file.name })} aria-pressed={picking ? picked : undefined}>
      <span className="gallery-thumb"><TileThumb root={root} file={file} onLearn={onLearn} /></span>
      <span className="gallery-caption"><strong>{file.name}</strong><small>{bytes(file.size)}{triangles !== undefined ? ` · ${t('{count} tris', { count: compact(triangles) })}` : ''}{folder ? ` · ${folder}` : ''}</small></span>
    </button>
    <span className="gallery-badges"><em className="gallery-badge" data-kind={file.kind}>{t(KIND_LABEL[file.kind])}</em>{clips > 0 && <em className="gallery-badge anim" title={file.clips?.join(', ')}><PlayGlyph size={9} />{clips > 1 ? t('{count} clips', { count: clips }) : t('1 clip')}</em>}</span>
    {file.kind === 'audio' && <TilePlay file={file} />}
  </div>
})

export default function AssetGallery({ entity }: { entity: WorkspaceEntity }) {
  const [data, setData] = useState<GalleryList | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('name')
  const [limit, setLimit] = useState(PAGE)
  const [openPath, setOpenPath] = useState<string | null>(null)
  const [learned, setLearned] = useState<Record<string, number>>({})
  const pick = useAssetPick()
  const [deleting, setDeleting] = useState(false)
  const load = useCallback(() => {
    setLoading(true); setError('')
    return api<GalleryList>(`/projects/${encodeURIComponent(entity.id)}/gallery`).then(setData).catch(value => setError(message(value))).finally(() => setLoading(false))
  }, [entity.id])
  useEffect(() => {
    let live = true
    api<GalleryList>(`/projects/${encodeURIComponent(entity.id)}/gallery`).then(value => { if (live) setData(value) }).catch(value => { if (live) setError(message(value)) }).finally(() => { if (live) setLoading(false) })
    return () => { live = false; stopTileSound() }
  }, [entity.id])
  useEffect(() => onAssetsChanged(entity.id, () => { api<GalleryList>(`/projects/${encodeURIComponent(entity.id)}/gallery`).then(setData).catch(() => {}) }), [entity.id])
  const onLearn = useCallback((path: string, clips: number) => setLearned(value => value[path] === clips ? value : { ...value, [path]: clips }), [])
  const root = data?.root || ''
  // Right-click on a picked tile sends every picked file; otherwise only the one clicked.
  const pickRef = useRef(pick)
  useEffect(() => { pickRef.current = pick })
  const pathsFor = useCallback((file: GalleryFile) => {
    const { on, picked } = pickRef.current
    return on && picked.has(file.path) ? [...picked].map(path => fullPath(root, { ...file, path })) : [fullPath(root, file)]
  }, [root])
  const onMenu = useCallback((event: ReactMouseEvent, file: GalleryFile) => openFileMenu(event, pathsFor(file)), [pathsFor])
  const onDrag = useCallback((event: DragEvent<HTMLElement>, file: GalleryFile) => dragFiles(event, pathsFor(file)), [pathsFor])
  const clipsOf = useCallback((file: GalleryFile) => file.kind !== 'model' ? 0 : learned[file.path] ?? (file.clips ? file.clips.length : readMeta(root, file)?.clips ?? (file.animated ? 1 : 0)), [learned, root])
  const files = useMemo(() => data?.files || [], [data])
  const counts = useMemo(() => {
    const value: Record<Filter, number> = { all: files.length, image: 0, audio: 0, video: 0, model: 0, animated: 0 }
    for (const file of files) { value[file.kind]++; if (clipsOf(file) > 0) value.animated++ }
    return value
  }, [files, clipsOf])
  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr')
    const list = files.filter(file => (filter === 'all' || (filter === 'animated' ? clipsOf(file) > 0 : file.kind === filter)) && (!needle || file.path.toLocaleLowerCase('tr').includes(needle)))
    if (sort === 'new') list.sort((a, b) => b.mtime - a.mtime)
    else if (sort === 'big') list.sort((a, b) => b.size - a.size)
    return list
  }, [files, filter, query, sort, clipsOf])
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!sentinel.current || shown.length <= limit) return
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setLimit(value => value + PAGE) }, { rootMargin: '400px' })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [shown.length, limit])
  const openIndex = openPath ? shown.findIndex(file => file.path === openPath) : -1
  const opened = openIndex >= 0 ? shown[openIndex] : openPath ? files.find(file => file.path === openPath) : undefined
  const choose = (next: Filter) => { setFilter(next); setLimit(PAGE) }
  /** Deletes for good, then drops the files from the list without scanning the folder again. */
  const remove = async (paths: string[]) => {
    setDeleting(true)
    const gone = new Set(await deleteAssetFiles(entity.id, paths).finally(() => setDeleting(false)))
    if (!gone.size) return gone
    stopTileSound()
    setData(value => value && { ...value, files: value.files.filter(file => !gone.has(file.path)) })
    pick.clear()
    return gone
  }
  const removeOpened = async (file: GalleryFile) => {
    const at = shown.findIndex(item => item.path === file.path)
    const next = at >= 0 && shown.length > 1 ? shown[(at + 1) % shown.length].path : null
    if ((await remove([file.path])).size) setOpenPath(next === file.path ? null : next)
  }

  return <div className={`gallery${pick.on ? ' picking' : ''}`} aria-label={t('Asset gallery')}>
    <div className="gallery-tools">
      <div className="gallery-chips" role="group" aria-label={t('File type')}>{FILTERS.map(item => <button key={item.id} type="button" className="gallery-chip" aria-pressed={filter === item.id} onClick={() => choose(item.id)}>{t(item.label)}<small>{counts[item.id]}</small></button>)}</div>
      <label className="gallery-search"><Icon name="search" size={14} /><input type="search" value={query} onChange={event => { setQuery(event.target.value); setLimit(PAGE) }} placeholder={t('Search files')} aria-label={t('Search files')} /></label>
      <select className="gallery-sort" value={sort} onChange={event => setSort(event.target.value as Sort)} aria-label={t('Sort')}><option value="name">{t('By folder')}</option><option value="new">{t('Newest first')}</option><option value="big">{t('Largest first')}</option></select>
      <button type="button" className="gallery-icon-button" onClick={() => void load()} disabled={loading} title={t('Scan again')} aria-label={t('Scan again')}><Icon name="refresh" size={15} /></button>
      {!!files.length && <PickToggle pick={pick} className="asset-pick-toggle" />}
    </div>
    {error && <p className="gallery-note bad" role="alert">{error}</p>}
    {data?.truncated && <p className="gallery-note">{t('This project has more files than the gallery lists. Search or filter to narrow it down.')}</p>}
    {!data && loading && <p className="gallery-note">{t('Scanning the project folder…')}</p>}
    {data && !files.length && <p className="gallery-note">{t('No images, sounds, videos or 3D files in this project yet. Engine caches such as Library and node_modules are not scanned.')}</p>}
    {data && !!files.length && !shown.length && <p className="gallery-note">{t('Nothing matches this filter.')}</p>}
    <div className="gallery-grid">{shown.slice(0, limit).map(file => <Tile key={file.path} root={root} file={file} clips={clipsOf(file)} triangles={file.kind === 'model' ? readMeta(root, file)?.triangles : undefined} selected={file.path === openPath} picking={pick.on} picked={pick.picked.has(file.path)} onOpen={pick.on ? pick.toggle : setOpenPath} onLearn={onLearn} onMenu={onMenu} onDrag={onDrag} />)}</div>
    {shown.length > limit && <div ref={sentinel} className="gallery-more"><button type="button" className="gallery-chip" onClick={() => setLimit(value => value + PAGE)}>{t('Show more ({count} left)', { count: shown.length - limit })}</button></div>}
    <PickBar pick={pick} shown={shown.map(file => file.path)} busy={deleting} onDelete={() => void remove([...pick.picked])} onSend={() => sendToChat([...pick.picked].map(path => fullPath(root, { path } as GalleryFile)))} />
    {opened && (opened.kind === 'image'
      ? <AssetImagePreview key={opened.path} images={shown.filter(file => file.kind === 'image').map(file => ({ url: file.url, title: file.name, path: fullPath(root, file) }))} start={Math.max(0, shown.filter(file => file.kind === 'image').findIndex(file => file.path === opened.path))} onClose={() => setOpenPath(null)} onDelete={image => { const file = files.find(file => fullPath(root, file) === image.path); if (file) void removeOpened(file) }} />
      : <GalleryLightbox key={opened.path} root={root} file={opened} position={openIndex >= 0 ? `${openIndex + 1} / ${shown.length}` : ''} clips={clipsOf(opened)} onClose={() => setOpenPath(null)} onDelete={() => void removeOpened(opened)} onStep={openIndex >= 0 && shown.length > 1 ? step => setOpenPath(shown[(openIndex + step + shown.length) % shown.length].path) : undefined} onLearn={onLearn} />)}
  </div>
}

// ── The preview over the window ──
function GalleryLightbox({ root, file, position, clips, onClose, onDelete, onStep, onLearn }: { root: string; file: GalleryFile; position: string; clips: number; onClose: () => void; onDelete: () => void; onStep?: (step: number) => void; onLearn: (path: string, clips: number) => void }) {
  const closeRef = useRef(onClose), stepRef = useRef(onStep)
  useEffect(() => { closeRef.current = onClose; stepRef.current = onStep })
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    stopTileSound()
    const key = (event: KeyboardEvent) => {
      if (sendingOpen()) return
      if (event.key === 'Escape') { event.stopPropagation(); closeRef.current(); return }
      const target = event.target as HTMLElement | null
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      if (event.key === 'ArrowRight') stepRef.current?.(1)
      if (event.key === 'ArrowLeft') stepRef.current?.(-1)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])
  const path = fullPath(root, file)
  const copy = () => { void navigator.clipboard?.writeText(path).then(() => setCopied(true)).catch(reportError) }
  const body: ReactNode = file.kind === 'video' ? <VideoStage file={file} /> : file.kind === 'audio' ? <AudioStage root={root} file={file} /> : <ModelStage file={file} onLearn={onLearn} />
  return createPortal(<div className="gallery-lightbox" role="dialog" aria-modal="true" aria-label={file.name} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <header className="gallery-lightbox-head">
      <div className="gallery-lightbox-title"><em className="gallery-badge" data-kind={file.kind}>{t(KIND_LABEL[file.kind])}</em>{clips > 0 && <em className="gallery-badge anim"><PlayGlyph size={9} />{clips > 1 ? t('{count} clips', { count: clips }) : t('1 clip')}</em>}<strong title={file.name}>{file.name}</strong><small title={path}>{folderOf(file.path) || '/'} · {bytes(file.size)}{position ? ` · ${position}` : ''}</small></div>
      <div className="gallery-lightbox-actions">
        {onStep && <><button type="button" className="gallery-icon-button" onClick={() => onStep(-1)} aria-label={t('Previous file')} title={t('Previous file')}><Icon name="back" size={15} /></button><button type="button" className="gallery-icon-button" onClick={() => onStep(1)} aria-label={t('Next file')} title={t('Next file')}><Icon name="arrow" size={15} /></button></>}
        <button type="button" className="gallery-text-button" onClick={() => sendToChat([path])}>{t('Send to a chat…')}</button>
        <button type="button" className="gallery-text-button" onClick={copy}>{copied ? t('Copied') : t('Copy path')}</button>
        <button type="button" className="gallery-text-button" onClick={() => api('/reveal', { path }).catch(reportError)}>{t('Show in Explorer')}</button>
        <button type="button" className="gallery-icon-button" onClick={onDelete} aria-label={t('Delete for good')} title={t('Delete for good')}><Icon name="trash" size={15} /></button>
        <button type="button" className="gallery-icon-button" onClick={onClose} aria-label={t('Close')} title={t('Close')}><Icon name="close" size={16} /></button>
      </div>
    </header>
    <div className="gallery-stage" data-kind={file.kind} onContextMenu={event => openFileMenu(event, [path])}>{body}</div>
  </div>, document.body)
}

function VideoStage({ file }: { file: GalleryFile }) {
  const [facts, setFacts] = useState('')
  const [failed, setFailed] = useState(false)
  if (failed) return <p className="gallery-stage-note">{t('This video codec could not be played. Try an MP4 (H.264) or WebM export.')}</p>
  return <><video className="gallery-video" src={file.url} controls playsInline preload="metadata" onLoadedMetadata={event => setFacts(`${event.currentTarget.videoWidth} × ${event.currentTarget.videoHeight} px · ${clock(event.currentTarget.duration)}`)} onError={() => setFailed(true)} />{facts && <p className="gallery-stage-facts">{facts}</p>}</>
}

function AudioStage({ root, file }: { root: string; file: GalleryFile }) {
  const audio = useRef<HTMLAudioElement>(null)
  const { wave, failed: noWave } = useWave(root, file, true)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  // Smooth progress while playing; timeupdate alone is only a few times a second.
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const tick = () => { if (audio.current) setTime(audio.current.currentTime); frame = requestAnimationFrame(tick) }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing])
  useEffect(() => { const element = audio.current; return () => { element?.pause() } }, [])
  const length = duration || wave?.duration || 0
  const toggle = () => { const element = audio.current; if (!element) return; if (element.paused) void element.play().catch(() => setFailed(true)); else element.pause() }
  const seek = (value: number) => { if (audio.current) audio.current.currentTime = value; setTime(value) }
  const peaks = wave?.peaks || Array.from({ length: WAVE_BARS }, () => 0.12)
  return <div className="gallery-audio">
    <div className="gallery-wave" data-state={wave ? 'ready' : noWave ? 'unavailable' : 'loading'}>
      <Bars peaks={peaks} progress={length ? time / length : 0} />
      {length > 0 && !failed && <input type="range" min={0} max={length} step={0.01} value={Math.min(time, length)} onChange={event => seek(Number(event.target.value))} aria-label={t('Seek {name}', { name: file.name })} aria-valuetext={`${clock(time)} / ${clock(length)}`} />}
    </div>
    <div className="gallery-audio-row">
      <button type="button" className="gallery-play" onClick={toggle} disabled={failed} aria-label={playing ? t('Pause') : t('Play')}>{playing ? <PauseGlyph /> : <PlayGlyph />}</button>
      <span className="gallery-clock">{clock(time)} / {clock(length)}</span>
      <span className="gallery-stage-facts inline">{wave ? (wave.channels > 1 ? t('stereo') : t('mono')) : noWave ? (file.size > LIMITS.wave ? t('Large audio plays without a waveform') : t('No waveform')) : t('Reading waveform…')}</span>
    </div>
    {failed && <p className="gallery-stage-note">{t('This audio codec could not be played. Try a WAV, MP3 or Ogg export.')}</p>}
    <audio ref={audio} src={file.url} preload="metadata" onLoadedMetadata={event => { if (Number.isFinite(event.currentTarget.duration)) setDuration(event.currentTarget.duration) }} onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); if (audio.current) setTime(audio.current.currentTime) }} onEnded={() => { setPlaying(false); seek(0) }} onError={() => setFailed(true)} />
  </div>
}

function modelError(error: unknown) {
  const text = message(error)
  if (text === 'draco') return t('This GLB uses Draco mesh compression, which the preview cannot decode. Export it without Draco to preview it here.')
  if (text === 'meshopt') return t('This GLB uses meshopt compression, which the preview cannot decode. Export it without compression to preview it here.')
  if (text === 'ktx2') return t('This GLB uses KTX2 textures, which the preview cannot decode. Export PNG or JPEG textures to preview it here.')
  return t('The model could not be loaded: {error}', { error: text })
}

const number = (value: number) => value.toLocaleString('tr-TR')
const meters = (value: number) => value.toLocaleString('tr-TR', { maximumFractionDigits: value >= 100 ? 0 : 2 })

/** The orbit viewer with budget facts and clips; the Assets screen's detail shows models with it too. */
export function ModelStage({ file, onLearn }: { file: GalleryFile; onLearn: (path: string, clips: number) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<ModelViewer | null>(null)
  const learn = useRef(onLearn)
  useEffect(() => { learn.current = onLearn })
  const tooLarge = file.size > LIMITS.modelView
  const [state, setState] = useState<{ loaded?: LoadedModel; error?: string }>({})
  const [clip, setClip] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [speed, setSpeed] = useState(0)
  useEffect(() => {
    if (tooLarge) return
    let live = true, made: ModelViewer | null = null
    void import('./assetViewer').then(async module => {
      if (!live || !host.current) return
      made = new module.ModelViewer(host.current, seconds => { if (live) setTime(seconds) })
      viewer.current = made
      const loaded = await made.load(file.url, file.ext)
      if (!live) return
      setState({ loaded })
      learn.current(file.path, loaded.clips.length)
      if (loaded.clips.length) { made.select(0); setClip(0); if (reducedMotion()) made.play(false); else setPlaying(true) }
    }).catch(error => { if (live) setState({ error: modelError(error) }) })
    return () => { live = false; made?.dispose(); viewer.current = null }
  }, [file.url, file.ext, file.path, tooLarge])
  const [shooting, setShooting] = useState(false)
  // The current angle as a picture in the chat picker, so an agent sees exactly what the user is looking at.
  const sendView = async () => {
    if (!viewer.current || shooting) return
    setShooting(true)
    try {
      const blob = await viewer.current.snapshot()
      const saved = await uploadImage(new File([blob], `${file.name.replace(/\.[^.]+$/, '')} gorunus.png`, { type: 'image/png' }))
      sendToChat([saved.path])
    } catch (error) { reportError(error) } finally { setShooting(false) }
  }
  const start = (index: number) => { viewer.current?.select(index); setClip(index); setPlaying(true) }
  const toggle = () => { if (clip < 0) { start(0); return } viewer.current?.play(!playing); setPlaying(!playing) }
  const loaded = state.loaded
  const stats = loaded?.stats
  const current = loaded && clip >= 0 ? loaded.clips[clip] : undefined
  const unit = file.ext === 'glb' || file.ext === 'gltf' ? ' m' : ''
  return <div className="gallery-model">
    <div className="gallery-model-view">
      <div ref={host} className="gallery-model-host" onDoubleClick={() => viewer.current?.fit()} />
      {!loaded && !state.error && !tooLarge && <p className="gallery-model-status" role="status">{t('Loading model…')}</p>}
      {(state.error || tooLarge) && <p className="gallery-model-status bad" role="alert">{tooLarge ? t('This model is larger than the {size} preview limit. Open it in Blender or Unity.', { size: bytes(LIMITS.modelView) }) : state.error}</p>}
      {loaded && <p className="gallery-model-hint">{t('Drag to orbit · right-drag to pan · scroll to zoom · double-click to fit')}</p>}
      {loaded && <button type="button" className="gallery-model-shot" onClick={() => void sendView()} disabled={shooting} title={t('Send this view to a chat as a picture')}><Icon name="camera" size={14} />{shooting ? t('Saving…') : t('Send this view')}</button>}
      {loaded && loaded.clips.length > 0 && <div className="gallery-anim" role="group" aria-label={t('Animations')}>
        <button type="button" className="gallery-play" onClick={toggle} aria-label={playing ? t('Pause') : t('Play')} title={playing ? t('Pause') : t('Play')}>{playing ? <PauseGlyph size={12} /> : <PlayGlyph size={12} />}</button>
        <div className="gallery-anim-clips">{loaded.clips.map((item, index) => <button key={index} type="button" className="gallery-chip" aria-pressed={index === clip} onClick={() => start(index)} title={`${item.name} · ${item.duration.toFixed(2)} s`}>{item.name}<small>{item.duration.toFixed(1)} s</small></button>)}</div>
        {current && <input className="gallery-anim-seek" type="range" min={0} max={current.duration || 0} step={0.01} value={Math.min(time, current.duration)} onChange={event => { const value = Number(event.target.value); viewer.current?.seek(value); setTime(value) }} aria-label={t('Animation time')} />}
        <span className="gallery-clock">{time.toFixed(2)} s</span>
        <button type="button" className="gallery-chip" onClick={() => { const next = (speed + 1) % SPEEDS.length; viewer.current?.setSpeed(SPEEDS[next]); setSpeed(next) }} title={t('Speed')}>{SPEEDS[speed]}×</button>
      </div>}
    </div>
    <aside className="gallery-model-facts" aria-label={t('Model facts')}>
      <h3>{t('Budget facts')}</h3>
      {!stats ? <p className="gallery-muted">{state.error ? '—' : t('Measured once the model loads.')}</p> : <dl>
        <dt>{t('Triangles')}</dt><dd>{number(stats.triangles)}</dd>
        <dt>{t('Vertices')}</dt><dd>{number(stats.vertices)}</dd>
        <dt>{t('Meshes')}</dt><dd>{number(stats.meshes)}</dd>
        <dt>{t('Materials')}</dt><dd title={stats.materials.join(', ')}>{stats.materials.length}</dd>
        <dt>{t('Textures')}</dt><dd>{stats.textures}{stats.largestTexture ? ` · ${t('largest {size} px', { size: stats.largestTexture })}` : ''}</dd>
        <dt>{t('Bones')}</dt><dd>{stats.bones ? `${number(stats.bones)}${stats.skinned ? ` · ${t('skinned')}` : ''}` : t('none')}</dd>
        <dt>{t('Animations')}</dt><dd>{loaded!.clips.length || t('none')}</dd>
        <dt>{t('Size (W × H × D)')}</dt><dd>{stats.size.map(meters).join(' × ')}{unit}</dd>
      </dl>}
      {stats && stats.materials.length > 0 && <><h4>{t('Materials')}</h4><ul className="gallery-material-list">{stats.materials.slice(0, 24).map((name, index) => <li key={index}>{name}</li>)}{stats.materials.length > 24 && <li>…</li>}</ul></>}
      {stats && stats.missing.length > 0 && <p className="gallery-note bad">{t('Textures not found beside the model: {names}', { names: stats.missing.slice(0, 6).join(', ') })}</p>}
      {file.ext === 'fbx' && <p className="gallery-muted">{t('FBX is shown with three.js; materials may look different from Unity.')}</p>}
    </aside>
  </div>
}
