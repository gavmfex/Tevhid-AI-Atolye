import { useEffect, useRef, useState, type CSSProperties, type ComponentType } from 'react'
import type { WorkspaceEntity } from '../types'
import type { AgentId, ChatSession, ServiceEvent } from './types'
import { resolveAppearance } from '../appearance'
import { assetHash, entityHash, ASSETS_STEP, CARDS_ID, ISSUES_STEP, PLAN_STEP } from '../lib/route'
import { api, onServiceEvent, reportError, useDesktop } from './client'
import { requestNewChat } from './dock'
import { Icon } from './Icons'
import { openChat } from './nets'
import { projectOf } from './chatProject'
import { chatMarkColor, chatMarkName, chatMarks } from './chatMarks'
import ProjectMark from './ProjectMark'
import { autoGlyph } from './projectGlyphs'
import type { AssetRecords } from './projectData'
import { CHAT_LABELS_ID } from './chatLabelsRoute'
import { ULTRA_ID } from './ultraRoute'
import { FEATURES_ID } from './featuresRoute'
import { SOUNDS_ID } from './soundsRoute'
import { MOCKUPS_ID } from './MockupShelf'
import { PLANS_ID } from './planRoute'
import { PROTOTYPES_ID } from './PrototypeShelf'
import { SCREENSHOTS_ID } from './screenshotRoute'
import { WORKNET_ID } from './workNetRoute'
import { readyHash } from './routes'
import { sortProjects, useSidebarPrefs } from './sidebar-prefs'
import { showAppScreen, toggleLiveScreens } from './LiveScreens'
import { APPS, appIsInstalled, openTool, type Inventory } from './WorkSidebar'
import { useIssueData } from './TodayStrip'
import NoteBoard, { useHomeNotes } from './NoteBoard'
import WorkReportCard from './WorkReportCard'
import { byUrgency, chatLine, dayKey, dayNumber, isUnfinished, lastWritten, readJournalDay, type DayDigest } from './homeWork'
import { CITIES, nextPrayer } from './prayerTimes'
import { lang, t } from '../i18n'
import './home-screen.css'

// The home "Training" link belongs to the owner's own install; the open copy leaves it out (desktop/acik-yayin.json).
const TrainingLink = Object.values(import.meta.glob<ComponentType<{ entities: WorkspaceEntity[]; className: string }>>('./TrainingLink.tsx', { eager: true, import: 'default' }))[0] as ComponentType<{ entities: WorkspaceEntity[]; className: string }> | undefined

type Toast = { text: string; undo?: () => void }
type Limits = { at: number; windows: { id: string; utilization: number; resetsAt: number | null }[] } | null
const AGENT_NAMES: Partial<Record<AgentId, string>> = { claude: 'Claude', codex: 'Codex', kimi: 'Kimi' }
const NO_MARK = 'none'
const CITY_KEY = 'atolye.home.city'
const locale = () => lang === 'tr' ? 'tr-TR' : 'en-GB'
// Kept for this run of the app: the small "you closed N today" line under the list.
let closedToday = { day: '', count: 0 }

type Destination = { name: string; line: string; icon: string; color?: string; hash?: string; run?: () => void }
const go = (place: Destination) => { if (place.run) place.run(); else if (place.hash) window.location.hash = place.hash }
function Place({ place, className, children, title }: { place: Destination; className?: string; children: React.ReactNode; title?: string }) {
  const style = place.color ? { '--c': place.color } as CSSProperties : undefined
  return place.hash
    ? <a className={className} href={place.hash} style={style} title={title}>{children}</a>
    : <button type="button" className={className} onClick={place.run} style={style} title={title}>{children}</button>
}

function ageOf(chat: ChatSession, now: Date) {
  const at = new Date(chat.lastOutputAt || chat.lastInputAt || chat.createdAt)
  const gap = dayNumber(now) - dayNumber(at)
  const clock = at.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
  if (gap <= 0) return { text: t('today {time}', { time: clock }), stale: false }
  if (gap === 1) return { text: t('yesterday {time}', { time: clock }), stale: false }
  if (gap === 2) return { text: t('2 days ago'), stale: false }
  return { text: t('for {count} days', { count: gap }), stale: true }
}

