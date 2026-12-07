import { PRODUCT_NAME } from '@/lib/product'
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { WorkspaceEntity } from '../types'
import { entityHash, ASSETS_STEP, CHATS_STEP, ENGINE_STEP, ISSUES_STEP, PLAN_STEP, REWARDS_STEP } from '../lib/route'
import { api, useDesktop } from './client'
import { Icon } from './Icons'
import ProjectMark from './ProjectMark'
import SidebarEditor from './SidebarEditor'
import { groupTitle, newId, setCollapsed, sortProjects, updateGroup, updateSidebarPrefs, useSidebarPrefs, type PinGroup } from './sidebar-prefs'
import { showAppScreen, toggleLiveScreens, useLiveScreensOpen, type AppKind } from './LiveScreens'
import { PROTOTYPES_ID, prototypeHash } from './PrototypeShelf'
import { MOCKUPS_ID, mockupFromHash, mockupHash, projectMockupsHash } from './MockupShelf'
import { WORKNET_ID } from './workNetRoute'
import { listedChat } from './nets'
import { projectOf } from './chatProject'
import { isUnfinished } from './homeWork'
import { useIssueData } from './TodayStrip'
import { kindOf, useAssetRecords, useProjectTone } from './projectData'
import { emojiFromHash } from './emojiRoute'
import { FEATURES_ID, featuresFromHash } from './featuresRoute'
import { soundsFromHash, soundsHash } from './soundsRoute'
import { CHAT_LABELS_ID, chatLabelsFromHash } from './chatLabelsRoute'
import { PHONE_ID, phoneFromHash } from './phoneRoute'
import { ULTRA_ID, ultraFromHash } from './ultraRoute'
import { ultraAttention } from './ultraShown'
import { PLANS_ID, planFromHash } from './planRoute'
import { readyFromHash, readyHash } from './routes'
import BrandLogo from '../components/BrandLogo'
import { t } from '../i18n'
import './work-sidebar.css'

/** Opens a settings tool (Notebook, Files, Skills, MCP…) in the side panel. */
export const openTool = (name: 'projects' | 'defter' | 'files' | 'skills' | 'mcp' | 'settings') =>
  window.dispatchEvent(new CustomEvent('atolye-rail-panel', { detail: name }))

const subscribeHash = (listener: () => void) => { window.addEventListener('hashchange', listener); return () => window.removeEventListener('hashchange', listener) }
const useHash = () => useSyncExternalStore(subscribeHash, () => window.location.hash || '#')

/**
 * The one place to move around the Workshop (layout B, chosen 2026-10-08). Inside a project its
 * sections stand together in one block in the project's colour, with the project switcher on top;
 * the Workshop's own screens stay below it. On the Home page and Chats it is a thin rail with the projects' icons.
 * The user arranges it in its edit mode (headings, order, project names and badges) or
 * narrows it to icons; the layout is kept in sidebar-prefs.
 */
