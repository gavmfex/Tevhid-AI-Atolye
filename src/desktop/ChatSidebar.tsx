import { PRODUCT_NAME } from '@/lib/product'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { api, bringChatBack, onServiceEvent, openChatWindow, reportError, surface, useDesktop } from './client'
import type { ChatMark, ChatSession } from './types'
import { deleteChats } from './ChatLeftovers'
import type { WorkspaceEntity } from '../types'
import { chatActivityLabel, chatPhase } from './chatActivity'
import { chatMarks, chatMarkName, chatMarkColor, MarkIcon, ChatMarks, MarkMenuItems, markOf, hasChatMark } from './chatMarks'
import { chatDragId, chatDragProps, endChatDrag, isChatDrag, setProjectDrag, useChatDragId } from './chatDrag'
import { arrangeChats, ChatFolderMark, moveChatFolder, orderChats, putChatInFolder, removeChatFolder, restoreChatFolders, takeChatOutOfFolder, updateChatFolder, useChatLayout, type ChatFolder } from './chatFolders'
import ChatFolderEditor from './ChatFolderEditor'
import ChatGroupMenu from './ChatGroupMenu'
import SessionLogo from './SessionLogo'
import { BrandMark, Icon } from './Icons'
import ProjectMark from './ProjectMark'
import { PlaceGlyph } from './projectGlyphs'
import { placeOf, projectOf, useChatProjects, type ChatPlace } from './chatProject'
import { listedChat } from './nets'
import { followChat, followsChat, unfollowChat } from './ultra'
import { ConductorMark } from './ConductorMark'
import { nestedOrder } from './ultraSubChats'
import { beyinFlow, useBeyinChat } from './beyinChat'
import { BeyinFace } from './BeyinFace'
import { canBeBeyin, beyinLine, beyinOf, type BeyinLine } from './beyinStatus'
import type { ProjectSplit, SplitSide } from './projectSplit'
import ProjectSettings, { renameProject } from './ProjectSettings'
import { move } from './sidebar-prefs'
import { t } from '../i18n'
import { ChatListTools, useChatListView } from './ChatListTools'
import { useChatRowLabels } from './ChatLabels'
import { chatLabelsIn, matchesFilters, shownGroups, useChatTags } from './chatLabelData'
import './chat-sidebar.css'
import { labelTone } from './labelTone'