/** One search box for the whole Workshop: a match goes there, anything else becomes the text of a new chat. */
function CommandBar({ destinations, sessions, issues, prefix, notes, agents, defaultAgent, startChat, editNote, issuesHash }: {
  destinations: Destination[]; sessions: ChatSession[]; issues: { id: string; number: number; title: string }[]; prefix: string
  notes: { id: string; text: string }[]; agents: AgentId[]; defaultAgent: AgentId
  startChat: (text: string, agent: AgentId) => void; editNote: (id: string) => void; issuesHash: string
}) {
  const [query, setQuery] = useState(''), [open, setOpen] = useState(false), [active, setActive] = useState(0)
  const [agent, setAgent] = useState<AgentId>(agents.includes(defaultAgent) ? defaultAgent : agents[0] ?? defaultAgent)
  const input = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null)
  const typed = query.trim(), needle = typed.toLocaleLowerCase('tr')
  type Item = { label: string; icon: string; kind: string; run: () => void; fresh?: boolean; hash?: string }
  const places: Item[] = destinations.map(place => ({ label: place.name, icon: place.icon, kind: t('Screen'), run: () => go(place), hash: place.hash }))
  const found: Item[] = !needle ? places.slice(0, 5) : [
      ...places,
      ...sessions.map(chat => ({ label: chat.name, icon: 'chats', kind: t('Chat'), run: () => { openChat(chat).catch(reportError) } })),
      ...issues.map(issue => ({ label: `${prefix}-${issue.number} ${issue.title}`, icon: 'list', kind: t('To-do'), run: () => { window.location.hash = issuesHash } })),
      ...notes.map(note => ({ label: note.text, icon: 'note', kind: t('Note'), run: () => editNote(note.id) })),
    ].filter(item => item.label.toLocaleLowerCase('tr').includes(needle)).slice(0, 6)
  const items: Item[] = typed ? [...found, { label: t('New {agent} chat with “{text}”', { agent: AGENT_NAMES[agent] ?? agent, text: typed }), icon: 'plus', kind: 'Enter', fresh: true, run: () => startChat(typed, agent) }] : found
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.ctrlKey && !event.shiftKey && !event.altKey && event.code === 'KeyK' && !(event.target as HTMLElement | null)?.closest('.xterm, textarea, [contenteditable]')) { event.preventDefault(); input.current?.focus(); input.current?.select() } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    const away = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [])
  const run = (item?: Item) => { if (!item) return; setOpen(false); setQuery(''); input.current?.blur(); item.run() }
  const keyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { setOpen(false); input.current?.blur(); return }
    if (!items.length) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActive(current => (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length) }
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); run(items[Math.min(active, items.length - 1)]) }
  }
  return <div className="hs-command" ref={box}>
    <div className="hs-command-box">
      <Icon name="search" size={17} />
      <input ref={input} role="combobox" aria-expanded={open} aria-controls="hs-results" aria-label={t('Go somewhere or start a new chat')} autoComplete="off" spellCheck={false} value={query} placeholder={t('Search a screen or chat, or write the new work')}
        onChange={event => { setQuery(event.target.value); setActive(0); setOpen(true) }} onFocus={() => setOpen(true)} onKeyDown={keyDown} aria-activedescendant={open && items.length ? `hs-result-${active}` : undefined} />
      {agents.length > 1 && <div className="hs-agents" role="group" aria-label={t('Agent of the new chat')}>{agents.map(id => <button type="button" key={id} aria-pressed={agent === id} onClick={() => setAgent(id)}>{AGENT_NAMES[id] ?? id}</button>)}</div>}
      <kbd>Ctrl K</kbd>
    </div>
    {open && items.length > 0 && <div className="hs-results" id="hs-results" role="listbox" aria-label={t('Results')}>
      {items.map((item, index) => <button type="button" role="option" id={`hs-result-${index}`} key={`${item.kind}-${item.label}-${index}`} aria-selected={index === Math.min(active, items.length - 1)} className={item.fresh ? 'fresh' : undefined} onMouseEnter={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => run(item)}>
        <Icon name={item.icon} size={16} /><span>{item.label}</span><small>{item.kind}</small>
      </button>)}
    </div>}
  </div>
}

