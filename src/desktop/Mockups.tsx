import { PRODUCT_NAME } from '@/lib/product'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type FormEvent } from 'react'
import { t } from '../i18n'
import type { WorkspaceEntity } from '../types'
import type { ServiceEvent } from './types'
import { api, authHeaders, onServiceEvent, reportError } from './client'
import { Icon } from './Icons'
import { ago } from './PrototypeShelf'
import { ACCENT, MockupGroupTile, categoryColor, isFresh, mockupHash, useMockupGroups, type Mockup, type MockupGroup } from './MockupShelf'

// The Mockups screen, level by level (knowledge/kart-tasarim-dili.md): the groups (#/maketler),
// a group's screens by category (#/maketler/<group>), one category (?k=<category>) and one mockup
// running inside the Workshop (#/maketler/<group>/<key>). A mockup saved on disk — in the group's
// folder or its linked app folder — appears in the lists and reloads on screen by itself.

type View = 'phone' | 'tablet' | 'wide'
const PREFS = 'atolye.mockups'
interface Prefs { listOpen: boolean; view: Record<string, View> }
const loadPrefs = (): Prefs => { try { return { listOpen: true, view: {}, ...JSON.parse(localStorage.getItem(PREFS) || '{}') } } catch { return { listOpen: true, view: {} } } }
const savePrefs = (prefs: Prefs) => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)) } catch { /* yalnızca bu oturum */ } }
const message = (value: unknown) => value instanceof Error ? value.message : String(value)
const typing = (target: EventTarget | null) => {
  const element = target as HTMLElement | null
  return !!element && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT' || element.isContentEditable)
}
const UPLOAD_ACCEPT = '.html,.htm,.js,.mjs,.css,.json,.png,.jpg,.jpeg,.webp,.gif,.svg,.woff,.woff2,.ttf,.txt,.md'
const EMOJIS = ['🖼️', '🧒', '🛠️', '📱', '🎮', '🧩', '🎨', '⭐', '🏆', '🕌', '📚', '🚀']
/** Groups this small open straight on their mockups, without the category level. */
const FLAT_LIMIT = 8
const OTHER = 'diger'
const fold = (value: string) => value.toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i')

interface Category { id: string; label: string; items: Mockup[] }
/** Categories from the first word of the file names; one-mockup categories share "Other". */
function categoriesOf(group: MockupGroup): Category[] {
  const counts = new Map<string, number>()
  for (const item of group.items ?? []) counts.set(item.category, (counts.get(item.category) ?? 0) + 1)
  const found = new Map<string, Category>()
  for (const item of group.items ?? []) {
    const id = (counts.get(item.category) ?? 0) > 1 ? item.category : OTHER
    const label = id === OTHER ? t('Other') : group.categories[id] ?? id.charAt(0).toLocaleUpperCase('tr') + id.slice(1)
    if (!found.has(id)) found.set(id, { id, label, items: [] })
    found.get(id)!.items.push(item)
  }
  return [...found.values()].sort((a, b) => Number(a.id === OTHER) - Number(b.id === OTHER) || a.label.localeCompare(b.label, 'tr'))
}
const categoryOf = (group: MockupGroup, key: string | null) => key ? categoriesOf(group).find(item => item.id === key) ?? null : null

async function upload(id: string, file: File) {
  const response = await fetch(`/api/mockups/${encodeURIComponent(id)}/upload`, { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) }, body: file })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || t('Request failed ({status})', { status: response.status }))
  return value as { file: string }
}

/** One group with its mockups, reloaded when one of its files changes on disk. */
function useMockupGroup(id: string) {
  const [group, setGroup] = useState<MockupGroup | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => api<MockupGroup>(`/mockups/${encodeURIComponent(id)}`).then(value => { setGroup(value); setError(null) }, value => setError(message(value))), [id])
  useEffect(() => {
    void load()
    let timer = 0
    const off = onServiceEvent((event: ServiceEvent) => { if (event.type === 'mockups' && event.id === id) { clearTimeout(timer); timer = window.setTimeout(() => void load(), 300) } })
    return () => { off(); clearTimeout(timer) }
  }, [id, load])
  return { group, error, reload: load, setGroup }
}