export default function WorkSidebar({ entities, project, engine, prototypes, mockups, screenshots, home, query, onQuery, searchRef, onHome, onLeaveProject }: {
  entities: WorkspaceEntity[]
  /** The project being worked on (the open card's project, or its parent's), else the last one chosen. */
  project: WorkspaceEntity | null
  /** Whether that project has an Engine Room; null while it is not known. */
  engine: boolean | null
  prototypes: boolean
  mockups: boolean
  screenshots: boolean
  home: boolean
  query: string
  onQuery: (value: string) => void
  searchRef: RefObject<HTMLInputElement | null>
  onHome: () => void
  /** Forgets the chosen project ("All projects" in the switcher). */
  onLeaveProject: () => void
}) {
  const prefs = useSidebarPrefs()
  const hash = useHash()
  const worknet = hash.startsWith(`#/${WORKNET_ID}`)
  const [editing, setEditing] = useState(false)
  // On the Chats screen the bar is a thin icon rail beside the chat list; widening it there lasts
  // until the user leaves the screen.
  const [netWide, setNetWide] = useState(false)
  // The Home page is laid out beside the same rail: it has every screen on it.
  const ultra = ultraFromHash()
  const railScreen = worknet || ultra || (home && !query.trim())
  if (!railScreen && netWide) setNetWide(false)
  const narrow = (railScreen ? !netWide : prefs.narrow) && !editing
  const { sessions, settings } = useDesktop()
  const waiting = sessions.filter(item => listedChat(item) && (item.activity === 'waiting' || item.unread)).length
  const ultraWaiting = ultraAttention(sessions, settings)
  const projects = sortProjects(entities.filter(item => item.project && item.status !== 'archived'), prefs.projectOrder)
  const inProject = !!project && !railScreen
  // Bağlantılar is about game projects; the Workshop's own project leaves it on its default.
  const readyProject = project && project.project?.kind !== 'workshop' ? project.id : undefined
  // Prototypes, mockups, screenshots and emojis are tabs of Varlıklar (AssetTabs.tsx) since 2026-10-29.
  const assets = hash.split('?')[0].endsWith('/varliklar') || hash.split('?')[0].endsWith('/odul') || prototypes || mockups || screenshots || !!emojiFromHash()
  const mockupRoute = mockupFromHash()
  const mockupsActive = !!mockupRoute && !mockupRoute.project
  const shown = (id: string) => !prefs.hidden.includes(id)
  const setNarrow = (value: boolean) => railScreen ? setNetWide(!value) : updateSidebarPrefs(current => ({ ...current, narrow: value }))
  const search = () => { setNarrow(false); window.setTimeout(() => searchRef.current?.focus(), 0) }
  const block = (id: string) => {
    // The project's own block stays when the user hides the general rows.
    if (!shown(id)) return id === 'nav' && inProject ? <div key={id} className="ws-block"><ProjectBlock project={project!} projects={projects} engine={engine} assets={assets} onLeave={onLeaveProject} /></div> : null
    if (id === 'nav') return <div key={id} className="ws-block">
      <a className={`ws-row${home ? ' active' : ''}`} href="#" onClick={event => { event.preventDefault(); onHome() }} aria-current={home ? 'page' : undefined} title={t('Home page')}><Icon name="home" size={16} /><span>{t('Home page')}</span></a>
      {inProject && <ProjectBlock project={project!} projects={projects} engine={engine} assets={assets} onLeave={onLeaveProject} />}
      <a className={`ws-row${worknet ? ' active' : ''}`} href={`#/${WORKNET_ID}`} aria-current={worknet ? 'page' : undefined} title={waiting ? `${t('Chats')} · ${t('{count} waiting for you', { count: waiting })}` : t('Chats')}><Icon name="chats" size={16} /><span>{inProject ? t('All chats') : t('Chats')}</span>{waiting > 0 && <i className="ws-badge">{waiting}</i>}</a>
      {/* Ultra Takip: many coordinators at a glance (src/desktop/UltraTakip.tsx). */}
      <a className={`ws-row${ultra ? ' active' : ''}`} href={`#/${ULTRA_ID}`} aria-current={ultra ? 'page' : undefined} title={ultraWaiting ? `${t('Ultra Tracking')} · ${t('{count} waiting for you', { count: ultraWaiting })}` : t('Ultra Tracking')}><Icon name="net-down" size={16} /><span>{t('Ultra Tracking')}</span>{ultraWaiting > 0 && <i className="ws-badge">{ultraWaiting}</i>}</a>
      {/* Plan Ağı's list of every plan, for when no project is open. */}
      {!inProject && !railScreen && <a className={`ws-row${planFromHash() ? ' active' : ''}`} href={`#/${PLANS_ID}`} aria-current={planFromHash() ? 'page' : undefined} title={t('Plan Net')}><Icon name="tree" size={16} /><span>{t('Plan Net')}</span></a>}
      {/* Maketler: every screen mockup group (src/desktop/Mockups.tsx); a project's own Mockups tab (?proje=) stays under its Varlıklar. */}
      <a className={`ws-row${mockupsActive ? ' active' : ''}`} href={mockupHash()} aria-current={mockupsActive ? 'page' : undefined} title={t('Mockups')}><Icon name="mockup" size={16} /><span>{t('Mockups')}</span></a>
      {/* Oyun Sesleri: the shared sound library of every game (src/desktop/Sounds.tsx). */}
      <a className={`ws-row${soundsFromHash() ? ' active' : ''}`} href={soundsHash()} aria-current={soundsFromHash() ? 'page' : undefined} title={t('Game Sounds')}><Icon name="sound" size={16} /><span>{t('Game Sounds')}</span></a>
      {/* Telefon Ekranı: the connected phone's screenshots and their shortcut (src/desktop/PhoneScreen.tsx). */}
      <a className={`ws-row${phoneFromHash() ? ' active' : ''}`} href={`#/${PHONE_ID}`} aria-current={phoneFromHash() ? 'page' : undefined} title={t('Phone screen')}><Icon name="phone-shot" size={16} /><span>{t('Phone screen')}</span></a>
      {/* Etiketler: the chat labels and how they look (src/desktop/ChatLabelsPage.tsx). */}
      <a className={`ws-row${chatLabelsFromHash() ? ' active' : ''}`} href={`#/${CHAT_LABELS_ID}`} aria-current={chatLabelsFromHash() ? 'page' : undefined} title={t('Labels')}><Icon name="tag" size={16} /><span>{t('Labels')}</span></a>
      {/* Özellikler: what the Workshop has and uses (src/desktop/Features.tsx). */}
      <a className={`ws-row${featuresFromHash() ? ' active' : ''}`} href={`#/${FEATURES_ID}`} aria-current={featuresFromHash() ? 'page' : undefined} title={t('Features')}><Icon name="skills" size={16} /><span>{t('Features')}</span></a>
      {/* Bağlantılar: install tools and sign in to one's own accounts (Readiness.tsx). */}
      <a className={`ws-row${readyFromHash() ? ' active' : ''}`} href={readyHash(readyProject)} aria-current={readyFromHash() ? 'page' : undefined} title={t('Connections and setup')}><Icon name="check" size={16} /><span>{t('Connections')}</span></a>
    </div>
    if (id === 'projects') return !inProject && projects.length > 0 && <Block key={id} id={id} label={t('My projects')} narrow={narrow}>
      {projects.map(item => <a key={item.id} className="ws-row" href={entityHash(item.id)} title={item.title}><ProjectMark entity={item} /><span>{item.title}</span></a>)}
    </Block>
    const group = prefs.groups.find(item => `g:${item.id}` === id)
    return group ? <PinBlock key={id} group={group} narrow={narrow} /> : null
  }
  return <aside className={`work-sidebar${narrow ? ' ws-narrow' : ''}${editing ? ' ws-editing' : ''}`} aria-label={t('Workshop menu')}>
    <header className="ws-brand">
      {!narrow && <button type="button" className="ws-brand-link" onClick={onHome} title={t('Home')}><BrandLogo size={30} animated={false} /><span><strong>{PRODUCT_NAME}</strong></span></button>}
      {!narrow && <button type="button" className={`ws-head-btn${editing ? ' active' : ''}`} onClick={() => setEditing(value => !value)} aria-pressed={editing} title={t('Edit the menu')}><Icon name="edit" size={15} /></button>}
      <button type="button" className="ws-head-btn" onClick={() => { setEditing(false); setNarrow(!narrow) }} title={narrow ? t('Widen the menu') : t('Icons only')} aria-pressed={narrow}><Icon name="sidebar" size={16} /></button>
    </header>
    {editing ? <nav className="ws-scroll"><SidebarEditor projects={projects} onDone={() => setEditing(false)} /></nav> : <>
      {narrow
        ? <button type="button" className="ws-row ws-search-icon" onClick={search} title={`${t('Search…')}  ( / )`}><Icon name="search" size={16} /></button>
        : <label className="ws-search"><Icon name="search" size={14} /><input ref={searchRef} value={query} onChange={event => onQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { onQuery(''); event.currentTarget.blur() } }} placeholder={`${t('Search…')}  ( / )`} aria-label={t('Search entities')} />{query && <button type="button" onClick={() => onQuery('')} aria-label={t('Clear search')}>×</button>}</label>}
      <nav className="ws-scroll">{prefs.order.map(block)}</nav>
    </>}
    <AppShortcuts />
    <footer className="ws-foot"><FootTools /></footer>
  </aside>
}