// Claude Desktop-like list of every chat beside the chat panel: search, pinned chats and
// one section per working folder (game project). Only chat things live here; projects,
// screens, files, skills, MCP and settings stay on the right-hand rail. The list narrows to
// icons on its own, each side of a split screen apart; that, its width and collapsed sections
// are remembered per computer.
const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* yalnızca bu oturum */ } }
const compactKey = 'atolye.chatSidebar.compact', widthKey = 'atolye.chatSidebar.width', foldedKey = 'atolye.chatSidebar.folded', openedKey = 'atolye.chatSidebar.openProjects'
const readKeys = (key: string) => { try { const saved: unknown = JSON.parse(read(key) || '[]'); return new Set(Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string') : []) } catch { return new Set<string>() } }
export const defaultSidebarWidth = 248
const readWidth = (key: string) => { const stored = Number(read(key)); return Number.isFinite(stored) && stored >= 200 ? Math.min(380, stored) : defaultSidebarWidth }
// One list, or the left side of a split screen, and the right side. A list hidden before 2026-11-05 starts as icons.
const slot = (side?: SplitSide) => side === 'right' ? 'right' : 'main'
const suffix = { main: '', right: '.right' }
const compacts = { main: read(compactKey) === '1' || read('atolye.chatSidebar.open.c') === '0', right: read(compactKey + suffix.right) === '1' }
const widths = { main: readWidth(widthKey), right: readWidth(widthKey + suffix.right) }
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const setChatSidebarCompact = (side: SplitSide | undefined, next: boolean) => { const at = slot(side); if (next === compacts[at]) return; compacts[at] = next; write(compactKey + suffix[at], next ? '1' : '0'); notify() }
export const useChatSidebarCompact = (side?: SplitSide) => useSyncExternalStore(subscribe, () => compacts[slot(side)])
/** The docked panel grows by this much while the list sits beside the chat. */
export const useChatSidebarWidth = (side?: SplitSide) => useSyncExternalStore(subscribe, () => widths[slot(side)])
const setChatSidebarWidth = (side: SplitSide | undefined, next: number) => { const at = slot(side); widths[at] = next; write(widthKey + suffix[at], next === defaultSidebarWidth ? '' : String(next)); notify() }

// Opening/selection is not activity. Input, output and real turn events determine recency.
const touched = (item: ChatSession) => [item.updatedAt, item.lastInputAt, item.lastOutputAt].reduce<string>((latest, value) => value && value > latest ? value : latest, item.createdAt)
const newestFirst = (a: ChatSession, b: ChatSession) => String(touched(b)).localeCompare(String(touched(a)))
const groupLimit = 6
const groupOrderKey = 'atolye.chatSidebar.groupOrder'
const groupMime = 'application/x-atolye-chat-group'
const folderMime = 'application/x-atolye-chat-folder'
// A long chat menu stops above the assistant in the bottom corner, whose picture would take its clicks.
const MENU_FOOT = 96
const pastMiddle = (event: React.DragEvent<HTMLElement>) => { const box = event.currentTarget.getBoundingClientRect(); return event.clientY > box.top + box.height / 2 }
const readGroupOrder = () => {
  try { const saved: unknown = JSON.parse(read(groupOrderKey) || '[]'); return Array.isArray(saved) ? [...new Set(saved.filter((key): key is string => typeof key === 'string'))] : [] }
  catch { return [] }
}

let savedGroupOrder = readGroupOrder()
const setGroupOrder = (next: string[]) => { savedGroupOrder = next; write(groupOrderKey, JSON.stringify(next)); notify() }

interface Group extends ChatPlace { items: ChatSession[] }
// Like Claude Code's status filter: the chats at work, and the ones waiting for an answer or with a result to read.
// Each flag has its own group too: a flagged chat shows under its flag only, beside its live state.
type Filter = 'all' | 'working' | 'waiting' | ChatMark
const inFilter = (item: ChatSession, filter: Filter) => filter === 'working' || filter === 'waiting' ? filterOf(item) === filter : filter !== 'all' && hasChatMark(item, filter)
const filterOf = (item: ChatSession): Filter => { const phase = chatPhase(item); return phase === 'working' || phase === 'starting' ? 'working' : phase === 'waiting' || phase === 'unread' ? 'waiting' : 'all' }

function stateOf(item: ChatSession) {
  const working = item.status === 'running' && item.activity === 'working'
  if (working) return 'working'
  if (item.unread) return 'unread'
  if (item.status === 'running' && item.activity === 'waiting') return 'waiting'
  return item.open ? 'open' : 'idle'
}

function ChatRow({ item, selected, faded, agentLabel, agentColor, choose, menuOpen, setMenu, project, arrange, dropProps, dropLine, widen, beyin, depth = 0 }: {
  item: ChatSession; selected: boolean; agentLabel: string; agentColor?: string; choose: (item: ChatSession, beside?: boolean) => void
  menuOpen: boolean; setMenu: (id: string | null) => void
  /** Open in the side-by-side view but not the pane in use. */
  faded?: boolean
  /** Shown in lists that mix projects (pinned, search results). */
  project?: WorkspaceEntity
  /** Menu items that place the chat in its list and groups; only lists the user arranges have them. */
  arrange?: ReactNode
  dropProps?: HTMLAttributes<HTMLDivElement>
  /** Where a chat dragged over this row would land. */
  dropLine?: 'before' | 'after'
  /** On the icons-only list: its name needs the wide list to be typed in. */
  widen?: () => void
  /** The Beyin chat in its own section: "Beyin" and what it is doing, in two lines. */
  beyin?: BeyinLine
  /** A sub-chat (opened by the chat above it, ultraSubChats.ts) sits indented under its opener. */
  depth?: number
}) {
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(item.name)
  const tags = useChatTags()
  const rowLabels = useChatRowLabels(item, tags, !!widen || !!beyin)
  const inWindow = !!useDesktop().settings.chatWindows?.includes(item.id)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [menuAt, setMenuAt] = useState({ left: 8, top: 8 })
  const placeMenu = (left: number, top: number) => setMenuAt({ left: Math.max(8, Math.min(left, window.innerWidth - 218)), top: Math.max(8, top) })
  // The row's own bin: the first click arms it (red), the second deletes.
  const [binArmed, setBinArmed] = useState(false)
  const patch = (value: Record<string, unknown>) => api(`/sessions/${item.id}`, value, 'PATCH').catch(reportError)
  const startRename = () => { widen?.(); setName(item.name); setRenaming(true); if (menuOpen) setMenu(null) }
  async function rename(event: React.FormEvent) {
    event.preventDefault(); setRenaming(false)
    if (name.trim() && name.trim() !== item.name) await patch({ name: name.trim() })
  }
  if (renaming) return <form className="side-chat renaming" onSubmit={rename}><span className="side-agent idle" style={{ color: item.tabColor || agentColor }}><SessionLogo session={item} size={14} /></span><input autoFocus value={name} maxLength={100} onFocus={event => event.currentTarget.select()} onChange={event => setName(event.target.value)} onBlur={rename} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setRenaming(false) } }} aria-label={t('Chat name')} /></form>
  const state = stateOf(item), mark = markOf(item)
  const armedText = t('Click again to delete')
  // Always "Beyin" with its badge; the chat's own name goes in the tooltip when it is another one.
  const beyinTitle = beyin && [`${t('Beyin')} · ${beyin.text}`, item.name.trim().toLocaleLowerCase('tr') !== t('Beyin').toLocaleLowerCase('tr') ? t('Chat: {name}', { name: item.name }) : '', `${agentLabel} · ${chatActivityLabel(item)}`, item.cwd].filter(Boolean).join('\n')
  // The icons-only list shows a number under the dot: Beyin's questions, or its team at work.
  const beyinCount = beyin ? beyin.tone === 'waiting' ? beyin.questions : beyin.tone === 'working' ? beyin.team : 0 : 0
  return <div style={mark || depth ? { ...(mark ? { '--mark': chatMarkColor(mark) } : {}), ...(depth ? { '--sub-depth': Math.min(depth, 3) } : {}) } as CSSProperties : undefined} data-mark={mark?.id} data-chat-id={item.id} data-sub-depth={depth || undefined} className={`side-chat ${depth ? 'side-chat-sub ' : ''}${beyin ? `side-beyin-row ${beyin.tone}` : ''} ${rowLabels.node ? 'with-labels' : ''} ${selected ? 'selected' : ''} ${faded ? 'faded' : ''} ${menuOpen ? 'menu-open' : ''} ${binArmed ? 'bin-armed' : ''} ${dropLine ? `drop-${dropLine}` : ''}`} {...dropProps} onMouseLeave={() => setBinArmed(false)} onKeyDown={event => { if (event.key === 'F2') { event.preventDefault(); startRename() } }} onContextMenu={event => { event.preventDefault(); placeMenu(event.clientX, event.clientY); setConfirmDelete(false); setMenu(item.id) }}>
    {beyin ? <button className="side-chat-open" onClick={event => choose(item, event.ctrlKey || event.metaKey)} title={beyinTitle || undefined} aria-label={`${t('Beyin')} · ${beyin.text}`} aria-current={selected ? 'true' : undefined}>
      <span className="side-beyin-face"><BeyinFace state={beyin.face} size={20} /></span>
      <span className="side-beyin-text"><strong><span>{t('Beyin')}</span><ConductorMark chat={item} /><ChatMarks chat={item} />{inWindow && <span className="side-chat-out"><Icon name="external" size={12} /></span>}</strong><small><i />{beyin.text}</small></span>
      {beyin.questions > 0 && <span className="side-beyin-count" title={t('{n} questions waiting', { n: beyin.questions })}>{beyin.questions}</span>}
      <span className="side-beyin-dot" aria-hidden="true"><i />{beyinCount > 0 && <b>{beyinCount}</b>}</span>
    </button>
    : <button className="side-chat-open" {...chatDragProps(item.id)} onClick={event => choose(item, event.ctrlKey || event.metaKey)} onDoubleClick={event => { if (!event.ctrlKey && !event.metaKey) startRename() }} title={`${item.name}\n${agentLabel} · ${chatActivityLabel(item)}\n${project ? `${project.title} · ` : ''}${item.cwd}\n${t('Double click or F2 to rename')}`} aria-current={selected ? 'true' : undefined}>
      <span className={`side-agent ${state}`} style={{ color: item.tabColor || agentColor }}><SessionLogo session={item} size={14} /></span>
      {project && <ProjectMark entity={project} small />}<span className="side-chat-name">{item.name}</span>{item.doing && chatPhase(item) === 'working' && <span className="side-chat-doing" title={item.doing}>{item.doing}</span>}{inWindow && <span className="side-chat-out" title={t('Open in its own window · click to show')}><Icon name="external" size={12} /></span>}<ConductorMark chat={item} /><ChatMarks chat={item} />{rowLabels.node}
    </button>}
    {!beyin && <button className={`side-chat-bin${binArmed ? ' armed' : ''}`} onClick={() => { if (!binArmed) { setBinArmed(true); return } setBinArmed(false); void deleteChats([item.id]) }} onBlur={() => setBinArmed(false)} title={binArmed ? armedText : t('Delete chat')} aria-label={binArmed ? armedText : t('Delete {name}', { name: item.name })}><Icon name="trash" size={14} /></button>}
    <button className="side-chat-more" onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); placeMenu(rect.right - 210, rect.bottom + 4); setConfirmDelete(false); setMenu(menuOpen ? null : item.id) }} aria-label={t('Options for {name}', { name: item.name })} aria-expanded={menuOpen}><Icon name="more" size={15} /></button>
    {menuOpen && <div className="side-menu" role="menu" ref={element => { if (element) element.style.top = `${Math.max(8, Math.min(menuAt.top, window.innerHeight - element.offsetHeight - MENU_FOOT))}px` }} style={{ position: 'fixed', ...menuAt, right: 'auto', width: 210, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }} onClick={() => setMenu(null)}>
      <MarkMenuItems chat={item} />
      <hr />
      <button role="menuitem" onClick={startRename}>{t('Rename chat')}</button>
      <button role="menuitem" onClick={() => patch({ pinned: !item.pinned })}>{item.pinned ? t('Unpin') : t('Pin')}</button>
      {item.agent !== 'shell' && (followsChat(item.id) ? <button role="menuitem" onClick={() => unfollowChat(item.id)}>{t('Remove from Command Center')}</button> : <button role="menuitem" onClick={() => followChat(item.id)}>{t('Follow in Command Center')}</button>)}
      {canBeBeyin(item) && <button role="menuitem" onClick={() => patch({ conductor: !item.conductor })}>{item.conductor ? t('Remove the Beyin mark') : t('Make this the Beyin chat')}</button>}
      {arrange}
      <button role="menuitem" onClick={() => void (inWindow ? bringChatBack(item.id) : openChatWindow(item.id))}>{inWindow ? t('Bring back to the Workshop') : t('Open in its own window')}</button>
      <button role="menuitem" onClick={() => api('/reveal', { path: item.cwd }).catch(reportError)}>{t('Show working folder')}</button>
      {item.open && <button role="menuitem" onClick={() => api(`/sessions/${item.id}`, {}, 'DELETE').catch(reportError)}>{t('Close chat · keep in History')}</button>}
      <button role="menuitem" onClick={() => void patch({ archived: true })}>{t('Archive · stays in History')}</button>
      <button role="menuitem" className={`danger${confirmDelete ? ' armed' : ''}`} onClick={event => {
        // The first click asks; the second deletes the chat from the list and History.
        if (!confirmDelete) { event.stopPropagation(); setConfirmDelete(true); return }
        void deleteChats([item.id])
      }}>{confirmDelete ? t('Click again to delete') : t('Delete chat')}</button>
    </div>}
  </div>
}