function WorkList({ chats, projects, filter, setFilter, toast, onNewChat, projectFilter }: {
  chats: ChatSession[]; projects: WorkspaceEntity[]; filter: string; setFilter: (value: string) => void; projectFilter: React.ReactNode
  toast: (text: string, undo?: () => void) => void; onNewChat: () => void
}) {
  const { settings } = useDesktop()
  const [expanded, setExpanded] = useState(false)
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set())
  const [, setClosed] = useState(0)
  const now = new Date(), today = dayKey(now)
  const list = chats.filter(chat => !leaving.has(chat.id))
  const marks = chatMarks(settings.chatTags)
  const markOf = (chat: ChatSession) => chat.mark ? marks.find(item => item.id === chat.mark) : undefined
  const count = (id: string) => id === 'all' ? list.length : list.filter(chat => (chat.mark || NO_MARK) === id).length
  // Each state in use, what to fix first; the postponed stay last and the unlabelled just before them.
  const order = (id: string) => ['red', 'cyan', 'blocked'].indexOf(id) >= 0 ? ['red', 'cyan', 'blocked'].indexOf(id) : id === 'yellow' ? 5 : id === NO_MARK ? 4 : 3
  const chips = [...new Set(list.map(chat => chat.mark || NO_MARK))].sort((a, b) => order(a) - order(b))
  const shownFilter = filter === 'all' || chips.includes(filter as never) ? filter : 'all'
  const resume = shownFilter === 'all' && list.length ? lastWritten(list) : null
  const rows = list.filter(chat => chat !== resume && (shownFilter === 'all' || (chat.mark || NO_MARK) === shownFilter)).sort(byUrgency)
  const shown = expanded ? rows : rows.slice(0, 6)
  const approve = (chat: ChatSession) => {
    const before = chat.mark ?? null
    setLeaving(current => new Set(current).add(chat.id))
    api(`/sessions/${chat.id}`, { mark: 'green' }, 'PATCH').then(() => {
      closedToday = { day: today, count: (closedToday.day === today ? closedToday.count : 0) + 1 }; setClosed(value => value + 1)
      toast(t('“{name}” approved, the work is closed.', { name: chat.name }), () => {
        closedToday = { day: today, count: Math.max(0, closedToday.count - 1) }; setClosed(value => value + 1)
        setLeaving(current => { const next = new Set(current); next.delete(chat.id); return next })
        api(`/sessions/${chat.id}`, { mark: before }, 'PATCH').catch(reportError)
      })
    }).catch(error => { setLeaving(current => { const next = new Set(current); next.delete(chat.id); return next }); reportError(error) })
  }
  const open = (chat: ChatSession) => { openChat(chat).catch(reportError) }
  const meta = (chat: ChatSession) => [projectOf(chat.cwd, projects)?.title, AGENT_NAMES[chat.agent], chatLine(chat)].filter(Boolean).join(' · ')
  const status = (chat: ChatSession) => {
    if (chat.activity === 'working') return <span className="hs-age hs-live"><i className="hs-lamp run" />{t('Working')}</span>
    if (chat.activity === 'waiting') return <span className="hs-age hs-stale"><i className="hs-lamp wait" />{t('Waiting for you')}</span>
    const age = ageOf(chat, now)
    return <span className={`hs-age${age.stale ? ' hs-stale' : ''}`}>{age.stale && <Icon name="clock" size={13} />}{age.text}</span>
  }
  const approveButton = (chat: ChatSession) => <button type="button" className="hs-approve" title={t('Approve: the work closes, you can undo it')} onClick={() => approve(chat)}><Icon name="check" size={14} />{t('Approve')}</button>
  const pill = (chat: ChatSession) => { const mark = markOf(chat); return <span className="hs-pill" style={mark ? { '--m': chatMarkColor(mark) } as CSSProperties : undefined}><i className="hs-dot" />{mark ? chatMarkName(mark) : t('Unlabeled')}</span> }
  const closedLine = closedToday.day === today && closedToday.count > 0 && <span className="hs-closed"><Icon name="check" size={13} />{t('You closed {count} today', { count: closedToday.count })}</span>
  return <section className="hs-work hs-card" aria-labelledby="hs-work-title">
    <div className="hs-work-head">
      <span className="hs-count">{list.length}</span>
      <div><h2 id="hs-work-title">{t('Unfinished work')}</h2><p>{t('Chats not approved yet. Approving closes the work.')}</p></div>
      {closedLine}
      <a className="hs-go" href={`#/${WORKNET_ID}`}>{t('Go to chats')}<Icon name="arrow" size={13} /></a>
    </div>
    {projectFilter}
    {list.length === 0 ? <div className="hs-empty">
      <div className="hs-empty-mark"><Icon name="check" size={26} /></div>
      <h3>{t('Nothing unfinished')}</h3><p>{t('A clean page today. You can start something new.')}</p>
      <button type="button" className="hs-btn hs-primary" onClick={onNewChat}><Icon name="plus" size={14} />{t('Start a new chat')}</button>
    </div> : <>
      <div className="hs-chips" role="group" aria-label={t('Filter by label')}>
        <button type="button" className="hs-chip" aria-pressed={shownFilter === 'all'} onClick={() => setFilter('all')}>{t('All')}<small>{list.length}</small></button>
        {chips.map(id => { const mark = marks.find(item => item.id === id); return <button type="button" key={id} className="hs-chip" aria-pressed={shownFilter === id} onClick={() => { setFilter(id); setExpanded(false) }}><i className="hs-dot" style={mark ? { '--m': chatMarkColor(mark) } as CSSProperties : undefined} />{mark ? chatMarkName(mark) : t('Unlabeled')}<small>{count(id)}</small></button> })}
      </div>
      {resume && <div className="hs-resume">
        <div className="hs-resume-text"><span className="hs-where">{t('Where you left off')} · {ageOf(resume, now).text}</span><b>{resume.name}</b><small>{meta(resume)}</small></div>
        {approveButton(resume)}
        <button type="button" className="hs-btn hs-primary" onClick={() => open(resume)}>{t('Continue')}<Icon name="arrow" size={13} /></button>
      </div>}
      <ul className="hs-rows">{shown.map(chat => <li className="hs-row" key={chat.id}>
        {pill(chat)}
        <button type="button" className="hs-row-main" title={`${chat.name} · ${chatLine(chat)}`} onClick={() => open(chat)}><b>{chat.name}</b><small>{meta(chat)}</small></button>
        {status(chat)}
        {approveButton(chat)}
      </li>)}</ul>
      {rows.length > 6 && <button type="button" className="hs-more" onClick={() => setExpanded(value => !value)}>{expanded ? t('Show less') : t('Show {count} more', { count: rows.length - 6 })}</button>}
    </>}
  </section>
}

