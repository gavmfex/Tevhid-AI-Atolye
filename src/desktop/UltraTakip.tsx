import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { UltraPendingQuestions } from './PendingQuestions'
import { BrandMark, Icon } from './Icons'
import { chatsByUse } from './chatActivity'
import { placeOf, useChatProjects } from './chatProject'
import { api, reportError, useDesktop } from './client'
import { useChatLayout, type ChatFolder } from './chatFolders'
import { listedChat } from './nets'
import { chatStatusLine, dropChats, followChat, jobIcon, saveUltra, ultraState, useUltra, type UltraState } from './ultra'
import { beyinWants, ultraShownChats } from './ultraShown'
import SessionLogo from './SessionLogo'
import UltraSummary from './UltraSummary'
import UltraJobs from './UltraJobs'
import UltraMenu, { type UltraMenuAt } from './UltraMenu'
import { BeyinNode, BeyinWires, BitenlerButton, ChatMini, ChatSide, ChatStartSide, HelperNode, type ChatPanelSide } from './UltraBeyin'
import { BEYIN_HELPER_EVENT, BEYIN_REPORT_EVENT, showBeyinHelper, showBeyinReport, subAgentsOf, useBeyinView, type BeyinFocus } from './beyinTeam'
import { openerIn } from './ultraSubChats'
import { BeyinFace } from './BeyinFace'
import { belongsToBeyin } from './beyinStatus'
import type { UltraTeamItem } from './UltraFree'
import { hasTag, keepTagMode, readTagMode, UltraTagBar, UltraTagContext, type UltraTagMode } from './UltraTags'
import { useChatTags } from './chatLabelData'
import type { ChatSession, UltraView } from './types'
import type { WorkspaceEntity } from '../types'
import { t } from '../i18n'
import './ultra-takip.css'

const UltraFree = lazy(() => import('./UltraFree'))

// Ultra Takip (#/ultra-takip, decided 2026-11-07; new layout approved 2026-11-11, look:
// workspace/maketler/atolye/ultra-takip-yeni-duzen.html): many coordinators in different projects at a glance, for
// following them without reading their chats. A coordinator is a chat added from the Chats section; the chat keeps
// running there and opens there in full. The view is the map (a free canvas: each chat a node with its group's
// badge). With a chat marked Beyin, its chat stands on the right (UltraBeyin.tsx) and the map draws Beyin's lines.
// Masa (2026-11-20 trial) was removed on 2026-11-23 (the user: "bir işe yaramıyor"); a stored Masa opens the map.
// Project clusters (project › chat group › chat), left over from that trial, and their small panel went on 2026-11-24.
// The chat panel (2026-11-20, the user's correction of ultra-sohbet-paneli.html: no chat list here): a chat's circle on
// the map opens that chat big beside the view, as Beyin's node does (ChatSide, once
// Beyin's alone), on the side the user chose ("Sola al / Sağa al", kept as `ultra.chatSide`). "Küçült" makes it a
// small window over the view (ChatMini) and "Büyüt" brings it back.
// A new chat (2026-11-23): "Yeni sohbet" on the top bar opens the Chats screen's new-chat screen in the same panel
// (ChatStartSide); the chat it starts is followed and opens big there.
// Right click (2026-11-23): a chat's circle or row opens its menu at the pointer (UltraMenu.tsx).
// İşler (2026-11-25, ultra-takip-is-etiketi-gorunumu-v2.html): beside the map on the top bar, the same chats by project,
// each a row with its job's label (UltraJobs.tsx). The choice is kept as `ultra.view`; the filters, the search and the
// label strip are the same for both views.

export interface UltraGroup { key: string; title: string; path: string; project?: WorkspaceEntity; chats: ChatSession[] }
/** What the screen asks of the view on it. */
export interface UltraControls { zoom: (direction: 1 | -1) => void; fit?: () => void; show: (ids: string[]) => void }

