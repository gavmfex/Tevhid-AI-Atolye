import { PRODUCT_NAME } from '@/lib/product'
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { t } from '../i18n'
import type { WorkspaceEntity } from '../types'
import type { ServiceEvent } from './types'
import { api, authHeaders, onServiceEvent, reportError } from './client'
import { AgentLogo, Icon } from './Icons'
import { NewPrototypeDialog, PrototypeTile, prototypeFileUrl, prototypeHash, usePrototypes, type Prototype } from './PrototypeShelf'
import './prototypes.css'

// The Prototypes screen: the list (#/prototipler) and one prototype (#/prototipler/<id>) with the
// plan on the left and the playable build on the right — no chat here. A build an agent rewrites
// reloads by itself; the plan saves as you type into plan.md in the prototype's folder.
// "?proje=<id>" narrows the screen to one project's prototypes (the project's Prototypes section).

type View = 'phone' | 'wide'
const PREFS = 'atolye.prototypes'
interface Prefs { planOpen: boolean; view: Record<string, View>; build: Record<string, string> }
const loadPrefs = (): Prefs => { try { return { planOpen: true, view: {}, build: {}, ...JSON.parse(localStorage.getItem(PREFS) || '{}') } } catch { return { planOpen: true, view: {}, build: {} } } }
const savePrefs = (prefs: Prefs) => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)) } catch { /* yalnızca bu oturum */ } }
const message = (value: unknown) => value instanceof Error ? value.message : String(value)
const typing = (target: EventTarget | null) => {
  const element = target as HTMLElement | null
  return !!element && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.isContentEditable)
}
const UPLOAD_ACCEPT = '.html,.htm,.js,.mjs,.css,.json,.png,.jpg,.jpeg,.webp,.gif,.svg,.mp3,.wav,.ogg,.m4a,.glb,.gltf,.bin,.wasm,.woff,.woff2,.ttf,.txt'

async function upload(id: string, file: File) {
  const response = await fetch(`/api/prototypes/${encodeURIComponent(id)}/upload`, { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) }, body: file })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || t('Request failed ({status})', { status: response.status }))
  return value as { file: string }
}

/** `project`: the project the screen is narrowed to (null = every prototype); `projects`: the project cards. */
export default function PrototypesScreen({ id, project, projects }: { id: string; project: string | null; projects: WorkspaceEntity[] }) {
  return id ? <PrototypePage key={id} id={id} project={project} projects={projects} /> : <PrototypeList project={project} projects={projects} />
}

function PrototypeList({ project, projects }: { project: string | null; projects: WorkspaceEntity[] }) {
  const { items, error } = usePrototypes()
  const [creating, setCreating] = useState(false)
  const owner = project ? projects.find(item => item.id === project) : null
  const titleOf = (value: string | null) => value ? projects.find(item => item.id === value)?.title : undefined
  // Narrowed to a project: only its prototypes. The full list shows every prototype, each with its project.
  const shown = items && (project ? items.filter(item => item.project === project) : items)
  useEffect(() => { document.title = `${PRODUCT_NAME} — ${t('Prototypes')}`; return () => { document.title = PRODUCT_NAME } }, [])
  return <div className="pt-screen pt-list">
    <div className="pt-list-inner">
      {project && <nav className="pt-crumbs"><a className="pt-back" href={prototypeHash()} aria-label={t('All prototypes')}><Icon name="back" size={16} /></a><a href={prototypeHash()}>{t('All prototypes')}</a><span aria-hidden="true">›</span><span>{owner?.title ?? project}</span></nav>}
      <header className="pt-hero">
        <h1><span className="pt-hero-icon" aria-hidden="true">{'\u{1F9EA}'}</span>{project ? t('{project} prototypes', { project: owner?.title ?? project }) : t('Prototypes')}</h1>
        <p>{project
          ? t('The playable try-outs of this project. Create a new one here, or link an existing one from its ⋯ menu.')
          : t('Before starting a game, try the idea as a small playable prototype: write the plan, play it, note what you felt. Each prototype is a folder under workspace/prototipler.')}</p>
        <div><button type="button" className="desk-primary pt-new" onClick={() => setCreating(true)}><Icon name="plus" size={16} />{t('New prototype')}</button></div>
      </header>
      {error && <p className="pt-note bad">{error}</p>}
      {shown && (shown.length
        ? <div className="pt-tiles">{shown.map(item => <PrototypeTile key={item.id} item={item} project={project} projectTitle={project ? undefined : titleOf(item.project)} />)}</div>
        : <p className="pt-note">{project
          ? t('This project has no prototypes yet. Create one here, or open a prototype and choose Link to a project from its ⋯ menu.')
          : t('No prototypes yet. Create one, write its plan, then add an HTML file or hand the plan to an AI.')}</p>)}
    </div>
    {creating && <NewPrototypeDialog close={() => setCreating(false)} project={project} />}
  </div>
}