function DayCard({ sessions, issues, working, firstCount, firstLabel, onFirst }: {
  sessions: ChatSession[]; issues: { completedAt?: string }[]; working: number; firstCount: number; firstLabel: string; onFirst: () => void
}) {
  const [day, setDay] = useState<{ date: string; digest: DayDigest } | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    api<{ today: string; days: { date: string }[] }>('/journal').then(async list => {
      const last = list.days.find(item => item.date < list.today)
      if (!last) { if (live) setDay(null); return }
      const read = await api<{ text: string }>(`/journal/day?date=${last.date}`)
      if (live) setDay({ date: last.date, digest: readJournalDay(read.text) })
    }).catch(() => { if (live) setDay(null) })
    return () => { live = false }
  }, [])
  const now = new Date(), today = dayKey(now)
  const isToday = (at?: string | null) => !!at && dayKey(new Date(at)) === today
  const wroteToday = sessions.filter(chat => isToday(chat.lastInputAt)).length
  const title = () => {
    if (!day) return t('Yesterday')
    const date = new Date(`${day.date}T12:00:00`)
    const named = date.toLocaleDateString(locale(), { day: 'numeric', month: 'long', weekday: 'long' })
    return `${dayNumber(now) - dayNumber(date) === 1 ? t('Yesterday') : t('Last working day')} · ${named}`
  }
  const stat = (value: number, label: string) => <div><strong>{value}</strong><span>{label}</span></div>
  const lines = (list: string[]) => <ul className="hs-day-lines">{list.map(line => <li key={line}>{line}</li>)}</ul>
  const first = firstCount > 0 && <button type="button" className="hs-first" onClick={onFirst}><Icon name="arrow" size={14} />{t('Start today with {count} {label} items', { count: firstCount, label: firstLabel })}</button>
  const past = day && <>
    <div className="hs-stats">{stat(day.digest.done, t('work finished'))}{stat(day.digest.chats, t('chats'))}{stat(day.digest.added, t('new work'))}</div>
    {lines(day.digest.summary.slice(0, 3))}
    {(day.digest.summary.length > 3 || day.digest.finished.length > 0) && <details className="hs-day-more"><summary>{t('Read it all')}</summary><ul className="hs-day-lines">{day.digest.summary.slice(3).map(line => <li key={line}>{line}</li>)}{day.digest.finished.length > 0 && <li>{t('Finished: {list}', { list: day.digest.finished.join(', ') })}</li>}</ul></details>}
  </>
  if (wroteToday > 0) return <section className="hs-day hs-card" aria-label={t('Summary of the day')}>
    <div className="hs-eyebrow">{t('Today · so far')}</div>
    <div className="hs-stats">{stat(issues.filter(item => isToday(item.completedAt)).length, t('work finished'))}{stat(wroteToday, t('chats'))}{stat(working, t('agents working'))}</div>
    {day && <details className="hs-day-more"><summary>{t('Summary of the last working day')}</summary><div className="hs-eyebrow hs-day-sub">{title()}</div>{past}</details>}
    {first}
  </section>
  return <section className="hs-day hs-card" aria-label={t('Summary of the day')}>
    <div className="hs-eyebrow">{title()}</div>
    {day === undefined ? <p className="hs-day-note">{t('Loading…')}</p> : day === null ? <p className="hs-day-note">{t('No journal yet. The summary of the days you work appears here.')}</p> : past}
    {first}
  </section>
}

