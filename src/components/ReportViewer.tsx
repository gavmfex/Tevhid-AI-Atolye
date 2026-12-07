import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { api, desktopState, isDesktop } from '../desktop/client'
import type { Preview } from '../desktop/types'
import MarkdownDocument, { MarkdownView } from './MarkdownDocument'
import ImagePreview, { ZoomImage } from './ImagePreview'
import type { PreviewImage } from './ImagePreview'
import { downloadImage } from '../lib/download'
import { t } from '../i18n'

/**
 * Report pages may save a small JSON file next to themselves:
 *   parent.postMessage({ type: 'mak:save-data', id, name: 'choices.json', data }, '*')
 * The app writes it into the card's folder and answers with
 *   { type: 'mak:save-data:done', id, name, ok, error? }.
 *
 * A page may also open a close-up of itself over the whole window, since its own frame is too small:
 *   parent.postMessage({ type: 'mak:inspect', id, params: { key: 'value' }, color: '#F5B400' }, '*')
 * The app answers { type: 'mak:inspect:opened', id } and shows the same page with those query
 * parameters in a window-sized frame; that frame sends 'mak:inspect:close' to close and
 * { type: 'mak:inspect:color', color } to tint the window's edge.
 */
interface Inspect { src: string; color: string }
const HEX = /^#[0-9a-f]{3,8}$/i
const PARAM = /^[\w-]{1,32}$/

/** The page itself with the parameters it asked for (only plain names and short text values). */
function inspectUrl(url: string, params: unknown) {
  const target = new URL(url, location.href)
  if (params && typeof params === 'object') for (const [key, value] of Object.entries(params)) if (PARAM.test(key) && typeof value === 'string' && value.length <= 4000) target.searchParams.set(key, value)
  return target.href
}

function InspectOverlay({ inspect, onColor, onClose }: { inspect: Inspect; onColor: (color: string) => void; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [loaded, setLoaded] = useState(false)
  const closeRef = useRef(onClose), colorRef = useRef(onColor)
  useEffect(() => { closeRef.current = onClose; colorRef.current = onColor })
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return
      if (event.data?.type === 'mak:inspect:close') closeRef.current()
      if (event.data?.type === 'mak:inspect:color' && HEX.test(event.data.color)) colorRef.current(event.data.color)
    }
    // Escape while focus is still in the app; inside the frame the page closes itself.
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); closeRef.current() } }
    window.addEventListener('message', onMessage)
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('message', onMessage); window.removeEventListener('keydown', onKey, true) }
  }, [])
  return createPortal(<div className="report-inspect-scrim" role="dialog" aria-modal="true" aria-label={t('Close-up')} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="report-inspect" style={{ '--c': inspect.color } as CSSProperties}>
      {!loaded && <div className="report-loading" role="status">{t('Opening report…')}</div>}
      <iframe ref={frame} src={inspect.src} title={t('Close-up')} className={loaded ? 'loaded' : ''} sandbox={isDesktop ? 'allow-scripts allow-same-origin allow-forms allow-popups allow-downloads' : undefined}
        onLoad={() => { setLoaded(true); frame.current?.contentWindow?.focus() }} />
    </div>
  </div>, document.body)
}

/**
 * With `pictures` (an asset page) the frame is named atolye-pictures: report-chrome.mjs then fits every picture
 * of the page into the frame and, on a click, sends
 *   { type: 'mak:pictures', items: [{ images: [{ url, title }] (one, or two side by side) }], index }
 * which opens Atölye's viewer over the whole window, a pair side by side.
 */
const MAX_PICTURES = 500
function readPictures(data: unknown, origin: string): { images: PreviewImage[]; start: number } | null {
  const message = data as { items?: unknown; index?: unknown }
  if (!Array.isArray(message.items)) return null
  const local = (value: unknown) => { if (typeof value !== 'string' || value.length > 4096) return null; try { const url = new URL(value); return url.origin === origin ? url.href : null } catch { return null } }
  const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : t('Image')
  const repo = desktopState().repo, base = desktopState().contentBase
  // The file on disk, for Show in Explorer and Copy path: the address under the content base is the repo path.
  const path = (url: string) => {
    if (!repo || !base || !url.startsWith(`${base}/`)) return undefined
    try { return `${repo.replace(/[\\/]+$/, '')}\\${decodeURIComponent(new URL(url).pathname.slice(new URL(base).pathname.length + 1)).replace(/\//g, '\\')}` } catch { return undefined }
  }
  const images: PreviewImage[] = []
  for (const item of message.items.slice(0, MAX_PICTURES) as { images?: { url?: unknown; title?: unknown }[] }[]) {
    const [first, second] = (Array.isArray(item?.images) ? item.images : []).map(image => { const url = local(image?.url); return url ? { url, title: text(image.title), path: path(url) } : null })
    if (first) images.push(second ? { ...first, pair: second } : first)
  }
  if (!images.length) return null
  const index = typeof message.index === 'number' && Number.isInteger(message.index) ? message.index : 0
  return { images, start: Math.min(Math.max(0, index), images.length - 1) }
}

