import { PRODUCT_NAME } from '@/lib/product'
import { ChatHeaderTags, ChatTagRow } from './ChatLabels'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { api, bringChatBack, onServiceEvent, openChatWindow, reportError, selectChat, sendEvent, useDesktop, windowAction, windowLabel } from './client'
import type { ChatSession } from './types'
import { AgentLogo, Icon, BrandMark } from './Icons'
import { TurnUndo } from './TurnUndo'
import { ChangesView } from './ChangesView'
import { ChatHandoff } from './Handoff'
import { deleteChats } from './ChatLeftovers'
import TerminalPane from './TerminalPane'
import AgentChat from './AgentChat'
import ChatSignatureMark from './ChatSignatureMark'
import { chatSignature } from './chatSignature'
import SessionLogo from './SessionLogo'
import UltraFollow from './UltraFollow'
import { chatActivityLabel } from './chatActivity'
import ChatHeadline from './ChatHeadline'
import PromptLibrary from './PromptLibrary'
import ChatSidebar, { setChatSidebarCompact, useChatSidebarCompact, useChatSidebarWidth } from './ChatSidebar'
import { requestNewChat, takeNewChat, type NewChatRequest } from './dock'
import ChatStart from './ChatStart'
import { clearStartDraft, keepStartOpen, reopenedStart, type StartSlot } from './chatStartDraft'
import ChatTitle from './ChatTitle'
import { MarkButtons } from './chatMarks'
import ChatKeys from './ChatKeys'
import LiveScreens, { useLiveScreensOpen, useSideHost } from './LiveScreens'
import { orderedChats, tabColors } from './chatOrder'
import { addChatDropHandler, chatDragProps, dropPartAt, endChatDrag, isChatDrag, moveChatDrag, useChatDrag, useProjectDrag } from './chatDrag'
import { ProjectDropZone, useProjectSplit, type ProjectSplit, type SplitSide } from './projectSplit'
import ProjectMark from './ProjectMark'
import { placeOf, projectOf, useChatProjects } from './chatProject'
import { t } from '../i18n'
import type { WorkspaceEntity } from '../types'
import { reportLine } from './closingReport'
import './projects.css'

/** Where a chat works: its project's badge and name, the Workshop, "No project", else the folder's name. */
function ChatPlace({ cwd, projects }: { cwd: string; projects: WorkspaceEntity[] }) {
  const { repo, scratch } = useDesktop()
  const place = placeOf(cwd, projects, repo, scratch)
  return <span className="chat-place" title={cwd}>{place.project && <ProjectMark entity={place.project} small />}<span>{place.title}</span></span>
}

/** A chat in the trash: what it was, and when it was deleted. */
type TrashedChat = ChatSession & { deletedAt: string }
type OutsideChat = { id: string; cwd: string; title: string; last: string; updatedAt: string }
const TRASH_DAYS = 7
const dayOf = (at: string) => new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' })
const clearedOn = (deletedAt: string) => dayOf(new Date(Date.parse(deletedAt) + TRASH_DAYS * 86400000).toISOString())