/** Lives along the bottom: who is working, the apps, the plan's use and the next prayer time. */
function HomeBar({ sessions, toastPanel }: { sessions: ChatSession[]; toastPanel: string }) {
  const [inventory, setInventory] = useState<Inventory | null>(null)
  const [limits, setLimits] = useState<Record<string, Limits>>({})
  const [city, setCity] = useState(() => { try { return localStorage.getItem(CITY_KEY) || '' } catch { return '' } })
  const [picking, setPicking] = useState(false)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const refresh = () => api<Inventory>('/screens').then(setInventory).catch(() => {})
    void refresh()
    api<Record<string, Limits>>('/limits').then(setLimits).catch(() => {})
    const off = onServiceEvent((event: ServiceEvent) => { const value = event as ServiceEvent & { agent?: string; limits?: Limits }; if ((event.type as string) === 'gui-limits' && value.agent) setLimits(current => ({ ...current, [value.agent!]: value.limits ?? null })) })
    const timer = window.setInterval(() => { setNow(new Date()); if (document.visibilityState === 'visible') void refresh() }, 30000)
    window.addEventListener('focus', refresh)
    return () => { off(); clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [])
  const working = sessions.filter(chat => chat.agent !== 'shell' && chat.activity === 'working').length
  const waiting = sessions.filter(chat => chat.agent !== 'shell' && chat.activity === 'waiting').length
  const chats = `#/${WORKNET_ID}`
  const usageAgent = limits.claude?.windows?.length ? 'claude' : limits.codex?.windows?.length ? 'codex' : null
  const percent = (id: string) => {
    const window_ = usageAgent ? limits[usageAgent]?.windows.find(item => item.id === id) : null
    if (!window_) return null
    const reset = window_.resetsAt ? (window_.resetsAt < 1e12 ? window_.resetsAt * 1000 : window_.resetsAt) : null
    return reset && reset < now.getTime() ? 0 : Math.round(window_.utilization * 100)
  }
  const session = percent('five_hour'), week = percent('seven_day')
  const place = CITIES.find(item => item.name === city)
  const prayer = place && nextPrayer(place, now)
  const left = prayer && (prayer.minutes >= 60 ? t('{hours} h {minutes} min', { hours: Math.floor(prayer.minutes / 60), minutes: prayer.minutes % 60 }) : t('{minutes} min', { minutes: prayer.minutes }))
  const prayerNames: Record<string, string> = { imsak: 'İmsak', ogle: 'Öğle', ikindi: 'İkindi', aksam: 'Akşam', yatsi: 'Yatsı' }
  const prayerName = prayer && (prayer.friday ? 'Cuma' : prayerNames[prayer.name])
  const choose = (value: string) => { setCity(value); setPicking(false); try { localStorage.setItem(CITY_KEY, value) } catch { /* yalnızca bu oturum */ } }
  return <footer className="hs-bar" aria-label={toastPanel}>
    {working === 0 && waiting === 0 ? <a href={chats}><i className="hs-lamp" />{t('No agent is working')}</a> : <>
      {working > 0 && <a href={chats}><i className="hs-lamp run" /><b>{working}</b>{t('agents working')}</a>}
      {waiting > 0 && <a href={chats}><i className="hs-lamp wait" /><b>{waiting}</b>{t('waiting for your answer')}</a>}
    </>}
    <div className="hs-apps" role="group" aria-label={t('Apps')}>
      <span>{t('Apps')}</span>
      {APPS.map(app => { const running = !!inventory && app.running(inventory), installed = !!inventory && appIsInstalled(app, inventory)
        return <button type="button" key={app.id} disabled={!inventory || (!running && !installed)} onClick={() => showAppScreen(app.screen)} title={running ? t('{app} is open · show its live screen', { app: t(app.label) }) : installed ? t('{app} is not open · show it in Live screens', { app: t(app.label) }) : t('{app} was not found on this computer', { app: t(app.label) })}><i className={`hs-lamp${running ? ' on' : ''}`} />{t(app.label)}</button> })}
    </div>
    <div className="hs-bar-right">
      {usageAgent && session !== null && <span title={t('The plan limits of {agent}: this session and this week', { agent: AGENT_NAMES[usageAgent as AgentId] ?? usageAgent })}>{AGENT_NAMES[usageAgent as AgentId]} <b>%{session}</b>{week !== null && <> · {t('week')} <b>%{week}</b></>}</span>}
      <div className="hs-prayer">
        <button type="button" onClick={() => setPicking(value => !value)} aria-expanded={picking} title={place ? t('{city}, worked out with Diyanet’s angles; click to change the city', { city: place.name }) : t('Pick a city for the prayer times')}><Icon name="clock" size={13} />{prayer ? <span>{t('{name} in {time}', { name: prayerName!, time: left! })}</span> : <span>{t('Pick a city for the prayer times')}</span>}</button>
        {picking && <div className="hs-prayer-pick"><label>{t('City')}<select autoFocus value={city} onChange={event => choose(event.target.value)} onBlur={() => setPicking(false)} onKeyDown={event => { if (event.key === 'Escape') setPicking(false) }}><option value="">{t('Pick')}</option>{CITIES.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label></div>}
      </div>
    </div>
  </footer>
}

/** Every project as one icon: its name comes up on hover, and a click goes into the project's own screen. */
function ProjectShelf({ projects, onAdd }: { projects: WorkspaceEntity[]; onAdd: () => void }) {
  const { projectStyle } = useSidebarPrefs()
  return <section aria-labelledby="hs-shelf-title">
    <h2 className="hs-shelf-title" id="hs-shelf-title">{t('My projects')}</h2>
    <div className="hs-shelf">
      {projects.map(item => <a key={item.id} className="hs-pj" href={entityHash(item.id)} aria-label={item.title} style={{ '--c': projectStyle[item.id]?.color || autoGlyph(item).tone } as CSSProperties}><span className="hs-pj-art"><ProjectMark entity={item} size={46} /></span><span className="hs-pj-name">{item.title}</span></a>)}
      <button type="button" className="hs-pj hs-pj-add" onClick={onAdd} aria-label={t('New project')}><span className="hs-pj-art"><Icon name="plus" size={26} /></span><span className="hs-pj-name">{t('New project')}</span></button>
    </div>
  </section>
}

/** The Workshop's front page: what greets the user each day, one step from every screen (see knowledge/atolye-ozellikleri.json). */
export default function HomeScreen({ entities, project }: { entities: WorkspaceEntity[]; project: WorkspaceEntity | null }) {
  const { sessions, settings, agents, connected } = useDesktop()
  const prefs = useSidebarPrefs()
  const issueData = useIssueData()
  const notes = useHomeNotes()
  const [selected, setSelected] = useState('all')
  const [filter, setFilter] = useState('all')
  const [toast, setToast] = useState<Toast | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)
  const showToast = (text: string, undo?: () => void) => { setToast({ text, undo }); window.clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(null), undo ? 7000 : 3500) }
  useEffect(() => () => window.clearTimeout(toastTimer.current), [])
  const projects = sortProjects(entities.filter(item => item.project && item.status !== 'archived'), prefs.projectOrder)
  const chosen = projects.find(item => item.id === selected) ?? null
  const place = chosen ?? project ?? projects[0] ?? null
  // Assets can be searched by name from the command bar too.
  const [found, setFound] = useState<{ project: WorkspaceEntity; records: AssetRecords }[]>([])
  const projectIds = projects.map(item => item.id).join()
  useEffect(() => {
    let live = true
    void Promise.all(projects.map(item => api<AssetRecords>(`/projects/${encodeURIComponent(item.id)}/asset-records`).then(records => ({ project: item, records }), () => null))).then(list => { if (live) setFound(list.filter(item => item !== null)) })
    return () => { live = false }
    // The list is rebuilt on every render; its ids say whether it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIds])
  const unfinished = sessions.filter(isUnfinished)
  const countIn = (id: string) => unfinished.filter(chat => projectOf(chat.cwd, projects)?.id === id).length
  const chats = chosen ? unfinished.filter(chat => projectOf(chat.cwd, projects)?.id === chosen.id) : unfinished
  const working = sessions.filter(chat => chat.agent !== 'shell' && chat.activity === 'working').length
  const issues = (issueData?.issues ?? []).filter(item => !chosen || item.projectId === chosen.id)
  const readyTarget = place && place.project?.kind !== 'workshop' ? place.id : undefined
  const tiles: Destination[] = [
    { name: t('Chats'), line: t('{count} unfinished · {live} live', { count: unfinished.length, live: working }), icon: 'chats', color: '#6daeff', hash: `#/${WORKNET_ID}` },
    { name: t('Labels'), line: t('Labels of your chats'), icon: 'tag', color: '#ff9ec4', hash: `#/${CHAT_LABELS_ID}` },
    { name: t('Features'), line: t('What the Workshop has'), icon: 'skills', color: '#31efd7', hash: `#/${FEATURES_ID}` },
    { name: t('Connections'), line: t('Tools and accounts'), icon: 'check', color: '#93b8e8', hash: readyHash(readyTarget) },
    { name: t('Live screens'), line: t('Game screens'), icon: 'screens', color: '#ff9a3d', run: () => toggleLiveScreens(true) },
  ]
  const minis: Destination[] = [
    { name: t('Ultra Tracking'), line: '', icon: 'net-down', hash: `#/${ULTRA_ID}` },
    { name: t('Plan Net'), line: '', icon: 'tree', hash: `#/${PLANS_ID}` },
    { name: t('Cards'), line: '', icon: 'workspace', hash: `#/${CARDS_ID}` },
    { name: t('Mockups'), line: '', icon: 'mockup', hash: `#/${MOCKUPS_ID}` },
    { name: t('Prototypes'), line: '', icon: 'play', hash: `#/${PROTOTYPES_ID}` },
    { name: t('Screenshots'), line: '', icon: 'camera', hash: `#/${SCREENSHOTS_ID}` },
    { name: t('Game Sounds'), line: '', icon: 'sound', hash: `#/${SOUNDS_ID}` },
    { name: t('Notebook'), line: '', icon: 'defter', run: () => openTool('defter') },
    { name: t('Files'), line: '', icon: 'folder', run: () => openTool('files') },
    { name: t('Skills'), line: '', icon: 'skills', run: () => openTool('skills') },
    { name: 'MCP', line: '', icon: 'mcp', run: () => openTool('mcp') },
    { name: t('Projects'), line: '', icon: 'projects', run: () => openTool('projects') },
    { name: t('Settings'), line: '', icon: 'settings', run: () => openTool('settings') },
  ]
  const startChat = (text: string, agent?: AgentId) => requestNewChat(place?.project?.path, undefined, { text, agent })
  const addIssue = (text: string) => {
    if (!place) { showToast(t('Add a project first.')); return }
    api('/issues', { title: text, projectId: place.id }).then(() => showToast(t('Added to the to-do list of {project}.', { project: place.title }))).catch(reportError)
  }
  const usable = agents.filter(item => item.available && item.id !== 'shell').map(item => item.id)
  const wroteToday = sessions.some(chat => !!chat.lastInputAt && dayKey(new Date(chat.lastInputAt)) === dayKey(new Date()))
  const today = new Date()
  const friday = today.getDay() === 5
  const redMark = chatMarks(settings.chatTags).find(item => item.id === 'red')
  const reds = unfinished.filter(chat => chat.mark === 'red').length
  return <div className="hs-root">
    <div className="hs-scroll">
      <main className="hs-grid">
        <div className="hs-main">
          <header className="hs-hello">
            <h1>{wroteToday ? t('Welcome back') : friday ? t('Peace be upon you, blessed Friday') : t('Peace be upon you')}</h1>
            <p>{today.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' })}{!connected && ` · ${t('Reconnecting…')}`}</p>
          </header>
          <CommandBar destinations={[
            ...projects.flatMap(item => [
              { name: item.title, line: '', icon: 'projects', hash: entityHash(item.id) },
              { name: `${item.title} · ${t('Assets')}`, line: '', icon: 'box', hash: entityHash(item.id, ASSETS_STEP) },
              { name: `${item.title} · ${t('Plan Net')}`, line: '', icon: 'tree', hash: entityHash(item.id, PLAN_STEP) },
              { name: `${item.title} · ${t('To-do')}`, line: '', icon: 'list', hash: entityHash(item.id, ISSUES_STEP) },
            ]),
            ...tiles, ...minis,
            ...found.flatMap(({ project: owner, records }) => records.pages.flatMap(page => page.assets.map(asset => ({ name: `${asset.name} · ${owner.title} · ${page.title}`, line: '', icon: 'box', hash: assetHash(owner.id, page.id, asset.id) })))),
          ]} sessions={sessions.filter(chat => chat.agent !== 'shell' && !chat.archived)} issues={issues.filter(item => !item.suggested)} prefix={issueData?.prefix || 'TOA'} notes={(notes.notes ?? []).filter(item => item.text)}
            agents={usable} defaultAgent={settings.defaultAgent} startChat={startChat} editNote={notes.setEditing} issuesHash={place ? entityHash(place.id, ISSUES_STEP) : `#/${WORKNET_ID}`} />
          {resolveAppearance(settings).appearance === 'mercan' && <section className="hs-mercan-hero" aria-labelledby="hs-mercan-title">
            <div><span className="hs-mercan-eyebrow">{t('From an idea to a game')}</span><h2 id="hs-mercan-title">{t('What shall we create today?')}</h2><p>{t('Start with an idea, continue where you left off.')}</p><button type="button" onClick={() => requestNewChat(place?.project?.path)}>{t('Start a new chat')}<Icon name="arrow" size={15} /></button></div>
            <div className="hs-mercan-art" aria-hidden="true"><span><Icon name="code" size={28} /></span><span><Icon name="bulb" size={28} /></span><span><Icon name="layers" size={28} /></span></div>
          </section>}
          <ProjectShelf projects={projects} onAdd={() => openTool('projects')} />
          <section aria-labelledby="hs-launch-title">
            <div className="hs-launch-head">
              <span className="hs-eyebrow" id="hs-launch-title">{t('Quick access')}</span>
            </div>
            <div className="hs-tiles">{tiles.map(tile => <Place key={tile.name} place={tile} className="hs-tile hs-card" title={tile.line}><span className="hs-tile-icon"><Icon name={tile.icon} size={18} /></span><span className="hs-tile-text"><b>{tile.name}</b><small>{tile.line}</small></span></Place>)}</div>
            <div className="hs-minis">{minis.map(mini => <Place key={mini.name} place={mini}><Icon name={mini.icon} size={14} />{mini.name}</Place>)}</div>
          </section>
          <WorkList chats={chats} projects={projects} filter={filter} setFilter={setFilter} toast={showToast} onNewChat={() => requestNewChat(place?.project?.path)} projectFilter={projects.length > 0 && <div className="hs-projects hs-work-projects" role="group" aria-label={t('Choose a project')}>
            <button type="button" aria-pressed={!chosen} onClick={() => { setSelected('all'); setFilter('all') }}>{t('All')}{unfinished.length > 0 && <small>{unfinished.length}</small>}</button>
            {projects.map(item => <button type="button" key={item.id} aria-pressed={selected === item.id} onClick={() => { setSelected(item.id); setFilter('all') }}>{item.title}{countIn(item.id) > 0 && <small>{countIn(item.id)}</small>}</button>)}
          </div>} />
        </div>
        <aside className="hs-side">
          <DayCard sessions={sessions} issues={issueData?.issues ?? []} working={working} firstCount={reds} firstLabel={redMark ? chatMarkName(redMark) : ''} onFirst={() => { setSelected('all'); setFilter('red') }} />
          {TrainingLink && <TrainingLink entities={entities} className="hs-training hs-card" />}
          <WorkReportCard />
          <NoteBoard store={notes} toast={showToast} onChat={text => startChat(text)} onTodo={addIssue} />
        </aside>
      </main>
    </div>
    <HomeBar sessions={sessions} toastPanel={t('Workshop status')} />
    {toast && <div className="hs-toast" role="status"><span>{toast.text}</span>{toast.undo && <button type="button" onClick={() => { toast.undo?.(); setToast(null) }}>{t('Undo')}</button>}</div>}
  </div>
}
