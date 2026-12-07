import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceEntity } from '../types'
import { ASSETS_STEP, entityHash } from '../lib/route'
import { api, isDesktop, reportError, useDesktop } from './client'
import MakCard from '../components/MakCard'
import { CardDialog } from './CardDialog'
import type { ChatSession } from './types'
import { AgentLogo, Icon } from './Icons'
import SessionLogo from './SessionLogo'
import ProjectMark from './ProjectMark'
import { BrainBadge } from './BrainDialog'
import { ProjectSettingsButton } from './ProjectSettings'
import BuildPanel from './BuildPanel'
import './roles.css'
import { t } from '../i18n'
import './projects.css'

export type ProjectSection = 'summary' | 'engine' | 'assets' | 'issues'

const folderKey = (value: string) => value.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase()
const kindLabel: Record<string, string> = { unity: 'Unity', godot: 'Godot', expo: 'Expo', 'react-native': 'React Native', node: 'Node', folder: 'Folder', workshop: 'Workshop' }
const projectLabel = (project: NonNullable<WorkspaceEntity['project']>) => `${t(kindLabel[project.kind] || project.kind)}${project.version ? ` ${project.version}` : ''}`

/** Chats whose working folder is this project (or a folder inside it). */
function useProjectChats(path: string) {
  const { sessions } = useDesktop()
  const root = folderKey(path)
  return sessions.filter(item => item.open !== false && (folderKey(item.cwd) === root || folderKey(item.cwd).startsWith(root + '\\')))
}

/** `chat: false` on the project page: the agent is chosen when a chat is opened, so no Claude/Codex/Task buttons. */
export function ProjectActions({ entity, compact = false, chat = true, children }: { entity: WorkspaceEntity; compact?: boolean; chat?: boolean; children?: ReactNode }) {
  const project = entity.project!
  const { agents, connected } = useDesktop()
  const [busy, setBusy] = useState('')
  const run = (key: string, action: () => Promise<unknown>) => { setBusy(key); action().catch(reportError).finally(() => setBusy('')) }
  const work = (agent: 'claude' | 'codex') => run(agent, () => api<ChatSession>('/sessions', { agent, cwd: project.path }))
  const available = (id: string) => agents.find(item => item.id === id)?.available
  if (!isDesktop) return null
  return <div className={`project-actions${compact ? ' compact' : ''}`}>
    {chat && (['claude', 'codex'] as const).filter(available).map(agent => <button key={agent} className="project-work" disabled={!connected || !!busy} onClick={() => work(agent)} title={t('Open a new {agent} chat in this project folder', { agent: agent === 'claude' ? 'Claude' : 'Codex' })}><AgentLogo agent={agent} size={14} />{t(agent === 'claude' ? 'Work with Claude' : 'Work with Codex')}</button>)}
    {project.kind === 'unity' && <button disabled={!!busy} onClick={() => run('editor', () => api(`/projects/${encodeURIComponent(entity.id)}/editor`, {}))} title={t('Open in the matching Unity editor version')}><Icon name="play" size={13} />{busy === 'editor' ? t('Opening…') : t('Open in Unity')}</button>}
    {chat && <RoleMenu entity={entity} disabled={!connected || !!busy} start={role => run(role, () => api<ChatSession>('/sessions', { role, cwd: project.path, name: entity.title }))} />}
    {children}
    <button disabled={!!busy} onClick={() => run('folder', () => api('/reveal', { path: project.path }))} title={project.path}><Icon name="folder" size={13} />{t('Folder')}</button>
    {/* The Workshop's own guides are not managed by the Project Brain, and it has no game logs. */}
    {project.kind !== 'workshop' && <BrainBadge entity={entity} />}
    {!compact && project.kind !== 'workshop' && <ErrorsButton entity={entity} />}
    <button className="desk-icon" disabled={!!busy} onClick={() => run('refresh', () => api(`/projects/${encodeURIComponent(entity.id)}/refresh`, {}))} title={t('Refresh the project summary')} aria-label={t('Refresh the project summary')}><Icon name="refresh" size={13} /></button>
    <ProjectSettingsButton entity={entity} />
  </div>
}

