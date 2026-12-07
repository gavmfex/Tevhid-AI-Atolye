import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { api, contentUrl, reportError } from './client'
import { Icon } from './Icons'
import ReportViewer from '../components/ReportViewer'
import { t } from '../i18n'
import './asset-pages.css'

// A project's asset pages (Varlık sayfaları): HTML pages that each show one kind of the game's assets
// (Avatarlar, İsimlikler, Rozetlerim…). The list lives in the project folder's varliklar.json
// (desktop/service/asset-pages.mjs); a folder with an index.html is found on its own. Here: the hook,
// the page opened inside Assets, and the add / edit and remove windows.

export interface AssetPage {
  id: string; title: string; description: string; icon: string; category: string; page: string; cover: string | null
  pictures: string[]; missing: boolean; updated: string | null; found: boolean
  /** Counted from the page's veri.js, when it keeps its assets there. */
  summary?: { total: number; approved: number; warnings: number; notInUnity: number }
}
export interface AssetPageList { base: string; folder: string; file: string; pages: AssetPage[] }
export interface PageKind { id: string; label: string; icon: string; color: string }
interface Draft { id?: string; create: boolean; title: string; description: string; icon: string; category: string; page: string; cover: string }

export const pageUrl = (list: AssetPageList, file: string) => contentUrl(`/workspace/${list.base}/${file.split('/').map(encodeURIComponent).join('/')}`)

export function useAssetPages(projectId: string) {
  const [list, setList] = useState<AssetPageList | null>(null)
  const [error, setError] = useState('')
  const route = `/projects/${encodeURIComponent(projectId)}/asset-pages`
  const reload = useCallback(() => api<AssetPageList>(route).then(value => { setList(value); setError('') }, value => setError(value instanceof Error ? value.message : String(value))), [route])
  useEffect(() => {
    let live = true
    api<AssetPageList>(route).then(value => { if (live) { setList(value); setError('') } }, value => { if (live) setError(value instanceof Error ? value.message : String(value)) })
    return () => { live = false }
  }, [route])
  const save = async (draft: Draft) => { const value = await api<AssetPageList & { saved: string }>(route, draft); setList(value); return value.saved }
  const remove = async (id: string, files: boolean) => setList(await api<AssetPageList>(`${route}/${encodeURIComponent(id)}${files ? '?files=1' : ''}`, undefined, 'DELETE'))
  const order = (ids: string[]) => {
    setList(value => value && { ...value, pages: ids.map(id => value.pages.find(page => page.id === id)).filter((page): page is AssetPage => !!page) })
    api<AssetPageList>(`${route}/order`, { ids }).then(setList).catch(reportError)
  }
  return { list, error, reload, save, remove, order }
}

const joinPath = (root: string, rel: string) => `${root.replace(/[\\/]+$/, '')}\\${rel.replace(/\//g, '\\')}`

/** The page's frame reaches down to the window's bottom edge and no further, so a picture fitted to the frame
 * is fully on screen (a fixed calc() left its bottom under the window's edge below the Assets tabs). */
