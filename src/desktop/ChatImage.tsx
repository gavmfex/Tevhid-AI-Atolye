import { useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import ImagePreview, { previewData } from '../components/ImagePreview'
import Annotator from './Annotator'
import { loadRevision } from './revisionDraft'
import { api } from './client'
import { localFilePath, PathContext } from './chatPaths'
import type { Preview } from './types'
import { t } from '../i18n'
import { dragFiles, openFileMenu } from './sendToChat'
import { revisionBlock } from './revisionText'

const noSubscribe = () => () => {}
const noVersion = () => 0

/** Local images use the authenticated preview API, including files outside the Workshop. */
export default function ChatImage({ src = '', alt = '', bare = false }: { src?: string; alt?: string; bare?: boolean }) {
  return <ResolvedImage key={src} src={src} alt={alt} bare={bare} />
}

/** bare: only the picture (a revision card shows its own title and actions). */
function ResolvedImage({ src, alt, bare }: { src: string; alt: string; bare: boolean }) {
  const actions = useContext(PathContext)
  useSyncExternalStore(actions?.subscribe || noSubscribe, actions?.version || noVersion)
  const local = src ? localFilePath(src) : null
  const place = local !== null ? actions?.resolve(local, true) : null
  const [preview, setPreview] = useState<{ source: string; url: string } | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState<string | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [editError, setEditError] = useState('')
  const [opener, setOpener] = useState<HTMLElement | null>(null)
  const name = alt || local?.split(/[\\/]/).pop() || t('Image')
  useEffect(() => {
    let active = true
    if (place && !place.folder) {
      api<Preview>(`/preview?path=${encodeURIComponent(place.path)}`).then(file => {
        if (active) { if (file.kind === 'image' && file.url) setPreview({ source: src, url: file.url }); else setFailed(true) }
      }, () => { if (active) setFailed(true) })
    }
    return () => { active = false }
  }, [src, place, attempt])
  const remote = /^https?:\/\//i.test(src) || src.startsWith('//')
  const url = local !== null ? preview?.source === src ? preview.url : '' : remote ? src : ''
  const error = failed || !src || (local !== null ? place === null || place?.folder : !remote)
  const retry = () => { setFailed(false); setPreview(null); if (local !== null) actions?.retry(local); setAttempt(value => value + 1) }
  const edit = async () => {
    if (!actions || preparing) return
    setOpen(false); setPreparing(true); setEditError('')
    try {
      // Import web images through the service so marking also works without CORS headers.
      const previous = !place?.path ? await loadRevision(actions.chatId, src) : null
      const source = place?.path || previous?.draft?.source || (await api<{ path: string }>('/files/import-image', { url: new URL(url, location.href).href })).path
      setEditing(source)
    } catch (reason) { setEditError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setPreparing(false) }
  }
  // The picture drags to another chat (or out of the Workshop) as its own file; right-click sends it on.
  const file = place && !place.folder ? place.path : ''
  // Marked for the preview: opened here, it steps through every picture of the chat in message order.
  return <span className="chat-image" {...previewData(url && !error ? { url, title: name, path: place?.path } : null)} draggable={!!file || undefined} onDragStart={file ? event => dragFiles(event, [file]) : undefined} onContextMenu={file ? event => openFileMenu(event, [file]) : undefined}>
    {error ? <span className="chat-image-error" role="status">{t('This image could not be loaded.')} <button onClick={retry}>{t('Retry')}</button></span>
      : !url ? <span className="chat-image-loading" role="status">{t('Loading…')}</span>
      : <button className="chat-image-open" onClick={event => { setOpener(event.currentTarget); setOpen(true) }} title={t('Open image')} aria-label={`${t('Open image')}: ${name}`}><img key={`${url}:${attempt}`} src={url} alt={name} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} /></button>}
    {!bare && <span className="chat-image-caption"><span title={local || src}>{name}</span>{actions && url && !error && <button disabled={preparing} onClick={() => void edit()}>{preparing ? t('Preparing…') : t('Edit and mark up')}</button>}{place && <button onClick={() => actions?.open(place)}>{t('Open the file')}</button>}</span>}
    {editError && <span className="chat-image-error" role="alert">{editError}</span>}
    {open && url && createPortal(<ImagePreview url={url} title={name} path={place?.path} from={opener} onClose={() => setOpen(false)} onEdit={actions ? () => void edit() : undefined} />, document.body)}
    {editing && <Annotator source={editing} draftScope={actions?.chatId} draftIdentity={src} label={name} heading={t('Image revision')} markedLabel={t('Add revision to message')} close={() => setEditing(null)} done={() => setEditing(null)} marked={result => {
      actions?.revise({ path: result.path, notes: revisionBlock({ name, marked: result.path, source: local !== null ? result.source : src, notes: result.notes }) })
      setEditing(null)
    }} />}
  </span>
}