/** A project group's name typed in place, as a chat's name is; Enter or leaving the box saves it. */
function GroupRename({ project, done }: { project: WorkspaceEntity; done: () => void }) {
  const [name, setName] = useState(project.title)
  const commit = () => { done(); renameProject(project, name).catch(reportError) }
  return <form className="side-group-rename" onSubmit={event => { event.preventDefault(); commit() }}>
    <ProjectMark entity={project} small /><input autoFocus value={name} maxLength={120} onFocus={event => event.currentTarget.select()} onChange={event => setName(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); done() } }} aria-label={t('Project name')} />
  </form>
}

/** A chat group's name typed in place, as a project's name is. */
function FolderRename({ folder, done }: { folder: ChatFolder; done: () => void }) {
  const [name, setName] = useState(folder.title)
  const commit = () => { done(); if (name.trim()) updateChatFolder(folder.id, { title: name.trim() }) }
  return <form className="side-group-rename" onSubmit={event => { event.preventDefault(); commit() }}>
    <ChatFolderMark named folder={folder} /><input autoFocus value={name} maxLength={60} onFocus={event => event.currentTarget.select()} onChange={event => setName(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); done() } }} aria-label={t('Group name')} />
  </form>
}

/** The first click asks; the second deletes the group, and its chats go back to the project's list. */
function FolderDelete({ id }: { id: string }) {
  const [armed, setArmed] = useState(false)
  return <button role="menuitem" className={`danger${armed ? ' armed' : ''}`} onClick={event => {
    if (!armed) { event.stopPropagation(); setArmed(true); return }
    removeChatFolder(id)
  }}><Icon name="trash" size={15} /><span>{armed ? t('Click again to delete') : t('Delete group · chats stay in the project')}</span></button>
}

/** The group heading's own bin, as a chat row's: the first click arms it (red), the second deletes the group. */
function FolderBin({ folder }: { folder: ChatFolder }) {
  const [armed, setArmed] = useState(false)
  const label = armed ? t('Click again to delete · chats stay in the project') : t('Delete group {name}', { name: folder.title })
  return <button className={`side-group-add side-folder-bin${armed ? ' armed' : ''}`} onClick={() => { if (!armed) { setArmed(true); return } setArmed(false); removeChatFolder(folder.id) }} onBlur={() => setArmed(false)} onMouseLeave={() => setArmed(false)} title={label} aria-label={label}><Icon name="trash" size={13} /></button>
}

/** One of the lists the user arranges: a project's chats outside groups, or a group's. */
interface ChatList { key: string; folder: string | null; place: string; items: ChatSession[]; folders: ChatFolder[] }

/** The project on the right side: its name in the list's top bar, the other projects in a menu under it. */
function ProjectPick({ current, places, pick }: { current: ChatPlace; places: ChatPlace[]; pick: (path: string) => void }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => { if (!(event.target as HTMLElement | null)?.closest('.side-project-pick')) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', dismiss); window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('pointerdown', dismiss); window.removeEventListener('keydown', escape) }
  }, [open])
  const mark = (place: ChatPlace) => place.project ? <ProjectMark entity={place.project} small /> : <Icon name="chats" size={13} />
  const shown = places.some(item => item.key === current.key) ? places : [current, ...places]
  return <div className="side-project-pick">
    <button className="side-project-button" onClick={() => setOpen(value => !value)} title={current.path} aria-label={t('Project on this side')} aria-haspopup="menu" aria-expanded={open}>{mark(current)}<span>{current.title}</span><Icon name="down" size={12} /></button>
    {open && <div className="side-menu side-project-menu" role="menu" onClick={() => setOpen(false)}>
      {shown.map(item => <button key={item.key} role="menuitemradio" aria-checked={item.key === current.key} className={item.key === current.key ? 'selected' : ''} title={item.path} onClick={() => pick(item.path)}>{mark(item)}<span>{item.title}</span>{item.key === current.key && <Icon name="check" size={13} />}</button>)}
    </div>}
  </div>
}