/** `saveTo` is where the page's own data files go when it is not a card (an asset page: /projects/<id>/asset-pages/<page>/data). */
export default function ReportViewer({ url, title, relativePath, cardId, saveTo, pictures }: { url: string; title: string; relativePath: string; cardId?: string; saveTo?: string; pictures?: boolean }) {
  const markdown = /\.md$/i.test(relativePath)
  const image = /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(relativePath)
  const [file, setFile] = useState<Preview | null>(null)
  const [error, setError] = useState('')
  const [available, setAvailable] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const paint = useRef(0)
  const frame = useRef<HTMLIFrameElement>(null)
  const [inspect, setInspect] = useState<Inspect | null>(null)
  const [gallery, setGallery] = useState<{ images: PreviewImage[]; start: number } | null>(null)
  useEffect(() => {
    if (!pictures) return
    const onMessage = (event: MessageEvent) => {
      if (!frame.current?.contentWindow || event.source !== frame.current.contentWindow || event.data?.type !== 'mak:pictures') return
      const origin = (() => { try { return new URL(url, location.href).origin } catch { return '' } })()
      if (!origin || event.origin !== origin) return
      const found = readPictures(event.data, origin)
      if (found) setGallery(found)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [pictures, url])
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const source = frame.current?.contentWindow
      const message = event.data
      if (!source || event.source !== source || message?.type !== 'mak:inspect') return
      setInspect({ src: inspectUrl(url, message.params), color: HEX.test(message.color) ? message.color : '#FF8A3D' })
      source.postMessage({ type: 'mak:inspect:opened', id: message.id }, event.origin && event.origin !== 'null' ? event.origin : '*')
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [url])
  useEffect(() => { if (!inspect) frame.current?.contentWindow?.focus() }, [inspect])
  useEffect(() => {
    const target = saveTo || (cardId ? `/workspace/cards/${encodeURIComponent(cardId)}/data` : '')
    if (!isDesktop || !target) return
    const onMessage = (event: MessageEvent) => {
      const source = frame.current?.contentWindow
      const message = event.data
      if (!source || event.source !== source || !message || message.type !== 'mak:save-data' || typeof message.name !== 'string') return
      const reply = (ok: boolean, error?: string) => source.postMessage({ type: 'mak:save-data:done', id: message.id, name: message.name, ok, error }, event.origin && event.origin !== 'null' ? event.origin : '*')
      api(target, { name: message.name, data: message.data }, 'PUT').then(() => reply(true), error => reply(false, String(error?.message || error)))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [cardId, saveTo])
  // A page may ask to open another Workshop screen (an asset page's "Open in Plan Ağı"): only an
  // in-app #/ route from this frame, never an outside address.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = event.data
      if (!frame.current?.contentWindow || event.source !== frame.current.contentWindow || message?.type !== 'mak:open' || typeof message.hash !== 'string' || !/^#\/[\w%./?=&-]*$/.test(message.hash)) return
      window.location.hash = message.hash
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])
  const reveal = () => {
    cancelAnimationFrame(paint.current)
    paint.current = requestAnimationFrame(() => { paint.current = requestAnimationFrame(() => setLoaded(true)) })
  }
  useEffect(() => {
    const controller = new AbortController()
    if (markdown && isDesktop) {
      api<Preview>(`/preview?path=${encodeURIComponent(`${desktopState().repo}/${relativePath}`)}`).then(value => { if (!controller.signal.aborted) setFile(value) }).catch(error => { if (!controller.signal.aborted) setError(String(error.message || error)) })
    } else {
      fetch(url, { method: markdown ? 'GET' : 'HEAD', signal: controller.signal }).then(async response => {
        if (!response.ok) throw new Error(t('Page unavailable ({status}).', { status: response.status }))
        if (controller.signal.aborted) return
        setAvailable(true)
        if (markdown) setFile({ name: title, path: relativePath, kind: 'text', size: 0, text: await response.text(), url })
      }).catch(error => { if (!controller.signal.aborted) setError(String(error.message || error)) })
    }
    return () => { controller.abort(); cancelAnimationFrame(paint.current) }
  }, [url, title, relativePath, markdown])
  if (error) return <div className="report-error"><strong>{title}</strong><p>{error}</p><a href={url} target="_blank" rel="noreferrer">{t('Open source file')}</a></div>
  if (markdown) return file ? isDesktop ? <MarkdownDocument file={file} /> : <div className="markdown-reader"><MarkdownView text={file.text || ''} baseUrl={url} /></div> : <div className="report-loading">{t('Opening document…')}</div>
  if (image) return <div className="report-image"><nav><span>{title}</span><a href={url} target="_blank" rel="noreferrer">{t('Open original')}</a><a href={url} onClick={event => { event.preventDefault(); void downloadImage(url).catch(error => setError(error.message)) }}>{t('Download')}</a></nav><ZoomImage src={url} alt={title} /></div>
  const ready = available && loaded
  return <div className="report-document" aria-busy={!ready}>
    <iframe ref={frame} src={url} title={title} name={pictures ? 'atolye-pictures' : undefined} className={`report-frame${ready ? ' loaded' : ''}`} sandbox={isDesktop ? 'allow-scripts allow-same-origin allow-forms allow-popups allow-downloads' : undefined} onLoad={reveal} onError={() => setError(t('This page could not be loaded.'))} />
    {!ready && <div className="report-loading" role="status">{t('Opening report…')}</div>}
    {gallery && <ImagePreview key={`${gallery.images[gallery.start].url}-${gallery.start}`} url={gallery.images[gallery.start].url} title={gallery.images[gallery.start].title} images={gallery.images} start={gallery.start} onClose={() => { setGallery(null); frame.current?.contentWindow?.focus() }} />}
    {inspect && <InspectOverlay key={inspect.src} inspect={inspect} onColor={color => setInspect(value => value && { ...value, color })} onClose={() => setInspect(null)} />}
  </div>
}