/** A heading of the left bar that folds away with a click (remembered); in the narrow bar only a thin line. */
function Block({ id, label, narrow, actions, children }: { id: string; label: string; narrow: boolean; actions?: ReactNode; children: ReactNode }) {
  const folded = useSidebarPrefs().collapsed.includes(id) && !narrow
  return <div className="ws-block">
    {narrow ? <div className="ws-sep" aria-hidden="true" /> : <div className="ws-label">
      <button type="button" className={`ws-label-toggle${folded ? ' folded' : ''}`} onClick={() => setCollapsed(id, !folded)} aria-expanded={!folded}><Icon name="down" size={11} /><span>{label}</span></button>
      {actions}
    </div>}
    {!folded && children}
  </div>
}

/** A heading the user added: pages pinned to it, and + to pin the open page. */
function PinBlock({ group, narrow }: { group: PinGroup; narrow: boolean }) {
  const hash = useHash()
  const [draft, setDraft] = useState<string | null>(null)
  const pinned = group.links.some(link => link.href === hash)
  const guess = () => {
    const crumbs = [...document.querySelectorAll('.topbar .crumb-current')].map(item => item.textContent?.trim()).filter(Boolean)
    return (crumbs.join(' · ') || document.querySelector('main h1')?.textContent?.trim() || t('Home')).slice(0, 60)
  }
  const save = () => {
    const label = draft?.trim()
    if (label) updateGroup(group.id, value => ({ ...value, links: [...value.links, { id: newId(), label, href: hash }] }))
    setDraft(null)
  }
  const action = <button type="button" className="ws-label-action" onClick={() => setDraft(draft === null ? guess() : null)} disabled={pinned} title={pinned ? t('This page is already pinned here') : t('Pin the open page here')} aria-label={t('Pin the open page here')}><Icon name="plus" size={13} /></button>
  return <Block id={`g:${group.id}`} label={groupTitle(group)} narrow={narrow} actions={action}>
    {draft !== null && <form className="ws-pin-form" onSubmit={event => { event.preventDefault(); save() }}>
      <input autoFocus value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setDraft(null) }} maxLength={60} aria-label={t('Link name')} />
      <button type="submit" title={t('Pin')}><Icon name="pin" size={13} /></button>
    </form>}
    {group.links.map(link => <a key={link.id} className={`ws-row${hash === link.href ? ' active' : ''}`} href={link.href} aria-current={hash === link.href ? 'page' : undefined} title={link.label}>
      {link.emoji ? <span className="ws-sub-emoji" aria-hidden="true">{link.emoji}</span> : <Icon name="pin" size={15} />}<span>{link.label}</span>
    </a>)}
    {!group.links.length && draft === null && !narrow && <p className="ws-empty">{t('Press + to pin the open page here.')}</p>}
  </Block>
}