/** The filters over the views: "Senden beklenen" is a question or a result not read yet. */
type FilterKey = 'working' | 'waiting' | 'done' | 'stopped'
const FILTERS: { key: FilterKey; label: string; states: UltraState[] }[] = [
  { key: 'working', label: 'Working', states: ['working'] },
  { key: 'waiting', label: 'Expected from you', states: ['waiting', 'final'] },
  { key: 'done', label: 'Finished', states: ['done'] },
  { key: 'stopped', label: 'Stopped', states: ['stopped'] },
]
const filterOf = (state: UltraState) => FILTERS.find(item => item.states.includes(state))?.key
// Past this many coordinators the moving dots on the sub-agents' wires rest, to keep the screen light.
const CALM_AT = 24

/** The chats not followed yet, those at work first: each says whether it works, waits or how long ago it finished. */
function AddChats({ close }: { close: () => void }) {
  const { sessions, agents, repo, scratch } = useDesktop()
  const ultra = useUltra()
  const projects = useChatProjects()
  const [query, setQuery] = useState('')
  const list = useMemo(() => {
    const words = query.trim().toLocaleLowerCase('tr')
    return chatsByUse(sessions.filter(chat => listedChat(chat) && chat.agent !== 'shell' && !ultra.chats.includes(chat.id) && (!words || chat.name.toLocaleLowerCase('tr').includes(words)))).slice(0, 40)
  }, [query, sessions, ultra.chats])
  return <div className="ut-pop ut-add" role="dialog" aria-label={t('Add from Chats')}>
    <label className="ut-add-search"><Icon name="search" size={14} /><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Search chats…')} aria-label={t('Search chats…')} /></label>
    <div className="ut-add-list">
      {list.map(chat => <button key={chat.id} type="button" className="ut-pick" data-agent={chat.agent} data-state={ultraState(chat)} onClick={() => { followChat(chat.id); close() }} title={t('Follow in Ultra Tracking')}>
        <span className="ut-pick-logo" style={{ color: agents.find(agent => agent.id === chat.agent)?.color }}><SessionLogo session={chat} size={17} /></span>
        <span className="ut-pick-text"><b>{chat.name}</b><small><em>{chatStatusLine(chat)}</em> · {placeOf(chat.cwd, projects, repo, scratch).title}</small></span>
        <span className="ut-pick-add"><Icon name="plus" size={14} /></span>
      </button>)}
      {!list.length && <p>{query ? t('No chat with this name.') : t('There is no other chat to add.')}</p>}
    </div>
    <p className="ut-add-hint">{t('In Chats, the Ultra Tracking button on a chat’s top bar adds it too.')}</p>
  </div>
}

function Legend({ beyin }: { beyin: boolean }) {
  const row = (mark: React.ReactNode, title: string, line: string) => <div><span className="ut-lg">{mark}</span><span><b>{t(title)}</b><small>{t(line)}</small></span></div>
  return <div className="ut-pop ut-legend" role="dialog" aria-label={t('What the marks mean')}>
    <h3>{t('What the marks mean')}</h3>
    {row(<i className="ut-lg-blink" />, 'Working', 'The light blinks in the agent’s colour; sub-agents blink too.')}
    {row(<i className="ut-lg-chat"><Icon name="chats" size={10} /></i>, 'A message you have not seen', 'Its bubble has gone; hover over the icon and it comes back.')}
    {row(<i className="ut-lg-q">?</i>, 'Waits for you', 'The bubble stays until you answer.')}
    {row(<i className="ut-lg-ok"><Icon name="check" size={11} /><em /></i>, 'New result', 'The work is finished and the summary is unread. The bubble stays.')}
    {row(<i className="ut-lg-ok"><Icon name="check" size={11} /></i>, 'Finished', 'Read. It stays in its place until you remove it.')}
    {row(<i className="ut-lg-warn">!</i>, 'Stopped', 'The chat is closed; write and it carries on where it left off.')}
    {row(<i className="ut-lg-grp"><Icon name="folder" size={11} /></i>, 'Its chat group', 'On the free canvas the group’s symbol sits beside the circle, as in Chats.')}
    {beyin && row(<i className="ut-lg-b"><BeyinFace size={14} /></i>, 'Opened by Beyin', 'A chat the Beyin chat opened; a line joins it to Beyin. The finished quick team and helpers keep a ✓ for a few minutes.')}
    {row(<i className="ut-lg-edge"><Icon name="arrow" size={11} /></i>, 'Work off screen', 'Finished or waiting work becomes an arrow on the edge; click it to go there.')}
  </div>
}