function History({ close, choose, start = 'all' }: { close: () => void; choose: (id: string) => void; start?: string }) {
  const state = useDesktop()
  const projects = useChatProjects()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState(start)
  const [opening, setOpening] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  // Several chats at once: "Select" puts a box on each one, and the bar at the bottom acts on the ticked ones.
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [bulkArmed, setBulkArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  // Deleted chats wait in the trash for a week; the service clears them after that.
  const [trash, setTrash] = useState<TrashedChat[]>([])
  const loadTrash = useCallback(() => { api<{ chats: TrashedChat[] }>('/chats/trash').then(value => setTrash(value.chats)).catch(reportError) }, [])
  useEffect(() => { loadTrash(); return onServiceEvent(event => { if (event.type === 'chat-trash') loadTrash() }) }, [loadTrash])
  const inTrash = filter === 'trash'
  // Claude Code conversations started outside the workshop (a terminal, VS Code): continued here as visual chats.
  const outside = filter === 'outside'
  const [elsewhere, setElsewhere] = useState<OutsideChat[] | null>(null)
  useEffect(() => { if (outside && !elsewhere) api<{ conversations: OutsideChat[] }>('/claude-conversations').then(value => setElsewhere(value.conversations)).catch(error => { reportError(error); setElsewhere([]) }) }, [outside, elsewhere])
  const continueOutside = async (item: OutsideChat) => {
    if (opening) return
    setOpening(item.id)
    try { const made = await api<ChatSession>('/claude-conversations/continue', item); choose(made.id); close() } catch (error) { reportError(error) } finally { setOpening(null) }
  }
  const outsideShown = (elsewhere || []).filter(item => `${item.title} ${item.last} ${item.cwd}`.toLocaleLowerCase('tr').includes(query.toLocaleLowerCase('tr')))
  const matches = (item: ChatSession) => `${item.name} ${item.agent} ${item.cwd} ${item.preview || ''}`.toLowerCase().includes(query.toLowerCase())
  const items: ChatSession[] = inTrash ? trash.filter(matches) : [...state.sessions].filter(item => (filter === 'all' || (filter === 'pinned' ? item.pinned : filter === 'archived' ? item.archived : item.agent === filter)) && matches(item)).sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.updatedAt).localeCompare(String(a.updatedAt)))
  const ticked = items.filter(item => picked.has(item.id)).map(item => item.id)
  const showFilter = (value: string) => { setFilter(value); setPicked(new Set()); setBulkArmed(false) }
  const stopSelecting = () => { setSelecting(false); setPicked(new Set()); setBulkArmed(false) }
  const tick = (id: string) => { setBulkArmed(false); setPicked(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next }) }
  async function open(item: ChatSession) {
    if (opening) return
    setOpening(item.id)
    try { if (!item.open || item.status !== 'running') await api(`/sessions/${item.id}/resume`, {}); choose(item.id); close() }
    catch (error) { reportError(error) } finally { setOpening(null) }
  }
  async function act(path: string, body: object) {
    setBusy(true)
    try { await api(path, body); stopSelecting(); loadTrash() } catch (error) { reportError(error) } finally { setBusy(false) }
  }
  const removeTicked = () => {
    if (!bulkArmed) { setBulkArmed(true); return }
    setBusy(true)
    deleteChats(ticked, { purge: inTrash }).then(deleted => { if (deleted) { stopSelecting(); loadTrash() } else setBulkArmed(false) }).catch(reportError).finally(() => setBusy(false))
  }
  const deleteOne = (item: ChatSession) => {
    if (deleting !== item.id) { setDeleting(item.id); return }
    setDeleting(null)
    void deleteChats([item.id], { purge: inTrash }).then(deleted => { if (deleted) loadTrash() })
  }
  const restore = (ids: string[]) => api('/chats/trash/restore', { ids }).then(loadTrash).catch(reportError)
  const deleteLabel = (item: ChatSession) => deleting === item.id ? t('Click again to delete') : inTrash ? t('Delete for good') : t('Move to the trash')
  const allTicked = items.length > 0 && ticked.length === items.length
  return <section className="chat-history" aria-label={t('Chat history')}>
    <header><span><Icon name={inTrash ? 'trash' : 'history'} /><strong>{inTrash ? t('Trash') : t('History')}</strong><small>{inTrash ? t('{count} chats', { count: trash.length }) : t('{count} conversations', { count: state.sessions.length })}</small></span><span>{items.length > 0 && <button className={`history-select${selecting ? ' active' : ''}`} aria-pressed={selecting} onClick={() => selecting ? stopSelecting() : setSelecting(true)}>{selecting ? t('Done selecting') : t('Select')}</button>}<button className="desk-icon" aria-label={t('Close history')} onClick={close}><Icon name="close" /></button></span></header>
    <div className="history-search"><Icon name="search" size={16} /><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Find a conversation…')} aria-label={t('Search chat history')} /></div>
    <div className="history-filters">{[['all', t('All')], ['pinned', t('Pinned')], ['codex', 'Codex'], ['claude', 'Claude']].map(([value, label]) => <button key={value} className={filter === value ? 'selected' : ''} onClick={() => showFilter(value)}>{label}</button>)}<button className={filter === 'archived' ? 'selected' : ''} onClick={() => showFilter('archived')}>{t('Archived')}</button><button className={outside ? 'selected' : ''} onClick={() => showFilter('outside')} title={t('Claude Code conversations started in a terminal or another app')}>{t('Started elsewhere')}</button><button className={`history-trash-filter${inTrash ? ' selected' : ''}`} onClick={() => showFilter('trash')}><Icon name="trash" size={12} />{t('Trash')}{trash.length > 0 && ` (${trash.length})`}</button></div>
    {outside ? <div className="history-list">{elsewhere === null ? <p className="desk-muted">{t('Looking for conversations…')}</p> : outsideShown.map(item => <article key={item.id} className="history-item">
      <button className="history-open" onClick={() => void continueOutside(item)} disabled={!!opening} title={t('Continue {name} here', { name: item.title })}><span className="history-agent"><AgentLogo agent="claude" size={22} /></span><span><strong>{item.title}</strong><small>{dayOf(item.updatedAt)} · <ChatPlace cwd={item.cwd} projects={projects} /></small>{item.last !== item.title && <p>{item.last}</p>}</span><Icon name={opening === item.id ? 'refresh' : 'arrow'} size={16} /></button>
    </article>)}{elsewhere !== null && !outsideShown.length && <p className="desk-muted">{query ? t('No matching conversations.') : t('No Claude Code conversations from elsewhere in the last 60 days.')}</p>}</div> : <div className="history-list">{items.map(item => <article key={item.id} className={`history-item${selecting ? ' selecting' : ''}${picked.has(item.id) ? ' picked' : ''}`}>
      {selecting && <input type="checkbox" className="history-tick" checked={picked.has(item.id)} onChange={() => tick(item.id)} aria-label={t('Select the chat {name}', { name: item.name })} />}
      <button className="history-open" onClick={() => { if (selecting) tick(item.id); else if (!inTrash) void open(item) }} disabled={!!opening} aria-disabled={inTrash && !selecting} title={inTrash ? item.name : t('Open {name} · {status}', { name: item.name, status: chatActivityLabel(item) })}><span className="history-agent" style={{ color: state.agents.find(agent => agent.id === item.agent)?.color }}><SessionLogo session={item} size={24} /></span><span><strong>{item.name}</strong><small>{state.agents.find(agent => agent.id === item.agent)?.label} · {inTrash ? t('Deleted {date} · cleared {cleared}', { date: dayOf((item as TrashedChat).deletedAt), cleared: clearedOn((item as TrashedChat).deletedAt) }) : item.open ? t('Open') : dayOf(item.updatedAt || item.createdAt)} · <ChatPlace cwd={item.cwd} projects={projects} /></small>{item.report ? <p className="history-report"><b>{reportLine(item.report)}</b>{item.report.chats[0]?.done[0] ? ` · ${item.report.chats[0].done[0]}` : ''}</p> : item.preview && <p>{item.preview}</p>}</span>{!inTrash && <Icon name={opening === item.id ? 'refresh' : 'arrow'} size={16} />}</button>
      {!selecting && (inTrash
        ? <button className="desk-icon history-pin" title={t('Restore')} aria-label={t('Restore {name}', { name: item.name })} onClick={() => restore([item.id])}><Icon name="undo" size={15} /></button>
        : item.archived ? <button className="desk-icon history-pin" title={t('Take out of the archive')} aria-label={t('Take {name} out of the archive', { name: item.name })} onClick={() => api(`/sessions/${item.id}`, { archived: false }, 'PATCH').catch(reportError)}><Icon name="undo" size={15} /></button>
        : <button className={`desk-icon history-pin ${item.pinned ? 'active' : ''}`} aria-label={item.pinned ? t('Unpin {name}', { name: item.name }) : t('Pin {name}', { name: item.name })} onClick={() => api(`/sessions/${item.id}`, { pinned: !item.pinned }, 'PATCH').catch(reportError)}><Icon name="pin" size={15} /></button>)}
      {!selecting && <button className={`desk-icon history-delete ${deleting === item.id ? 'armed' : ''}`} title={deleteLabel(item)} aria-label={deleting === item.id ? t('Click again to delete') : t('Delete {name}', { name: item.name })} onBlur={() => setDeleting(current => current === item.id ? null : current)} onClick={() => deleteOne(item)}><Icon name="trash" size={15} /></button>}
    </article>)}{!items.length && <p className="desk-muted">{query ? t('No matching conversations.') : inTrash ? t('The trash is empty.') : filter === 'pinned' ? t('Pin a conversation to keep it close at hand.') : filter === 'archived' ? t('Archived chats wait here; opening one puts it back in the list.') : t('Closed chats will be here when you need them.')}</p>}</div>}
    {selecting
      ? <footer className="history-bulk"><button onClick={() => { setBulkArmed(false); setPicked(allTicked ? new Set() : new Set(items.map(item => item.id))) }}>{allTicked ? t('Select none') : t('Select all')}</button><span>{t('{count} selected', { count: ticked.length })}</span>{inTrash && <button disabled={!ticked.length || busy} onClick={() => void act('/chats/trash/restore', { ids: ticked })}>{t('Restore')}</button>}<button className={`danger${bulkArmed ? ' armed' : ''}`} disabled={!ticked.length || busy} onBlur={() => setBulkArmed(false)} onClick={removeTicked}>{bulkArmed ? t('Click again to delete') : inTrash ? t('Delete for good') : t('Move to the trash')}</button></footer>
      : <footer>{outside ? t('Continuing one opens it as a visual chat with its messages; Claude Code picks up where it left off.') : inTrash ? t('Deleted chats stay here for {days} days, then they are cleared for good.', { days: TRASH_DAYS }) : t('Close a tab to put it away. Its conversation stays here.')}</footer>}
  </section>
}