/** The open project's sections, together in its colour, under its switcher. */
function ProjectBlock({ project, projects, engine, assets, onLeave }: { project: WorkspaceEntity; projects: WorkspaceEntity[]; engine: boolean | null; assets: boolean; onLeave: () => void }) {
  const hash = useHash(), path = hash.split('?')[0]
  const tone = useProjectTone(project)
  const { sessions } = useDesktop()
  const { records } = useAssetRecords(project.id)
  const issues = useIssueData()?.issues.filter(item => item.projectId === project.id && !item.suggested && !['done', 'canceled'].includes(item.status)).length
  const chats = sessions.filter(isUnfinished).filter(chat => projectOf(chat.cwd, projects)?.id === project.id).length
  const pages = records?.pages ?? []
  const assetCount = pages.reduce((sum, page) => sum + (page.buildings?.length ?? page.assets.length), 0) || pages.filter(page => !page.buildings).length
  const rows: { href: string; icon: string; label: string; active: boolean; count?: number }[] = [
    { href: entityHash(project.id), icon: 'workspace', label: t('Overview'), active: path === entityHash(project.id) },
    { href: entityHash(project.id, ASSETS_STEP), icon: 'box', label: t('Assets'), active: assets, count: assetCount },
    { href: entityHash(project.id, PLAN_STEP), icon: 'tree', label: t('Plan Net'), active: path.endsWith('/plan') || !!planFromHash() },
    { href: entityHash(project.id, ISSUES_STEP), icon: 'list', label: t('To-do'), active: path.endsWith('/yapilacaklar'), count: issues },
    { href: entityHash(project.id, CHATS_STEP), icon: 'chats', label: t('Chats'), active: path.endsWith('/sohbetler'), count: chats },
    ...(engine ? [{ href: entityHash(project.id, ENGINE_STEP), icon: 'engine', label: t('Engine Room'), active: path.endsWith('/motor') }] : []),
  ]
  return <div className="ws-project" style={{ '--c': tone } as CSSProperties}>
    <ProjectSwitcher projects={projects} current={project} onLeave={onLeave} />
    {rows.map(row => <a key={row.href} className={`ws-row${row.active ? ' active' : ''}`} href={row.href} aria-current={row.active ? 'page' : undefined} title={row.label}><Icon name={row.icon} size={16} /><span>{row.label}</span>{!!row.count && <small className="ws-count">{row.count}</small>}</a>)}
  </div>
}

