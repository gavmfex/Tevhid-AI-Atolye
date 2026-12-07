import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import '../../workspace/_shared/report.css'
import './image-preview.css'
import { downloadImage } from '../lib/download'
import { t } from '../i18n'
import { api } from '../desktop/client'
import { dragFiles, openFileMenu } from '../desktop/sendToChat'
import { copyText } from '../desktop/chatPaths'
import { Icon } from '../desktop/Icons'

/** `pair` is a second picture shown beside this one (an asset page's before / after), zoomed with it. */
export type PreviewImage = { url: string; title: string; path?: string; pair?: PreviewImage }
type StageControls = { zoom: (factor: number) => void; fit: () => void; actual: () => void }
const clampZoom = (value: number) => Math.min(16, Math.max(0.05, value))
const noop = () => {}
const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason)

/** A picture opened inside an element carrying this attribute steps through every picture in that element (a
 * chat's messages, a document), in page order; pictures added later (a new message) join the row on their own. */
export const IMAGE_GROUP = 'data-image-group'
/** Marks an opener so the preview of its group finds it. */
export const previewData = (image: PreviewImage | null) => image ? { 'data-preview-url': image.url, 'data-preview-title': image.title, 'data-preview-path': image.path || undefined } : {}

function readGroup(group: Element): PreviewImage[] {
  const seen = new Set<string>(), list: PreviewImage[] = []
  for (const node of group.querySelectorAll<HTMLElement>('[data-preview-url]')) {
    const url = node.dataset.previewUrl
    if (!url || seen.has(url)) continue
    seen.add(url); list.push({ url, title: node.dataset.previewTitle || t('Image'), path: node.dataset.previewPath || undefined })
  }
  return list
}
const sameList = (a: PreviewImage[] | null, b: PreviewImage[]) => !!a && a.length === b.length && a.every((item, at) => item.url === b[at].url && item.title === b[at].title && item.path === b[at].path && item.pair?.url === b[at].pair?.url)

/** The pictures of the opener's group, kept current while the preview is open. */
function useGroup(from: HTMLElement | null | undefined) {
  const [group] = useState(() => from?.closest(`[${IMAGE_GROUP}]`) || null)
  const [list, setList] = useState<PreviewImage[] | null>(() => group ? readGroup(group) : null)
  useEffect(() => {
    if (!group) return
    let frame = 0
    const refresh = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { const next = readGroup(group); setList(value => sameList(value, next) ? value : next) }) }
    const observer = new MutationObserver(refresh)
    observer.observe(group, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-preview-url', 'data-preview-title', 'data-preview-path'] })
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [group])
  return list
}