/** Tucked away on the project page: the same short error summary agents get from the hatalar tool. */
function ErrorsButton({ entity }: { entity: WorkspaceEntity }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  const load = useCallback(() => { setLoading(true); api<{ text: string }>(`/projects/${encodeURIComponent(entity.id)}/errors`).then(value => setText(value.text)).catch(error => setText(error instanceof Error ? error.message : String(error))).finally(() => setLoading(false)) }, [entity.id])
  useEffect(() => {
    if (!open) return
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [open])
  return <>
    <button className="desk-icon project-errors" onClick={() => { setOpen(true); load() }} title={t('Error summary (what the agents read)')} aria-label={t('Error summary (what the agents read)')}><Icon name="terminal" size={13} /></button>
    {open && createPortal(<div className="desk-scrim brain-scrim" onClick={() => setOpen(false)}><div className="desk-dialog brain-dialog errors-dialog" role="dialog" aria-label={t('Error summary')} onClick={event => event.stopPropagation()}>
      <div className="desk-dialog-heading"><div><span className="desk-eyebrow">{entity.title}</span><h2>{t('Error summary')}</h2></div><button type="button" className="desk-icon" onClick={() => setOpen(false)} aria-label={t('Close')}><Icon name="close" /></button></div>
      <p className="brain-help">{t('Recent errors from Unity, build logs and Android, without repeats. Agents get exactly this when they run the hatalar tool; nothing is added to chats on its own.')}</p>
      <pre className="errors-text">{loading && !text ? t('Reading logs…') : text}</pre>
      <div className="brain-actions"><button type="button" onClick={load} disabled={loading}>{loading ? t('Reading logs…') : t('Refresh')}</button><button type="button" onClick={() => setOpen(false)}>{t('Close')}</button></div>
    </div></div>, document.body)}
  </>
}

/** Start a chat for a kind of work; the role table in Settings decides the agent, model and MCP servers. */
function RoleMenu({ entity, disabled, start }: { entity: WorkspaceEntity; disabled: boolean; start: (role: string) => void }) {
  const { settings } = useDesktop()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key) }
  }, [open])
  const roles = settings.roles || []
  if (!roles.length) return null
  return <div className="role-menu" ref={box}>
    <button disabled={disabled} onClick={() => setOpen(value => !value)} aria-expanded={open} title={t('Start a chat for a kind of work in {name}', { name: entity.title })}><Icon name="bolt" size={13} />{t('Task')} ▾</button>
    {open && <div className="role-menu-list" role="menu">{roles.map(role => <button key={role.id} role="menuitem" onClick={() => { setOpen(false); start(role.id) }}>
      <AgentLogo agent={role.agent} size={14} /><span>{role.name}<small>{role.agent === 'claude' ? 'Claude' : 'Codex'}{role.model !== 'auto' ? ` · ${role.model}` : ''}{role.mcp ? ` · ${role.mcp.length ? role.mcp.join(', ') : t('no MCP')}` : ''}</small></span>
    </button>)}</div>}
  </div>
}

function ProjectChats({ path }: { path: string }) {
  const chats = useProjectChats(path)
  if (!chats.length) return null
  return <div className="project-chats">{chats.slice(0, 4).map(chat => <button key={chat.id} onClick={() => api(`/sessions/${chat.id}/focus`, {}).catch(reportError)} title={t('Show this chat')}><SessionLogo session={chat} size={13} /><span>{chat.name}</span></button>)}{chats.length > 4 && <small>+{chats.length - 4}</small>}</div>
}

export default function ProjectCard({ entity, cards = 0 }: { entity: WorkspaceEntity; cards?: number }) {
  const project = entity.project!
  return <div className={`mak-card project-card${entity.pinned ? ' pinned' : ''}`} data-entity={entity.id}>
    <a className="project-card-link" href={entityHash(entity.id)}>
      <div className="card-top"><span className="chip"><span aria-hidden="true">{project.kind === 'workshop' ? '\u{1F6E0}\u{FE0F}' : '\u{1F3AE}'}</span>{projectLabel(project)}</span>{entity.pinned && <span className="chip chip-pin">{t('pinned')}</span>}{cards > 0 && <span className="chip project-card-count">{t(cards === 1 ? '{count} card' : '{count} cards', { count: cards })}</span>}</div>
      <h3 className="card-title">{entity.title}</h3>
      <p className="project-path" title={project.path}>{project.path}</p>
    </a>
    {isDesktop && <ProjectChats path={project.path} />}
    <ProjectActions entity={entity} compact />
  </div>
}

/** A project on the desktop home (layout B): the compact button card, one line of facts. Its
 * actions (work with Claude, open in Unity…) are on the project page. */