function useFillHeight() {
  const ref = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number>()
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => {
      // Its place on the page as if nothing were scrolled.
      let top = element.getBoundingClientRect().top
      for (let node = element.parentElement; node; node = node.parentElement) top += node.scrollTop
      setHeight(Math.max(360, Math.floor(window.innerHeight - top - 16)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    if (element.parentElement) observer.observe(element.parentElement)
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [])
  return [ref, height] as const
}

/** One page opened inside Assets: the trail, its name and buttons, then the page itself. */
export function PageView({ projectId, list, page, kind, onHome, onEdit, onRemove }: { projectId: string; list: AssetPageList; page: AssetPage; kind?: PageKind; onHome: () => void; onEdit: () => void; onRemove: () => void }) {
  const color = kind?.color || '#FF8A3D'
  const folder = page.page.includes('/') ? page.page.slice(0, page.page.lastIndexOf('/')) : ''
  const [embed, height] = useFillHeight()
  return <div className="as-page ap-view" style={{ '--c': color } as CSSProperties}>
    <nav className="as-crumbs" aria-label={t('Where you are')}>
      <button type="button" className="as-back" onClick={onHome} aria-label={t('Back')} title={t('Back')}><Icon name="back" size={15} /></button>
      <button type="button" className="as-crumb" onClick={onHome}>{'\u{1F3A8}'} {t('Assets')}</button><span aria-hidden="true">›</span><span className="as-crumb" aria-current="page">{page.icon} {page.title}</span>
    </nav>
    <header className="ap-head">
      <PageArt list={list} page={page} size="big" />
      <div className="ap-head-text">
        <h1>{page.title}</h1>
        <p title={page.description}>{page.description || (kind ? t('{name} page', { name: kind.label }) : t('Asset page'))}</p>
      </div>
      <div className="ap-head-actions">
        <button type="button" className="as-text-button" onClick={onEdit}><Icon name="edit" size={13} />{t('Edit')}</button>
        <button type="button" className="as-text-button" onClick={() => api('/reveal', { path: joinPath(list.folder, folder || page.page) }).catch(reportError)}><Icon name="folder" size={13} />{t('Show in Explorer')}</button>
        <button type="button" className="as-text-button danger" onClick={onRemove}><Icon name="trash" size={13} />{t('Remove')}</button>
      </div>
    </header>
    <div ref={embed} className="as-embed" style={height ? { height } : undefined}>
      {page.missing ? <p className="as-note">{t('The page file {file} is missing. Edit the page to choose another file, or remove it.', { file: page.page })}</p>
        : <ReportViewer key={page.page} url={pageUrl(list, page.page)} title={page.title} relativePath={`workspace/${list.base}/${page.page}`} saveTo={`/projects/${encodeURIComponent(projectId)}/asset-pages/${encodeURIComponent(page.id)}/data`} pictures />}
    </div>
  </div>
}

/** The page's cover picture, else its emoji. */
export function PageArt({ list, page, size }: { list: AssetPageList; page: AssetPage; size?: 'big' }) {
  const [broken, setBroken] = useState<string | null>(null)
  return <span className={`ap-art${size ? ` ${size}` : ''}`} aria-hidden="true">
    {page.cover && broken !== page.cover ? <img src={pageUrl(list, page.cover)} alt="" draggable={false} onError={() => setBroken(page.cover)} /> : <span>{page.icon}</span>}
  </span>
}

function Modal({ title, color, onClose, children, wide }: { title: string; color?: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); closeRef.current() } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])
  return createPortal(<div className="as-detail-scrim" role="dialog" aria-modal="true" aria-label={title} onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className={`ap-modal${wide ? ' wide' : ''}`} style={{ '--c': color || '#FF8A3D' } as CSSProperties}>
      <header><h2>{title}</h2><button type="button" className="as-icon-button" onClick={onClose} aria-label={t('Close')} title={t('Close')}><Icon name="close" size={16} /></button></header>
      {children}
    </div>
  </div>, document.body)
}