export default function MockupsScreen({ group, mockup, category, project = null, projects }: { group: string; mockup: string; category: string | null; project?: string | null; projects: WorkspaceEntity[] }) {
  if (!group) return <GroupList key={project ?? ''} project={project} projects={projects} />
  if (!mockup) return <GroupPage key={group} id={group} category={category} projects={projects} />
  return <MockupViewer key={group} id={group} mockupKey={mockup} category={category} />
}

function Crumbs({ group, category }: { group?: MockupGroup | null; category?: Category | null }) {
  const back = category && group ? mockupHash(group.id) : group ? mockupHash() : '#'
  return <nav className="pt-crumbs">
    <a className="pt-back" href={back} title={`${t('Back')} (Esc)`} aria-label={t('Back')}><Icon name="back" size={16} /></a>
    <a href={mockupHash()}>{t('Mockups')}</a>
    {group && <><span aria-hidden="true">›</span><a href={mockupHash(group.id)}>{group.title}</a></>}
    {group && category && <><span aria-hidden="true">›</span><span>{category.label}</span></>}
  </nav>
}

function useEscape(target: string, enabled = true) {
  useEffect(() => {
    if (!enabled) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !typing(event.target) && !document.fullscreenElement && !document.querySelector('.desk-scrim')) window.location.hash = target }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [target, enabled])
}

/** Every group, or with `project` only that project's groups (the project's Mockups tab). */
function GroupList({ project, projects }: { project: string | null; projects: WorkspaceEntity[] }) {
  const { groups: all, error } = useMockupGroups()
  const groups = all && (project ? all.filter(group => group.project === project) : all)
  const owner = project ? projects.find(item => item.id === project) : null
  const [creating, setCreating] = useState(false)
  const titleOf = (value: string | null) => value ? projects.find(item => item.id === value)?.title : undefined
  useEffect(() => { document.title = `${PRODUCT_NAME} — ${t('Mockups')}`; return () => { document.title = PRODUCT_NAME } }, [])
  return <div className="pt-screen pt-list mk-screen">
    <div className="pt-list-inner">
      <header className="pt-hero">
        <h1><span className="pt-hero-icon mk-hero-icon" aria-hidden="true">{'\u{1F5BC}\uFE0F'}</span>{project ? t('{project} mockups', { project: owner?.title ?? project }) : t('Mockups')}</h1>
        <p>{project ? t('The screen mockups of this project. A group belongs to it through the project chosen in the group settings (maket.json "project").') : t('The screen mockups made for the apps, by app. Open one to run it here. A mockup an AI saves under workspace/maketler/<group> — or in an app folder linked to a group — shows up here by itself.')}</p>
        <div><button type="button" className="desk-primary pt-new" onClick={() => setCreating(true)}><Icon name="plus" size={16} />{t('New group')}</button></div>
      </header>
      {error && <p className="pt-note bad">{error}</p>}
      {groups && (groups.length
        ? <div className="pt-tiles">{groups.map(group => <MockupGroupTile key={group.id} group={group} projectTitle={project ? undefined : titleOf(group.project)} />)}</div>
        : <p className="pt-note">{project ? t('This project has no mockups yet. Create a group for it, or link an existing group to it from its settings.') : t('No mockups yet. Create a group, then drop HTML mockups into it or link an app\'s mockup folder.')}</p>)}
    </div>
    {creating && <GroupDialog projects={projects} project={project} close={() => setCreating(false)} />}
  </div>
}

function MockupTile({ item, group, category, label }: { item: Mockup; group: string; category: string | null; label?: string }) {
  const fresh = isFresh(item.modifiedAt)
  return <a className="pt-tile mk-tile" href={mockupHash(group, item.key, category)} style={{ '--c': categoryColor(item.category) } as CSSProperties} title={`${item.title}\n${item.file}`}>
    <span className="pt-tile-art" aria-hidden="true"><span className="mk-art">{item.category.slice(0, 2).toLocaleUpperCase('tr')}</span></span>
    <span className="pt-tile-body"><strong>{item.title}</strong><span>{fresh && <i className="mk-new">{t('new')}</i>}{label && `${label} · `}{ago(item.modifiedAt)}</span></span>
    <span className="pt-tile-go" aria-hidden="true">›</span>
  </a>
}