/** Where picking another project leads: the same section of that project when the open page is one
 * (to-do, assets, prototypes, mockups, Connections), else the project's own page. */
function switchHref(id: string, hash: string) {
  const path = hash.split('?')[0]
  if (path.endsWith('/yapilacaklar')) return entityHash(id, ISSUES_STEP)
  if (path.endsWith('/varliklar')) return entityHash(id, ASSETS_STEP)
  if (path.endsWith('/odul')) return entityHash(id, REWARDS_STEP)
  if (path.endsWith('/plan')) return entityHash(id, PLAN_STEP)
  if (path.endsWith('/sohbetler')) return entityHash(id, CHATS_STEP)
  if (path === `#/${PROTOTYPES_ID}`) return prototypeHash(undefined, id)
  if (path === `#/${MOCKUPS_ID}`) return projectMockupsHash(id)
  if (readyFromHash()) return readyHash(id)
  return entityHash(id)
}

/** The project's badge in the switcher, or the Workshop's when no project is chosen. */
function ProjectSwitcher({ projects, current, onLeave }: { projects: WorkspaceEntity[]; current: WorkspaceEntity | null; onLeave: () => void }) {
  const hash = useHash()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key) }
  }, [open])
  return <div className="ws-switcher" ref={box}>
    <button type="button" className="ws-switch" onClick={() => setOpen(value => !value)} aria-expanded={open} aria-haspopup="menu" title={current ? `${t('Switch project')} · ${current.title}` : t('Switch project')}>
      {current ? <ProjectMark entity={current} /> : <span className="ws-mark ws-mark-home"><Icon name="workspace" size={13} /></span>}
      <span className="ws-switch-text"><strong>{current ? current.title : t('Workshop')}</strong><small>{current ? kindOf(current) : t('All projects')}</small></span>
      <Icon name="down" size={13} />
    </button>
    {open && <div className="ws-menu" role="menu">
      <button type="button" role="menuitem" onClick={() => { setOpen(false); onLeave() }} aria-current={current ? undefined : 'true'}><span className="ws-mark ws-mark-home"><Icon name="workspace" size={13} /></span><span>{t('All projects')}</span></button>
      {projects.map(item => <a key={item.id} role="menuitem" href={switchHref(item.id, hash)} aria-current={current?.id === item.id ? 'true' : undefined} onClick={() => setOpen(false)}><ProjectMark entity={item} /><span>{item.title}</span></a>)}
    </div>}
  </div>
}

export type Inventory = { windows: { process: string }[]; android: { state: string }[]; avds: string[]; tools: Record<string, boolean> }
export const APPS = [
  { id: 'unity-hub', screen: 'unity', label: 'Unity', icon: 'unity', running: (inv: Inventory) => inv.windows.some(item => /^unity( |$)/i.test(item.process) || /^unity hub$/i.test(item.process)), tool: 'unityHub' },
  { id: 'blender', screen: 'blender', label: 'Blender', icon: 'blender', running: (inv: Inventory) => inv.windows.some(item => /^blender$/i.test(item.process)), tool: 'blender' },
  { id: 'emulator', screen: 'emulator', label: 'Emulator', icon: 'phone', running: (inv: Inventory) => inv.android.some(item => item.state === 'device'), tool: 'emulator' },
  { id: 'aseprite', screen: 'aseprite', label: 'Aseprite', icon: 'pixel', running: (inv: Inventory) => inv.windows.some(item => /^aseprite$/i.test(item.process)), tool: 'aseprite' },
] satisfies { id: string; screen: AppKind; label: string; icon: string; running: (inv: Inventory) => boolean; tool: string }[]