/** PNG on the clipboard; the promise keeps the click's permission while the picture loads. */
async function copyImage(url: string) {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error(t('Could not copy'))
  const png = (async () => {
    const response = await fetch(url)
    if (!response.ok) throw new Error(t('Could not copy'))
    const blob = await response.blob()
    if (blob.type === 'image/png') return blob
    const source = URL.createObjectURL(blob)
    try {
      const picture = new Image(); picture.src = source; await picture.decode()
      const canvas = Object.assign(document.createElement('canvas'), { width: picture.naturalWidth || 300, height: picture.naturalHeight || 300 })
      canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
      return await new Promise<Blob>((done, fail) => canvas.toBlob(result => result ? done(result) : fail(new Error(t('Could not copy'))), 'image/png'))
    } finally { URL.revokeObjectURL(source) }
  })()
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

/** A picture up close. The wheel (or a pinch) zooms where the pointer is, dragging moves it, a double click
 * looks closer and again fits it back. With several pictures the arrows, a sideways swipe (touchpad, tilt wheel,
 * drag or touch) and the strip below step through them. Keys: ← → step, Home End first and last, + − zoom,
 * 0 fits, 1 shows actual size, Esc closes. `images` gives the row; without it the opener's group (`from`) does. */
export default function ImagePreview({ url, title, path, images, start = 0, from, onClose, onEdit, onEditImage, actions }: { url: string; title: string; path?: string; images?: PreviewImage[]; start?: number; from?: HTMLElement | null; onClose: () => void; onEdit?: () => void; onEditImage?: (image: PreviewImage) => void; actions?: (image: PreviewImage) => ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const live = useGroup(images?.length ? null : from)
  const list = images?.length ? images : live?.length ? live : [{ url, title, path }]
  const [current, setCurrent] = useState<PreviewImage>(() => images?.length ? images[Math.min(Math.max(0, start), images.length - 1)] : { url, title, path })
  const found = list.findIndex(item => item.url === current.url)
  const shot = found >= 0 ? list[found] : current
  const [zoom, setZoom] = useState(1)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState('')
  const first = useRef<StageControls | null>(null), second = useRef<StageControls | null>(null)
  // The toolbar and keys act on both pictures of a pair.
  const controls = useRef<StageControls>({
    zoom: factor => { first.current?.zoom(factor); second.current?.zoom(factor) },
    fit: () => { first.current?.fit(); second.current?.fit() },
    actual: () => { first.current?.actual(); second.current?.actual() },
  })
  // The dialog itself takes the focus, so the keys work at once and no button starts out ringed.
  useEffect(() => { const element = dialog.current; element?.showModal(); element?.focus(); return () => element?.close() }, [])
  const show = (item: PreviewImage) => { if (item.url === shot.url) return; setCurrent(item); setSize(null); setError(''); setNote(''); setSaved('') }
  const several = list.length > 1
  const go = (step: number) => { if (!several) return; const at = found < 0 ? (step > 0 ? 0 : list.length - 1) : found + step; if (at >= 0 && at < list.length) show(list[at]) }
  const goRef = useRef(go); useEffect(() => { goRef.current = go })
  // One sideways touchpad gesture (or tilt of the wheel) is one step, however long its momentum runs on.
  const gesture = useRef({ sum: 0, locked: false, timer: 0 })
  useEffect(() => () => clearTimeout(gesture.current.timer), [])
  const wheelStep = useCallback((dx: number) => {
    const state = gesture.current
    clearTimeout(state.timer); state.timer = window.setTimeout(() => { state.sum = 0; state.locked = false }, 240)
    if (state.locked) return
    state.sum += dx
    if (Math.abs(state.sum) > 60) { state.locked = true; goRef.current(state.sum > 0 ? 1 : -1); state.sum = 0 }
  }, [])
  const swipe = useCallback((step: number) => goRef.current(step), [])
  // The thumbnail of the shown picture stays in view in a long strip.
  // (scrolled by hand: scrollIntoView would also move the page behind the dialog).
  useEffect(() => {
    const row = strip.current, item = row?.querySelector<HTMLElement>('[aria-current="true"]')
    if (row && item) row.scrollTo({ left: item.offsetLeft - (row.clientWidth - item.offsetWidth) / 2 })
  }, [found, list.length])
  const failed = (reason: unknown) => setError(message(reason))
  const reveal = (file: string) => api('/reveal', { path: file }).catch(failed)
  const download = async () => {
    setSaving(true); setError(''); setNote(''); setSaved('')
    try { const result = await downloadImage(shot.url); setSaved(result?.path || ''); if (!result?.path) setNote(t('Download started')) }
    catch (reason) { failed(reason) }
    finally { setSaving(false) }
  }
  const copy = () => { setError(''); setSaved(''); copyImage(shot.url).then(() => setNote(t('Image copied to the clipboard')), failed) }
  const copyPath = (file: string) => { setError(''); setSaved(''); copyText(file).then(() => setNote(t('Path copied')), failed) }
  const onKey = (event: KeyboardEvent) => {
    event.stopPropagation()
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const act = ({ ArrowLeft: () => go(-1), ArrowRight: () => go(1), Home: () => show(list[0]), End: () => show(list[list.length - 1]), '+': () => controls.current?.zoom(1.25), '=': () => controls.current?.zoom(1.25), '-': () => controls.current?.zoom(1 / 1.25), '0': () => controls.current?.fit(), '1': () => controls.current?.actual() } as Record<string, () => void>)[event.key]
    if (act) { event.preventDefault(); act() }
  }
  const status = error || (saved ? t('Saved to {path}', { path: saved }) : note) || [shot.path, size && `${size.width} × ${size.height} px`].filter(Boolean).join(' · ') || t('Scroll to zoom · drag to move · double-click to look closer')
  const button = (label: string, icon: string, action: () => void, keys?: string, disabled?: boolean) => <button type="button" className="iv-icon" onClick={action} aria-label={label} title={keys ? `${label} (${keys})` : label} disabled={disabled}><Icon name={icon} size={16} /></button>
  // In document.body so the styles of the card or board around a thumbnail never reach the preview.
  return createPortal(<dialog ref={dialog} tabIndex={-1} className="mak-lightbox image-viewer" aria-label={t('Image preview')} onClose={onClose} onKeyDown={onKey}>
    <div className="mak-lightbox-toolbar">
      <span className="mak-lightbox-caption" title={shot.path || shot.title}>{several && <small className="iv-count">{found >= 0 ? found + 1 : '–'} / {list.length}</small>}<span className="iv-name">{shot.pair ? `${shot.title}  |  ${shot.pair.title}` : shot.title}</span></span>
      <span className="mak-lightbox-zoom" role="group" aria-label={t('Zoom')}>
        <button type="button" onClick={() => controls.current?.zoom(1 / 1.25)} aria-label={t('Zoom out')} title={`${t('Zoom out')} (−)`}>−</button>
        <output aria-live="polite">{Math.round(zoom * 100)}%</output>
        <button type="button" onClick={() => controls.current?.zoom(1.25)} aria-label={t('Zoom in')} title={`${t('Zoom in')} (+)`}>+</button>
        <button type="button" onClick={() => controls.current?.fit()} title={`${t('Fit to window')} (0)`}>{t('Fit')}</button>
        <button type="button" onClick={() => controls.current?.actual()} title={`${t('Actual size')} (1)`}>1:1</button>
      </span>
      <span className="iv-actions">
        {onEditImage ? <button type="button" onClick={() => onEditImage(shot)}>{t('Edit and mark up')}</button> : onEdit && shot.url === url && <button type="button" onClick={onEdit}>{t('Edit and mark up')}</button>}
        {actions?.(shot)}
        {shot.path && button(t('Show in Explorer'), 'folder', () => void reveal(shot.path!))}
        {button(t('Copy image'), 'image', copy)}
        {shot.path && button(t('Copy path'), 'files', () => copyPath(shot.path!))}
        <a className="iv-icon" href={shot.url} target="_blank" rel="noreferrer" aria-label={t('Open original')} title={t('Open original')}><Icon name="external" size={16} /></a>
        {button(saving ? t('Saving…') : t('Download'), 'download', () => void download(), undefined, saving)}
        {button(t('Close'), 'close', () => dialog.current?.close(), 'Esc')}
      </span>
    </div>
    <div className="mak-lightbox-body" onContextMenu={shot.path ? event => openFileMenu(event, [shot.path!]) : undefined}>
      {shot.pair
        ? <div className="iv-pair">{[shot, shot.pair].map((item, at) => <div key={`${item.url}-${at}`} className="iv-half">
          <ZoomStage key={item.url} url={item.url} alt={item.title} side={at ? 'right' : 'left'} controlsRef={at ? second : first} onZoom={at ? noop : setZoom} onSize={at ? noop : setSize} onError={() => setError(t('This image could not be loaded.'))} onBackdrop={() => dialog.current?.close()} onSwipe={several ? swipe : undefined} onWheelStep={several ? wheelStep : undefined} />
          <span className="iv-half-name" title={item.path || item.title}>{item.title}</span>
        </div>)}</div>
        : <ZoomStage key={shot.url} url={shot.url} alt={shot.title} controlsRef={first} onZoom={setZoom} onSize={setSize} onError={() => setError(t('This image could not be loaded.'))} onBackdrop={() => dialog.current?.close()} onSwipe={several ? swipe : undefined} onWheelStep={several ? wheelStep : undefined} />}
      {several && <>
        <button type="button" className="mak-lightbox-step prev" onClick={() => go(-1)} disabled={found === 0} aria-label={t('Previous')} title={`${t('Previous')} (←)`}><Icon name="back" size={20} /></button>
        <button type="button" className="mak-lightbox-step next" onClick={() => go(1)} disabled={found === list.length - 1} aria-label={t('Next')} title={`${t('Next')} (→)`}><Icon name="arrow" size={20} /></button>
      </>}
    </div>
    {several && <div ref={strip} className="mak-lightbox-strip" role="group" aria-label={t('Image strip')}>{list.map((item, at) => <button type="button" key={`${item.url}-${at}`} className={at === found ? 'on' : ''} aria-current={at === found} aria-label={`${at + 1}. ${item.title}`} onClick={() => show(item)} title={item.pair ? `${item.title} · ${item.pair.title}` : item.title} data-pair={item.pair ? true : undefined}><img src={item.url} alt="" loading="lazy" draggable={false} />{item.pair && <img src={item.pair.url} alt="" loading="lazy" draggable={false} />}</button>)}</div>}
    <p className="mak-lightbox-note" role="status">{status}{saved && <> <button type="button" onClick={() => void reveal(saved)}>{t('Show downloaded file')}</button></>}</p>
  </dialog>, document.body)
}

type Drag = { x: number; y: number; from: { x: number; y: number }; moved: boolean; empty: boolean; swipe: boolean }

/** The picture fitted to the stage first; zooming keeps the point under the pointer still. At fit size a sideways
 * drag steps to the neighbour (onSwipe); zoomed in, dragging moves the picture. */
/** `side` keeps a pair's halves close together: the left picture leans to its right edge, the right one to its left. */
function ZoomStage({ url, alt, side, controlsRef, onZoom, onSize, onError, onBackdrop, onSwipe, onWheelStep }: { url: string; alt: string; side?: 'left' | 'right'; controlsRef: MutableRefObject<StageControls | null>; onZoom: (zoom: number) => void; onSize: (size: { width: number; height: number }) => void; onError: () => void; onBackdrop: () => void; onSwipe?: (step: number) => void; onWheelStep?: (dx: number) => void }) {
  const stage = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0, ready: false })
  const [sliding, setSliding] = useState(false)
  const latest = useRef(view); useEffect(() => { latest.current = view })
  const manual = useRef(false)
  const drag = useRef<Drag | null>(null)
  const area = () => ({ width: stage.current?.clientWidth || 0, height: stage.current?.clientHeight || 0 })
  const size = () => ({ width: image.current?.naturalWidth || 300, height: image.current?.naturalHeight || 300 })
  const fitZoom = useCallback(() => { const { width, height } = size(), box = area(); return clampZoom(Math.min(4, (box.width - 48) / width, (box.height - 48) / height)) }, [])
  const centred = useCallback((zoom: number) => {
    const { width, height } = size(), box = area(), spare = box.width - width * zoom
    return { zoom, x: side === 'left' ? Math.max(spare / 2, spare - 12) : side === 'right' ? Math.min(spare / 2, 12) : spare / 2, y: (box.height - height * zoom) / 2, ready: true }
  }, [side])
  const fit = useCallback(() => { manual.current = false; setView(centred(fitZoom())) }, [centred, fitZoom])
  const actual = useCallback(() => { manual.current = true; setView(centred(1)) }, [centred])
  const zoomedIn = useCallback(() => latest.current.zoom > fitZoom() * 1.01, [fitZoom])
  const zoomAt = useCallback((x: number, y: number, by: (zoom: number) => number) => {
    manual.current = true
    setView(value => { const zoom = clampZoom(by(value.zoom)); return { zoom, x: x - (x - value.x) * (zoom / value.zoom), y: y - (y - value.y) * (zoom / value.zoom), ready: true } })
  }, [])
  useEffect(() => { onZoom(view.zoom) }, [view.zoom, onZoom])
  useEffect(() => {
    controlsRef.current = { zoom: factor => { const box = area(); zoomAt(box.width / 2, box.height / 2, zoom => zoom * factor) }, fit, actual }
    return () => { controlsRef.current = null }
  }, [controlsRef, zoomAt, fit, actual])
  const wheelStep = useRef(onWheelStep); useEffect(() => { wheelStep.current = onWheelStep })
  useEffect(() => {
    const element = stage.current
    if (!element) return
    const observer = new ResizeObserver(() => { if (!manual.current) fit() })
    observer.observe(element)
    const wheel = (event: WheelEvent) => {
      event.preventDefault(); event.stopPropagation()
      const dx = event.deltaX || (event.shiftKey ? event.deltaY : 0)
      // Sideways (a touchpad swipe, a tilted wheel, Shift + wheel): moves a zoomed picture, else steps.
      if (!event.ctrlKey && Math.abs(dx) > Math.abs(event.shiftKey ? 0 : event.deltaY)) {
        if (zoomedIn()) { manual.current = true; setView(value => ({ ...value, x: value.x - dx })) }
        else wheelStep.current?.(dx)
        return
      }
      // A trackpad pinch arrives as a wheel with Ctrl held and small steps, so it gets a stronger factor.
      const rect = element.getBoundingClientRect()
      zoomAt(event.clientX - rect.left, event.clientY - rect.top, zoom => zoom * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => { observer.disconnect(); element.removeEventListener('wheel', wheel) }
  }, [fit, zoomAt, zoomedIn])
  // The picture lets the pointer through (it never starts a native drag), so a click on the empty stage around it is found by place.
  const outside = (x: number, y: number) => { const box = image.current?.getBoundingClientRect(); return !box || x < box.left || x > box.right || y < box.top || y > box.bottom }
  const release = (clientX: number) => {
    const start = drag.current; drag.current = null; setSliding(false)
    if (!start) return
    if (start.swipe) {
      const moved = clientX - start.x
      if (onSwipe && Math.abs(moved) > Math.max(60, area().width * 0.1)) onSwipe(moved < 0 ? 1 : -1)
      else fit()
    } else if (!start.moved && start.empty) onBackdrop()
  }
  return <div ref={stage} className="mak-lightbox-stage" data-sliding={sliding || undefined}
    onPointerDown={event => { if (event.button !== 0) return; drag.current = { x: event.clientX, y: event.clientY, from: { x: view.x, y: view.y }, moved: false, empty: outside(event.clientX, event.clientY), swipe: false }; event.currentTarget.setPointerCapture(event.pointerId) }}
    onPointerMove={event => {
      const start = drag.current
      if (!start) return
      const dx = event.clientX - start.x, dy = event.clientY - start.y
      if (!start.moved) {
        if (Math.hypot(dx, dy) < 4) return
        start.moved = true
        // At fit size a mostly sideways drag slides towards the neighbour instead of moving the picture.
        start.swipe = !!onSwipe && !zoomedIn() && Math.abs(dx) > Math.abs(dy)
        setSliding(start.swipe)
      }
      if (start.swipe) { setView(value => ({ ...value, x: start.from.x + dx })); return }
      manual.current = true
      setView(value => ({ ...value, x: start.from.x + dx, y: start.from.y + dy }))
    }}
    onPointerUp={event => release(event.clientX)}
    onPointerCancel={() => { const start = drag.current; drag.current = null; setSliding(false); if (start?.swipe) fit() }}
    onDoubleClick={event => { const rect = event.currentTarget.getBoundingClientRect(), base = fitZoom(); if (view.zoom < Math.max(1, base * 2.5) * 0.9) zoomAt(event.clientX - rect.left, event.clientY - rect.top, () => Math.max(1, base * 2.5)); else fit() }}>
    <img ref={image} src={url} alt={alt} draggable={false} onLoad={event => { onSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }); if (!manual.current) fit() }} onError={onError}
      style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`, visibility: view.ready ? 'visible' : 'hidden', imageRendering: view.zoom >= 4 ? 'pixelated' : undefined }} />
  </div>
}

/** A thumbnail that opens the preview; `images` lets the preview step through its neighbours, otherwise the
 * pictures of its group (IMAGE_GROUP) do. */
export function ZoomImage({ src, alt = '', path, images, index = 0 }: { src?: string; alt?: string; path?: string; images?: PreviewImage[]; index?: number }) {
  const [open, setOpen] = useState(false)
  const [opener, setOpener] = useState<HTMLElement | null>(null)
  if (!src) return <span>{alt}</span>
  const title = alt || t('Image')
  return <><a href={src} target="_blank" rel="noreferrer" title={t('Open image')} {...(images?.length ? {} : previewData({ url: src, title, path }))} onContextMenu={path ? event => openFileMenu(event, [path]) : undefined} onDragStart={path ? event => dragFiles(event, [path]) : undefined} onClick={event => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) { event.preventDefault(); setOpener(event.currentTarget); setOpen(true) } }}><img src={src} alt={alt} loading="lazy" /></a>{open && <ImagePreview url={src} title={title} path={path} images={images} start={index} from={opener} onClose={() => setOpen(false)} />}</>
}