function CategoryTile({ group, category }: { group: string; category: Category }) {
  const newest = category.items.reduce((max, item) => item.modifiedAt > max ? item.modifiedAt : max, '')
  const fresh = category.items.filter(item => isFresh(item.modifiedAt)).length
  return <a className="pt-tile" href={mockupHash(group, undefined, category.id)} style={{ '--c': category.id === OTHER ? ACCENT : categoryColor(category.id) } as CSSProperties}>
    <span className="pt-tile-art" aria-hidden="true"><span className="mk-art">{category.id === OTHER ? '…' : category.id.slice(0, 2).toLocaleUpperCase('tr')}</span></span>
    <span className="pt-tile-body"><strong>{category.label}</strong><span>{fresh > 0 && <i className="mk-new">{t('{count} new', { count: fresh })}</i>}{t('{count} mockups', { count: category.items.length })} · {ago(newest)}</span></span>
    <span className="pt-tile-go" aria-hidden="true">›</span>
  </a>
}

function GroupPage({ id, category: categoryKey, projects }: { id: string; category: string | null; projects: WorkspaceEntity[] }) {
  const { group, error, reload } = useMockupGroup(id)
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState(false)
  const [editing, setEditing] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const categories = useMemo(() => group ? categoriesOf(group) : [], [group])
  const category = group ? categoryOf(group, categoryKey) : null
  useEscape(category ? mockupHash(id) : mockupHash(), !menu)
  useEffect(() => { if (!group) return; document.title = `${PRODUCT_NAME} — ${group.title}`; return () => { document.title = PRODUCT_NAME } }, [group])

  if (error && !group) return <div className="pt-screen pt-list"><div className="pt-list-inner"><Crumbs /><p className="pt-note bad">{error}</p></div></div>
  if (!group) return <div className="pt-screen" />

  const items = group.items ?? []
  const labelOf = (item: Mockup) => categories.find(entry => entry.items.includes(item))?.label
  const words = fold(query.trim()).split(/\s+/).filter(Boolean)
  const found = words.length ? items.filter(item => words.every(word => fold(`${item.title} ${item.file}`).includes(word))) : null
  const flat = items.length <= FLAT_LIMIT || categories.length < 2
  const projectTitle = group.project ? projects.find(item => item.id === group.project)?.title ?? group.project : null

  const addFiles = async (files: FileList | File[]) => {
    const list = [...files]
    if (!list.length) return
    setBusy(true)
    try { for (const file of list) await upload(id, file); await reload() } catch (value) { reportError(value) } finally { setBusy(false) }
  }
  const hasFiles = (event: DragEvent) => [...event.dataTransfer.types].includes('Files')

  return <div className="pt-screen pt-list mk-screen" onDragEnter={event => { if (hasFiles(event)) setDragging(true) }}>
    <div className="pt-list-inner">
      <Crumbs group={group} category={category} />
      <header className="mk-group-head">
        <span className="pt-tile-art mk-group-art" aria-hidden="true">{category ? <span className="mk-art" style={{ '--c': categoryColor(category.id) } as CSSProperties}>{category.id.slice(0, 2).toLocaleUpperCase('tr')}</span> : group.cover ? <img src={group.cover} alt="" /> : group.emoji}</span>
        <div className="mk-group-text">
          <h1>{category ? category.label : group.title}</h1>
          <p>{t('{count} mockups', { count: category ? category.items.length : items.length })}{projectTitle && ` · ${projectTitle}`}{group.sourceFolder && !category && <> · <span title={group.sourceFolder}>{t('linked to the app folder')}</span></>}</p>
        </div>
        <div className="pt-tools">
          <label className="mk-search"><Icon name="search" size={14} /><input value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setQuery(''); event.currentTarget.blur() } }} placeholder={t('Search mockups…')} aria-label={t('Search mockups…')} /></label>
          <div className="pt-menu-wrap">
            <button type="button" className="pt-icon" onClick={() => setMenu(value => !value)} aria-expanded={menu} title={t('More')} aria-label={t('More')}><Icon name="more" size={18} /></button>
            {menu && <div className="pt-menu" role="menu">
              <button role="menuitem" onClick={() => { setMenu(false); fileInput.current?.click() }} disabled={busy}><Icon name="plus" size={14} />{t('Add files…')}</button>
              <button role="menuitem" onClick={() => { setMenu(false); api('/reveal', { path: group.folder }).catch(reportError) }}><Icon name="folder" size={14} />{t('Show the group folder')}</button>
              {group.sourceFolder && <button role="menuitem" onClick={() => { setMenu(false); api('/reveal', { path: group.sourceFolder }).catch(reportError) }}><Icon name="folder" size={14} />{t('Show the app folder')}</button>}
              <button role="menuitem" onClick={() => { setMenu(false); setEditing(true) }}><Icon name="edit" size={14} />{t('Edit the group…')}</button>
            </div>}
          </div>
        </div>
      </header>
      {group.sourceMissing && <p className="pt-note bad">{t('The linked app folder was not found: {path}', { path: group.source ?? '' })}</p>}

      {found ? (found.length
        ? <div className="pt-tiles">{found.map(item => <MockupTile key={item.key} item={item} group={id} category={null} label={labelOf(item)} />)}</div>
        : <p className="pt-note">{t('No mockup matches “{query}”.', { query: query.trim() })}</p>)
        : category ? <div className="pt-tiles">{category.items.map(item => <MockupTile key={item.key} item={item} group={id} category={category.id} />)}</div>
        : categoryKey ? <p className="pt-note">{t('This category is empty now.')} <a href={mockupHash(id)}>{group.title}</a></p>
        : flat ? (items.length
          ? <div className="pt-tiles">{items.map(item => <MockupTile key={item.key} item={item} group={id} category={null} />)}</div>
          : <p className="pt-note">{t('No mockups in this group yet. Drop HTML files here, or ask an AI to save its mockup in {folder}.', { folder: group.folder })}</p>)
        : <>
          <section className="mk-section"><h2>{t('Latest')}</h2><div className="pt-tiles">{items.slice(0, 6).map(item => <MockupTile key={item.key} item={item} group={id} category={null} label={labelOf(item)} />)}</div></section>
          <section className="mk-section"><h2>{t('Screens')}</h2><div className="pt-tiles">{categories.map(entry => <CategoryTile key={entry.id} group={id} category={entry} />)}</div></section>
        </>}
    </div>
    <input ref={fileInput} type="file" multiple accept={UPLOAD_ACCEPT} hidden onChange={event => { const files = event.target.files; if (files) void addFiles(files); event.target.value = '' }} />
    {dragging && <div className="pt-drop" onDragOver={event => event.preventDefault()} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); void addFiles(event.dataTransfer.files) }}>
      <span><Icon name="download" size={22} />{t('Drop to add to {name}', { name: group.title })}</span>
    </div>}
    {editing && <GroupDialog group={group} projects={projects} close={() => setEditing(false)} onSaved={() => void reload()} />}
  </div>
}