export default function ChatSidebar({ selectedId, besideId, focusedId, choose, newChat, showHistory, close, overlay, focusSearch, beside, projectSplit, side, compact = false, askSearch }: {
  selectedId?: string; choose: (id: string) => void; beside?: (id: string) => void; newChat: (cwd?: string, folder?: string) => void; showHistory: () => void; close: () => void; overlay: boolean
  /** The chat open on the right in the side-by-side view, and the pane last used of the two. */
  besideId?: string; focusedId?: string
  /** Changes when Ctrl+K asks for the search box. */
  focusSearch: number
  /** Two projects side by side: the right list shows only its project, the left every other one. */
  projectSplit?: ProjectSplit; side?: SplitSide
  /** Icons only; `close` then widens it, and `askSearch` widens it to its search box. */
  compact?: boolean; askSearch?: () => void
}) {
  const state = useDesktop()
  const groupOrder = useSyncExternalStore(subscribe, () => savedGroupOrder)
  const layout = useChatLayout()
  const [dragOver, setDragOver] = useState<string | null>(null)
  // The row a dragged chat would land beside, and the chat group being dragged, renamed and edited.
  const [dropAt, setDropAt] = useState<{ chat: string; after: boolean } | null>(null)
  const draggedFolder = useRef<ChatFolder | null>(null)
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null)
  const [folderSettings, setFolderSettings] = useState<string | null>(null)
  const [creatingFolder, setCreatingFolder] = useState<{ place: string; chat?: string } | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const projects = useChatProjects()
  const [menu, setMenu] = useState<string | null>(null)
  // A project group's menu, the group being renamed and the project whose settings are open (Claude Code's project menu).
  const [groupMenu, setGroupMenu] = useState<string | null>(null)
  const [groupMenuAt, setGroupMenuAt] = useState({ left: 8, top: 8 })
  const [renamingGroup, setRenamingGroup] = useState<string | null>(null)
  const [settingsFor, setSettingsFor] = useState<string | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  // Chat groups are open until folded. Projects (concept C, 2026-11-28) are one counted line until opened: `opened` and
  // `folded` keep the user's own choice; a project with neither is open only when it is the list's only one or holds the
  // chat in view.
  const [folded, setFolded] = useState<Set<string>>(() => readKeys(foldedKey))
  const [opened, setOpened] = useState<Set<string>>(() => readKeys(openedKey))
  // Groups the service removed as empty, for one "Undo" (chat-layout.mjs); only one list of a split screen offers it.
  const [swept, setSwept] = useState<ChatFolder[]>([])
  const draggingId = useChatDragId()
  const width = useChatSidebarWidth(side)
  const search = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLElement>(null)

  useEffect(() => { write(foldedKey, JSON.stringify([...folded].slice(-100))) }, [folded])
  useEffect(() => { write(openedKey, JSON.stringify([...opened].slice(-100))) }, [opened])
  useEffect(() => {
    if (side === 'right') return
    let timer = 0
    const stop = onServiceEvent(event => {
      if (event.type !== 'chat-groups-swept' || !event.swept?.length) return
      setSwept(event.swept); window.clearTimeout(timer); timer = window.setTimeout(() => setSwept([]), 8000)
    })
    return () => { stop(); window.clearTimeout(timer) }
  }, [side])
  // A name is typed in the wide list.
  useEffect(() => { if (compact && (renamingGroup || renamingFolder)) close() }, [compact, renamingGroup, renamingFolder, close])
  useEffect(() => { if (focusSearch) { search.current?.focus(); search.current?.select() } }, [focusSearch])
  useEffect(() => {
    if (!menu) return
    const dismiss = (event: PointerEvent) => { if (!(event.target as HTMLElement | null)?.closest('.side-chat.menu-open')) setMenu(null) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(null) }
    window.addEventListener('pointerdown', dismiss); window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('pointerdown', dismiss); window.removeEventListener('keydown', escape) }
  }, [menu])
  useEffect(() => {
    if (!groupMenu) return
    const dismiss = (event: PointerEvent) => { if (!(event.target as HTMLElement | null)?.closest('.side-group-menu, .side-group-more')) setGroupMenu(null) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setGroupMenu(null) }
    const resize = () => setGroupMenu(null)
    window.addEventListener('pointerdown', dismiss); window.addEventListener('keydown', escape); window.addEventListener('resize', resize)
    return () => { window.removeEventListener('pointerdown', dismiss); window.removeEventListener('keydown', escape); window.removeEventListener('resize', resize) }
  }, [groupMenu])
  useEffect(() => {
    const clear = () => { setDropAt(null); setDragOver(null) }
    window.addEventListener('dragend', clear); window.addEventListener('drop', clear)
    return () => { window.removeEventListener('dragend', clear); window.removeEventListener('drop', clear) }
  }, [])

  // The same chats as the Workshop's left bar: a branch closed on the Work net, or a closed net, has left
  // the list (search still finds it, like History).
  const scope = side === 'right' ? projectSplit?.sideAt(side)?.place : undefined
  const scopeKey = scope?.key
  // The project open on the right is only in the right list.
  const rightKey = side === 'left' ? projectSplit?.sideAt('right')?.place.key : undefined
  const inScope = useCallback((item: ChatSession) => { const key = placeOf(item.cwd, projects, state.repo, state.scratch).key; return scopeKey ? key === scopeKey : key !== rightKey }, [scopeKey, rightKey, projects, state.repo, state.scratch])
  // The Beyin chat has its own section above the filters (maket: workspace/maketler/atolye/sohbetler-beyin-satiri.html, B):
  // shown whatever the filter, out of its project's list. The right side of a split screen leaves it to the left.
  const beyinChat = beyinOf(state.sessions), beyinId = beyinChat?.id
  const beyin = side === 'right' ? null : beyinChat
  const beyinTalk = useBeyinChat(beyin)
  const beyinItems = useMemo(() => beyinTalk.messages ? beyinFlow(beyinTalk.messages, beyinTalk.working, beyinTalk.queue) : null, [beyinTalk.messages, beyinTalk.working, beyinTalk.queue])
  const beyinStatus = useMemo(() => beyin ? beyinLine(beyin, state.sessions, beyinItems) : null, [beyin, state.sessions, beyinItems])
  const listed = useMemo(() => state.sessions.filter(item => listedChat(item) && inScope(item) && item.id !== beyinId), [state.sessions, inScope, beyinId])
  const groups = useMemo(() => {
    // A chat in a project's folder (or a folder inside it) goes under that project, a chat without a project
    // under "No project"; others under their own folder.
    const byKey = new Map<string, Group>()
    for (const item of listed.filter(item => !item.pinned)) {
      const place = placeOf(item.cwd, projects, state.repo, state.scratch)
      if (!byKey.has(place.key)) byKey.set(place.key, { ...place, items: [] })
      byKey.get(place.key)!.items.push(item)
    }
    // An empty saved group still has a home, even when every chat there was archived or pinned.
    for (const folder of layout.folders) {
      if (byKey.has(folder.place) || (scopeKey ? folder.place !== scopeKey : folder.place === rightKey)) continue
      const chat = state.sessions.find(item => placeOf(item.cwd, projects, state.repo, state.scratch).key === folder.place)
      const place = placeOf(chat?.cwd || folder.place, projects, state.repo, state.scratch)
      if (place.key === folder.place) byKey.set(place.key, { ...place, items: [] })
    }
    const list = [...byKey.values()]
    for (const group of list) group.items.sort(newestFirst)
    // Activity only reorders chats inside a group. New groups follow the saved ones.
    return list.sort((a, b) => {
      const ai = groupOrder.indexOf(a.key), bi = groupOrder.indexOf(b.key)
      if (ai !== bi) return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi)
      return a.title.localeCompare(b.title, 'tr') || a.key.localeCompare(b.key)
    })
  }, [listed, state.repo, state.scratch, state.sessions, projects, groupOrder, layout.folders, scopeKey, rightKey])
  useEffect(() => {
    const missing = groups.map(group => group.key).filter(key => !groupOrder.includes(key))
    if (missing.length) {
      const next = [...groupOrder, ...missing]
      setGroupOrder(next)
    }
  }, [groups, groupOrder])
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === groupOrderKey) setGroupOrder(readGroupOrder()) }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  const moveGroup = (from: string, to: string) => {
    if (from === to) return
    const next = [...new Set([...groupOrder, ...groups.map(group => group.key)])]
    const source = next.indexOf(from), target = next.indexOf(to)
    if (source < 0 || target < 0) return
    next.splice(source, 1); next.splice(target, 0, from)
    setGroupOrder(next)
  }
  const listView = useChatListView()
  const placeKeyOf = useCallback((item: ChatSession) => placeOf(item.cwd, projects, state.repo, state.scratch).key, [projects, state.repo, state.scratch])
  const faceted = !compact && listView.filtered
  const passes = (item: ChatSession) => !faceted || matchesFilters(item, listView.filters, placeKeyOf)
  const count = (id: Exclude<Filter, 'all'>) => listed.filter(item => inFilter(item, id) && passes(item)).length
  // The icons-only list has the two states; a flag or a search chosen on the wide list waits there.
  const shownFilter: Filter = compact && filter !== 'working' && filter !== 'waiting' ? 'all' : filter
  const filtered = shownFilter === 'all' && !faceted ? [] : listed.filter(item => (shownFilter === 'all' || inFilter(item, shownFilter)) && passes(item)).sort(newestFirst)
  const tags = useChatTags()
  const groupedBy = !compact && !faceted && shownFilter === 'all' ? listView.groupBy : 'place'
  const markSections = () => [...chatMarks().filter(mark => !mark.tag).map(mark => ({ key: mark.id, name: chatMarkName(mark), glyph: mark.icon, tone: mark.tone, items: listed.filter(item => item.mark === mark.id).sort(newestFirst) })), { key: 'none', name: t('No status'), glyph: 'tag', tone: 'muted', items: listed.filter(item => !item.mark).sort(newestFirst) }]
  const areaSections = () => { const area = shownGroups(tags).find(group => group.id === 'area'); return area ? [...tags.labels.filter(label => label.group === 'area').map(label => ({ key: label.id, name: label.name, glyph: label.glyph, tone: label.color, items: listed.filter(item => item.labels?.includes(label.id)).sort(newestFirst) })), { key: 'none', name: t('No area'), glyph: 'tag', tone: 'muted', items: listed.filter(item => !chatLabelsIn(item, tags, 'area').length).sort(newestFirst) }] : [] }
  const otherSections = (groupedBy === 'status' ? markSections() : groupedBy === 'area' ? areaSections() : []).filter(section => section.items.length)
  const pinned = useMemo(() => listed.filter(item => item.pinned).sort(newestFirst), [listed])
  const q = compact ? '' : query.trim().toLowerCase()
  const results = q ? state.sessions.filter(item => inScope(item) && `${item.name} ${item.cwd} ${item.preview || ''}`.toLowerCase().includes(q)).sort(newestFirst) : []
  const agentLabel = (item: ChatSession) => state.agents.find(agent => agent.id === item.agent)?.label || item.agent
  const agentColor = (item: ChatSession) => state.agents.find(agent => agent.id === item.agent)?.color

  // Ctrl+click opens the chat beside the one in view, as in Claude Code.
  async function openChat(item: ChatSession, side = false) {
    if (opening) return
    setMenu(null)
    const show = () => { if (side && beside) beside(item.id); else choose(item.id); if (overlay) close() }
    if (item.open && item.status === 'running') { show(); return }
    setOpening(item.id)
    try { await api(`/sessions/${item.id}/resume`, {}); show() }
    catch (error) { reportError(error) } finally { setOpening(null) }
  }
  const toggleFold = (key: string) => setFolded(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })
  const selectedPlace = useMemo(() => { const item = state.sessions.find(chat => chat.id === selectedId); return item ? placeOf(item.cwd, projects, state.repo, state.scratch).key : null }, [state.sessions, selectedId, projects, state.repo, state.scratch])
  const projectOpen = (key: string) => opened.has(key) || (!folded.has(key) && (groups.length === 1 || key === selectedPlace))
  const setProjectOpen = (key: string, open: boolean) => {
    setOpened(current => { const next = new Set(current); if (open) next.add(key); else next.delete(key); return next })
    setFolded(current => { const next = new Set(current); if (open) next.delete(key); else next.add(key); return next })
  }
  // A chat can be placed only among its own project's chats; a pinned one stays under Pinned.
  const draggedTo = (event: React.DragEvent, place: string) => {
    if (!isChatDrag(event)) return undefined
    const item = listed.find(chat => chat.id === chatDragId())
    return item && !item.pinned && placeOf(item.cwd, projects, state.repo, state.scratch).key === place ? item : undefined
  }
  const nudge = (item: ChatSession, list: ChatList, step: number) => {
    const ids = list.items.map(chat => chat.id), from = ids.indexOf(item.id)
    orderChats(item.id, list.folder, list.key, move(ids, from, from + step))
    if (from + step >= groupLimit) setExpanded(current => new Set(current).add(list.key))
  }
  const newFolder = (key: string, chat?: ChatSession) => {
    setCreatingFolder({ place: key, chat: chat?.id })
    setGroupMenu(null)
  }
  const openGroupMenu = (key: string, button: HTMLElement) => {
    const box = button.getBoundingClientRect()
    setGroupMenuAt({ left: box.left, top: box.bottom + 6 })
    setGroupMenu(groupMenu === key ? null : key)
  }
  const arrange = (item: ChatSession, list: ChatList) => {
    const index = list.items.indexOf(item)
    return <>
      <hr />
      <button role="menuitem" disabled={index === 0} onClick={() => nudge(item, list, -1)}>{t('Move up')}</button>
      <button role="menuitem" disabled={index === list.items.length - 1} onClick={() => nudge(item, list, 1)}>{t('Move down')}</button>
      {list.folders.filter(folder => folder.id !== list.folder).map(folder => <button key={folder.id} role="menuitem" className="side-folder-item" onClick={() => putChatInFolder(item.id, folder.id)}><ChatFolderMark named folder={folder} /><span>{t('Move to {name}', { name: folder.title })}</span></button>)}
      {list.folder && <button role="menuitem" onClick={() => takeChatOutOfFolder(item.id, list.place)}>{t('Take out of the group')}</button>}
      <button role="menuitem" onClick={() => newFolder(list.place, item)}>{t('Move to a new group')}</button>
      <hr />
    </>
  }
  const rowDrop = (item: ChatSession, list: ChatList): HTMLAttributes<HTMLDivElement> => ({
    onDragOver: event => {
      if (!draggedTo(event, list.place)) return
      event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'
      const after = pastMiddle(event)
      setDragOver(null); setDropAt(current => current?.chat === item.id && current.after === after ? current : { chat: item.id, after })
    },
    onDrop: event => {
      const dragged = draggedTo(event, list.place)
      if (!dragged) return
      event.preventDefault(); event.stopPropagation()
      if (dragged.id !== item.id) {
        const ids = list.items.map(chat => chat.id).filter(id => id !== dragged.id)
        ids.splice(ids.indexOf(item.id) + (pastMiddle(event) ? 1 : 0), 0, dragged.id)
        orderChats(dragged.id, list.folder, list.key, ids)
      }
      setDropAt(null); endChatDrag(false)
    },
  })
  const row = (item: ChatSession, list: ChatList, depth = 0) => <ChatRow key={item.id} depth={depth} item={item} selected={(item.id === selectedId || item.id === besideId) && item.open} faded={!!besideId && item.id !== focusedId} agentLabel={agentLabel(item)} agentColor={agentColor(item)} choose={openChat} menuOpen={menu === item.id} setMenu={setMenu} arrange={arrange(item, list)} dropProps={rowDrop(item, list)} dropLine={dropAt?.chat === item.id && item.id !== chatDragId() ? (dropAt.after ? 'after' : 'before') : undefined} widen={compact ? close : undefined} />
  const listRows = (given: ChatList) => {
    // Each sub-chat right under the chat that opened it, indented (ultraSubChats.ts).
    const nested = nestedOrder(given.items), list = { ...given, items: nested.map(entry => entry.item) }
    const all = expanded.has(list.key)
    return <>{(all ? nested : nested.slice(0, groupLimit)).map(({ item, depth }) => row(item, list, depth))}{list.items.length > groupLimit && <button className="side-show-more" title={all ? t('Show less') : t('Show all ({count})', { count: list.items.length - groupLimit })} onClick={() => setExpanded(current => { const next = new Set(current); if (all) next.delete(list.key); else next.add(list.key); return next })}>{compact ? (all ? '−' : `+${list.items.length - groupLimit}`) : all ? t('Show less') : t('Show all ({count})', { count: list.items.length - groupLimit })}</button>}</>
  }
  // Pinned chats and search results mix projects, so each row shows its project's badge.
  const mixedRow = (item: ChatSession) => <ChatRow key={item.id} item={item} selected={(item.id === selectedId || item.id === besideId) && item.open} faded={!!besideId && item.id !== focusedId} agentLabel={agentLabel(item)} agentColor={agentColor(item)} choose={openChat} menuOpen={menu === item.id} setMenu={setMenu} project={projectOf(item.cwd, projects)} widen={compact ? close : undefined} />
  const resize = (event: React.PointerEvent<HTMLDivElement>) => {
    const element = panel.current
    if (!element || overlay) return
    event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId)
    const startX = event.clientX, start = element.getBoundingClientRect().width
    let next = start
    const move = (moved: PointerEvent) => { next = Math.round(Math.min(380, Math.max(200, start + moved.clientX - startX))); element.style.width = `${next}px` }
    const end = () => { setChatSidebarWidth(side, next); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end)
  }
  const nav = (icon: string, label: string, action: () => void, hint: string) =>
    <button className="side-nav-item" onClick={() => { action(); if (overlay) close() }} title={`${label} · ${hint}`}><Icon name={icon} size={16} /><span>{label}</span><kbd>{hint}</kbd></button>
  const openCount = state.sessions.filter(item => item.open).length
  // The heading's handle and its name both drag: within the list they reorder, onto the chat area they split the screen.
  const groupDrag = (group: Group) => ({
    draggable: true,
    onDragStart: (event: React.DragEvent) => { event.dataTransfer.setData(groupMime, group.key); event.dataTransfer.effectAllowed = 'move'; setProjectDrag(group.path) },
    onDragEnd: () => { setDragOver(null); setProjectDrag(null) },
  })
  const folderDrag = (folder: ChatFolder) => ({
    draggable: true,
    onDragStart: (event: React.DragEvent) => { event.dataTransfer.setData(folderMime, folder.id); event.dataTransfer.effectAllowed = 'move'; draggedFolder.current = folder },
    onDragEnd: () => { setDragOver(null); draggedFolder.current = null },
  })
  // A chat group inside a project: it looks and works as the project's heading does, and takes chats dragged onto it.
  const folderSection = (group: Group, folder: ChatFolder, items: ChatSession[], siblings: ChatFolder[], index: number) => {
    const isFolded = folded.has(folder.id)
    return <section key={folder.id} data-folder={folder.id} className={`side-section side-folder${isFolded ? ' folded' : ''}${dragOver === folder.id ? ' group-drop' : ''}`}
      onDragOver={event => {
        const accepts = draggedTo(event, group.key) || (event.dataTransfer.types.includes(folderMime) && draggedFolder.current?.place === group.key)
        if (!accepts) return
        event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; setDropAt(null); setDragOver(folder.id)
      }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(null) }}
      onDrop={event => {
        const chat = draggedTo(event, group.key), from = event.dataTransfer.getData(folderMime)
        if (!chat && !from) return
        event.preventDefault(); event.stopPropagation(); setDragOver(null)
        if (chat) { if (layout.homes[chat.id] !== folder.id) putChatInFolder(chat.id, folder.id); endChatDrag(false) } else if (draggedFolder.current?.place === group.key) moveChatFolder(from, folder.id)
      }}>
      <h3 onContextMenu={event => { event.preventDefault(); event.stopPropagation(); setGroupMenuAt({ left: event.clientX, top: event.clientY }); setGroupMenu(folder.id) }}><button className="side-group-drag" {...folderDrag(folder)} title={t('Drag to reorder groups')} aria-label={t('Drag to reorder groups')}>&#x283f;</button>{renamingFolder === folder.id ? <FolderRename folder={folder} done={() => setRenamingFolder(null)} /> : <button className="side-group-toggle" {...folderDrag(folder)} onClick={() => toggleFold(folder.id)} onDoubleClick={() => setRenamingFolder(folder.id)} onKeyDown={event => { if (event.key === 'F2') { event.preventDefault(); setRenamingFolder(folder.id) } }} aria-expanded={!isFolded} title={compact ? folder.title : t('Double click or F2 to rename')}><ChatFolderMark named folder={folder} /><span>{folder.title}</span><small className="side-folder-count">{items.length}</small><Icon name={isFolded ? 'arrow' : 'down'} size={12} /></button>}
        <button className="side-group-move" disabled={index === 0} onClick={() => moveChatFolder(folder.id, siblings[index - 1].id)} title={t('Move {name} up', { name: folder.title })} aria-label={t('Move {name} up', { name: folder.title })}>&uarr;</button>
        <button className="side-group-move" disabled={index === siblings.length - 1} onClick={() => moveChatFolder(folder.id, siblings[index + 1].id)} title={t('Move {name} down', { name: folder.title })} aria-label={t('Move {name} down', { name: folder.title })}>&darr;</button>
        <FolderBin folder={folder} />
        <button className="side-group-add side-folder-settings" onClick={() => setFolderSettings(folder.id)} title={t('Edit group {name}', { name: folder.title })} aria-label={t('Edit group {name}', { name: folder.title })} aria-haspopup="dialog"><Icon name="settings" size={14} /></button>
        <button className="side-group-add" onClick={() => newChat(group.path, folder.id)} title={t('New chat in {folder}', { folder: folder.title })} aria-label={t('New chat in {folder}', { folder: folder.title })}><Icon name="plus" size={14} /></button>
        {groupMenu === folder.id && <ChatGroupMenu at={groupMenuAt} title={folder.title} close={() => setGroupMenu(null)}>
          <button role="menuitem" onClick={() => setRenamingFolder(folder.id)}><Icon name="pencil" size={15} />{t('Rename group')}</button>
          <button role="menuitem" onClick={() => setFolderSettings(folder.id)}><Icon name="settings" size={15} />{t('Group settings')}</button>
          <hr />
          <button role="menuitem" onClick={() => newChat(group.path, folder.id)}><Icon name="compose" size={15} />{t('New chat in {folder}', { folder: folder.title })}</button>
          <FolderDelete id={folder.id} />
        </ChatGroupMenu>}</h3>
      {/* An empty group is just its heading; the drop box shows while one of this project's chats is being dragged. */}
      {!isFolded && (items.length ? listRows({ key: folder.id, folder: folder.id, place: group.key, items, folders: siblings }) : draggingId && listed.some(item => item.id === draggingId && !item.pinned && placeKeyOf(item) === group.key) && <div className="side-empty side-folder-empty"><span>{t('Drag chats here')}</span></div>)}
    </section>
  }

  return <aside className={`chat-sidebar${overlay ? ' overlay' : ''}${compact ? ' compact' : ''}`} ref={panel} style={overlay || compact ? undefined : { width }} aria-label={t('All chats')}>
    <div className="side-top">
      <button className="desk-icon" onClick={close} title={compact ? t('Widen the chat list') : t('Narrow the chat list')} aria-label={compact ? t('Widen the chat list') : t('Narrow the chat list')} aria-pressed={compact}><Icon name="sidebar" size={17} /></button>
      {scope && projectSplit ? <ProjectPick current={scope} places={projectSplit.places} pick={path => projectSplit.setPlace('right', path)} /> : <span className="side-title">{t('Chats')}</span>}
      {side === 'left' && projectSplit && <button className="desk-icon" onClick={() => projectSplit.setStacked(!projectSplit.stacked)} title={projectSplit.stacked ? t('Show the projects side by side') : t('Show the projects one above the other')} aria-label={projectSplit.stacked ? t('Show the projects side by side') : t('Show the projects one above the other')}><Icon name={projectSplit.stacked ? 'columns' : 'rows'} size={15} /></button>}
      {side && projectSplit && <button className="desk-icon side-project-close" onClick={() => projectSplit.close(side)} title={t('Close this side')} aria-label={t('Close this side')}><Icon name="close" size={15} /></button>}
      <button className="desk-icon side-top-new" onClick={() => newChat()} title={`${t('New chat')} · Ctrl+Shift+T`} aria-label={t('New chat')}><Icon name="compose" size={16} /></button>
    </div>
    {compact ? <button className="side-nav-item side-search-icon" onClick={askSearch} title={`${t('Search chats')} · Ctrl+K`} aria-label={t('Search chats')}><Icon name="search" size={16} /></button> : <label className="side-search"><Icon name="search" size={14} /><input ref={search} value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setQuery(''); search.current?.blur() } if (event.key === 'Enter' && results[0]) void openChat(results[0]) }} placeholder={t('Search')} aria-label={t('Search chats')} spellCheck={false} /><kbd>Ctrl K</kbd></label>}
    <nav className="side-nav" aria-label={t('Shortcuts')}>
      {nav('plus', t('New chat'), () => newChat(), 'Ctrl+Shift+T')}
      {nav('history', t('History'), showHistory, 'Ctrl+Shift+H')}
    </nav>
    {beyin && beyinStatus && <section className="side-beyin" aria-label={t('Beyin')}>
      <ChatRow item={beyin} beyin={beyinStatus} selected={(beyin.id === selectedId || beyin.id === besideId) && beyin.open} faded={!!besideId && beyin.id !== focusedId} agentLabel={agentLabel(beyin)} agentColor={agentColor(beyin)} choose={openChat} menuOpen={menu === beyin.id} setMenu={setMenu} widen={compact ? close : undefined} />
    </section>}
    {compact && listed.length > 0 && <div className="side-dots" role="radiogroup" aria-label={t('Show chats')}>
      {([['working', t('At work')], ['waiting', t('Needs you')]] as const).map(([id, label]) => <button key={id} role="radio" aria-checked={filter === id} className={`side-dot ${id}`} onClick={() => setFilter(filter === id ? 'all' : id)} title={label} aria-label={label}><i />{count(id) > 0 && <b>{count(id)}</b>}</button>)}
    </div>}
    {!compact && !q && listed.length > 0 && <div className="side-filters" role="radiogroup" aria-label={t('Show chats')}>
      {/* Two tracks (maket: workspace/maketler/atolye/sohbet-filtre-satiri.html, A): the state, then each flag as its own button. */}
      <div className="side-track">{([['all', t('All')], ['working', t('At work')], ['waiting', t('Needs you')]] as const).map(([id, label]) =>
        <button key={id} role="radio" aria-checked={filter === id} className={`side-filter ${id}`} onClick={() => setFilter(id)}
          title={id === 'waiting' ? t('Waiting for your answer or approval, or a result you have not read') : id === 'working' ? label : undefined}>
          {id !== 'all' && <i />}<span>{label}</span>{id !== 'all' && count(id) > 0 && <b>{count(id)}</b>}
        </button>)}</div>
      <div className="side-track flags">{chatMarks().filter(mark => !mark.quiet).map(mark => {
        const on = filter === mark.id, n = count(mark.id)
        // A second click on the chosen flag shows every chat again.
        return <button key={mark.id} role="radio" aria-checked={on} className={`side-filter mark${n ? '' : ' empty'}`} style={labelTone(mark.tone)} onClick={() => setFilter(on ? 'all' : mark.id)}
          title={chatMarkName(mark)} aria-label={chatMarkName(mark)}><MarkIcon mark={mark} size={14} />{n > 0 && <b>{n}</b>}</button>
      })}</div>
      <ChatListTools view={listView} places={groups.map(group => ({ key: group.key, title: group.title }))} shown={listed.filter(item => (shownFilter === 'all' || inFilter(item, shownFilter)) && passes(item)).length} total={listed.length} placeOfChat={placeKeyOf} />
    </div>}
    <div className="side-scroll" onScroll={() => { if (groupMenu) setGroupMenu(null) }}>
      {q ? <section className="side-section"><h3>{t('Results')}</h3>{results.map(mixedRow)}{!results.length && <p className="side-empty">{t('No matching conversations.')}</p>}</section>
      : shownFilter !== 'all' || faceted ? <section className="side-section">{filtered.map(mixedRow)}{!filtered.length && <p className="side-empty">{faceted ? <>{t('No chat matches this filter.')} <button type="button" className="ct-clear" onClick={() => listView.setFilters({})}>{t('Clear the filter')}</button></> : filter === 'working' ? t('No chat is working right now.') : filter === 'waiting' ? t('Nothing is waiting for you.') : t('No chat has this flag.')}</p>}</section>
      : otherSections.length ? otherSections.map(section => <section key={section.key} className="side-section"><h3 className="side-section-title" style={{ '--c': `var(--tag-${section.tone})` } as CSSProperties}><Icon name={section.glyph} size={13} /><span>{section.name}</span><b style={{ marginLeft: 'auto', fontWeight: 500 }}>{section.items.length}</b></h3>{section.items.map(mixedRow)}</section>) : <>
        {pinned.length > 0 && <section className="side-section"><h3 title={t('Pinned')}>{compact ? <Icon name="pin" size={13} /> : t('Pinned')}</h3>{pinned.map(mixedRow)}</section>}
        {groups.map((group, index) => {
          const isFolded = !projectOpen(group.key)
          const live = group.items.some(item => filterOf(item) === 'waiting') ? 'waiting' : group.items.some(item => filterOf(item) === 'working') ? 'working' : null
          const arranged = arrangeChats(group.key, group.items, layout)
          const siblings = arranged.folders.map(entry => entry.folder)
          return <section key={group.key} data-place={group.key} className={`side-section side-project${isFolded ? ' folded' : ' open'}${dragOver === group.key ? ' group-drop' : ''}`}
            onDragOver={event => { if (event.dataTransfer.types.includes(groupMime) || draggedTo(event, group.key)) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDropAt(null); setDragOver(group.key) } }}
            onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(null) }}
            onDrop={event => {
              const from = event.dataTransfer.getData(groupMime), chat = draggedTo(event, group.key)
              if (from) { event.preventDefault(); event.stopPropagation(); moveGroup(from, group.key); setDragOver(null) }
              else if (chat) { event.preventDefault(); event.stopPropagation(); if (layout.homes[chat.id]) takeChatOutOfFolder(chat.id, group.key); setDragOver(null); endChatDrag(false) }
            }}>
            <h3 onContextMenu={event => { event.preventDefault(); setGroupMenuAt({ left: event.clientX, top: event.clientY }); setGroupMenu(group.key) }}><button className="side-group-drag" {...groupDrag(group)} title={t('Drag to reorder, or onto the chat area to open it beside another project')} aria-label={t('Drag to reorder groups')}>&#x283f;</button>{renamingGroup === group.key && group.project ? <GroupRename project={group.project} done={() => setRenamingGroup(null)} /> : <button className="side-group-toggle" {...groupDrag(group)} onClick={() => setProjectOpen(group.key, isFolded)} onDoubleClick={() => { if (group.project) setRenamingGroup(group.key) }} onKeyDown={event => { if (event.key === 'F2' && group.project) { event.preventDefault(); setRenamingGroup(group.key) } }} aria-expanded={!isFolded} title={compact ? group.title : group.scratch ? t('Chats without a project: {folder}', { folder: group.path }) : group.project ? `${group.path}
${t('Double click or F2 to rename')}` : group.path}><Icon name={isFolded ? 'arrow' : 'down'} size={12} className="side-fold-arrow" />{group.project ? <ProjectMark entity={group.project} small /> : <PlaceGlyph name={group.scratch ? 'chat' : 'folder'} />}<span>{group.title}</span>{live && <i className={`side-project-live ${live}`} title={live === 'waiting' ? t('A chat here is waiting for you') : t('A chat here is at work')} />}<small className="side-project-count" title={t('{n} chats', { n: group.items.length })}>{group.items.length}</small></button>}
              <button className="side-group-move" disabled={index === 0} onClick={() => moveGroup(group.key, groups[index - 1].key)} title={t('Move {name} up', { name: group.title })} aria-label={t('Move {name} up', { name: group.title })}>&uarr;</button>
              <button className="side-group-move" disabled={index === groups.length - 1} onClick={() => moveGroup(group.key, groups[index + 1].key)} title={t('Move {name} down', { name: group.title })} aria-label={t('Move {name} down', { name: group.title })}>&darr;</button>
              <button className="side-group-add side-group-more" onClick={event => openGroupMenu(group.key, event.currentTarget)} title={t('Options for {name}', { name: group.title })} aria-label={t('Options for {name}', { name: group.title })} aria-expanded={groupMenu === group.key}><Icon name="more" size={14} /></button>
              <button className="side-group-add side-group-create" onClick={() => newFolder(group.key)} title={t('New chat group in {name}', { name: group.title })} aria-label={t('New chat group in {name}', { name: group.title })} aria-haspopup="dialog"><Icon name="folder" size={14} /><Icon name="plus" size={8} /></button>
              <button className="side-group-add" onClick={() => newChat(group.path)} title={t('New chat in {folder}', { folder: group.title })} aria-label={t('New chat in {folder}', { folder: group.title })}><Icon name="plus" size={14} /></button>
              {groupMenu === group.key && <ChatGroupMenu at={groupMenuAt} title={group.title} close={() => setGroupMenu(null)}>
                <button role="menuitem" onClick={() => newFolder(group.key)}><Icon name="folder" size={15} />{t('New chat group')}</button>
                {projectSplit && side !== 'right' && projectSplit.partnerOf(group) && <button role="menuitem" onClick={() => { projectSplit.setStacked(false); if (side) projectSplit.setPlace('right', group.path); else projectSplit.open(group.path, 'right') }}><Icon name="columns" size={15} />{t('Open beside another project')}</button>}
                {projectSplit && side !== 'right' && projectSplit.partnerOf(group) && <button role="menuitem" onClick={() => { projectSplit.setStacked(true); if (side) projectSplit.setPlace('right', group.path); else projectSplit.open(group.path, 'right') }}><Icon name="rows" size={15} />{t('Open below another project')}</button>}
                {group.project && <button role="menuitem" onClick={() => setRenamingGroup(group.key)}><Icon name="pencil" size={15} />{t('Rename project')}</button>}
                {group.project && <button role="menuitem" onClick={() => setSettingsFor(group.project!.id)}><Icon name="settings" size={15} />{t('Project settings')}</button>}
                <hr />
                <button role="menuitem" onClick={() => newChat(group.path)}><Icon name="compose" size={15} />{t('New chat in {folder}', { folder: group.title })}</button>
                <button role="menuitem" onClick={() => api('/reveal', { path: group.path }).catch(reportError)}><Icon name="folder" size={15} />{t('Show folder')}</button>
              </ChatGroupMenu>}</h3>
            {!isFolded && <>{arranged.folders.map((entry, position) => folderSection(group, entry.folder, entry.items, siblings, position))}{listRows({ key: group.key, folder: null, place: group.key, items: arranged.loose, folders: siblings })}</>}
          </section>
        })}
        {!state.sessions.length && <p className="side-empty">{t('Your chats will be listed here, grouped by project.')}</p>}
      </>}
    </div>
    {swept.length > 0 && !compact && <div className="side-swept" role="status">
      <Icon name="trash" size={14} /><span>{swept.length === 1 ? t('Empty group removed') : t('{n} empty groups removed', { n: swept.length })}</span>
      <button type="button" onClick={() => { restoreChatFolders(swept); setSwept([]) }} title={t('Bring the group back')}>{t('Undo')}</button>
    </div>}
    <footer className="side-footer">
      <span className="side-avatar" title={compact ? t('{count} open · {total} chats', { count: openCount, total: state.sessions.length }) : undefined}><BrandMark size={20} /></span>
      <span className="side-who"><strong>{PRODUCT_NAME}</strong><small>{t('{count} open · {total} chats', { count: openCount, total: state.sessions.length })}</small></span>
      {surface === 'chats' && <button className="desk-icon" onClick={() => api('/window', { window: 'workspace', action: 'show' }).catch(reportError)} title={t('Show Workspace')} aria-label={t('Show Workspace')}><Icon name="workspace" size={16} /></button>}
    </footer>
    {settingsFor && projects.some(item => item.id === settingsFor) && <ProjectSettings entity={projects.find(item => item.id === settingsFor)!} close={() => setSettingsFor(null)} />}
    {(creatingFolder || folderSettings && layout.folders.some(item => item.id === folderSettings)) && (() => {
      const folder = layout.folders.find(item => item.id === folderSettings)
      const place = creatingFolder?.place || folder!.place
      return <ChatFolderEditor key={creatingFolder ? `new:${place}` : folder!.id} folder={creatingFolder ? undefined : folder} place={place} placeTitle={groups.find(group => group.key === place)?.title || place} chats={listed.filter(item => !item.pinned && placeKeyOf(item) === place)} initialChat={creatingFolder?.chat} close={() => { setCreatingFolder(null); setFolderSettings(null) }} created={id => { setProjectOpen(place, true); setFolded(current => { const next = new Set(current); next.delete(id); return next }) }} />
    })()}

    {!overlay && !compact && <div className="side-resizer" role="separator" aria-orientation="vertical" aria-label={t('Resize the chat list')} onPointerDown={resize} onDoubleClick={() => { setChatSidebarWidth(side, defaultSidebarWidth); if (panel.current) panel.current.style.width = `${defaultSidebarWidth}px` }} />}
  </aside>
}