export const appIsInstalled = (app: typeof APPS[number], inv: Inventory) => app.id === 'emulator' ? inv.avds.length > 0 && !!inv.tools.emulator : !!inv.tools[app.tool]

/** Unity, Blender, the emulator and Aseprite: a lamp shows what is open; a click shows its live screen
 * in the Workshop (beside the chat on the Chats screen). An app without a window is not opened by the
 * click: agents often use Unity and Blender in the background, so the panel says so and offers to open it. */
function AppShortcuts() {
  const [inventory, setInventory] = useState<Inventory | null>(null)
  const refresh = () => api<Inventory>('/screens').then(setInventory).catch(() => {})
  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 30000)
    window.addEventListener('focus', refresh)
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [])
  const run = (app: typeof APPS[number]) => { showAppScreen(app.screen); void refresh() }
  const { hidden } = useSidebarPrefs()
  const visible = APPS.filter(app => !hidden.includes(`app:${app.id}`))
  if (!visible.length) return null
  return <div className="ws-apps" aria-label={t('Apps')} style={{ '--ws-apps': visible.length } as CSSProperties}>
    {visible.map(app => {
      const running = !!inventory && app.running(inventory)
      const installed = !!inventory && appIsInstalled(app, inventory)
      return <button type="button" key={app.id} className="ws-app" disabled={!inventory || (!running && !installed)} onClick={() => run(app)}
        title={running ? t('{app} is open · show its live screen', { app: t(app.label) }) : installed ? t('{app} is not open · show it in Live screens', { app: t(app.label) }) : t('{app} was not found on this computer', { app: t(app.label) })}>
        <Icon name={app.icon} size={16} /><span>{t(app.label)}</span><i className={running ? 'on' : ''} aria-hidden="true" />
      </button>
    })}
  </div>
}

/** Panels that open beside the work (they used to be listed inside Settings). */
const TOOLS = [
  { id: 'defter', icon: 'defter', label: 'Notebook', hint: 'Project trees, git and search' },
  { id: 'files', icon: 'folder', label: 'Files', hint: 'Workshop folders' },
  { id: 'skills', icon: 'skills', label: 'Skills', hint: 'What the agents know how to do' },
  { id: 'mcp', icon: 'mcp', label: 'MCP', hint: 'Unity, Blender and other servers' },
  { id: 'projects', icon: 'projects', label: 'Projects', hint: 'Add or refresh project folders' },
] as const

function ToolsMenu() {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key) }
  }, [open])
  return <div className="ws-tools" ref={box}>
    <button type="button" className={`ws-tool${open ? ' active' : ''}`} onClick={() => setOpen(value => !value)} aria-expanded={open} aria-haspopup="menu" title={t('Tools')}><Icon name="box" size={17} /></button>
    {open && <div className="ws-menu ws-menu-up" role="menu">{TOOLS.map(tool => <button type="button" role="menuitem" key={tool.id} onClick={() => { setOpen(false); openTool(tool.id) }} title={t(tool.hint)}><Icon name={tool.icon} size={15} /><span>{tool.id === 'mcp' ? 'MCP' : t(tool.label)}</span></button>)}</div>}
  </div>
}

function FootTools() {
  const screensOpen = useLiveScreensOpen()
  useEffect(() => {
    // Ctrl+` opens and closes the live screen window.
    const key = (event: KeyboardEvent) => { if (event.ctrlKey && !event.shiftKey && !event.altKey && event.code === 'Backquote') { event.preventDefault(); toggleLiveScreens() } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  return <>
    <button type="button" className={`ws-tool${screensOpen ? ' active' : ''}`} onClick={() => toggleLiveScreens()} title={`${t('Live screens')} · Ctrl+\``} aria-pressed={screensOpen}><Icon name="screens" size={17} /></button>
    <ToolsMenu />
    <button type="button" className="ws-tool" onClick={() => openTool('settings')} title={t('Settings')}><Icon name="settings" size={17} /></button>
  </>
}