/**
 * `docked`: inside the Workshop window's Chats screen rather than the separate Chats window. `soloId`: one chat alone in a window of its own.
 * `panel`: that one chat inside another screen's panel (Ultra Takip), with the panel's own buttons in place of the window's.
 */
export default function Chats({ docked = false, soloId, panel }: { docked?: boolean; soloId?: string; panel?: ReactNode } = {}) {
  const everySplit = useProjectSplit()
  const projectSplit = soloId ? { ...everySplit, active: false } : everySplit
  // Live screens (Unity, Blender, the emulator) open as a column beside the chat, not over it.
  const screensOpen = useLiveScreensOpen()
  useSideHost(!panel)
  return <div className={`chats-surface${docked ? ' docked' : ''}${soloId ? ' solo' : ''}${panel ? ' in-panel' : ''}${projectSplit.active ? ' project-split' : ''}${projectSplit.active && projectSplit.stacked ? ' stacked' : ''}`}>
    <ChatsColumn key="first" docked={docked} soloId={soloId} panel={panel} projectSplit={projectSplit} side={projectSplit.active ? 'left' : undefined} />
    {projectSplit.active && <ChatsColumn key="second" docked={docked} projectSplit={projectSplit} side="right" />}
    {screensOpen && !soloId && <LiveScreens side />}
  </div>
}