function PrototypePage({ id, project, projects }: { id: string; project: string | null; projects: WorkspaceEntity[] }) {
  const [item, setItem] = useState<Prototype | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [prefs, setPrefs] = useState(loadPrefs)
  const [plan, setPlan] = useState('')
  const [saveState, setSaveState] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved')
  const [reloadKey, setReloadKey] = useState(0)
  const [flash, setFlash] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const [linking, setLinking] = useState(false)
  const [armed, setArmed] = useState<'build' | 'all' | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const planRef = useRef({ text: '', saved: '', timer: 0 })
  // Back (crumbs, Esc, after removing) returns to the list this page was opened from.
  const back = prototypeHash(undefined, project)

  const updatePrefs = useCallback((change: (value: Prefs) => Prefs) => setPrefs(value => { const next = change(value); savePrefs(next); return next }), [])
  const load = useCallback((withPlan: boolean) => api<Prototype>(`/prototypes/${encodeURIComponent(id)}`).then(value => {
    setItem(value); setError(null)
    // The plan text is only replaced when nothing typed here is waiting to be saved.
    if (withPlan && planRef.current.text === planRef.current.saved && value.plan !== undefined && value.plan !== planRef.current.saved) {
      planRef.current.text = planRef.current.saved = value.plan; setPlan(value.plan)
    }
  }, value => setError(message(value))), [id])

  const savePlan = useCallback(async () => {
    const state = planRef.current
    clearTimeout(state.timer)
    if (state.text === state.saved) return
    const text = state.text
    setSaveState('saving')
    try { await api(`/prototypes/${encodeURIComponent(id)}/plan`, { text }, 'PUT'); state.saved = text; setSaveState(state.text === text ? 'saved' : 'dirty') }
    catch (value) { setSaveState('error'); reportError(value) }
  }, [id])

  useEffect(() => { void load(true) }, [load])
  useEffect(() => () => { void savePlan() }, [savePlan])
  useEffect(() => { if (!item) return; document.title = `${PRODUCT_NAME} — ${item.title}`; return () => { document.title = PRODUCT_NAME } }, [item])

  const builds = item?.builds ?? []
  const build = builds.find(value => value.file === prefs.build[id]) ?? builds[0] ?? null
  const view: View = prefs.view[id] ?? 'phone'
  const url = item && build ? prototypeFileUrl(id, build.file) : null

  // A build written on disk (by an agent or by hand) reloads the frame; plan saves do not.
  useEffect(() => onServiceEvent((event: ServiceEvent) => {
    const change = event as ServiceEvent & { files?: string[] }
    if (event.type !== 'prototypes' || change.id !== id) return
    const files = change.files ?? []
    void load(files.includes('plan.md'))
    if (files.some(file => file !== 'plan.md' && file !== 'prototip.json')) {
      setReloadKey(value => value + 1)
      setFlash(t('Updated — reloaded'))
    }
  }), [id, load])
  useEffect(() => { if (!flash) return; const timer = window.setTimeout(() => setFlash(null), 2200); return () => clearTimeout(timer) }, [flash])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || typing(event.target) || document.fullscreenElement) return
      if (menu) { setMenu(false); return }
      window.location.hash = back
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menu, back])

  const typePlan = (text: string) => {
    planRef.current.text = text; setPlan(text); setSaveState('dirty')
    clearTimeout(planRef.current.timer)
    planRef.current.timer = window.setTimeout(() => void savePlan(), 800)
  }

  const addFiles = async (files: FileList | File[]) => {
    const list = [...files]
    if (!list.length) return
    setBusy(true)
    try {
      let html: string | null = null
      for (const file of list) { const result = await upload(id, file); if (/\.html?$/i.test(result.file)) html = result.file }
      await load(false)
      if (html) { const chosen = html; updatePrefs(value => ({ ...value, build: { ...value.build, [id]: chosen } })) }
      setReloadKey(value => value + 1)
      setFlash(list.length === 1 ? t('{name} added', { name: list[0].name }) : t('{count} files added', { count: list.length }))
    } catch (value) { reportError(value) } finally { setBusy(false) }
  }

  const send = async (agent: 'claude' | 'codex') => {
    setBusy(true)
    try { await savePlan(); await api(`/prototypes/${encodeURIComponent(id)}/send`, { agent }); setFlash(t('The plan went to a new chat')) }
    catch (value) { reportError(value) } finally { setBusy(false) }
  }

  const rename = async () => {
    const title = renaming?.trim()
    setRenaming(null)
    if (!title || !item || title === item.title) return
    try { setItem(await api<Prototype>(`/prototypes/${encodeURIComponent(id)}`, { title }, 'PATCH')) } catch (value) { reportError(value) }
  }

  const setMain = async () => {
    if (!build) return
    setMenu(false)
    try { setItem(await api<Prototype>(`/prototypes/${encodeURIComponent(id)}`, { main: build.file }, 'PATCH')) } catch (value) { reportError(value) }
  }

  const link = async (value: string | null) => {
    setMenu(false); setLinking(false)
    try {
      setItem(await api<Prototype>(`/prototypes/${encodeURIComponent(id)}`, { project: value }, 'PATCH'))
      setFlash(value ? t('Linked to {project}', { project: projects.find(entry => entry.id === value)?.title ?? value }) : t('Unlinked from the project'))
    } catch (error) { reportError(error) }
  }

  // The open build as one file with its pictures inside, saved to Downloads, to play on a phone.
  const share = async () => {
    if (!build || busy) return
    setBusy(true)
    try {
      const shared = await api<{ size: number; missing: string[] }>(`/prototypes/${encodeURIComponent(id)}/share`, { file: build.file })
      const size = `${Math.max(0.1, shared.size / 1048576).toFixed(1)} MB`
      setFlash(shared.missing.length ? t('Saved to Downloads ({size}); {count} files were not found', { size, count: shared.missing.length }) : t('Saved to Downloads ({size}) — send it to the phone', { size }))
    } catch (value) { reportError(value) } finally { setBusy(false) }
  }
  const remove = async (what: 'build' | 'all') => {
    if (armed !== what) { setArmed(what); return }
    setArmed(null); setMenu(false)
    try {
      if (what === 'all') { await api(`/prototypes/${encodeURIComponent(id)}/delete`, {}); window.location.hash = back; return }
      if (build) setItem(await api<Prototype>(`/prototypes/${encodeURIComponent(id)}/delete`, { file: build.file }))
    } catch (value) { reportError(value) }
  }

  const fullscreen = () => { void (document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen())?.catch(() => {}) }
  const hasFiles = (event: DragEvent) => [...event.dataTransfer.types].includes('Files')

  if (error && !item) return <div className="pt-screen pt-list"><div className="pt-list-inner">
    <nav className="pt-crumbs"><a className="pt-back" href={back} aria-label={t('Back')}><Icon name="back" size={16} /></a><a href={back}>{t('Prototypes')}</a></nav>
    <p className="pt-note bad">{error}</p>
  </div></div>
  if (!item) return <div className="pt-screen" />

  const linkedTitle = item.project ? projects.find(entry => entry.id === item.project)?.title ?? item.project : null
  const linkable = projects.filter(entry => entry.status !== 'archived' || entry.id === item.project)
  const saveText = { saved: t('Saved'), dirty: t('Typing…'), saving: t('Saving…'), error: t('Not saved') }[saveState]
  return <div className={`pt-screen pt-page${prefs.planOpen ? ' plan-open' : ''}`} onDragEnter={event => { if (hasFiles(event)) setDragging(true) }}>
    <header className="pt-head">
      <nav className="pt-crumbs">
        <a className="pt-back" href={back} title={`${t('Prototypes')} (Esc)`} aria-label={t('Back')}><Icon name="back" size={16} /></a>
        <a href={back}>{t('Prototypes')}</a><span aria-hidden="true">›</span>
        {renaming !== null
          ? <input className="pt-rename" autoFocus value={renaming} maxLength={80} onChange={event => setRenaming(event.target.value)} onBlur={() => void rename()} onKeyDown={event => { if (event.key === 'Enter') void rename(); if (event.key === 'Escape') { event.stopPropagation(); setRenaming(null) } }} aria-label={t('Name')} />
          : <button type="button" className="pt-title" onClick={() => setRenaming(item.title)} title={t('Rename')}><span aria-hidden="true">{item.emoji}</span>{item.title}</button>}
      </nav>
      <div className="pt-tools">
        <button type="button" className={`pt-tool${prefs.planOpen ? ' on' : ''}`} onClick={() => updatePrefs(value => ({ ...value, planOpen: !value.planOpen }))} aria-pressed={prefs.planOpen} title={t('Show or hide the plan')}><Icon name="columns" size={15} />{t('Plan')}</button>
        {builds.length > 1 && <div className="pt-seg" role="tablist" aria-label={t('Builds')}>
          {builds.map(value => <button key={value.file} type="button" role="tab" aria-selected={value.file === build?.file} onClick={() => updatePrefs(prev => ({ ...prev, build: { ...prev.build, [id]: value.file } }))} title={value.file}>{value.label}</button>)}
        </div>}
        <div className="pt-seg" role="group" aria-label={t('Screen')}>
          <button type="button" aria-pressed={view === 'phone'} onClick={() => updatePrefs(prev => ({ ...prev, view: { ...prev.view, [id]: 'phone' } }))}>{t('Phone')}</button>
          <button type="button" aria-pressed={view === 'wide'} onClick={() => updatePrefs(prev => ({ ...prev, view: { ...prev.view, [id]: 'wide' } }))}>{t('Wide')}</button>
        </div>
        <button type="button" className="pt-icon" onClick={() => setReloadKey(value => value + 1)} disabled={!url} title={t('Restart the game')} aria-label={t('Restart the game')}><Icon name="refresh" size={16} /></button>
        <button type="button" className="pt-icon" onClick={fullscreen} disabled={!url} title={t('Full screen')} aria-label={t('Full screen')}><Icon name="focus" size={16} /></button>
        <button type="button" className="pt-icon" onClick={() => void share()} disabled={!build || busy} title={t('Save as one file to send to a phone (pictures included)')} aria-label={t('Share as one file')}><Icon name="send" size={15} /></button>
        {url && <a className="pt-icon" href={url} target="_blank" rel="noreferrer" title={t('Open in the browser')} aria-label={t('Open in the browser')}><Icon name="external" size={15} /></a>}
        <div className="pt-menu-wrap">
          <button type="button" className="pt-icon" onClick={() => { setMenu(value => !value); setArmed(null); setLinking(false) }} aria-expanded={menu} title={t('More')} aria-label={t('More')}><Icon name="more" size={18} /></button>
          {menu && <div className="pt-menu" role="menu">
            <button role="menuitem" onClick={() => { setMenu(false); fileInput.current?.click() }}><Icon name="plus" size={14} />{t('Add files…')}</button>
            <button role="menuitem" onClick={() => { setMenu(false); api('/reveal', { path: item.folder }).catch(reportError) }}><Icon name="folder" size={14} />{t('Show in Explorer')}</button>
            <button role="menuitem" aria-expanded={linking} onClick={() => setLinking(value => !value)}><Icon name="projects" size={14} />{t('Link to a project')}{linkedTitle && <small className="pt-menu-note">{linkedTitle}</small>}</button>
            {linking && <div className="pt-menu-sub" role="group" aria-label={t('Link to a project')}>
              {linkable.map(entry => <button key={entry.id} role="menuitemradio" aria-checked={item.project === entry.id} className={item.project === entry.id ? 'on' : ''} onClick={() => void link(entry.id)}>{entry.title}</button>)}
              {!linkable.length && <p>{t('No projects yet.')}</p>}
              {item.project && <button role="menuitem" onClick={() => void link(null)}>{t('Unlink from the project')}</button>}
            </div>}
            {build && builds.length > 1 && build.file !== builds[0].file && <button role="menuitem" onClick={() => void setMain()}><Icon name="pin" size={14} />{t('Open this build first')}</button>}
            {build && <button role="menuitem" className={`danger${armed === 'build' ? ' armed' : ''}`} onClick={() => void remove('build')}><Icon name="trash" size={14} />{armed === 'build' ? t('Click again to remove') : t('Remove this build ({name})', { name: build.label })}</button>}
            <button role="menuitem" className={`danger${armed === 'all' ? ' armed' : ''}`} onClick={() => void remove('all')}><Icon name="trash" size={14} />{armed === 'all' ? t('Click again to remove') : t('Remove the prototype')}</button>
            <p>{t('Removed files go to .atolye-durum/prototip-cop; nothing is deleted for good.')}</p>
          </div>}
        </div>
      </div>
    </header>

    <div className="pt-body">
      {prefs.planOpen && <aside className="pt-plan" aria-label={t('Plan')}>
        <div className="pt-plan-head"><strong>{t('Plan')}</strong><span className={`pt-save ${saveState}`}>{saveText}</span></div>
        <div className="pt-plan-ai">
          <span title={t('Opens a new chat with the plan as its first message; the AI writes index.html in this folder and the game reloads here. Uses tokens only when you press it.')}>{t('Have an AI build it')}</span>
          <button type="button" onClick={() => void send('claude')} disabled={busy}><AgentLogo agent="claude" size={14} />Claude</button>
          <button type="button" onClick={() => void send('codex')} disabled={busy}><AgentLogo agent="codex" size={14} />Codex</button>
        </div>
        <textarea value={plan} onChange={event => typePlan(event.target.value)} onBlur={() => void savePlan()} spellCheck={false} placeholder={t('Write the idea, the core loop and what this prototype should test…')} aria-label={t('Plan')} />
      </aside>}

      <div className={`pt-stage ${view}`} ref={stage}>
        {url
          ? <div className="pt-device"><iframe key={`${build?.file}-${reloadKey}`} src={url} title={item.title} allow="autoplay; fullscreen; gamepad; accelerometer; gyroscope" /></div>
          : <div className="pt-empty">
            <span className="pt-empty-icon" aria-hidden="true">{item.emoji}</span>
            <h2>{t('Nothing to play yet')}</h2>
            <p>{t('Drop an HTML game here, or write the plan and hand it to Claude or Codex — the prototype shows up here as soon as its file is saved.')}</p>
            <button type="button" className="desk-primary" onClick={() => fileInput.current?.click()} disabled={busy}><Icon name="plus" size={16} />{t('Add files…')}</button>
          </div>}
        {flash && <div className="pt-flash" role="status">{flash}</div>}
      </div>
    </div>

    <input ref={fileInput} type="file" multiple accept={UPLOAD_ACCEPT} hidden onChange={event => { const files = event.target.files; if (files) void addFiles(files); event.target.value = '' }} />
    {dragging && <div className="pt-drop" onDragOver={event => event.preventDefault()} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); void addFiles(event.dataTransfer.files) }}>
      <span><Icon name="download" size={22} />{t('Drop to add to {name}', { name: item.title })}</span>
    </div>}
  </div>
}