export function ProjectTile({ entity, cards = 0 }: { entity: WorkspaceEntity; cards?: number }) {
  const project = entity.project!
  const chats = useProjectChats(project.path)
  const working = chats.filter(chat => chat.status === 'running' && chat.activity === 'working').length
  const facts = [projectLabel(project), cards > 0 ? t(cards === 1 ? '{count} card' : '{count} cards', { count: cards }) : '', chats.length ? t(chats.length === 1 ? '{count} chat' : '{count} chats', { count: chats.length }) : ''].filter(Boolean).join(' · ')
  return <a className="project-tile" href={entityHash(entity.id)} data-kind={project.kind} title={project.path}>
    <span className="project-tile-mark" aria-hidden="true"><ProjectMark entity={entity} size={26} /></span>
    <span className="project-tile-body"><strong>{entity.title}</strong><small>{facts}</small></span>
    {working > 0 && <span className="project-tile-live" title={t('An agent is working')} />}
    <span className="project-tile-go" aria-hidden="true">›</span>
  </a>
}

/** Cards that belong to a project (`parent`), in the order they were made. Cards moved to the
 * Assets screen (`assetCategory`) are shown there instead. */
const projectCards = (entity: WorkspaceEntity, entities: WorkspaceEntity[]) =>
  entities.filter(item => item.parent === entity.id && item.status !== 'archived' && !item.assetCategory)

export const hasProjectCards = (entity: WorkspaceEntity, entities: WorkspaceEntity[]) => projectCards(entity, entities).length > 0

/** The project's own cards (those not moved into an asset category), at the top of its Assets
 * screen. There is no separate Cards tab any more; nothing shows when there are none. */
export function ProjectShelf({ entity, entities }: { entity: WorkspaceEntity; entities: WorkspaceEntity[] }) {
  const cards = projectCards(entity, entities)
  if (!cards.length) return null
  return <div className="project-home project-shelf">
    <div className="section-head">
      <span className="section-title">{'\u{1F5C2}\u{FE0F}'} {t('Project cards')}</span>
      <span className="section-count">{cards.length}</span>
    </div>
    <div className="card-grid">{cards.map(card => <MakCard key={card.id} entity={card} />)}</div>
  </div>
}

/** Adds a card to the project; it appears on the Assets screen. */
function NewCardButton({ entity, categories }: { entity: WorkspaceEntity; categories: string[] }) {
  const [creating, setCreating] = useState(false)
  return <>
    <button className="project-new-card" onClick={() => setCreating(true)} title={t('Add a card to this project; it appears on the Assets screen')}>+ {t('New card')}</button>
    {creating && <CardDialog parent={entity} categories={categories} close={() => setCreating(false)} />}
  </>
}

/** Shown above a project's pages: the headline and small actions, the project's open chats, its
 * sections as tabs, and on the Engine Room (or Assets, when there is none) the build recipes. */
export function ProjectBar({ entity, categories, section = null, engine = null }: { entity: WorkspaceEntity; categories?: string[]; section?: ProjectSection | null; engine?: boolean | null }) {
  const build = section === 'engine' || (section === 'assets' && engine === false)
  return <div className="project-bar">
    <div className="project-bar-top"><ProjectHeadline entity={entity} /><ProjectActions entity={entity} chat={false}>{categories && <NewCardButton entity={entity} categories={categories} />}</ProjectActions></div>
    <ProjectChats path={entity.project!.path} />
    {build && <BuildPanel entity={entity} />}
  </div>
}

/** The project as one line: kind and description (the name is in the top bar; the summary is the first tab). */
function ProjectHeadline({ entity }: { entity: WorkspaceEntity }) {
  const project = entity.project!
  return <div className="project-headline" title={entity.description || undefined}>
    <span className="project-headline-kind">{projectLabel(project)}</span>
    {entity.description && !entity.description.startsWith(projectLabel(project)) && <span className="project-headline-text">{entity.description}</span>}
  </div>
}

/** Shown above a card that belongs to a project: the way back to that project. */
export function ParentBar({ entity, entities }: { entity: WorkspaceEntity; entities: WorkspaceEntity[] }) {
  const parent = entities.find(item => item.id === entity.parent)
  if (!parent) return null
  return <div className="project-bar parent-bar"><a className="parent-link" href={`${entityHash(parent.id, ASSETS_STEP)}?dosyalar=1`}>← {parent.title}</a><span className="parent-note">{t('Card in this project')}</span></div>
}