/** Adds a page (a new starter page or an HTML file already in the project folder) or changes one. */
export function PageEditor({ projectId, list, page, kinds, onSave, onClose }: { projectId: string; list: AssetPageList; page?: AssetPage; kinds: PageKind[]; onSave: (draft: Draft) => Promise<string>; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => page
    ? { id: page.id, create: false, title: page.title, description: page.description, icon: page.icon, category: page.category, page: page.page, cover: page.cover || '' }
    : { create: true, title: '', description: '', icon: '\u{1F4E6}', category: '', page: '', cover: '' })
  const [htmlFiles, setHtmlFiles] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const iconTouched = useRef(!!page)
  useEffect(() => {
    if (page || draft.create || htmlFiles) return
    api<{ files: string[] }>(`/projects/${encodeURIComponent(projectId)}/asset-pages/html`).then(value => setHtmlFiles(value.files), () => setHtmlFiles([]))
  }, [page, draft.create, htmlFiles, projectId])
  const set = (patch: Partial<Draft>) => setDraft(value => ({ ...value, ...patch }))
  const pickKind = (id: string) => { const kind = kinds.find(item => item.id === id); set({ category: id, ...(kind && !iconTouched.current ? { icon: kind.icon } : {}) }) }
  const listed = new Set(list.pages.map(item => item.page))
  const kind = kinds.find(item => item.id === draft.category)
  const submit = () => {
    if (!draft.title.trim()) { setError(t('Give the page a name.')); return }
    if (!draft.create && !draft.page) { setError(t('Choose the page’s HTML file.')); return }
    setBusy(true); setError('')
    onSave(draft).then(onClose, value => setError(value instanceof Error ? value.message : String(value))).finally(() => setBusy(false))
  }
  return <Modal title={page ? t('Edit asset page') : t('New asset page')} color={kind?.color} onClose={onClose} wide={!!page?.pictures.length}>
    <form className="ap-form" onSubmit={event => { event.preventDefault(); submit() }}>
      {!page && <div className="as-seg ap-source" role="group" aria-label={t('Page')}>
        <button type="button" aria-pressed={draft.create} onClick={() => set({ create: true })}>{'\u{2728}'} {t('New empty page')}</button>
        <button type="button" aria-pressed={!draft.create} onClick={() => set({ create: false })}>{'\u{1F4C4}'} {t('A page already in the folder')}</button>
      </div>}
      {!page && <p className="as-muted">{draft.create
        ? t('A folder with a starter page is made in {folder}. The page lists its assets as cards and opens each one on click; an agent can fill it.', { folder: `workspace/${list.base}/` })
        : t('Choose an HTML file inside {folder}.', { folder: `workspace/${list.base}/` })}</p>}
      {!page && !draft.create && <label className="ap-field"><span>{t('HTML file')}</span>
        <select value={draft.page} onChange={event => set({ page: event.target.value })}>
          <option value="">{htmlFiles ? t('Choose…') : t('Reading…')}</option>
          {htmlFiles?.map(file => <option key={file} value={file} disabled={listed.has(file)}>{file}{listed.has(file) ? ` · ${t('already listed')}` : ''}</option>)}
        </select>
      </label>}
      <div className="ap-row">
        <label className="ap-field ap-icon"><span>{t('Icon')}</span><input value={draft.icon} onChange={event => { iconTouched.current = true; set({ icon: event.target.value }) }} maxLength={12} aria-label={t('Icon')} /></label>
        <label className="ap-field grow"><span>{t('Name')}</span><input value={draft.title} onChange={event => set({ title: event.target.value })} maxLength={80} placeholder={t('e.g. Avatars')} autoFocus /></label>
      </div>
      <label className="ap-field"><span>{t('Kind')}</span>
        <select value={draft.category} onChange={event => pickKind(event.target.value)}>
          <option value="">{t('Other')}</option>
          {kinds.map(item => <option key={item.id} value={item.id}>{item.icon} {item.label}</option>)}
        </select>
      </label>
      <label className="ap-field"><span>{t('Description')}</span><textarea value={draft.description} onChange={event => set({ description: event.target.value })} maxLength={400} rows={3} placeholder={t('One or two sentences: what this page shows.')} /></label>
      {page && page.pictures.length > 0 && <div className="ap-field"><span>{t('Cover picture')}</span>
        <div className="ap-covers" role="radiogroup" aria-label={t('Cover picture')}>
          <button type="button" role="radio" aria-checked={!draft.cover} className="ap-cover auto" onClick={() => set({ cover: '' })} title={t('Automatic')}><span>{draft.icon}</span><small>{t('Automatic')}</small></button>
          {page.pictures.map(file => <button key={file} type="button" role="radio" aria-checked={draft.cover === file} className="ap-cover" onClick={() => set({ cover: file })} title={file}><img src={pageUrl(list, file)} alt="" loading="lazy" draggable={false} /></button>)}
        </div>
      </div>}
      {page && <p className="as-muted ap-file"><code>workspace/{list.base}/{page.page}</code></p>}
      {error && <p className="as-note bad" role="alert">{error}</p>}
      <footer><button type="button" className="as-text-button" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="as-text-button primary" disabled={busy}>{busy ? t('Saving…') : page ? t('Save') : t('Add page')}</button></footer>
    </form>
  </Modal>
}

/** Takes a page off the Assets screen; its folder can go to the Workshop's bin as well. */
export function PageRemove({ page, onRemove, onClose }: { page: AssetPage; onRemove: (files: boolean) => Promise<unknown>; onClose: () => void }) {
  const [files, setFiles] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const folder = page.page.includes('/') ? page.page.slice(0, page.page.lastIndexOf('/')) : ''
  return <Modal title={t('Remove “{name}”?', { name: page.title })} color="#F43F5E" onClose={onClose}>
    <div className="ap-form">
      <p className="ap-text">{t('The page leaves the Assets screen. Its files stay where they are unless you choose otherwise below.')}</p>
      {folder && <label className="ap-check"><input type="checkbox" checked={files} onChange={event => setFiles(event.target.checked)} /><span>{t('Delete its folder too ({folder}/). It goes to the Workshop’s bin and can be brought back from there.', { folder })}</span></label>}
      {error && <p className="as-note bad" role="alert">{error}</p>}
      <footer><button type="button" className="as-text-button" onClick={onClose}>{t('Cancel')}</button><button type="button" className="as-text-button danger" disabled={busy} onClick={() => { setBusy(true); onRemove(files).then(onClose, value => setError(value instanceof Error ? value.message : String(value))).finally(() => setBusy(false)) }}><Icon name="trash" size={13} />{files ? t('Remove and delete folder') : t('Remove')}</button></footer>
    </div>
  </Modal>
}