export default function UltraTakip() {
  const { sessions, repo, scratch, ready } = useDesktop()
  const projects = useChatProjects()
  const ultra = useUltra()
  const layoutOfChats = useChatLayout()
  const stage = useRef<HTMLDivElement>(null), controls = useRef<UltraControls | null>(null)
  // Where the Beyin chat opens (a sub-agent's start), and the sub-agent whose own conversation shows instead.
  const [beyinFocus, setBeyinFocus] = useState<BeyinFocus | null>(null)
  const [helperId, setHelperId] = useState<string | null>(null)
  // The chat on the right takes the focus only when the user opens it.
  const [chatFocus, setChatFocus] = useState(false)
  // "Cevapla" in Bitenler: the waiting question lights up for a moment.
  const [lit, setLit] = useState(false)
  const [filter, setFilter] = useState<FilterKey | null>(null)
  // The label strip (UltraTags.tsx): one label picked, its chats lit (or the others hidden).
  const [tagKey, setTagKey] = useState<string | null>(null)
  const [tagMode, setTagModeState] = useState<UltraTagMode>(readTagMode)
  const setTagMode = useCallback((mode: UltraTagMode) => { setTagModeState(mode); keepTagMode(mode) }, [])
  const chatTags = useChatTags()
  const [query, setQuery] = useState<string | null>(null)
  const [pop, setPop] = useState<'add' | 'legend' | null>(null)
  const [menu, setMenu] = useState<(UltraMenuAt & { anchor: HTMLElement }) | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const [tick, setTick] = useState(0)
  // Followed chats that still exist; an archived one stays followed but is not shown until it is restored.
  const known = useMemo(() => ultra.chats.flatMap(id => sessions.find(chat => chat.id === id) || []), [sessions, ultra.chats])
  // Beyin (the chat marked conductor) and its team. Beyin itself is not a coordinator here: its chat is on the right;
  // the chats it opened show in their own project even when not followed, while they work or just finished.
  const beyin = useBeyinView(ultra.chats, tick)
  // A chat's own sub-chats (open_chat from that chat) come with it the same way, beside it on the map (ultraSubChats.ts).
  // The same chats the side menu's badge counts (ultraShown.ts).
  const chats = useMemo(() => ultraShownChats(sessions, ultra), [ultra, sessions, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  const beyinId = beyin?.beyin.id
  // The chat panel: a chat opened from the map takes the big panel (`bigId`), which otherwise holds Beyin's
  // chat while `ultra.beyinChat` is on; "Küçült" makes it the small window (`mini`).
  const [mini, setMini] = useState<string | null>(null)
  const [bigId, setBigId] = useState<string | null>(null)
  const bigChat = bigId ? sessions.find(chat => chat.id === bigId && chat.id !== beyinId) : undefined
  const miniChat = mini ? sessions.find(chat => chat.id === mini) : undefined
  const [starting, setStarting] = useState(false)
  const chatSide: ChatPanelSide = ultra.chatSide === 'left' ? 'left' : 'right'
  const sideOpen = !!beyin && !bigChat && !starting && (ultra.beyinChat || !!helperId)
  const openSide = useCallback((focus: BeyinFocus | null) => {
    setBeyinFocus(focus); setHelperId(null); setChatFocus(true); setBigId(null); setStarting(false); setMini(value => value === beyinId ? null : value)
    if (!ultra.beyinChat) saveUltra({ beyinChat: true })
  }, [ultra.beyinChat, beyinId])
  // "Beyin sohbeti yap" from a chat's menu or its open panel (the user, 2026-11-24): the Chats menu's own mark
  // (PATCH conductor, sessions.mjs setConductor), then the Beyin chat takes the panel at once.
  const makeBeyin = useCallback((id: string) => {
    api(`/sessions/${id}`, { conductor: true }, 'PATCH').then(() => {
      setBigId(null); setHelperId(null); setBeyinFocus(null); setStarting(false); setChatFocus(true); setMini(value => value === id ? null : value)
      saveUltra({ beyinChat: true })
    }).catch(reportError)
  }, [])
  const closeSide = useCallback(() => { setHelperId(null); setBeyinFocus(null); saveUltra({ beyinChat: false }) }, [])
  const closeHelper = useCallback(() => setHelperId(null), [])
  const helperFallback = useCallback((focus: BeyinFocus) => openSide(focus), [openSide])
  useEffect(() => {
    const open = (event: Event) => openSide((event as CustomEvent<BeyinFocus | null>).detail || null)
    const helper = (event: Event) => { const id = (event as CustomEvent<string>).detail; if (!id) return; setHelperId(id); setBigId(null); setStarting(false) }
    window.addEventListener(BEYIN_REPORT_EVENT, open); window.addEventListener(BEYIN_HELPER_EVENT, helper)
    return () => { window.removeEventListener(BEYIN_REPORT_EVENT, open); window.removeEventListener(BEYIN_HELPER_EVENT, helper) }
  }, [openSide])
  useEffect(() => { if (!lit) return; const timer = window.setTimeout(() => setLit(false), 1900); return () => clearTimeout(timer) }, [lit])
  const byBeyin = useCallback((chat: ChatSession) => !!beyinId && belongsToBeyin(chat, beyinId), [beyinId])
  const helpers = useMemo(() => beyin ? subAgentsOf(beyin) : [], [beyin])
  const team = useMemo<UltraTeamItem[] | undefined>(() => {
    if (!beyin) return undefined
    const chat = beyin.beyin
    return [
      { id: 'b:beyin', state: beyin.ask ? 'waiting' : beyin.busy ? 'working' : ultraState(chat), agent: chat.agent, node: (place, dragging, dim) => <BeyinNode view={beyin} left={place.x} top={place.y} dragging={dragging} dim={dim} /> },
      ...helpers.map((item): UltraTeamItem => ({ id: `b:${item.id}`, state: item.state, agent: item.helper.agent || chat.agent, node: (place, dragging, dim) => <HelperNode item={item} beyin={chat} left={place.x} top={place.y} dragging={dragging} dim={dim} /> })),
    ]
  }, [beyin, helpers])
  const groups = useMemo(() => {
    const byKey = new Map<string, UltraGroup>()
    for (const chat of chats) {
      const place = placeOf(chat.cwd, projects, repo, scratch)
      const group = byKey.get(place.key) || { key: place.key, title: place.title, path: place.path, project: place.project, chats: [] }
      group.chats.push(chat); byKey.set(place.key, group)
    }
    const rank = (key: string) => { const at = ultra.order.indexOf(key); return at < 0 ? ultra.order.length : at }
    return [...byKey.values()].sort((a, b) => rank(a.key) - rank(b.key))
  }, [chats, projects, repo, scratch, ultra.order])
  const folderOf = useCallback((chat: ChatSession, place: string) => { const home = layoutOfChats.homes[chat.id]; return home ? layoutOfChats.folders.find(folder => folder.id === home && folder.place === place) : undefined }, [layoutOfChats])
  // A question or new result of the followed Beyin chat counts too: its node is on the map, and the menu counts it.
  const beyinAsks = beyinWants(sessions, ultra)
  const count = (key: FilterKey) => chats.filter(chat => filterOf(ultraState(chat)) === key).length + (key === 'waiting' && beyinAsks ? 1 : 0)
  // Search: a chat's name, its project or its group.
  const words = (query || '').trim().toLocaleLowerCase('tr')
  const titleOf = useMemo(() => new Map(groups.flatMap(group => group.chats.map(chat => [chat.id, group] as const))), [groups])
  const matches = useCallback((chat: ChatSession, folder?: ChatFolder) => {
    if (!words) return true
    const group = titleOf.get(chat.id), lane = folder || (group && folderOf(chat, group.key))
    return [chat.name, group?.title, lane?.title].some(text => text?.toLocaleLowerCase('tr').includes(words))
  }, [words, titleOf, folderOf])
  const tagged = useCallback((chat: ChatSession) => !tagKey || hasTag(chat, tagKey, chatTags), [tagKey, chatTags])
  const hiddenOf = useCallback((chat: ChatSession) => tagMode === 'only' && !tagged(chat), [tagMode, tagged])
  const dimOf = useCallback((chat: ChatSession) => (!!filter && filterOf(ultraState(chat)) !== filter) || !matches(chat) || !tagged(chat), [filter, matches, tagged])
  const tagMatched = useMemo(() => chats.filter(tagged).length, [chats, tagged])
  // The strip comes with the first label: until then it would only say that nothing is labelled.
  const anyTagged = useMemo(() => chats.some(chat => hasTag(chat, 'untagged', chatTags) === false), [chats, chatTags])
  const pickTag = useCallback((key: string | null) => {
    setTagKey(key)
    if (key) controls.current?.show(chats.filter(chat => hasTag(chat, key, chatTags)).map(chat => chat.id))
  }, [chats, chatTags])
  const tagContext = useMemo(() => ({ active: tagKey, pick: pickTag, filter: true }), [tagKey, pickTag])
  const setControls = useCallback((value: UltraControls | null) => { controls.current = value }, [])
  const nothing = useCallback(() => {}, [])
  // A chat opened on the map: big beside the view, as Beyin's chat; Beyin's own opens its chat.
  const openBig = useCallback((id: string) => {
    if (id === beyinId) { openSide(null); return }
    setBigId(id); setHelperId(null); setStarting(false); setMini(value => value === id ? null : value)
    if (ultra.beyinChat) saveUltra({ beyinChat: false })
  }, [beyinId, openSide, ultra.beyinChat])
  const growMini = useCallback(() => { if (mini) openBig(mini) }, [mini, openBig])
  const closeMini = useCallback(() => setMini(null), [])
  const shrinkBeyin = useCallback(() => { closeSide(); if (beyinId) setMini(beyinId) }, [closeSide, beyinId])
  const shrinkBig = useCallback(() => { if (bigId) setMini(bigId); setBigId(null) }, [bigId])
  const closeBig = useCallback(() => setBigId(null), [])
  const startNew = useCallback(() => { setStarting(true); setHelperId(null) }, [])
  const closeStart = useCallback(() => setStarting(false), [])
  // The started chat is followed once it is known here: one followed earlier would count as deleted (below).
  const startedId = useRef<string | null>(null)
  const openStarted = useCallback((id: string) => { startedId.current = id; openBig(id) }, [openBig])
  useEffect(() => { const id = startedId.current; if (id && sessions.some(chat => chat.id === id)) { startedId.current = null; followChat(id) } }, [sessions, bigId])
  const flipSide = useCallback(() => saveUltra({ chatSide: chatSide === 'left' ? 'right' : 'left' }), [chatSide])

  // A chat deleted elsewhere leaves this screen too.
  useEffect(() => {
    if (ready && known.length < ultra.chats.length) dropChats(ultra.chats.filter(id => !known.some(chat => chat.id === id)))
  }, [known, ready, ultra.chats])
  useEffect(() => { const timer = window.setInterval(() => setTick(value => value + 1), 30000); return () => clearInterval(timer) }, [])
  useEffect(() => {
    const down = (event: PointerEvent) => {
      const target = event.target as HTMLElement
      if (!target.closest('.ut-pop-wrap, [data-ut-add]')) setPop(null)
    }
    // Escape closes what is open over the views; inside the Beyin chat it is the chat's own key (it stops Beyin).
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if ((document.activeElement as HTMLElement | null)?.closest('.ub-side .agent-chat, .uc-mini .agent-chat')) return
      setHelperId(null); setPop(null)
    }
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key) }
  }, [])
  // Lights rest where nobody can see them: off screen, and while the window is hidden.
  const nodeIds = chats.map(chat => chat.id).join(',')
  useEffect(() => {
    const area = stage.current
    if (!area) return
    const seen = new IntersectionObserver(entries => { for (const entry of entries) (entry.target as HTMLElement).toggleAttribute('data-off', !entry.isIntersecting) }, { root: area, rootMargin: '60px' })
    const watch = () => { seen.disconnect(); area.querySelectorAll('.ut-node').forEach(node => seen.observe(node)) }
    watch()
    const drawn = new MutationObserver(watch)
    drawn.observe(area, { childList: true, subtree: true, attributes: false })
    return () => { seen.disconnect(); drawn.disconnect() }
  }, [nodeIds, beyinId])
  useEffect(() => {
    const rest = () => stage.current?.toggleAttribute('data-hidden', document.visibilityState !== 'visible')
    rest()
    document.addEventListener('visibilitychange', rest)
    return () => document.removeEventListener('visibilitychange', rest)
  }, [])

  function stageClick(event: React.MouseEvent) {
    const target = event.target as HTMLElement
    if (target.closest('[data-ut-add]')) { setPop(value => value === 'add' ? null : 'add'); return }
    if (target.closest('[data-team-id="b:beyin"] .ut-hub') && event.detail === 0) { showBeyinReport(); return }
    const hit = target.closest('.ut-bubble') || (target.closest('.ut-hub') && event.detail === 0)
    const node = hit ? target.closest<HTMLElement>('.ut-node') : null
    if (node?.dataset.chatId) openBig(node.dataset.chatId)
    // One of Beyin's sub-agents: its own conversation, read-only.
    else if (node?.dataset.teamId?.startsWith('b:') && node.dataset.teamId !== 'b:beyin') showBeyinHelper(node.dataset.teamId.slice(2))
  }
  // Right click on a chat, wherever it stands in the views; the open chats beside them keep their own menus.
  function chatMenu(event: React.MouseEvent) {
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, a, .ub-side, .uc-mini')) return
    const anchor = target.closest<HTMLElement>('.ut-node[data-chat-id], .uj-row[data-chat-id]'), id = anchor?.dataset.chatId
    if (!anchor || !id || !sessions.some(chat => chat.id === id)) return
    event.preventDefault()
    setMenu({ id, x: event.clientX, y: event.clientY, anchor })
  }
  const menuChat = menu ? sessions.find(chat => chat.id === menu.id) : undefined
  function pickFilter(key: FilterKey | null) {
    const next = filter === key ? null : key
    setFilter(next)
    if (next) controls.current?.show(chats.filter(chat => filterOf(ultraState(chat)) === next).map(chat => chat.id))
  }
  const empty = ready && !chats.length && !beyin
  const view: UltraView = ultra.view === 'jobs' ? 'jobs' : 'free'
  const pickView = (next: UltraView) => { if (next !== view) saveUltra({ view: next }) }
  // İşler lists only the chats that pass the filter and the search; a lit label fades the others, as on the map.
  const listed = useCallback((chat: ChatSession) => (!filter || filterOf(ultraState(chat)) === filter) && matches(chat) && !hiddenOf(chat), [filter, matches, hiddenOf])
  const faded = useCallback((chat: ChatSession) => !tagged(chat), [tagged])
  const clearAll = useCallback(() => { setFilter(null); setQuery(null); pickTag(null) }, [pickTag])
  const projectCount = groups.length
  // Each sub-chat on the map and the chat that opened it: a line joins them (BeyinWires).
  const subLinks = useMemo(() => { const ids = new Set(chats.map(chat => chat.id)); return chats.flatMap(chat => { const from = openerIn(chat, ids); return from ? [{ chat, from }] : [] }) }, [chats])
  const subSample = subLinks.length ? <span><i className="ut-sample sub" />{t('Sub-chat')}</span> : null
  const legend = beyin ? <><span><i className="ut-sample" />{t('A chat Beyin opened')}</span>{subSample}<span><i className="ut-sample helper" />{t('Sub-agent')}</span></> : subSample || undefined
  const sidePanel = starting ? <ChatStartSide side={chatSide} savedWidth={ultra.beyinWidth} close={closeStart} opened={openStarted} />
    : bigChat ? <ChatSide key={bigChat.id} chat={bigChat} view={beyin} side={chatSide} savedWidth={ultra.beyinWidth} close={closeBig} shrink={shrinkBig} flip={flipSide} makeBeyin={makeBeyin} autoFocus />
    : beyin && sideOpen ? <ChatSide key={beyin.beyin.id} chat={beyin.beyin} view={beyin} side={chatSide} savedWidth={ultra.beyinWidth} focus={beyinFocus} helperId={helperId} closeHelper={closeHelper} helperFallback={helperFallback} close={closeSide} shrink={shrinkBeyin} flip={flipSide} autoFocus={chatFocus} lit={lit} />
    : null
  const miniPanel = miniChat && <ChatMini key={miniChat.id} chat={miniChat} view={beyin} side={chatSide} grow={growMini} close={closeMini} />

  return <div className="ut-screen" data-view={view} data-beyin={beyin ? '' : undefined} data-beyin-chat={sideOpen ? 'open' : undefined}>
    <header className="ut-top">
      <div className="ut-title"><Icon name="net-down" size={22} /><h1>{t('Ultra Tracking')}</h1></div>
      <div className="ut-seg" role="group" aria-label={t('View')}>
        <button type="button" className={view === 'free' ? 'on' : ''} data-view="free" aria-pressed={view === 'free'} onClick={() => pickView('free')}><Icon name="map" size={15} />{t('Map')}</button>
        <button type="button" className={view === 'jobs' ? 'on' : ''} data-view="jobs" aria-pressed={view === 'jobs'} onClick={() => pickView('jobs')}><Icon name="list" size={15} />{t('Jobs')}</button>
      </div>
      <div className="ut-top-right">
        {beyin && <BitenlerButton view={beyin} answer={() => { openSide(null); setLit(true) }} />}
        <button type="button" className={`ut-btn ut-new${starting ? ' on' : ''}`} aria-expanded={starting} aria-controls="ultra-chat-start" onClick={starting ? closeStart : startNew} title={t('New chat')}><Icon name="compose" size={16} /><span>{t('New chat')}</span></button>
        {beyin && <button type="button" className={`ut-btn ub-toggle${sideOpen ? ' on' : ''}`} aria-expanded={sideOpen} aria-controls="ultra-beyin-chat" onClick={() => sideOpen ? closeSide() : openSide(null)}><BeyinFace size={17} /><span>{t('Chat with Beyin')}</span></button>}
      </div>
    </header>
    <div className="ut-work" data-chat-side={chatSide} onContextMenu={chatMenu}>
      {chatSide === 'left' && sidePanel}
      <section className="ut-overview" aria-label={t('Followed work')}>
        <div className="ut-toolbar">
          <button type="button" className={`ut-chip all${filter ? '' : ' on'}`} data-filter="all" aria-pressed={!filter} onClick={() => pickFilter(null)}>{t('All')}<b>{chats.length}</b></button>
          {FILTERS.map(({ key, label }) => { const n = count(key)
            return (n > 0 || key !== 'stopped') && <button key={key} type="button" className={`ut-chip${filter === key ? ' on' : ''}`} data-filter={key} aria-pressed={filter === key} onClick={() => pickFilter(key)}><i />{t(label)}<b>{n}</b></button> })}
          <div className="ut-tools">
            <button type="button" className={`ut-btn ghost${query !== null ? ' on' : ''}`} aria-expanded={query !== null} aria-controls="ut-search" onClick={() => setQuery(value => value === null ? '' : null)} title={t('Search a chat')} aria-label={t('Search a chat')}><Icon name="search" size={16} /></button>
            <div className="ut-pop-wrap"><button type="button" className="ut-btn ghost" onClick={() => setPop(value => value === 'legend' ? null : 'legend')} aria-expanded={pop === 'legend'} title={t('What the marks mean')} aria-label={t('What the marks mean')}>?</button>{pop === 'legend' && <Legend beyin={!!beyin} />}</div>
            <div className="ut-pop-wrap"><button type="button" className="ut-btn ghost" onClick={() => setPop(value => value === 'add' ? null : 'add')} aria-expanded={pop === 'add'} title={t('Add a chat')} aria-label={t('Add a chat')}><Icon name="plus" size={16} /></button>{pop === 'add' && <AddChats close={() => setPop(null)} />}</div>
          </div>
          {query !== null && <label className="ut-search" id="ut-search"><Icon name="search" size={14} /><input autoFocus type="search" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setQuery(null) } }} placeholder={t('Search a chat, project or group…')} aria-label={t('Search a chat, project or group…')} /></label>}
        </div>
        {!empty && (tagKey || anyTagged) && <UltraTagBar chats={chats} active={tagKey} pick={pickTag} mode={tagMode} setMode={setTagMode} matched={tagMatched} />}
        <UltraTagContext.Provider value={tagContext}>
        <div ref={stage} className="ut-stage" data-view={view} data-calm={chats.length > CALM_AT ? '' : undefined} onClick={stageClick}>
          {empty ? <div className="ut-empty">
            <div className="ut-empty-icon"><Icon name="net-down" size={40} /></div>
            <h2>{t('No coordinators followed yet')}</h2>
            <ul><li>{t('A chat you add from Chats stands here as an icon.')}</li><li>{t('Chats of the same project come together by themselves.')}</li><li>{t('The chat is not deleted; it only shows here as well.')}</li></ul>
            <button type="button" className="ut-btn big" data-ut-add>+ {t('Add a chat')}</button>
          </div> : view === 'jobs' ? <UltraJobs groups={groups} shown={listed} faded={faded} icons={ultra.icons} byBeyin={beyin ? byBeyin : undefined} onOpen={openBig} onClear={clearAll} tick={tick} /> : <Suspense fallback={<div className="desktop-boot"><BrandMark size={44} /></div>}><UltraFree groups={groups} tick={tick} dimOf={dimOf} hide={tagMode === 'only' && tagKey ? hiddenOf : undefined} ultra={ultra} setControls={setControls} onZoom={nothing} onMoved={nothing} onOpen={openBig} team={team} byBeyin={beyin ? byBeyin : undefined} folderOf={folderOf} legend={legend} summary={<UltraSummary groups={groups} beyin={beyin?.beyin} beyinPlace={beyin ? placeOf(beyin.beyin.cwd, projects, repo, scratch).title : undefined} />} onTeamOpen={id => { if (id === 'b:beyin') showBeyinReport(); else if (id.startsWith('b:')) showBeyinHelper(id.slice(2)) }} /></Suspense>}
          {!empty && view === 'free' && tagKey && tagMode === 'only' && !tagMatched && <div className="ut-tag-empty" data-tag-empty><h2>{t('No matching chat')}</h2><p>{t('Pick another label or clear the filter.')}</p><button type="button" className="ut-btn" onClick={() => pickTag(null)}>{t('Show all chats')}</button></div>}
        </div>
        </UltraTagContext.Provider>
        {(beyin || subLinks.length > 0) && !empty && view === 'free' && <BeyinWires stage={stage} view={beyin} helpers={helpers} subs={subLinks} />}
        <footer className="ut-foot"><i />{t('{n} chats', { n: chats.length })} · {t('{n} projects', { n: projectCount })}{beyin && <span className="ut-foot-key"><BeyinFace size={13} />{t('Work Beyin opened')}</span>}</footer>
        {miniPanel}
      </section>
      {chatSide === 'right' && sidePanel}
      <UltraPendingQuestions openChat={openBig} />
    </div>
    {menu && menuChat && <UltraMenu key={menu.id} chat={menuChat} x={menu.x} y={menu.y} icon={jobIcon(menuChat, ultra.icons[menuChat.id])} anchor={menu.anchor.querySelector<HTMLElement>('.ut-tags [data-ultra-tags-add]') || menu.anchor} close={closeMenu} makeBeyin={() => makeBeyin(menuChat.id)} />}
  </div>
}
