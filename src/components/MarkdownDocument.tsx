import { useEffect, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api, isDesktop, reportError } from '../desktop/client'
import type { Preview } from '../desktop/types'
import './documents.css'
import { ZoomImage } from './ImagePreview'
import { t } from '../i18n'
import { chatUrlTransform } from '../desktop/chatPaths'
import { localFilePath, webHref } from '../desktop/linkTargets'
import { workshopRoute } from '../desktop/workshopLinks'
import { openDocumentLink } from '../desktop/documentLinks'
import { remarkLinkAnchors, scrollLinkAnchor } from '../desktop/remarkLinkAnchors'

const drafts = new Map<string, string>()
function MarkdownImage({ src, alt, base }: { src?: string; alt?: string; base?: string }) {
  const local = src && isDesktop ? localFilePath(src) : null
  const [image, setImage] = useState<{ source: string; url?: string; path?: string; error?: string } | null>(null)
  useEffect(() => {
    let active = true
    if (src && local !== null) api<{ path: string }>('/files/resolve-link', { href: src, base })
      .then(place => api<Preview>(`/preview?path=${encodeURIComponent(place.path)}`))
      .then(file => { if (active) setImage({ source: src, path: file.path, ...(file.kind === 'image' ? { url: file.url } : { error: t('This image could not be loaded.') }) }) })
      .catch(reason => { if (active) setImage({ source: src, error: String(reason.message || reason) }) })
    return () => { active = false }
  }, [src, base, local])
  if (local !== null) return image && image.source === src && image.url ? <ZoomImage src={image.url} path={image.path} alt={alt} /> : <span role="status">{image && image.source === src && image.error ? image.error : t('Loading…')}</span>
  return <ZoomImage src={src ? base ? new URL(src, base).href : src : undefined} alt={alt} />
}
function restoreDraft(key: string, fallback: string) {
  if (drafts.has(key)) return drafts.get(key)!
  try { return sessionStorage.getItem(key) ?? fallback } catch { return fallback }
}

export function MarkdownView({ text, baseUrl }: { text: string; baseUrl?: string }) {
  // Browser preview supplies /workspace/...; URL's base must be absolute.
  const base = baseUrl ? new URL(baseUrl, window.location.href).href : undefined
  return <article className="mak-markdown" data-image-group=""><Markdown remarkPlugins={[remarkGfm, remarkLinkAnchors]} urlTransform={chatUrlTransform} components={{
    a: ({ href, children, id }) => {
      if (!href) return <span>{children}</span>
      const route = workshopRoute(href, location.origin)
      if (href.startsWith('#') && !route) return <a id={id} href={href} onClick={event => { event.preventDefault(); scrollLinkAnchor(event.currentTarget, href) }}>{children}</a>
      if (isDesktop && (route || localFilePath(href) !== null || /^(?:mailto|tel):/i.test(href))) return <a id={id} href={href} onClick={event => { event.preventDefault(); void openDocumentLink(href, base).catch(reportError) }}>{children}</a>
      return <a id={id} href={webHref(href) || (base ? new URL(href, base).href : href)} target="_blank" rel="noreferrer">{children}</a>
    },
    img: ({ src, alt }) => <MarkdownImage src={typeof src === 'string' ? src : undefined} alt={alt} base={base} />,
  }}>{text}</Markdown></article>
}

export default function MarkdownDocument({ file }: { file: Preview }) {
  const draftKey = `atolye.md-draft.${file.path}`
  const [saved, setSaved] = useState(file.text || '')
  const [draft, setDraft] = useState(() => restoreDraft(draftKey, file.text || ''))
  const [revision, setRevision] = useState(file.revision)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const dirty = draft !== saved
  useEffect(() => {
    if (dirty) drafts.set(draftKey, draft); else drafts.delete(draftKey)
    try { if (dirty) sessionStorage.setItem(draftKey, draft); else sessionStorage.removeItem(draftKey) } catch { /* In-memory drafts still survive file switching when browser storage is full. */ }
    const warn = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, draft, draftKey])
  const save = async () => {
    if (busy || !dirty) return
    setBusy(true); setStatus(t('Saving…'))
    try {
      const result = await api<Preview>('/files/markdown', { path: file.path, text: draft, revision })
      setSaved(result.text || ''); setDraft(result.text || ''); setRevision(result.revision); setStatus(t('Saved'))
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  return <section className="markdown-document">
    <div className="document-toolbar"><div className="document-modes" aria-label={t('Markdown mode')}><button aria-pressed={!editing} onClick={() => setEditing(false)}>{t('Preview')}</button><button aria-pressed={editing} onClick={() => setEditing(true)}>{t('Edit')}</button></div>
      <span className="document-status" role="status">{status || (dirty ? t('Unsaved draft') : 'Markdown')}</span>
      {dirty && <button disabled={busy} onClick={() => { setDraft(saved); setStatus(t('Draft discarded')) }}>{t('Discard')}</button>}
      <button className="document-save" disabled={!dirty || busy} onClick={() => void save()}>{t('Save')}</button>
    </div>
    {editing ? <textarea className="markdown-editor" aria-label={t('Edit {name}', { name: file.name })} spellCheck={false} value={draft} onChange={event => { setDraft(event.target.value); setStatus('') }} onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void save() } }} /> : <div className="markdown-reader"><MarkdownView text={draft} baseUrl={file.url} /></div>}
  </section>
}