function MockupViewer({ id, mockupKey, category: categoryKey }: { id: string; mockupKey: string; category: string | null }) {
  const { group, error, setGroup } = useMockupGroup(id)
  const [prefs, setPrefs] = useState(loadPrefs)
  const [reloadKey, setReloadKey] = useState(0)
  const [flash, setFlash] = useState<string | null>(null)
  // The menu and the armed remove button belong to the mockup they were opened on.
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [armedFor, setArmedFor] = useState<string | null>(null)
  const menu = menuFor === mockupKey, armed = armedFor === mockupKey
  const setMenu = (open: boolean | ((value: boolean) => boolean)) => setMenuFor(open === true || (typeof open === 'function' && open(menu)) ? mockupKey : null)
  const setArmed = (value: boolean) => setArmedFor(value ? mockupKey : null)
  const [filter, setFilter] = useState('')
  const [sharing, setSharing] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const current = useRef<HTMLAnchorElement>(null)
  const updatePrefs = useCallback((change: (value: Prefs) => Prefs) => setPrefs(value => { const next = change(value); savePrefs(next); return next }), [])

  const category = group ? categoryOf(group, categoryKey) : null
  const list = useMemo(() => category?.items ?? group?.items ?? [], [category, group])
  const item = group?.items?.find(entry => entry.key === mockupKey) ?? null
  const index = item ? list.indexOf(item) : -1
  const back = mockupHash(id, undefined, category?.id)
  const view: View = prefs.view[id] ?? 'wide'
  const go = useCallback((step: number) => {
    if (index < 0 || !list.length) return
    window.location.hash = mockupHash(id, list[(index + step + list.length) % list.length].key, category?.id)
  }, [index, list, id, category])

  useEffect(() => { if (!item) return; document.title = `${PRODUCT_NAME} — ${item.title}`; return () => { document.title = PRODUCT_NAME } }, [item])
  useEffect(() => { current.current?.scrollIntoView({ block: 'nearest' }) }, [mockupKey, prefs.listOpen])

  // The open mockup (or a script, image or style it loads) saved on disk reloads the frame.
  useEffect(() => onServiceEvent((event: ServiceEvent) => {
    const files = (event as ServiceEvent & { files?: string[] }).files ?? []
    if (event.type !== 'mockups' || event.id !== id) return
    if (files.includes(mockupKey) || files.some(file => !/\.html?$/i.test(file) && !file.endsWith('maket.json'))) {
      setReloadKey(value => value + 1)
      setFlash(t('Updated — reloaded'))
    }
  }), [id, mockupKey])
  useEffect(() => { if (!flash) return; const timer = window.setTimeout(() => setFlash(null), 2200); return () => clearTimeout(timer) }, [flash])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target) || (document.fullscreenElement && event.key === 'Escape')) return
      if (event.key === 'Escape') { if (menu) setMenuFor(null); else window.location.hash = back }
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); go(-1) }
      else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); go(1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menu, back, go])

  const fullscreen = () => { void (document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen())?.catch(() => {}) }
  // One file with its pictures inside, saved to Downloads and shown in Explorer, to send to a phone.
  const share = async () => {
    if (!item || sharing) return
    setSharing(true)
    try {
      const shared = await api<{ size: number; missing: string[] }>(`/mockups/${encodeURIComponent(id)}/share`, { key: item.key })
      const size = `${Math.max(0.1, shared.size / 1048576).toFixed(1)} MB`
      setFlash(shared.missing.length ? t('Saved to Downloads ({size}); {count} files were not found', { size, count: shared.missing.length }) : t('Saved to Downloads ({size}) — send it to the phone', { size }))
    } catch (value) { reportError(value) } finally { setSharing(false) }
  }
  const remove = async () => {
    if (!item) return
    if (!armed) { setArmed(true); return }
    setMenu(false); setArmed(false)
    try {
      const next = list[index + 1] ?? list[index - 1]
      setGroup(await api<MockupGroup>(`/mockups/${encodeURIComponent(id)}/delete`, { key: item.key }))
      window.location.hash = next && next !== item ? mockupHash(id, next.key, category?.id) : back
      setFlash(t('{name} removed', { name: item.title }))
    } catch (value) { reportError(value) }
  }

  if (error && !group) return <div className="pt-screen pt-list"><div className="pt-list-inner"><Crumbs /><p className="pt-note bad">{error}</p></div></div>
  if (!group) return <div className="pt-screen" />
  if (!item) return <div className="pt-screen pt-list"><div className="pt-list-inner"><Crumbs group={group} category={category} /><p className="pt-note">{t('This mockup is no longer here.')} <a href={back}>{t('Back')}</a></p></div></div>

  const removeHint = item.where === 'source'
    ? t('Removes it from the {app} folder too; the file is moved to .atolye-durum/maket-cop, so it can be brought back.', { app: group.title })
    : t('Removed mockups go to .atolye-durum/maket-cop; nothing is deleted for good.')
  const words = fold(filter.trim()).split(/\s+/).filter(Boolean)
  const shown = words.length ? list.filter(entry => words.every(word => fold(`${entry.title} ${entry.file}`).includes(word))) : list
  return <div className={`pt-screen pt-page mk-viewer${prefs.listOpen ? ' list-open' : ''}`}>
    <header className="pt-head">
      <nav className="pt-crumbs">
        <a className="pt-back" href={back} title={`${t('Back')} (Esc)`} aria-label={t('Back')}><Icon name="back" size={16} /></a>
        <a href={mockupHash()}>{t('Mockups')}</a><span aria-hidden="true">›</span>
        <a href={mockupHash(id)}>{group.title}</a>
        {category && <><span aria-hidden="true">›</span><a href={back}>{category.label}</a></>}
        <span aria-hidden="true">›</span><strong className="mk-current" title={item.file}>{item.title}</strong>
      </nav>
      <div className="pt-tools">
        <button type="button" className={`pt-tool${prefs.listOpen ? ' on' : ''}`} onClick={() => updatePrefs(value => ({ ...value, listOpen: !value.listOpen }))} aria-pressed={prefs.listOpen} title={t('Show or hide the list')}><Icon name="columns" size={15} />{t('List')}</button>
        <div className="pt-seg mk-step" role="group" aria-label={t('Mockups')}>
          <button type="button" onClick={() => go(-1)} disabled={list.length < 2} title={`${t('Previous')} (←)`} aria-label={t('Previous')}>‹</button>
          <span>{index + 1} / {list.length}</span>
          <button type="button" onClick={() => go(1)} disabled={list.length < 2} title={`${t('Next')} (→)`} aria-label={t('Next')}>›</button>
        </div>
        <div className="pt-seg" role="group" aria-label={t('Screen')}>
          {(['phone', 'tablet', 'wide'] as const).map(value => <button key={value} type="button" aria-pressed={view === value} onClick={() => updatePrefs(prev => ({ ...prev, view: { ...prev.view, [id]: value } }))}>{value === 'phone' ? t('Phone') : value === 'tablet' ? t('Tablet') : t('Wide')}</button>)}
        </div>
        <button type="button" className="pt-icon" onClick={() => setReloadKey(value => value + 1)} title={t('Reload')} aria-label={t('Reload')}><Icon name="refresh" size={16} /></button>
        <button type="button" className="pt-icon" onClick={fullscreen} title={t('Full screen')} aria-label={t('Full screen')}><Icon name="focus" size={16} /></button>
        <button type="button" className="pt-icon" onClick={() => void share()} disabled={sharing} title={t('Save as one file to send to a phone (pictures included)')} aria-label={t('Share as one file')}><Icon name="send" size={15} /></button>
        <a className="pt-icon" href={item.url} target="_blank" rel="noreferrer" title={t('Open in the browser')} aria-label={t('Open in the browser')}><Icon name="external" size={15} /></a>
        <button type="button" className={`pt-icon mk-remove${armed ? ' armed' : ''}`} onClick={() => void remove()} onBlur={() => { if (!menu) setArmed(false) }} title={removeHint} aria-label={armed ? t('Click again to remove') : t('Remove this mockup')}><Icon name="trash" size={15} />{armed && <span>{t('Click again to remove')}</span>}</button>
        <div className="pt-menu-wrap">
          <button type="button" className="pt-icon" onClick={() => { setMenu(value => !value); setArmed(false) }} aria-expanded={menu} title={t('More')} aria-label={t('More')}><Icon name="more" size={18} /></button>
          {menu && <div className="pt-menu" role="menu">
            <button role="menuitem" onClick={() => { setMenu(false); api('/reveal', { path: item.path }).catch(reportError) }}><Icon name="folder" size={14} />{t('Show in Explorer')}</button>
            <button role="menuitem" onClick={() => { setMenu(false); void navigator.clipboard.writeText(item.path).then(() => setFlash(t('Path copied')), reportError) }}><Icon name="files" size={14} />{t('Copy the file path')}</button>
            <button role="menuitem" className={`danger${armed ? ' armed' : ''}`} onClick={() => void remove()}><Icon name="trash" size={14} />{armed ? t('Click again to remove') : t('Remove this mockup')}</button>
            <p>{removeHint}</p>
          </div>}
        </div>
      </div>
    </header>

    <div className="pt-body">
      {prefs.listOpen && <aside className="mk-list" aria-label={t('Mockups')}>
        <label className="mk-search"><Icon name="search" size={14} /><input value={filter} onChange={event => setFilter(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setFilter(''); event.currentTarget.blur() } }} placeholder={t('Search mockups…')} aria-label={t('Search mockups…')} /></label>
        <nav>{shown.map(entry => <a key={entry.key} ref={entry === item ? current : undefined} className={entry === item ? 'on' : ''} href={mockupHash(id, entry.key, category?.id)} aria-current={entry === item ? 'page' : undefined} title={entry.file} style={{ '--c': categoryColor(entry.category) } as CSSProperties}>
          <i aria-hidden="true" />
          <span>{entry.title}</span>
          {isFresh(entry.modifiedAt) && <b className="mk-new">{t('new')}</b>}
        </a>)}</nav>
      </aside>}
      <div className={`pt-stage mk-stage ${view}`} ref={stage}>
        <div className="pt-device"><iframe key={`${item.key}-${reloadKey}`} src={item.url} title={item.title} allow="autoplay; fullscreen; gamepad; clipboard-write" /></div>
        {flash && <div className="pt-flash" role="status">{flash}</div>}
      </div>
    </div>
  </div>
}