/** Every chat while the screen is not split (`side` is then unset). Split: the right side is one project's list and chat; the left lists and shows every other project. `soloId`: only that chat, without the list. */
function ChatsColumn({ docked, soloId, panel, projectSplit, side }: { docked: boolean; soloId?: string; panel?: ReactNode; projectSplit: ProjectSplit; side?: SplitSide }) {
  const state = useDesktop()
  const projects = useChatProjects()
  const shownSide = side ? projectSplit.sideAt(side) : undefined
  const scope = shownSide?.place
  const rightKey = side ? projectSplit.sideAt('right')?.place.key : undefined
  // Whether a chat of this folder opens on this side.
  const belongs = (cwd: string) => !side || (side === 'right') === (projectSplit.placeAt(cwd).key === rightKey)
  // The new-chat screen stays open across other screens, until it is closed or another chat is picked.
  const startSlot: StartSlot = side === 'right' ? 'right' : 'main'
  const [newChat, setNewChat] = useState<false | NewChatRequest>(() => soloId ? false : reopenedStart(startSlot, state.selectedId))
  const selectedAtStart = useRef(state.selectedId)
  useEffect(() => { selectedAtStart.current = state.selectedId })
  useEffect(() => { if (!soloId) keepStartOpen(startSlot, newChat, selectedAtStart.current) }, [soloId, startSlot, newChat])
  // Window-wide events and shortcuts belong to the side in use.
  const focused = !side || projectSplit.focused === side
  const inUse = useRef(focused), scopePath = useRef(scope?.path)
  const pick = (id: string) => { projectSplit.route(id); selectChat(id) }
  const pickRef = useRef(pick)
  useEffect(() => { inUse.current = focused; scopePath.current = scope?.path; pickRef.current = pick })
  // The left bar's "+" beside Chats opens the new-chat form here, in the project folder.
  useEffect(() => {
    const open = () => { if (!inUse.current) return; const request = takeNewChat(); if (request) setNewChat(request) }
    open()
    window.addEventListener('atolye-new-chat', open)
    return () => window.removeEventListener('atolye-new-chat', open)
  }, [])
  const compact = useChatSidebarCompact(side)
  const sidebarWidth = useChatSidebarWidth(side)
  const surfaceRef = useRef<HTMLDivElement>(null)
  const openedId = useRef<string | null>(null)
  const [narrow, setNarrow] = useState(false)
  const narrowRef = useRef(false)
  useEffect(() => { narrowRef.current = narrow }, [narrow])
  const [peek, setPeek] = useState(false)
  const [searchRequest, setSearchRequest] = useState(0)
  const [switcher, setSwitcher] = useState(false)
  const [history, setHistory] = useState(false)
  const [deleteArmed, setDeleteArmed] = useState(false)
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState(false)
  const [prompts, setPrompts] = useState(false)
  // Claude Code's shortcut list (Ctrl+/).
  const [keys, setKeys] = useState(false)
  useEffect(() => { const open = () => { if (inUse.current) setKeys(true) }; window.addEventListener('atolye-chat-keys', open); return () => window.removeEventListener('atolye-chat-keys', open) }, [])
  // The chat's first request, shown under its top bar on demand (the choice is remembered).
  const [firstShown, setFirstShownState] = useState(() => { try { return localStorage.getItem('atolye.chat.first') === '1' } catch { return false } })
  const setFirstShown = (value: boolean) => { setFirstShownState(value); try { localStorage.setItem('atolye.chat.first', value ? '1' : '0') } catch { /* yalnızca bu oturum */ } }
  const [changesId, setChangesId] = useState<string | null>(null)
  // The bell opens a turn's Changes view; the panel may mount just after the request.
  const splitKey = soloId ? `atolye.splitChat.solo.${soloId}` : side === 'right' ? 'atolye.splitChat.right' : 'atolye.splitChat'
  const [splitId, setSplitId] = useState<string | null>(() => { try { return localStorage.getItem(splitKey) } catch { return null } })
  // The second chat beside the first, or under it (the choice is remembered).
  const [splitStacked, setSplitStackedState] = useState(() => { try { return localStorage.getItem(`${splitKey}.stacked`) === '1' } catch { return false } })
  const setSplitStacked = (value: boolean) => { setSplitStackedState(value); try { localStorage.setItem(`${splitKey}.stacked`, value ? '1' : '0') } catch { /* yalnızca bu oturum */ } }
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState('')
  const [pinned, setPinned] = useState(false)
  const [fontSize, setFontSize] = useState(() => state.settings.terminalFontSize || 13)
  const [attachmentNotice, setAttachmentNotice] = useState({ id: '', text: '' })
  const attachmentStatus = useCallback((id: string, text: string) => setAttachmentNotice(current => text || current.id === id ? { id, text } : current), [])
  useEffect(() => {
    // Without room for the list and a usable chat, the list floats over the chat instead.
    const element = surfaceRef.current
    if (!element) return
    const observer = new ResizeObserver(() => setNarrow(element.clientWidth < sidebarWidth + (side ? 280 : 360)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [sidebarWidth, side])
  // A chat in its own window is not shown here too; its row brings that window.
  const chatWindows = state.settings.chatWindows
  const active = orderedChats(state.sessions).filter(item => belongs(item.cwd) && (item.id === soloId || !chatWindows?.includes(item.id)))
  const activeRef = useRef(active)
  useEffect(() => { activeRef.current = active })
  const session = soloId ? active.find(item => item.id === soloId) : active.find(item => item.id === (side ? shownSide?.id : state.selectedId)) || (scope ? active.find(item => projectSplit.placeAt(item.cwd).key === scope.key) : active[0])
  const split = splitId && splitId !== session?.id ? active.find(item => item.id === splitId) || null : null
  // Which of the two panes was last clicked or typed in; the list shows that chat bright, the other faded.
  const [focusSide, setFocusSide] = useState<'primary' | 'secondary'>('primary')
  const focusedId = split && focusSide === 'secondary' ? split.id : session?.id
  const focusedChat = useRef<string | undefined>(undefined)
  useEffect(() => { focusedChat.current = newChat ? undefined : focusedId })
  // A chat picked elsewhere (the left bar) that is open on the right swaps places
  // with the main chat, as the pane's own button does, so the side-by-side view stays.
  const shownId = useRef(session?.id)
  useLayoutEffect(() => {
    const previous = shownId.current
    shownId.current = session?.id
    if (session && previous && previous !== session.id && splitId === session.id && active.some(item => item.id === previous)) setSplitId(previous)
  }, [session, splitId, active])
  useEffect(() => { try { if (split) localStorage.setItem(splitKey, split.id); else localStorage.removeItem(splitKey) } catch { /* yalnızca bu oturum */ } }, [split, splitKey])
  const openSplit = () => { const other = active.find(item => item.id !== session?.id); if (other) setSplitId(other.id) }
  // Claude Code's terminal pane (Ctrl+`): a PowerShell in the chat's folder opens beside it; again, it closes.
  const openTerminal = async (cwd = session?.cwd) => {
    if (!session || !cwd) return
    const same = (a: string, b: string) => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase()
    if (split?.agent === 'shell' && same(split.cwd, cwd)) { setSplitId(null); return }
    const kept = active.find(item => item.agent === 'shell' && item.id !== session.id && same(item.cwd, cwd) && item.status === 'running')
    try { setSplitId(kept?.id || (await api<ChatSession>('/sessions', { agent: 'shell', cwd, name: t('Terminal · {folder}', { folder: cwd.split(/[\\/]/).filter(Boolean).pop() || cwd }), focus: false })).id) } catch (error) { reportError(error) }
  }
  const terminalRef = useRef(openTerminal)
  useEffect(() => { terminalRef.current = openTerminal })
  useEffect(() => {
    const open = (event: Event) => { if (inUse.current) void terminalRef.current((event as CustomEvent<{ cwd?: string }>).detail?.cwd) }
    window.addEventListener('atolye-open-terminal', open)
    return () => window.removeEventListener('atolye-open-terminal', open)
  }, [])
  const running = session?.status === 'running' || session?.status === 'starting'
  const filtered = active.filter(item => `${item.name} ${item.agent} ${item.cwd}`.toLowerCase().includes(query.toLowerCase()))
  // A chat dropped on the chat area opens side by side: on the right half beside the current
  // chat, on the left half as the main chat with the current one moved to the right. The top
  // and bottom strips do the same with one chat above the other.
  const panesRef = useRef<HTMLDivElement>(null)
  const chatDrag = useChatDrag()
  const projectDrag = useProjectDrag()
  const dropSide = (x: number, y: number) => {
    const rect = panesRef.current?.getBoundingClientRect()
    if (!rect || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null
    return dropPartAt(rect, x, y)
  }
  const dropRef = useRef<(id: string, x: number, y: number) => void>(() => {})
  const zoneRef = useRef<HTMLDivElement>(null)
  useEffect(() => { dropRef.current = (id, x, y) => {
    const side = dropSide(x, y), item = state.sessions.find(chat => chat.id === id)
    if (!side || !item) return
    if (chatWindows?.includes(id)) { void bringChatBack(id); return }
    const place = () => {
      // A chat of the other project goes to its own side.
      if (!session || !belongs(item.cwd)) { pick(id); return }
      if (id !== session.id || split) setSplitStacked(side === 'top' || side === 'bottom')
      if (side === 'right' || side === 'bottom') {
        if (id !== session.id) setSplitId(id)
        else if (split) { setSplitId(session.id); pick(split.id) }
      } else if (id !== session.id) { setSplitId(session.id); pick(id) }
    }
    if (item.open && item.status === 'running') place()
    else api(`/sessions/${id}/resume`, {}).then(place).catch(reportError)
  } })
  useEffect(() => addChatDropHandler((id, x, y) => dropRef.current(id, x, y)), [])
  // The half under the pointer lights up.
  useLayoutEffect(() => { const side = chatDrag && dropSide(chatDrag.x, chatDrag.y); if (side) zoneRef.current?.setAttribute('data-side', side); else zoneRef.current?.removeAttribute('data-side') })
  // Picking a chat anywhere (the list, a tab) also leaves the new-chat screen, as in Claude Code.
  const choose = (id: string) => { setFocusSide('primary'); if (split && id === split.id && session) setSplitId(session.id); pick(id); setSwitcher(false); setMenu(false); setHistory(false); setRenaming(false); setNewChat(false) }
  // Ctrl+click on a chat (list or tab) opens it beside the one in view.
  const closeChat = (id: string) => api(`/sessions/${id}`, {}, 'DELETE').catch(reportError)
  const besideChat = (id: string) => { if (!session || id === session.id || chatWindows?.includes(id)) choose(id); else { setSplitId(id); setFocusSide('secondary') } }
  useEffect(() => {
    if (!state.connected || !session?.unread || history || switcher || newChat) return
    // Opening the chat (from the list or a tab) reads it at once. An answer that
    // arrives while it is already open counts as read once the window is in front.
    if (openedId.current !== session.id && document.visibilityState === 'visible') {
      sendEvent({ type: 'seen', id: session.id, completionVersion: session.completionVersion, split: !!side || !!soloId, docked })
      return
    }
    let timer = 0
    const viewed = () => {
      clearTimeout(timer)
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return
      timer = window.setTimeout(() => {
        if (document.visibilityState === 'visible' && document.hasFocus()) sendEvent({ type: 'seen', id: session.id, completionVersion: session.completionVersion, split: !!side || !!soloId, docked })
      }, 600)
    }
    viewed()
    window.addEventListener('focus', viewed)
    window.addEventListener('blur', viewed)
    document.addEventListener('visibilitychange', viewed)
    return () => { clearTimeout(timer); window.removeEventListener('focus', viewed); window.removeEventListener('blur', viewed); document.removeEventListener('visibilitychange', viewed) }
  }, [state.connected, session?.id, session?.unread, session?.completionVersion, history, switcher, newChat, docked, side, soloId])
  // Declared after the effect above so that it still sees the previous chat when the selection changes.
  useEffect(() => { if (!history && !switcher && !newChat) openedId.current = session?.id || null }, [session?.id, history, switcher, newChat])
  useEffect(() => {
    if (!state.connected || !split?.unread) return
    const viewed = () => { if (document.visibilityState === 'visible' && document.hasFocus()) sendEvent({ type: 'seen', id: split.id, completionVersion: split.completionVersion, split: true, docked }) }
    const timer = window.setTimeout(viewed, 600)
    window.addEventListener('focus', viewed)
    return () => { clearTimeout(timer); window.removeEventListener('focus', viewed) }
  }, [state.connected, split?.id, split?.unread, split?.completionVersion, docked])
  // A chat's own window goes by the chat's name.
  const soloName = soloId && !panel && session?.name
  useEffect(() => { if (soloName) { document.title = soloName; void windowAction(windowLabel, 'title', soloName) } }, [soloName])
  useEffect(() => {
    if (!docked && !soloId) document.title = `${PRODUCT_NAME} — ${t('Chats')}`
    const shortcut = (event: KeyboardEvent) => {
      if (!inUse.current) return
      // Ctrl+Shift+D: the chat in use into its own window, or from there back to the Workshop.
      if (event.ctrlKey && event.shiftKey && !event.altKey && event.code === 'KeyD' && !event.repeat && !panel) {
        event.preventDefault()
        if (soloId) void bringChatBack(soloId); else if (focusedChat.current) void openChatWindow(focusedChat.current)
      }
      if (soloId) {
        // Only the chat's own keys here: there is no list to find or switch chats in, and a new chat starts in the Workshop.
        if (event.ctrlKey && event.shiftKey && event.code === 'KeyT') { event.preventDefault(); requestNewChat(session?.cwd) }
        if (event.ctrlKey && event.shiftKey && event.code === 'KeyK' && session?.agent && session.agent !== 'shell') { event.preventDefault(); setPrompts(value => !value); setMenu(false) }
        if (event.key === 'Escape') { setMenu(false); setPrompts(false) }
        if (event.ctrlKey && !event.altKey && (event.key === '/' || event.code === 'Slash')) { event.preventDefault(); setKeys(value => !value) }
        if (event.ctrlKey && !event.shiftKey && !event.altKey && event.code === 'Backquote' && session && !(event.target as HTMLElement | null)?.closest('.xterm')) { event.preventDefault(); void terminalRef.current() }
        if (event.ctrlKey && event.shiftKey && event.code === 'KeyW' && session?.id) { event.preventDefault(); api(`/sessions/${session.id}`, {}, 'DELETE').catch(reportError) }
        return
      }
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyT') { event.preventDefault(); setNewChat(scopePath.current ? { cwd: scopePath.current } : {}) }
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyP') { event.preventDefault(); setSwitcher(value => !value) }
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyK' && session?.agent && session.agent !== 'shell') { event.preventDefault(); setPrompts(value => !value); setMenu(false) }
      if (event.key === 'Escape') { setSwitcher(false); setMenu(false); setNewChat(false); setHistory(false); setPrompts(false) }
      // Ctrl+K searches all chats, except while typing in a terminal or a text box (the CLI uses it).
      if (event.ctrlKey && !event.shiftKey && !event.altKey && event.code === 'KeyK' && !(event.target as HTMLElement | null)?.closest('.xterm, textarea, input:not(.side-search input), [contenteditable=true]')) {
        event.preventDefault()
        setSearchRequest(value => value + 1); if (narrowRef.current) setPeek(true); else setChatSidebarCompact(side, false)
      }
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyH') { event.preventDefault(); setHistory(value => !value) }
      if (event.ctrlKey && !event.altKey && (event.key === '/' || event.code === 'Slash')) { event.preventDefault(); setKeys(value => !value) }
      if (event.ctrlKey && !event.shiftKey && !event.altKey && event.code === 'Backquote' && session && !(event.target as HTMLElement | null)?.closest('.xterm')) { event.preventDefault(); void terminalRef.current() }
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyW' && session?.id) { event.preventDefault(); api(`/sessions/${session.id}`, {}, 'DELETE').catch(reportError) }
      const openChats = activeRef.current
      if (event.ctrlKey && event.code === 'Tab' && openChats.length) {
        event.preventDefault()
        const index = openChats.findIndex(item => item.id === session?.id)
        pickRef.current(openChats[(index + (event.shiftKey ? -1 : 1) + openChats.length) % openChats.length].id)
      }
      if (event.altKey && /^[1-9]$/.test(event.key)) {
        const target = openChats[Number(event.key) - 1]
        if (target) { event.preventDefault(); pickRef.current(target.id) }
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [state.sessions, session, docked, side, soloId, panel])
  const changeFont = (delta: number) => { const value = Math.max(10, Math.min(24, fontSize + delta)); setFontSize(value); api('/settings', { terminalFontSize: value }).catch(reportError) }
  async function rename(event: React.FormEvent) { event.preventDefault(); if (!session) return; try { await api(`/sessions/${session.id}`, { name: title }, 'PATCH'); setRenaming(false) } catch (error) { reportError(error) } }

  // Wide: the list sits beside the chat, whole or as icons. Narrow: icons, and the whole list floats over the chat on demand.
  const widen = () => { if (narrow) setPeek(true); else setChatSidebarCompact(side, false) }
  const askSearch = () => { setSearchRequest(value => value + 1); widen() }
  const signature = session ? chatSignature(session.agent, state.settings) : undefined
  const labelTop = state.settings.chatTags?.top ?? 'icons'
  const splitSignature = split ? chatSignature(split.agent, state.settings) : undefined
  const closeSplitLabel = splitStacked ? t('Close the stacked view') : t('Close side-by-side view')
  const list = (icons: boolean, overlay: boolean) => <ChatSidebar selectedId={session?.id} besideId={split?.id} focusedId={focusedId} choose={choose} beside={besideChat} newChat={(cwd, folder) => setNewChat({ cwd: cwd ?? scope?.path, folder })} projectSplit={projectSplit} side={side} showHistory={() => { setHistory(true); setSwitcher(false); setMenu(false) }} compact={icons} askSearch={askSearch} close={icons ? widen : overlay ? () => setPeek(false) : () => setChatSidebarCompact(side, true)} overlay={overlay} focusSearch={searchRequest} />
  return <div ref={surfaceRef} className={`chats-column${focused ? ' focused' : ''}`} onPointerDownCapture={() => { if (side) projectSplit.setFocused(side) }} onFocusCapture={() => { if (side) projectSplit.setFocused(side) }}>
    {!soloId && list(compact || narrow, false)}
    {!soloId && narrow && peek && <><div className="side-scrim" onClick={() => setPeek(false)} />{list(false, true)}</>}
    <div className="chats-main">
    {projectDrag && <ProjectDropZone split={projectSplit} side={side} path={projectDrag} />}
    {!docked && !soloId && <header className="chats-header"><div className="chats-brand"><BrandMark size={25} /><span>{PRODUCT_NAME} <b>{t('Chats')}</b></span></div><div className="chats-header-actions"><button className={`desk-icon ${pinned ? 'active' : ''}`} title={t('Keep Chats above other windows')} onClick={() => { setPinned(!pinned); windowAction('chats', 'pin', !pinned) }}><Icon name="pin" size={16} /></button><button className="desk-icon" title={t('Show Workspace')} onClick={() => windowAction('workspace')}><Icon name="workspace" size={18} /></button></div></header>}
    <div className="chat-tabs-row"><ChatHeadline key={session?.id} session={newChat ? undefined : session}>{session && !newChat && <ChatTitle key={`title-${session.id}`} session={session} />}</ChatHeadline>{session && !newChat && <div className="chat-context">{session.agent !== 'shell' && labelTop === 'inline' && <ChatHeaderTags key={`labels-${session.id}`} session={session} />}<MarkButtons key={`marks-${session.id}`} chat={session} icons marks={labelTop === 'icons' || labelTop === 'agent'} />{session.agent !== 'shell' && <UltraFollow chat={session} />}<button className="desk-icon" title={`${t('Search this chat')} · ${session.view === 'gui' ? 'Ctrl+F' : 'Ctrl+Shift+F'}`} aria-label={t('Search this chat')} onClick={() => window.dispatchEvent(new CustomEvent('atolye-terminal-search', { detail: { id: session.id } }))}><Icon name="search" size={15} /></button>{session.view === 'gui' && <button className="desk-icon" title={t('Browser')} aria-label={t('Browser')} onClick={() => window.dispatchEvent(new CustomEvent('atolye-chat-browser', { detail: { id: session.id } }))}><Icon name="globe" size={15} /></button>}{session.agent !== 'shell' && <TurnUndo key={session.id} session={session} showChanges={() => setChangesId(session.id)} />}<ChatHandoff key={`handoff-${session.id}`} session={session} />{session.agent !== 'shell' && <button className={`desk-icon ${split?.agent === 'shell' ? 'active' : ''}`} onClick={() => void openTerminal()} title={`${t('Terminal in this folder')} · Ctrl+\``} aria-label={t('Terminal in this folder')} aria-pressed={split?.agent === 'shell'}><Icon name="terminal" size={15} /></button>}{!soloId && <button className={`desk-icon ${split ? 'active' : ''}`} disabled={!split && active.length < 2} title={split ? closeSplitLabel : active.length < 2 ? t('Open another chat to view two side by side') : splitStacked ? t('Show two chats one above the other') : t('Show two chats side by side')} aria-label={t('Side-by-side view')} aria-pressed={!!split} onClick={() => split ? setSplitId(null) : openSplit()}><Icon name={splitStacked ? 'rows' : 'columns'} size={16} /></button>}{session.agent !== 'shell' && <button className={`desk-icon first-toggle ${firstShown ? 'active' : ''}`} disabled={!session.firstPrompt} title={session.firstPrompt ? firstShown ? t('Hide the first request') : t('Show the first request') : t('The first request shows here after the first message')} aria-label={t('First request')} aria-pressed={firstShown} onClick={() => setFirstShown(!firstShown)}><Icon name="pin" size={15} /></button>}{session.agent !== 'shell' && <button className={`desk-icon prompt-toggle ${prompts ? 'active' : ''}`} title={`${t('Ready-made prompts')} · Ctrl+Shift+K`} aria-label={t('Ready-made prompts')} aria-expanded={prompts} onClick={() => { setPrompts(value => !value); setMenu(false) }}><Icon name="bolt" size={16} /></button>}<button className="desk-icon" title={t('Attach file paths · drop files or folders · Ctrl+V for screenshots')} aria-label={t('Attach files')} onClick={() => window.dispatchEvent(new CustomEvent('atolye-attach-file', { detail: { id: session.id } }))}><Icon name="attach" size={16} /></button><button className="desk-icon" title={t('Chat options')} onClick={() => setMenu(!menu)}><Icon name="more" size={18} /></button></div>}<div className="chat-tab-actions">{panel || (soloId ? <><button className={`desk-icon ${pinned ? 'active' : ''}`} title={t('Keep this window above the others')} aria-label={t('Keep this window above the others')} aria-pressed={pinned} onClick={() => { setPinned(!pinned); void windowAction(windowLabel, 'pin', !pinned) }}><Icon name="pin" size={15} /></button><button className="desk-icon" onClick={() => void bringChatBack(soloId)} title={`${t('Bring back to the Workshop')} · Ctrl+Shift+D`} aria-label={t('Bring back to the Workshop')}><Icon name="workspace" size={16} /></button></> : session && !newChat && <button className="desk-icon" onClick={() => void openChatWindow(session.id)} title={`${t('Open this chat in its own window')} · Ctrl+Shift+D`} aria-label={t('Open this chat in its own window')}><Icon name="external" size={15} /></button>)}</div></div>
    <div className="chat-body">
    {keys && <ChatKeys close={() => setKeys(false)} />}
    {history && <History close={() => setHistory(false)} choose={choose} />}
    {switcher && <div className="chat-switcher"><div className="switcher-search"><Icon name="search" size={16} /><input autoFocus placeholder={t('Find any chat…')} value={query} onChange={event => setQuery(event.target.value)} /></div><div className="switcher-list">{filtered.map(item => <button key={item.id} onClick={() => choose(item.id)} className={session?.id === item.id ? 'selected' : ''}><span className="agent-letter" style={{ color: state.agents.find(a => a.id === item.agent)?.color }}><SessionLogo session={item} size={19} /></span><span><strong>{item.name}</strong><small><ChatPlace cwd={item.cwd} projects={projects} /></small></span><span className="switcher-state">{chatActivityLabel(item)}</span></button>)}{!filtered.length && <p className="desk-muted">{t('No matching chats.')}</p>}</div></div>}
    {/* A new chat (and the first one) starts on its own screen in place of the chat: the message box itself. */}
    {soloId && !session ? <div className="desktop-boot"><p>{t('This chat is closed.')}</p></div> : newChat || !session ? <ChatStart key={newChat ? `${newChat.cwd || ''}|${newChat.folder || ''}|${newChat.attach?.join('|') || ''}` : `first|${scope?.key || ''}`} slot={startSlot} request={newChat || (scope ? { cwd: scope.path } : {})} close={session ? () => { clearStartDraft(startSlot); setNewChat(false) } : null} choose={choose} started={() => setNewChat(false)} /> : <>
      {firstShown && session.agent !== 'shell' && session.firstPrompt && <div className="chat-first" aria-label={t('First request')}><span className="chat-first-label"><Icon name="pin" size={12} />{t('First request')}</span><p>{session.firstPrompt}</p><button className="desk-icon" onClick={() => setFirstShown(false)} title={t('Hide the first request')} aria-label={t('Hide the first request')}><Icon name="close" size={13} /></button></div>}
      {prompts && <PromptLibrary key={session.id} session={session} close={() => setPrompts(false)} />}
      {changesId === session.id && <ChangesView key={session.id} session={session} close={() => setChangesId(null)} />}
      {menu && <div className="chat-options">{renaming ? <form className="inline-rename" onSubmit={rename}><input autoFocus value={title} onChange={event => setTitle(event.target.value)} aria-label={t('Chat name')} /><button type="submit">{t('Save')}</button></form> : <button onClick={() => { setTitle(session.name); setRenaming(true) }}>{t('Rename chat')}</button>}<button onClick={() => api(`/sessions/${session.id}`, { pinned: !session.pinned }, 'PATCH').catch(reportError)}>{session.pinned ? t('Unpin from History') : t('Pin in History')}</button><button onClick={() => api('/reveal', { path: session.cwd }).catch(reportError)}>{t('Show working folder')}</button><button onClick={() => api(`/sessions/${session.id}/clear`, {}).then(() => setMenu(false)).catch(reportError)} title={t('Clear visible scrollback; keep the agent conversation')}>{t('Clear terminal scrollback')}</button><div className="chat-color-setting"><span>{t('Tab color')}</span><div role="group" aria-label={t('Tab color')}><button className={`tab-color-swatch no-color ${!session.tabColor ? 'selected' : ''}`} aria-label={t('No tab color')} aria-pressed={!session.tabColor} onClick={() => api(`/sessions/${session.id}`, { tabColor: null }, 'PATCH').catch(reportError)} title={t('No color')} />{tabColors.map(color => <button key={color.value} className={`tab-color-swatch ${session.tabColor === color.value ? 'selected' : ''}`} style={{ '--swatch': color.value } as React.CSSProperties} aria-label={t('{color} tab color', { color: t(color.name) })} aria-pressed={session.tabColor === color.value} title={t(color.name)} onClick={() => api(`/sessions/${session.id}`, { tabColor: color.value }, 'PATCH').catch(reportError)} />)}</div></div><div className="terminal-appearance-setting"><span>{t('Terminal appearance')} <small>{t('All chats')}</small></span><div role="group" aria-label={t('Terminal appearance')}>{[['focus', t('Focus')], ['original', t('CLI colors')]].map(([value, label]) => <button key={value} aria-pressed={(state.settings.terminalAppearance || 'focus') === value} onClick={() => api('/settings', { terminalAppearance: value }).catch(reportError)}>{label}</button>)}</div><p><i className="legend-user" />{t('You')} <i className="legend-agent" />{t('Agent')} <i className="legend-detail" />{t('Details')}</p></div><div className="font-control"><span>{t('Terminal text')}</span><button onClick={() => changeFont(-1)}>−</button><span>{fontSize}</span><button onClick={() => changeFont(1)}>+</button></div><button onClick={() => { closeChat(session.id); setMenu(false) }}>{t('Close chat · keep in History')}</button><button className={`danger${deleteArmed ? ' armed' : ''}`} onBlur={() => setDeleteArmed(false)} onClick={() => { if (!deleteArmed) { setDeleteArmed(true); return } setDeleteArmed(false); setMenu(false); api(`/sessions/${session.id}/delete`, {}).catch(reportError) }}>{deleteArmed ? t('Click again to delete') : t('Delete chat')}</button></div>}
      <div ref={panesRef} className={`chat-panes${split ? ' split' : ''}${split && splitStacked ? ' stacked' : ''}`}>
        {chatDrag && <div ref={zoneRef} className="chat-drop-zone quad"
          onDragOver={event => { if (!isChatDrag(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; moveChatDrag(chatDrag.id, event.clientX, event.clientY) }}
          onDrop={event => { if (!isChatDrag(event)) return; event.preventDefault(); moveChatDrag(chatDrag.id, event.clientX, event.clientY); endChatDrag(true) }}>
          <div className="chat-drop-out"><Icon name="external" size={14} />{t('Drop outside the window to open it on its own')}</div>
          <div className="chat-drop-half top"><span><Icon name="rows" size={18} />{t('Main chat on top')}</span></div>
          <div className="chat-drop-half left"><span><Icon name="columns" size={18} />{t('Main chat')}</span></div>
          <div className="chat-drop-half right"><span><Icon name="columns" size={18} />{t('Side by side')}</span></div>
          <div className="chat-drop-half bottom"><span><Icon name="rows" size={18} />{t('One above the other')}</span></div>
        </div>}
        <div className={`chat-pane primary${split && focusSide === 'secondary' ? ' faded' : ''}`} data-chat-signature={signature} onPointerDownCapture={() => setFocusSide('primary')} onFocusCapture={() => setFocusSide('primary')}>{labelTop === 'agent' && session.agent !== 'shell' ? <ChatTagRow key={`row-${session.id}`} session={session} mode="agent" /> : <ChatSignatureMark agent={signature} />}{labelTop === 'strip' && session.agent !== 'shell' && <ChatTagRow key={`strip-${session.id}`} session={session} mode="strip" />}{session.view === 'gui' ? <AgentChat key={session.id} session={session} /> : <TerminalPane key={session.id} id={session.id} agent={session.agent} fontSize={fontSize} appearance={state.settings.terminalAppearance || 'focus'} onAttachmentStatus={attachmentStatus} />}</div>
        {split && <div className={`chat-pane secondary${focusSide === 'primary' ? ' faded' : ''}`} data-chat-signature={splitSignature} onPointerDownCapture={() => setFocusSide('secondary')} onFocusCapture={() => setFocusSide('secondary')}>
          {labelTop === 'agent' && split.agent !== 'shell' ? <ChatTagRow key={`row-${split.id}`} session={split} mode="agent" /> : <ChatSignatureMark agent={splitSignature} />}
          {labelTop === 'strip' && split.agent !== 'shell' && <ChatTagRow key={`strip-${split.id}`} session={split} mode="strip" />}
          <div className="chat-pane-header" {...(soloId ? {} : chatDragProps(split.id))}><SessionLogo session={split} size={14} />{(() => { const project = projectOf(split.cwd, projects); return project && <ProjectMark entity={project} small title={project.title} /> })()}{soloId ? <span className="chat-pane-name">{split.name}</span> : <select value={split.id} onChange={event => setSplitId(event.target.value)} aria-label={splitStacked ? t('Chat below') : t('Chat on the right')}>{active.filter(item => item.id !== session.id).map(item => { const project = projectOf(item.cwd, projects); return <option key={item.id} value={item.id}>{project ? `${item.name} · ${project.title}` : item.name}</option> })}</select>}<span className="chat-pane-state">{chatActivityLabel(split)}</span><button className="desk-icon" onClick={() => setSplitStacked(!splitStacked)} title={splitStacked ? t('Show side by side') : t('Show one above the other')} aria-label={splitStacked ? t('Show side by side') : t('Show one above the other')}><Icon name={splitStacked ? 'columns' : 'rows'} size={14} /></button>{!soloId && <><button className="desk-icon" onClick={() => void openChatWindow(split.id)} title={t('Open this chat in its own window')} aria-label={t('Open this chat in its own window')}><Icon name="external" size={14} /></button><button className="desk-icon" onClick={() => choose(split.id)} title={t('Make this the main chat')}><Icon name="back" size={14} /></button></>}<button className="desk-icon" onClick={() => setSplitId(null)} title={closeSplitLabel} aria-label={closeSplitLabel}><Icon name="close" size={14} /></button></div>
          {split.view === 'gui' ? <AgentChat key={split.id} session={split} /> : <TerminalPane key={split.id} id={split.id} agent={split.agent} fontSize={fontSize} appearance={state.settings.terminalAppearance || 'focus'} onAttachmentStatus={attachmentStatus} />}
        </div>}
      </div>
      {!running && <div className="terminal-reconnect"><span>{session.restoreError || t('Reconnecting to your conversation…')}</span><button onClick={() => api(`/sessions/${session.id}/resume`, {}).catch(reportError)}>{t('Reconnect')}</button></div>}
      <footer className="chat-status">{attachmentNotice.id === session.id && attachmentNotice.text ? <span className="attachment-status" role="status"><Icon name="attach" size={12} /><span>{attachmentNotice.text}</span></span> : <><span><i className={state.connected ? 'connected-dot' : 'disconnected-dot'} />{state.connected ? running ? t('Connected · autosaved') : t('Reconnecting…') : t('Reconnecting…')}</span><span title={session.effort ? t('Reasoning effort · terminal permissions') : undefined}>{session.view === 'gui' ? t('Visual chat') : <>{session.effort && `${session.effort} · `}{session.agent === 'shell' ? 'Windows' : session.bypass ? t('Bypass') : t('CLI permissions')}</>}</span><span className="status-shortcut">{t('Ctrl+V · image')}</span></>}</footer>
    </>}
    </div>
    </div>
  </div>
}