/** A new group, or an existing one's name, icon, project and linked app folder. */
function GroupDialog({ group, projects, project: initialProject = null, close, onSaved }: { group?: MockupGroup; projects: WorkspaceEntity[]; project?: string | null; close: () => void; onSaved?: () => void }) {
  const [title, setTitle] = useState(group?.title ?? '')
  const [emoji, setEmoji] = useState(group?.emoji ?? EMOJIS[0])
  const [project, setProject] = useState(group?.project ?? initialProject ?? '')
  const [source, setSource] = useState(group?.source ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const choices = projects.filter(item => item.status !== 'archived' || item.id === group?.project)
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null)
    try {
      const data = { title, emoji, project: project || null, source: source.trim() || null }
      const saved = group ? await api<MockupGroup>(`/mockups/${encodeURIComponent(group.id)}`, data, 'PATCH') : await api<MockupGroup>('/mockups', data)
      close(); onSaved?.()
      if (!group) window.location.hash = mockupHash(saved.id)
    } catch (value) { setError(message(value)); setBusy(false) }
  }
  return <div className="desk-scrim" onClick={close}><form className="desk-dialog pt-dialog" onClick={event => event.stopPropagation()} onSubmit={save}>
    <div className="desk-dialog-heading"><div><h2>{group ? t('Edit the group') : t('New group')}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>
    <p className="pt-dialog-lead">{t('A group holds one app\'s mockups. Its folder is under workspace/maketler; you can also link the app\'s own mockup folder so its mockups show here in place.')}</p>
    <label className="desk-field">{t('Name')}<input autoFocus value={title} onChange={event => setTitle(event.target.value)} maxLength={80} required placeholder={t('e.g. Örnek Oyun')} /></label>
    <div className="desk-field">{t('Icon')}<div className="pt-emojis" role="radiogroup" aria-label={t('Icon')}>{EMOJIS.map(value => <button key={value} type="button" role="radio" aria-checked={value === emoji} className={value === emoji ? 'on' : ''} onClick={() => setEmoji(value)}>{value}</button>)}</div></div>
    <label className="desk-field">{t('Project')}<select className="mk-select" value={project} onChange={event => setProject(event.target.value)}>
      <option value="">{t('No project')}</option>
      {choices.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
    </select></label>
    <label className="desk-field">{t('App mockup folder (optional)')}<input value={source} onChange={event => setSource(event.target.value)} maxLength={400} placeholder="C:/…/docs/ui-ornekleri" spellCheck={false} /></label>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <button className="desk-primary" disabled={busy || !title.trim()}>{group ? t('Save') : t('Create group')}<Icon name="arrow" size={16} /></button>
  </form></div>
}
