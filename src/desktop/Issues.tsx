import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { t } from '../i18n'
import type { WorkspaceEntity } from '../types'
import type { AgentId, ChatSession, ChatTagSettings, BuiltInMark, ServiceEvent } from './types'
import { api, onServiceEvent, reportError, uploadImage, useDesktop } from './client'
import { AgentLogo, Icon } from './Icons'
import SessionLogo from './SessionLogo'
import SharedProjectMark from './ProjectMark'
import { useFileUrl } from './fileUrl'
import { OPEN_ISSUE } from './TodayStrip'
import { claudeModes, codexModes, effortLabels, modelsOf } from './chatChoices'
import { useNets } from './nets'
import { workNetHash } from './workNetRoute'
import { LiveMark, LivePanel } from './IssueLive'
import { SavedLists, WhenChip } from './IssueLists'
import { inWindow, type SavedList, type When } from './savedLists'
import './chat-labels.css'
import './issues.css'
import './issues-compact.css'
import { labelColorStyle, labelTone } from './labelTone'

// The to-do list (Yapılacaklar) of the Workshop, drawn like Linear: issues grouped by status in a
// list or on a board, with priority, labels, a project and an
// assignee — one of the user's roles or a plain agent. An issue can sit under a parent issue and wait
// for other issues (blockedBy). "Send" opens a chat with that AI in the project folder and gives it the
// issue as its prompt (desktop/service/issues.mjs). Nothing here calls an AI by itself. What an AI filed on
// its own waits above the list as a suggestion until the user accepts it (onto the list) or throws it away.
// "Run in order" puts the ticked issues in the queue (desktop/service/issue-queue.mjs): while the user is away
// they run one by one, each in a new chat, and end waiting for approval or marked stuck.

type Status = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done' | 'canceled'
type Priority = 0 | 1 | 2 | 3 | 4
interface Label { id: string; name: string; color: string }
/** Match the shared chat work-kind glyphs and colours without changing stored issue labels. */
function labelPresentation(label: Label, tags?: ChatTagSettings) {
  const aliases: Record<string, string> = { hata: 'bug', ozellik: 'feature', iyilestirme: 'improvement', arastirma: 'research' }
  const related = tags?.labels.find(item => item.id === (aliases[label.id] || label.id))
    || tags?.labels.find(item => item.name.toLocaleLowerCase('tr') === label.name.toLocaleLowerCase('tr'))
  return { glyph: related?.glyph || 'tag', color: related ? `var(--tag-${related.color})` : label.color,
    style: related ? labelTone(related.color) : labelColorStyle(label.color) }
}
function IssueLabel({ label, onClick }: { label: Label; onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void }) {
  const appearance = labelPresentation(label, useDesktop().settings.chatTags)
  const props = { className: 'lin-label ct-chip g-custom', style: appearance.style, title: label.name }
  const content = <><Icon name={appearance.glyph} size={14} /><span>{label.name}</span></>
  return onClick ? <button type="button" {...props} onClick={onClick}>{content}</button> : <span {...props}>{content}</span>
}

function IssueLabelSymbol({ label }: { label: Label }) {
  const item = labelPresentation(label, useDesktop().settings.chatTags)
  return <Icon name={item.glyph} size={16} style={{ color: item.color }} />
}

/** by: the user, a chat's turn, an AI's inbox file (gorev-ekle), the user approving a chat on the work net or the queue. */
interface Activity { at: string; kind: string; from?: unknown; to?: unknown; by: 'user' | 'chat' | 'inbox' | 'approve' | 'queue' | 'beyin'; agent?: string; chat?: string }
/** What of a chat's result is written back to the issue, chosen before sending (all off by default). */
interface Keep { note: boolean; image: boolean; cost: boolean }
/** How the sent chat runs: its permission mode and thinking level ('' = the AI's own default). */
interface Run { mode: string; effort: string }
interface Issue {
  id: string; number: number; title: string; description: string; plain?: string; status: Status; priority: Priority; projectId: string; assignee: string
  labels: string[]; sortOrder: number; createdAt: string; updatedAt: string; completedAt: string | null
  chats: { id: string; name: string; agent: string; at: string }[]; activity: Activity[]
  /** The issue this one is a sub-issue of ('' = none) and the issues it waits for; older data has neither. */
  parentId?: string; blockedBy?: string[]
  keep?: Keep
  run?: Run
  /** The latest result kept: the agent's short note, the picture the net took and the agent's cost estimate. */
  outcome?: { at: string; chat: string; agent: string; text?: string; image?: string; usd?: number }
  /** Filed by an AI on its own: not on the list until the user accepts it. */
  suggested?: boolean
  /** The queue could not finish it (a question, an error, the time limit); gone when it is sent again. */
  stuck?: { at: string; reason: string }
  /** Short notes left by Beyin (the marked chat's list tools), newest last; read-only here. */
  notes?: { at: string; by: string; text: string }[]
}
/** The to-do queue: issues run one by one in new chats while the user is away. */
interface QueueItem { issueId: string; state: 'waiting' | 'working' | 'checking' | 'review' | 'stuck' | 'skipped'; chatId?: string; startedAt?: string; endedAt?: string; reason?: string; commit?: { hash?: string; files: number } | null; commitError?: string }
interface QueueState { running: boolean; limitMinutes: number; limits: number[]; items: QueueItem[]; startedAt: string | null; endedAt: string | null }
interface Data { prefix: string; issues: Issue[]; labels: Label[]; lists?: SavedList[] }
type Patch = Partial<Pick<Issue, 'title' | 'description' | 'status' | 'priority' | 'projectId' | 'assignee' | 'labels' | 'sortOrder' | 'parentId' | 'blockedBy' | 'keep' | 'run' | 'suggested'>>
type Relation = 'parent' | 'blockedBy'
type View = 'all' | 'active' | 'backlog' | 'recent'
type Grouping = 'status' | 'priority' | 'assignee' | 'project' | 'none'
type Ordering = 'date' | 'priority' | 'updated' | 'created' | 'manual'
type Field = 'status' | 'priority' | 'assignee' | 'labels' | 'project'
interface Option { value: string; label: string; icon?: ReactNode; sub?: string }
interface Anchor { x: number; y: number }
/** edit = change issues, filter = choose a field to filter by, filter-value = its values, scope = which project the screen shows. */
interface PickerState { mode: 'edit' | 'filter' | 'filter-value' | 'scope'; field: Field; ids: string[]; anchor: Anchor; then?: 'send' | 'queue' }

interface MarkerAppearance { glyph: string; tone: string }
const STATUSES: (MarkerAppearance & { id: Status; label: string; mark?: BuiltInMark })[] = [
  { id: 'backlog', label: 'Backlog', glyph: 'clock', tone: 'yellow', mark: 'yellow' },
  { id: 'todo', label: 'Todo', glyph: 'clipboard', tone: 'blue' },
  { id: 'in_progress', label: 'In Progress', glyph: 'play', tone: 'blue' },
  { id: 'in_review', label: 'In Review', glyph: 'flask', tone: 'cyan', mark: 'cyan' },
  { id: 'done', label: 'Done', glyph: 'check-circle', tone: 'green', mark: 'green' },
  { id: 'canceled', label: 'Canceled', glyph: 'dropped', tone: 'muted', mark: 'dropped' },
]
const LIST_ORDER: Status[] = ['in_review', 'in_progress', 'todo', 'backlog', 'done', 'canceled']
const PRIORITIES: { id: Priority; label: string }[] = [
  { id: 0, label: 'No priority' }, { id: 1, label: 'Urgent' }, { id: 2, label: 'High' }, { id: 3, label: 'Medium' }, { id: 4, label: 'Low' },
]
const PRIORITY_ORDER: Priority[] = [1, 2, 3, 4, 0]
const VIEWS: { id: View; label: string }[] = [{ id: 'all', label: 'All issues' }, { id: 'active', label: 'Active' }, { id: 'backlog', label: 'Backlog' }, { id: 'recent', label: 'Recently done' }]
const FIELD_LABELS: Record<Field, string> = { status: 'Status', priority: 'Priority', assignee: 'Assignee', labels: 'Labels', project: 'Project' }
const SHORTCUTS: Record<Field, string> = { status: 'S', priority: 'P', assignee: 'A', labels: 'L', project: '' }
const PLACEHOLDERS: Record<Field, () => string> = { status: () => t('Change status…'), priority: () => t('Set priority to…'), assignee: () => t('Assign to…'), labels: () => t('Change labels…'), project: () => t('Move to project…') }
const statusOf = (id: Status) => STATUSES.find(item => item.id === id) || STATUSES[1]
const isClosed = (status: Status) => status === 'done' || status === 'canceled'
/** Plain preview only; the full editable description stays on the issue. */
const issueExcerpt = (issue: Issue) => (issue.plain || issue.description || '')
  .replace(/```[\s\S]*?```/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/(^|\n)#{1,6}\s+/g, ' ')
  .replace(/[*`]/g, '').replace(/\s+/g, ' ').trim()

/** An issue an AI filed (gorev-ekle), for example work left over from a chat. */
const byAi = (issue: Issue) => issue.activity[0]?.by === 'inbox'
const AiTag = () => <span className="lin-ai" title={t('Added by an AI')}>{t('AI tag')}</span>
const NO_KEEP: Keep = { note: false, image: false, cost: false }
const KEEPS: { id: keyof Keep; label: string; tip: string }[] = [
  { id: 'note', label: 'Keep note', tip: 'The AI ends with a short note: what was done, what is left, what to look at.' },
  { id: 'image', label: 'Keep picture', tip: 'The picture the work net already took, if there is one.' },
  { id: 'cost', label: 'Keep cost', tip: 'The AI\'s own cost estimate, if it gives one.' },
]
/** "When it is done, write to the issue: Note · Picture · Cost", each a toggle; none costs anything extra. */
function KeepPicker({ keep, onChange }: { keep: Keep | undefined; onChange: (keep: Keep) => void }) {
  const value = keep || NO_KEEP
  return <div className="lin-keep" role="group" aria-label={t('When it is done, write to the issue')}>
    <span>{t('When it is done, write to the issue')}</span>
    {KEEPS.map(item => <button key={item.id} type="button" className={`lin-keep-btn${value[item.id] ? ' on' : ''}`} aria-pressed={value[item.id]} title={t(item.tip)}
      onClick={() => onChange({ ...value, [item.id]: !value[item.id] })}>{value[item.id] && <Glyph name="check" size={10} />}{t(item.label)}</button>)}
  </div>
}
const NO_RUN: Run = { mode: '', effort: '' }
/** "How it runs: permissions · thinking", for the chosen AI, as its message box offers them; each opens a short
 *  list. Default leaves the role's or the AI's own setting. The queue skips permissions whatever is chosen. */
function RunPicker({ who, run, onChange }: { who: Assignee | undefined; run: Run | undefined; onChange: (run: Run) => void }) {
  const value = run || NO_RUN
  const [open, setOpen] = useState<{ field: keyof Run; anchor: Anchor } | null>(null)
  const [levels, setLevels] = useState<string[] | null>(null)
  const agent = who?.agent, model = who?.model
  useEffect(() => {
    if (agent !== 'claude' && agent !== 'codex') return
    let live = true
    // The levels of the role's model, else the AI's default one, as the new-chat screen offers them.
    void modelsOf(agent).then(list => {
      const chosen = list.find(item => item.id === model) || list.find(item => item.isDefault) || list[0]
      if (live) setLevels(chosen?.noEffort ? [] : chosen?.efforts || [])
    })
    return () => { live = false; setLevels(null) }
  }, [agent, model])
  if (!who) return null
  const codex = who.agent === 'codex'
  const danger = codex ? { id: 'full-access', label: 'Full access', detail: 'Runs anything without asking' } : { id: 'bypassPermissions', label: 'Skip permissions', detail: 'Never asks; use only in folders you trust' }
  const modes = [...(codex ? codexModes : claudeModes), danger]
  const mode = modes.find(item => item.id === value.mode)
  // A level the AI's model does not offer falls back to the default, as the server does when sending.
  const effort = value.effort && (value.effort === 'auto' || !levels || levels.includes(value.effort)) ? value.effort : ''
  const options: Record<keyof Run, Option[]> = {
    mode: [{ value: '', label: t('Default'), sub: t('As the chat would start') }, ...modes.map(item => ({ value: item.id, label: t(item.label), sub: t(item.detail) }))],
    effort: [{ value: '', label: t('Default'), sub: t('As the chat would start') }, { value: 'auto', label: t('Automatic') }, ...(levels || []).map(id => ({ value: id, label: t(effortLabels[id] || id) }))],
  }
  const pick = (field: keyof Run) => (event: React.MouseEvent) => setOpen({ field, anchor: anchorOf(event.currentTarget) })
  return <div className="lin-keep lin-run" role="group" aria-label={t('How it runs')}>
    <span>{t('How it runs')}</span>
    <button type="button" className={`lin-keep-btn${mode ? ' on' : ''}${mode?.id === danger.id ? ' danger' : ''}`} onClick={pick('mode')} title={t('Permission mode')}>{`${t('Permissions')}: ${mode ? t(mode.label) : t('Default')}`}<Glyph name="down" size={10} /></button>
    <button type="button" className={`lin-keep-btn${effort ? ' on' : ''}`} onClick={pick('effort')} title={t('Thinking level')}>{`${t('Thinking')}: ${effort ? t(effortLabels[effort] || effort) : t('Default')}`}<Glyph name="down" size={10} /></button>
    {open && <Picker anchor={open.anchor} options={options[open.field]} selected={[open.field === 'mode' ? mode?.id || '' : effort]} placeholder={open.field === 'mode' ? t('Permission mode') : t('Thinking level')}
      onClose={() => setOpen(null)} onPick={choice => onChange({ ...value, [open.field]: choice })} />}
  </div>
}
/** The latest result kept on the issue: a short note, a picture and the cost, as they were chosen. */
function Outcome({ outcome }: { outcome: NonNullable<Issue['outcome']> }) {
  const url = useFileUrl(outcome.image)
  return <section className="lin-outcome">
    <h3>{t('Result')}<time title={new Date(outcome.at).toLocaleString('tr-TR')}>{ago(outcome.at)}</time></h3>
    {outcome.text && <p>{outcome.text}</p>}
    {outcome.image && url && <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" /></a>}
    <small>{outcome.chat}{outcome.usd ? ` · ≈ $${outcome.usd.toFixed(2)}` : ''}</small>
  </section>
}
/** Beyin's notes on the item, newest first; written by its tools, not edited here. */
function Notes({ notes }: { notes: NonNullable<Issue['notes']> }) {
  return <section className="lin-notes">
    <h3>{t('Notes')}<span className="lin-count">{notes.length}</span></h3>
    <ol>{[...notes].reverse().map((note, index) => <li key={index}><p>{note.text}</p>
      <small>{note.by === 'beyin' ? 'Beyin' : t('You')} · <time title={new Date(note.at).toLocaleString('tr-TR')}>{ago(note.at)}</time></small></li>)}</ol>
  </section>
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const PREFS = 'atolye.issues.v2'
// A layout that no longer exists (the removed net view) falls back to the list. Settings saved before
// the date ordering (2026-10-24) keep everything but the ordering, so the list opens by date.
const loadPrefs = () => {
  try {
    const current = localStorage.getItem(PREFS)
    const saved = JSON.parse(current || localStorage.getItem('atolye.issues') || '{}') as Partial<Prefs>
    if (!current) delete saved.ordering
    if (saved.layout !== 'list' && saved.layout !== 'board' && saved.layout !== 'compact') delete saved.layout
    return saved
  } catch { return {} }
}
type Layout = 'list' | 'board' | 'compact'
interface Prefs { view: View; layout: Layout; grouping: Grouping; ordering: Ordering; showClosed: boolean }
const DEFAULT_PREFS: Prefs = { view: 'all', layout: 'list', grouping: 'status', ordering: 'date', showClosed: true }
const shortDate = (value: string) => new Date(value).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })
// Today only the time; another day the date and the time ("8 Eki 14:05").
function dateTime(value: string) {
  const date = new Date(value), time = date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
  return date.toDateString() === new Date().toDateString() ? time : `${shortDate(value)} ${time}`
}
// The moment that matters for an issue: when it was finished or canceled, else when it was last
// assigned or sent to an AI, else when it was created. The date ordering sorts by it, newest first.
function momentOf(issue: Issue): { at: string; kind: 'closed' | 'assigned' | 'created' } {
  if (isClosed(issue.status)) return { at: issue.completedAt || issue.updatedAt, kind: 'closed' }
  const assigned = issue.activity.filter(entry => entry.kind === 'assignee' || entry.kind === 'sent').reduce((last, entry) => entry.at > last ? entry.at : last, '')
  return assigned ? { at: assigned, kind: 'assigned' } : { at: issue.createdAt, kind: 'created' }
}
// Every moment a date search can find an issue by: created, assigned or sent, finished or canceled.
const momentsOf = (issue: Issue) => [issue.createdAt, issue.completedAt || '', ...issue.activity.filter(entry => entry.kind === 'assignee' || entry.kind === 'sent').map(entry => entry.at)].filter(Boolean)
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())
const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
const startOfWeek = (date: Date) => addDays(startOfDay(date), -((date.getDay() + 6) % 7))
// Day sections of the closed groups when the list goes by date. The week starts on Monday.
function dayBucket(value: string) {
  const day = startOfDay(new Date(value)).getTime(), today = startOfDay(new Date())
  if (day >= today.getTime()) return 'Today'
  if (day >= addDays(today, -1).getTime()) return 'Yesterday'
  if (day >= startOfWeek(today).getTime()) return 'This week'
  return 'Older'
}
const MONTHS = ['oca', 'şub', 'mar', 'nis', 'may', 'haz', 'tem', 'ağu', 'eyl', 'eki', 'kas', 'ara']
// A date in the search text ("bugün", "dün", "bu hafta", "geçen hafta", "bu ay", "24 eki", "24 ekim 2026",
// "24.10", "24.10.2026") becomes a day range; the rest of the text is searched as words.
function dateSearch(folded: string): { from: number; to: number; label: string; rest: string } | null {
  const today = startOfDay(new Date())
  const named: [RegExp, () => [Date, Date]][] = [
    [/(^|\s)bugün(?=\s|$)/, () => [today, addDays(today, 1)]],
    [/(^|\s)dün(?=\s|$)/, () => [addDays(today, -1), today]],
    [/(^|\s)bu hafta(?=\s|$)/, () => [startOfWeek(today), addDays(today, 1)]],
    [/(^|\s)geçen hafta(?=\s|$)/, () => [addDays(startOfWeek(today), -7), startOfWeek(today)]],
    [/(^|\s)bu ay(?=\s|$)/, () => [new Date(today.getFullYear(), today.getMonth(), 1), addDays(today, 1)]],
  ]
  const range = (match: RegExpMatchArray, from: Date, to: Date, label: string) => ({ from: from.getTime(), to: to.getTime(), label, rest: folded.replace(match[0], ' ').replace(/\s+/g, ' ').trim() })
  for (const [pattern, days] of named) { const match = folded.match(pattern); if (match) { const [from, to] = days(); return range(match, from, to, match[0].trim()) } }
  // A day without a year is the latest one that is not in the future.
  const day = (date: number, month: number, year?: number) => {
    let at = new Date(year ?? today.getFullYear(), month, date)
    if (year === undefined && at > today) at = new Date(today.getFullYear() - 1, month, date)
    return at.getMonth() === month ? at : null
  }
  const written = folded.match(/(^|\s)(\d{1,2}) ([a-zçğıöşü]{3,})(?: (\d{4}))?(?=\s|$)/)
  const month = written ? MONTHS.findIndex(prefix => written[3].startsWith(prefix)) : -1
  const dotted = folded.match(/(^|\s)(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?(?=\s|$)/)
  const match = written && month >= 0 ? written : dotted
  const at = written && month >= 0 ? day(Number(written[2]), month, written[4] ? Number(written[4]) : undefined)
    : dotted ? day(Number(dotted[2]), Number(dotted[3]) - 1, dotted[4] ? Number(dotted[4]) : undefined) : null
  return at && match ? range(match, at, addDays(at, 1), at.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: at.getFullYear() === today.getFullYear() ? undefined : 'numeric' })) : null
}
function ago(value: string) {
  const seconds = (Date.now() - Date.parse(value)) / 1000
  const format = new Intl.RelativeTimeFormat('tr', { numeric: 'auto' })
  if (seconds < 45) return t('just now')
  if (seconds < 3600) return format.format(-Math.round(seconds / 60), 'minute')
  if (seconds < 86400) return format.format(-Math.round(seconds / 3600), 'hour')
  if (seconds < 86400 * 30) return format.format(-Math.round(seconds / 86400), 'day')
  return shortDate(value)
}
const typing = (target: EventTarget | null) => {
  const element = target as HTMLElement | null
  return !!element && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT' || element.isContentEditable)
}
const anchorOf = (element: Element | null | undefined): Anchor => { const rect = element?.getBoundingClientRect(); return rect ? { x: rect.left, y: rect.bottom + 4 } : { x: window.innerWidth / 2 - 130, y: 120 } }

/* ── Relations: sub-issues (parentId) and waiting (blockedBy) ── */

/** True when following `next` from `start` reaches `target` — the same loop check as the service. */
function reaches(start: string, target: string, next: (id: string) => string[]) {
  const seen = new Set<string>(), stack = [start]
  while (stack.length) {
    const id = stack.pop()!
    if (id === target) return true
    if (seen.has(id)) continue
    seen.add(id); stack.push(...next(id))
  }
  return false
}
interface Relations { byId: Map<string, Issue>; children: Map<string, Issue[]>; blockers: (issue: Issue) => Issue[]; waiting: (issue: Issue) => Issue[] }
function relationsOf(issues: Issue[]): Relations {
  const byId = new Map(issues.map(issue => [issue.id, issue]))
  const children = new Map<string, Issue[]>()
  for (const issue of issues) if (issue.parentId && byId.has(issue.parentId)) children.set(issue.parentId, [...(children.get(issue.parentId) || []), issue])
  // Only unfinished issues hold another one back.
  const blockers = (issue: Issue) => (issue.blockedBy || []).map(id => byId.get(id)).filter((item): item is Issue => !!item && !isClosed(item.status))
  const waiting = (issue: Issue) => issues.filter(item => (item.blockedBy || []).includes(issue.id))
  return { byId, children, blockers, waiting }
}
/** The issues one issue may take as its parent or wait for: same project, never itself, never a loop. */
function relationChoices(kind: Relation, issue: Issue, issues: Issue[], relations: Relations) {
  const ok = (other: Issue) => {
    if (other.id === issue.id || other.projectId !== issue.projectId) return false
    if (kind === 'parent') return !reaches(other.id, issue.id, id => { const parent = relations.byId.get(id)?.parentId; return parent ? [parent] : [] })
    return !reaches(other.id, issue.id, id => relations.byId.get(id)?.blockedBy || [])
  }
  return issues.filter(ok).sort((a, b) => Number(isClosed(a.status)) - Number(isClosed(b.status)) || b.number - a.number)
}

/* Shared chat marks and priorities, with task names and task behaviour. */
const markerColor = (item: MarkerAppearance) => `var(--tag-${item.tone})`
function statusPresentation(status: Status, tags?: ChatTagSettings): MarkerAppearance {
  const item = statusOf(status), custom = item.mark ? tags?.marks?.[item.mark] : undefined
  return { glyph: custom?.glyph || item.glyph, tone: custom?.color || item.tone }
}
function priorityPresentation(priority: Priority, tags?: ChatTagSettings): MarkerAppearance {
  const defaults: Record<Priority, MarkerAppearance & { id?: string }> = {
    0: { glyph: 'more', tone: 'muted' }, 1: { id: 'urgent', glyph: 'urgent', tone: 'red' },
    2: { id: 'high', glyph: 'high', tone: 'orange' }, 3: { glyph: 'flag', tone: 'yellow' },
    4: { id: 'low', glyph: 'low', tone: 'muted' },
  }
  const item = defaults[priority], custom = item.id ? tags?.labels.find(label => label.id === item.id) : undefined
  return { glyph: custom?.glyph || item.glyph, tone: custom?.color || item.tone }
}
export function StatusIcon({ status, size = 16 }: { status: Status; size?: number }) {
  const item = statusPresentation(status, useDesktop().settings.chatTags)
  return <Icon name={item.glyph} size={size} className="lin-status-icon" style={{ color: markerColor(item) }} />
}
export function PriorityIcon({ priority, size = 16 }: { priority: Priority; size?: number }) {
  const item = priorityPresentation(priority, useDesktop().settings.chatTags)
  return <Icon name={item.glyph} size={size} className={`lin-prio-icon${priority === 0 ? ' none' : ''}`} style={{ color: markerColor(item) }} />
}
function IssueMarker({ status, priority, onClick }: { status?: Status; priority?: Priority; onClick: (event: React.MouseEvent<HTMLButtonElement>) => void }) {
  const tags = useDesktop().settings.chatTags
  const item = status !== undefined ? statusPresentation(status, tags) : priorityPresentation(priority ?? 0, tags)
  const name = status !== undefined ? t(statusOf(status).label) : t(PRIORITIES[priority ?? 0].label)
  return <button type="button" className={`lin-marker ct-chip g-${status !== undefined ? 'status' : 'priority'}${priority === 0 ? ' quiet' : ''}`} style={labelTone(item.tone)} title={`${t(status !== undefined ? 'Status' : 'Priority')}: ${name}`} aria-haspopup="dialog" onClick={onClick}>
    <Icon name={item.glyph} size={14} /><span>{name}</span>
  </button>
}
function IssueSelection({ checked, issueKey, onChange }: { checked: boolean; issueKey: string; onChange: () => void }) {
  return <label className={`lin-check${checked ? ' visible' : ''}`} onClick={event => event.stopPropagation()} title={t('Select issue {key}', { key: issueKey })}>
    <input type="checkbox" aria-label={t('Select issue {key}', { key: issueKey })} checked={checked} onChange={onChange} />
    <span className={`lin-checkbox${checked ? ' on' : ''}`} aria-hidden="true">{checked && <Icon name="check" size={12} />}</span>
  </label>
}

type GlyphName = 'plus' | 'filter' | 'display' | 'send' | 'search' | 'close' | 'up' | 'down' | 'chat' | 'list' | 'board' | 'project' | 'label' | 'user' | 'check' | 'more' | 'image' | 'sub' | 'blocked' | 'open' | 'queue' | 'stop'
function Glyph({ name, size = 16 }: { name: GlyphName; size?: number }) {
  const icons: Partial<Record<GlyphName, string>> = { display: 'settings', chat: 'chats', board: 'columns', project: 'projects', label: 'tag', user: 'users', image: 'camera', sub: 'branch', open: 'external', queue: 'list' }
  return <Icon name={icons[name] || name} size={size} className="lin-glyph" />
}

const FIELD_ICONS: Record<Field, ReactNode> = { status: <StatusIcon status="in_progress" />, priority: <PriorityIcon priority={2} />, assignee: <Glyph name="user" />, labels: <Glyph name="label" />, project: <Glyph name="project" /> }

/* ── Who does the work: the user's roles and the plain agents ── */

interface Assignee { value: string; name: string; sub: string; agent: AgentId; color: string; model?: string }
function useAssignees(): Assignee[] {
  const { settings, agents } = useDesktop()
  return useMemo(() => {
    const colorOf = (id: string) => agents.find(item => item.id === id)?.color || '#8a8f98'
    const labelOf = (id: string) => agents.find(item => item.id === id)?.label || (id === 'claude' ? 'Claude Code' : 'Codex')
    const roles = (settings.roles || []).map(role => ({ value: `role:${role.id}`, name: role.name, sub: `${labelOf(role.agent)}${role.model && role.model !== 'auto' ? ` · ${role.model}` : ''}`, agent: role.agent as AgentId, color: colorOf(role.agent), model: role.model }))
    const plain = (['claude', 'codex'] as const).filter(id => agents.length === 0 || agents.some(item => item.id === id && item.available)).map(id => ({ value: `agent:${id}`, name: labelOf(id), sub: t('Default settings'), agent: id as AgentId, color: colorOf(id) }))
    return [...roles, ...plain]
  }, [settings.roles, agents])
}

function Avatar({ who, size = 18 }: { who: Assignee | undefined; size?: number }) {
  if (!who) return <span className="lin-avatar empty" style={{ width: size, height: size }} aria-hidden="true"><Glyph name="user" size={size - 6} /></span>
  return <span className="lin-avatar" style={{ width: size, height: size, '--c': who.color } as CSSProperties} aria-hidden="true"><AgentLogo agent={who.agent} size={size - 6} /></span>
}

/** The project's badge as the left bar and chats show it (the user's emoji and colour); a plain glyph for "no project". */
function ProjectMark({ project, size = 14 }: { project: WorkspaceEntity | undefined; size?: number }) {
  if (project) return <SharedProjectMark entity={project} size={size} />
  return <span className="lin-project-mark letter" style={{ width: size, height: size, fontSize: size * 0.62 }} aria-hidden="true"><Glyph name="project" size={size} /></span>
}

/* ── Data ── */

function useIssues() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const refetch = useCallback(() => api<Data>('/issues').then(setData).catch(value => setError(message(value))), [])
  useEffect(() => {
    let live = true
    api<Data>('/issues').then(value => { if (live) setData(value) }).catch(value => { if (live) setError(message(value)) })
    const off = onServiceEvent((event: ServiceEvent) => { const next = (event as ServiceEvent & { issues?: Data }).issues; if (event.type === 'issues' && next) setData(next) })
    return () => { live = false; off() }
  }, [])
  const update = useCallback((ids: string[], patch: Patch) => {
    if (!ids.length) return
    setData(value => value && { ...value, issues: value.issues.map(item => ids.includes(item.id) ? { ...item, ...patch, updatedAt: new Date().toISOString() } : item) })
    void (ids.length === 1 ? api(`/issues/${ids[0]}`, patch, 'PATCH') : api('/issues/bulk', { ids, patch })).catch(value => { reportError(value); void refetch() })
  }, [refetch])
  return { data, error, update, refetch }
}

function useQueue() {
  const [queue, setQueue] = useState<QueueState | null>(null)
  useEffect(() => {
    let live = true
    api<QueueState>('/issues/queue').then(value => { if (live) setQueue(value) }).catch(() => {})
    const off = onServiceEvent((event: ServiceEvent) => { const next = (event as ServiceEvent & { queue?: QueueState }).queue; if (event.type === 'issue-queue' && next) setQueue(next) })
    return () => { live = false; off() }
  }, [])
  return queue
}

/* ── Popover picker (Linear's command-style dropdown) ── */

function Popover({ anchor, onClose, children, width = 260 }: { anchor: Anchor; onClose: () => void; children: ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: anchor.x, top: anchor.y })
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    const left = Math.max(8, Math.min(anchor.x, window.innerWidth - box.width - 8))
    const top = anchor.y + box.height > window.innerHeight - 8 ? Math.max(8, anchor.y - box.height - 36) : anchor.y
    setPosition({ left, top })
  }, [anchor.x, anchor.y])
  useEffect(() => {
    const down = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) onClose() }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }
    window.addEventListener('mousedown', down, true)
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true) }
  }, [onClose])
  return createPortal(<div ref={ref} className="lin-popover" style={{ left: position.left, top: position.top, width }} role="dialog">{children}</div>, document.body)
}

function Picker({ anchor, options, selected, multi, placeholder, shortcut, onPick, onClose, onCreate, width }: {
  anchor: Anchor; options: Option[]; selected: string[]; multi?: boolean; placeholder: string; shortcut?: string
  onPick: (value: string) => void; onClose: () => void; onCreate?: (name: string) => void; width?: number
}) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const folded = query.trim().toLocaleLowerCase('tr')
  const shown = folded ? options.filter(item => `${item.label} ${item.sub || ''}`.toLocaleLowerCase('tr').includes(folded)) : options
  const creatable = onCreate && folded && !options.some(item => item.label.toLocaleLowerCase('tr') === folded)
  const count = shown.length + (creatable ? 1 : 0)
  const choose = (position: number) => {
    if (position >= shown.length) { if (creatable) { onCreate!(query.trim()); setQuery('') } return }
    onPick(shown[position].value)
    if (!multi) onClose()
  }
  useEffect(() => { listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' }) }, [index])
  return <Popover anchor={anchor} onClose={onClose} width={width}>
    <div className="lin-picker-search">
      <input autoFocus value={query} placeholder={placeholder} onChange={event => { setQuery(event.target.value); setIndex(0) }} onKeyDown={event => {
        if (event.key === 'ArrowDown') { event.preventDefault(); setIndex(value => Math.min(count - 1, value + 1)) }
        else if (event.key === 'ArrowUp') { event.preventDefault(); setIndex(value => Math.max(0, value - 1)) }
        else if (event.key === 'Enter') { event.preventDefault(); choose(index) }
        else if (!query && /^[1-9]$/.test(event.key) && Number(event.key) <= shown.length) { event.preventDefault(); choose(Number(event.key) - 1) }
      }} />
      {shortcut && <kbd>{shortcut}</kbd>}
    </div>
    <div className="lin-picker-list" ref={listRef} role="listbox" aria-multiselectable={multi || undefined}>
      {shown.map((item, position) => {
        const on = selected.includes(item.value)
        return <button key={item.value} type="button" role="option" aria-selected={on} data-index={position} className={`lin-option${position === index ? ' active' : ''}${on ? ' on' : ''}`} onMouseEnter={() => setIndex(position)} onClick={() => choose(position)}>
          {multi && <span className={`lin-checkbox${on ? ' on' : ''}`}>{on && <Glyph name="check" size={10} />}</span>}
          {item.icon && <span className="lin-option-icon">{item.icon}</span>}
          <span className="lin-option-text"><span>{item.label}</span>{item.sub && <small>{item.sub}</small>}</span>
          {!multi && on && <span className="lin-option-check"><Glyph name="check" size={12} /></span>}
          {!query && position < 9 && <span className="lin-option-key">{position + 1}</span>}
        </button>
      })}
      {creatable && <button type="button" data-index={shown.length} className={`lin-option${index === shown.length ? ' active' : ''}`} onMouseEnter={() => setIndex(shown.length)} onClick={() => choose(shown.length)}><span className="lin-option-icon"><Glyph name="plus" /></span><span className="lin-option-text"><span>{t('Create label: "{name}"', { name: query.trim() })}</span></span></button>}
      {!count && <p className="lin-picker-empty">{t('No results')}</p>}
    </div>
  </Popover>
}

/* ── The screen ── */

export default function IssuesScreen({ entity, entities }: { entity: WorkspaceEntity; entities: WorkspaceEntity[] }) {
  const { data, error, update, refetch } = useIssues()
  const queue = useQueue()
  const { sessions, connected, settings } = useDesktop()
  const assignees = useAssignees()
  const [prefs, setPrefs] = useState<Prefs>(() => ({ ...DEFAULT_PREFS, ...loadPrefs() }))
  const [scope, setScope] = useState<string>(entity.id)
  const [filters, setFilters] = useState<Partial<Record<Field, string[]>>>({})
  // A saved list in force (its tab is lit) and the time window it or the user chose.
  const [listId, setListId] = useState<string | null>(null)
  const [when, setWhen] = useState<When>('')
  const [search, setSearch] = useState('')
  const [searching, setSearching] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [focusId, setFocusId] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState<Patch | null>(null)
  const [picker, setPicker] = useState<PickerState | null>(null)
  const [relPicker, setRelPicker] = useState<{ kind: Relation; id: string; anchor: Anchor } | null>(null)
  const [menu, setMenu] = useState<{ ids: string[]; anchor: Anchor } | null>(null)
  const [display, setDisplay] = useState<Anchor | null>(null)
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null)
  const [dragging, setDragging] = useState<string[] | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const rows = useRef(new Map<string, HTMLElement>())
  const pref = <K extends keyof Prefs>(key: K, value: Prefs[K]) => setPrefs(current => { const next = { ...current, [key]: value }; try { localStorage.setItem(PREFS, JSON.stringify(next)) } catch { /* yalnızca bu oturum */ } return next })

  const projects = useMemo(() => entities.filter(item => item.project && item.status !== 'archived'), [entities])
  const projectOf = useCallback((id: string) => projects.find(item => item.id === id) || entities.find(item => item.id === id), [projects, entities])
  const whoOf = useCallback((value: string) => assignees.find(item => item.value === value), [assignees])
  const labels = useMemo(() => data?.labels ?? [], [data])
  const relations = useMemo(() => relationsOf(data?.issues ?? []), [data])
  const labelOf = (id: string) => labels.find(item => item.id === id)
  const prefix = data?.prefix || 'TOA'
  const key = (issue: Issue) => `${prefix}-${issue.number}`

  // An issue clicked on the home page opens here, with the scope widened when it lives elsewhere.
  const [pending, setPending] = useState<string | null>(() => { try { return sessionStorage.getItem(OPEN_ISSUE) } catch { return null } })
  useEffect(() => { try { sessionStorage.removeItem(OPEN_ISSUE) } catch { /* okunduysa yeter */ } }, [])
  if (pending && data) {
    const issue = data.issues.find(item => item.id === pending)
    setPending(null)
    if (issue) { if (issue.projectId !== entity.id) setScope(issue.projectId || '*'); setOpenId(issue.id) }
  }

  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(null), 6000); return () => window.clearTimeout(timer) }, [toast])

  // Search: a date in it keeps the issues created, assigned or closed that day; the words look in the
  // key, title, description, labels, assignee and project.
  const searched = useMemo(() => {
    const folded = search.trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ')
    const date = dateSearch(folded)
    const words = (date ? date.rest : folded).split(' ').filter(Boolean)
    const match = (issue: Issue) => {
      if (date && !momentsOf(issue).some(at => { const time = Date.parse(at); return time >= date.from && time < date.to })) return false
      if (!words.length) return true
      const text = [`${prefix}-${issue.number}`, issue.title, issue.description, issue.plain || '', ...issue.labels.map(id => labels.find(item => item.id === id)?.name || ''),
        whoOf(issue.assignee)?.name || '', issue.assignee, projectOf(issue.projectId)?.title || ''].join(' ').toLocaleLowerCase('tr')
      return words.every(word => text.includes(word))
    }
    return { match, date: date?.label }
  }, [search, prefix, labels, whoOf, projectOf])
  // By date: the date ordering, and always on the Recently done tab.
  const byDate = prefs.ordering === 'date' || prefs.view === 'recent'

  // What the current tab, scope, filters and search leave, in display order.
  const visible = useMemo(() => {
    return (data?.issues ?? []).filter(issue => {
      if (issue.suggested) return false
      if (scope !== '*' && issue.projectId !== scope) return false
      if (prefs.view === 'active' && !['todo', 'in_progress', 'in_review'].includes(issue.status)) return false
      if (prefs.view === 'backlog' && issue.status !== 'backlog') return false
      if (prefs.view === 'recent' && issue.status !== 'done') return false
      if (prefs.view === 'all' && !prefs.showClosed && isClosed(issue.status)) return false
      if (filters.status?.length && !filters.status.includes(issue.status)) return false
      if (filters.priority?.length && !filters.priority.includes(String(issue.priority))) return false
      if (filters.assignee?.length && !filters.assignee.includes(issue.assignee)) return false
      if (filters.project?.length && !filters.project.includes(issue.projectId)) return false
      if (filters.labels?.length && !filters.labels.some(id => issue.labels.includes(id))) return false
      if (!inWindow(issue, when)) return false
      return searched.match(issue)
    }).sort((a, b) => {
      if (prefs.ordering === 'manual' && !byDate) return a.sortOrder - b.sortOrder
      if (byDate) return momentOf(b).at.localeCompare(momentOf(a).at) || b.number - a.number
      if (prefs.ordering === 'created') return b.createdAt.localeCompare(a.createdAt)
      if (prefs.ordering === 'updated') return b.updatedAt.localeCompare(a.updatedAt)
      return PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority) || a.sortOrder - b.sortOrder
    })
  }, [data, scope, prefs, filters, searched, byDate, when])

  // Suggestions of the scope (search applies, the tab and filters do not), newest first.
  const suggestions = useMemo(() => {
    return (data?.issues ?? []).filter(issue => issue.suggested && (scope === '*' || issue.projectId === scope) && searched.match(issue))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }, [data, scope, searched])

  // Groups: every status column on the board; only non-empty groups in the list (like Linear).
  const groups = useMemo(() => {
    const field = prefs.grouping
    let keys: { key: string; label: string; icon: ReactNode }[]
    if (field === 'status') {
      const statuses = prefs.view === 'active' ? ['todo', 'in_progress', 'in_review'] as Status[] : prefs.view === 'backlog' ? ['backlog'] as Status[] : prefs.view === 'recent' ? ['done'] as Status[] : (prefs.layout === 'board' ? STATUSES.map(item => item.id) : LIST_ORDER).filter(item => prefs.showClosed || !isClosed(item))
      keys = statuses.map(id => ({ key: id, label: t(statusOf(id).label), icon: <StatusIcon status={id} /> }))
    } else if (field === 'priority') keys = PRIORITY_ORDER.map(id => ({ key: String(id), label: t(PRIORITIES[id].label), icon: <PriorityIcon priority={id} /> }))
    else if (field === 'assignee') keys = [...assignees.map(item => ({ key: item.value, label: item.name, icon: <Avatar who={item} size={16} /> })), { key: '', label: t('No assignee'), icon: <Avatar who={undefined} size={16} /> }]
    else if (field === 'project') keys = [...projects.map(item => ({ key: item.id, label: item.title, icon: <ProjectMark project={item} /> })), { key: '', label: t('No project'), icon: <ProjectMark project={undefined} /> }]
    else keys = [{ key: '*', label: t('Issues'), icon: null }]
    const valueOf = (issue: Issue) => field === 'status' ? issue.status : field === 'priority' ? String(issue.priority) : field === 'assignee' ? issue.assignee : field === 'project' ? issue.projectId : '*'
    const known = new Set(keys.map(item => item.key))
    // An assignee role that was removed in Settings still shows its issues, under its old id.
    for (const issue of visible) if (!known.has(valueOf(issue))) { known.add(valueOf(issue)); keys.push({ key: valueOf(issue), label: valueOf(issue), icon: null }) }
    const all = keys.map(item => ({ ...item, issues: visible.filter(issue => valueOf(issue) === item.key) }))
    return prefs.layout === 'board' && field === 'status' ? all : all.filter(item => item.issues.length > 0)
  }, [visible, prefs, assignees, projects])
  const ordered = useMemo(() => groups.flatMap(group => group.issues), [groups])
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())

  const openIssue = openId ? data?.issues.find(item => item.id === openId) : undefined
  useEffect(() => { if (focusId) rows.current.get(focusId)?.scrollIntoView({ block: 'nearest' }) }, [focusId])

  const targets = useCallback((id?: string) => id && !selected.has(id) ? [id] : selected.size ? [...selected] : id ? [id] : focusId ? [focusId] : [], [selected, focusId])

  const send = useCallback(async (ids: string[], assignee?: string) => {
    const list = ids.map(id => data?.issues.find(item => item.id === id)).filter((item): item is Issue => !!item)
    const missing = list.filter(item => !item.assignee && !assignee)
    if (missing.length) { setPicker({ mode: 'edit', field: 'assignee', ids: missing.map(item => item.id), anchor: anchorOf(rows.current.get(missing[0].id) || document.querySelector('.lin-send')), then: 'send' }); return }
    let sent = 0
    for (const issue of list) {
      try { await api(`/issues/${issue.id}/send`, assignee ? { assignee } : {}); sent++ } catch (value) { reportError(value); break }
    }
    if (sent) setToast({ text: sent === 1 ? t('{key} was sent. The chat has started.', { key: key(list[0]) }) : t('{count} issues were sent, each to a new chat.', { count: sent }) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, prefix])

  // The ticked issues go into the queue in the order the list shows them; ones without an AI ask for one first.
  const runInOrder = useCallback(async (ids: string[], assignee?: string) => {
    const list = ordered.filter(item => ids.includes(item.id))
    const missing = list.filter(item => !item.assignee && !assignee)
    if (missing.length) { setPicker({ mode: 'edit', field: 'assignee', ids: missing.map(item => item.id), anchor: anchorOf(rows.current.get(missing[0].id) || document.querySelector('.lin-bulk')), then: 'queue' }); return }
    try {
      await api('/issues/queue', { ids: list.map(item => item.id), ...(assignee ? { assignee } : {}) })
      setSelected(new Set())
      setToast({ text: t('{count} issues are in the queue. They run one by one, each in a new chat.', { count: list.length }) })
    } catch (value) { reportError(value) }
  }, [ordered])

  const remove = useCallback((ids: string[], text?: string) => {
    if (!ids.length) return
    void api('/issues/delete', { ids }).then(() => {
      setSelected(new Set()); if (openId && ids.includes(openId)) setOpenId(null)
      setToast({ text: text || (ids.length === 1 ? t('Issue deleted') : t('{count} issues deleted', { count: ids.length })), undo: () => void api('/issues/restore', { ids }).catch(reportError) })
    }).catch(reportError)
  }, [openId])
  const accept = useCallback((ids: string[]) => {
    if (!ids.length) return
    update(ids, { suggested: false })
    setToast({ text: ids.length === 1 ? t('Added to the list') : t('{count} suggestions added to the list', { count: ids.length }), undo: () => update(ids, { suggested: true }) })
  }, [update])
  const reject = useCallback((ids: string[]) => remove(ids, ids.length === 1 ? t('Suggestion thrown away') : t('{count} suggestions thrown away', { count: ids.length })), [remove])

  const openPicker = useCallback((field: Field, ids: string[], anchor: Anchor) => { if (ids.length) setPicker({ mode: 'edit', field, ids, anchor }) }, [])

  // Linear's keys: C new issue, J/K or arrows move, Enter opens, X selects, S/P/A/L change, Esc goes back.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target) || picker || relPicker || menu || display || creating || event.altKey || event.metaKey) return
      const lower = event.key.toLocaleLowerCase('en')
      if (event.ctrlKey) {
        if ((event.key === 'Delete' || event.key === 'Backspace') && (openId || selected.size || focusId)) { event.preventDefault(); remove(openId ? [openId] : targets()) }
        else if (event.key === 'Enter' && (openId || focusId || selected.size)) { event.preventDefault(); void send(openId ? [openId] : targets()) }
        return
      }
      if (event.key === 'Escape') { if (openId) setOpenId(null); else if (selected.size) setSelected(new Set()); else if (searching) { setSearching(false); setSearch('') } return }
      if (lower === 'c') { event.preventDefault(); setCreating({}) ; return }
      const current = openId || focusId
      const position = current ? ordered.findIndex(item => item.id === current) : -1
      const step = (delta: number) => { const next = ordered[Math.max(0, Math.min(ordered.length - 1, position + delta))] || ordered[0]; if (!next) return; if (openId) setOpenId(next.id); setFocusId(next.id) }
      if (lower === 'j' || event.key === 'ArrowDown') { event.preventDefault(); step(position < 0 ? 0 : 1) }
      else if (lower === 'k' || event.key === 'ArrowUp') { event.preventDefault(); step(position < 0 ? 0 : -1) }
      else if (event.key === 'Enter' && focusId && !openId) { event.preventDefault(); setOpenId(focusId) }
      else if (lower === 'x' && focusId && !openId) { event.preventDefault(); setSelected(value => { const next = new Set(value); if (next.has(focusId)) next.delete(focusId); else next.add(focusId); return next }) }
      else if (['s', 'p', 'a', 'l'].includes(lower) && (current || selected.size)) {
        event.preventDefault()
        const field = ({ s: 'status', p: 'priority', a: 'assignee', l: 'labels' } as const)[lower as 's' | 'p' | 'a' | 'l']
        const ids = openId ? [openId] : targets()
        openPicker(field, ids, anchorOf(openId ? document.querySelector(`[data-prop="${field}"]`) : rows.current.get(ids[0])))
      } else if (lower === 'f' && !openId) { event.preventDefault(); setPicker({ mode: 'filter', field: 'status', ids: [], anchor: anchorOf(document.querySelector('.lin-filter-button')) }) }
      else if (event.key === '/' && !openId) { event.preventDefault(); event.stopPropagation(); setSearching(true) }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [picker, relPicker, menu, display, creating, openId, focusId, selected, ordered, searching, targets, send, remove, openPicker])

  // The mouse's back button closes the open issue, like going back a page.
  useEffect(() => {
    if (!openId) return
    const onBack = (event: MouseEvent) => { if (event.button === 3) { event.preventDefault(); setOpenId(null) } }
    window.addEventListener('mouseup', onBack)
    return () => window.removeEventListener('mouseup', onBack)
  }, [openId])

  if (error) return <div className="lin-root"><p className="lin-empty-note" role="alert">{error}</p></div>
  if (!data) return <div className="lin-root"><p className="lin-empty-note">{t('Loading…')}</p></div>

  // Pickers: the options of each field and what choosing one does.
  const optionsFor = (field: Field): Option[] => {
    if (field === 'status') return STATUSES.map(item => ({ value: item.id, label: t(item.label), icon: <StatusIcon status={item.id} /> }))
    if (field === 'priority') return PRIORITIES.map(item => ({ value: String(item.id), label: t(item.label), icon: <PriorityIcon priority={item.id} /> }))
    if (field === 'assignee') return [{ value: '', label: t('No assignee'), icon: <Avatar who={undefined} size={16} /> }, ...assignees.map(item => ({ value: item.value, label: item.name, sub: item.sub, icon: <Avatar who={item} size={16} /> }))]
    if (field === 'labels') return labels.map(item => ({ value: item.id, label: item.name, icon: <IssueLabelSymbol label={item} /> }))
    return [{ value: '', label: t('No project (Workshop)'), icon: <ProjectMark project={undefined} /> }, ...projects.map(item => ({ value: item.id, label: item.title, icon: <ProjectMark project={item} /> }))]
  }
  const currentValues = (field: Field, ids: string[]) => {
    const list = ids.map(id => data.issues.find(item => item.id === id)).filter((item): item is Issue => !!item)
    if (field === 'labels') return labels.filter(label => list.length > 0 && list.every(issue => issue.labels.includes(label.id))).map(label => label.id)
    const value = (issue: Issue) => field === 'status' ? issue.status : field === 'priority' ? String(issue.priority) : field === 'assignee' ? issue.assignee : issue.projectId
    return list.length && list.every(issue => value(issue) === value(list[0])) ? [value(list[0])] : []
  }
  const toggleFilter = (field: Field, value: string) => setFilters(current => ({ ...current, [field]: current[field]?.includes(value) ? current[field]!.filter(other => other !== value) : [...(current[field] || []), value] }))
  const pick = (state: PickerState, value: string) => {
    if (state.mode === 'scope') { setScope(value); return }
    if (state.mode === 'filter-value') { toggleFilter(state.field, value); return }
    const field = state.field
    if (field === 'labels') {
      const list = state.ids.map(id => data.issues.find(item => item.id === id)).filter((item): item is Issue => !!item)
      const all = list.every(issue => issue.labels.includes(value))
      for (const issue of list) update([issue.id], { labels: all ? issue.labels.filter(id => id !== value) : [...new Set([...issue.labels, value])] })
      return
    }
    const patch: Patch = field === 'status' ? { status: value as Status } : field === 'priority' ? { priority: Number(value) as Priority } : field === 'assignee' ? { assignee: value } : { projectId: value }
    update(state.ids, patch)
    if (state.then === 'send' && field === 'assignee' && value) void send(state.ids, value)
    if (state.then === 'queue' && field === 'assignee' && value) void runInOrder([...selected], value)
  }
  const createLabel = (name: string, then?: (id: string) => void) => api<Label>('/issues/labels', { name }).then(label => then?.(label.id)).catch(reportError)

  // Drag and drop: onto a group sets that group's value; onto a row (manual order) also places it there.
  const dropOn = (groupKey: string, beforeId: string | null) => {
    const ids = dragging || []
    setDragging(null); setDropTarget(null)
    if (!ids.length) return
    const patch: Patch = {}
    if (prefs.grouping === 'status') patch.status = groupKey as Status
    else if (prefs.grouping === 'priority') patch.priority = Number(groupKey) as Priority
    else if (prefs.grouping === 'assignee') patch.assignee = groupKey
    else if (prefs.grouping === 'project') patch.projectId = groupKey
    if (prefs.ordering === 'manual') {
      const group = groups.find(item => item.key === groupKey)?.issues.filter(item => !ids.includes(item.id)) || []
      const at = beforeId ? group.findIndex(item => item.id === beforeId) : group.length
      const before = group[at - 1]?.sortOrder, after = group[at]?.sortOrder
      const base = before === undefined ? (after === undefined ? 0 : after - ids.length) : before
      const span = (after === undefined ? base + ids.length + 1 : after) - base
      ids.forEach((id, index) => update([id], { ...patch, sortOrder: base + span * (index + 1) / (ids.length + 1) }))
    } else update(ids, patch)
  }
  const dragProps = (issue: Issue, groupKey: string) => ({
    draggable: true,
    onDragStart: (event: React.DragEvent) => { const ids = selected.has(issue.id) ? [...selected] : [issue.id]; setDragging(ids); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', ids.join(',')) },
    onDragEnd: () => { setDragging(null); setDropTarget(null) },
    onDragOver: (event: React.DragEvent) => { if (!dragging) return; event.preventDefault(); event.stopPropagation(); setDropTarget(`${groupKey}|${issue.id}`) },
    onDrop: (event: React.DragEvent) => { event.preventDefault(); event.stopPropagation(); dropOn(groupKey, issue.id) },
  })
  const groupDrop = (groupKey: string) => ({
    onDragOver: (event: React.DragEvent) => { if (!dragging) return; event.preventDefault(); setDropTarget(`${groupKey}|`) },
    onDrop: (event: React.DragEvent) => { event.preventDefault(); dropOn(groupKey, null) },
  })
  const newIn = (groupKey: string): Patch => prefs.grouping === 'status' ? { status: groupKey as Status } : prefs.grouping === 'priority' ? { priority: Number(groupKey) as Priority } : prefs.grouping === 'assignee' ? { assignee: groupKey } : prefs.grouping === 'project' ? { projectId: groupKey } : {}

  const rowClick = (event: React.MouseEvent, issue: Issue) => {
    if (event.shiftKey && focusId) {
      const a = ordered.findIndex(item => item.id === focusId), b = ordered.findIndex(item => item.id === issue.id)
      setSelected(new Set(ordered.slice(Math.min(a, b), Math.max(a, b) + 1).map(item => item.id)))
      return
    }
    if (event.ctrlKey || event.metaKey) { setSelected(value => { const next = new Set(value); if (next.has(issue.id)) next.delete(issue.id); else next.add(issue.id); return next }); setFocusId(issue.id); return }
    setFocusId(issue.id); setOpenId(issue.id)
  }
  const contextMenu = (event: React.MouseEvent, issue: Issue) => { event.preventDefault(); setFocusId(issue.id); setMenu({ ids: targets(issue.id), anchor: { x: event.clientX, y: event.clientY } }) }
  const chip = (event: React.MouseEvent, field: Field, issue: Issue) => { event.stopPropagation(); openPicker(field, targets(issue.id), anchorOf(event.currentTarget)) }
  const scopeProject = scope === '*' ? undefined : projectOf(scope)
  const filterCount = Object.values(filters).filter(value => value?.length).length
  const working = (issue: Issue) => issue.chats.some(chat => sessions.some(item => item.id === chat.id && item.activity === 'working'))
  // Small marks beside a title: how many sub-issues are done, and "blocked" while a waited-for issue is unfinished.
  const relationMarks = (issue: Issue) => {
    const kids = (relations.children.get(issue.id) || []).filter(item => !item.suggested)
    const blockers = isClosed(issue.status) ? [] : relations.blockers(issue)
    const done = kids.filter(item => isClosed(item.status)).length
    return <>
      {kids.length > 0 && <span className="lin-subs" title={t('{done} of {count} sub-issues done', { done, count: kids.length })}><Glyph name="sub" size={12} />{done}/{kids.length}</span>}
      {blockers.length > 0 && <span className="lin-blocked" title={t('Waiting for {list}', { list: blockers.map(item => `${key(item)} ${item.title}`).join(', ') })}><Glyph name="blocked" size={12} />{t('Blocked')}</span>}
    </>
  }
  const parentOf = (issue: Issue) => issue.parentId ? relations.byId.get(issue.parentId) : undefined
  // Its place in the queue, or the mark of a queue that could not finish it.
  const queueMark = (issue: Issue) => {
    const item = queue?.items.find(entry => entry.issueId === issue.id && ['waiting', 'working', 'checking'].includes(entry.state))
    if (item) return <span className={`lin-queued${item.state === 'waiting' ? '' : ' on'}`} title={t('In the to-do queue')}><Glyph name="queue" size={12} />{item.state === 'waiting' ? t('In queue {n}', { n: queue!.items.filter(entry => entry.state === 'waiting').indexOf(item) + 1 }) : t('Being done')}</span>
    if (issue.stuck && !isClosed(issue.status)) return <span className="lin-stuck" title={issue.stuck.reason}>{t('Stuck')}</span>
    return null
  }

  // The row's date follows the ordering: by date it is the issue's moment (finished, assigned or created) with the time.
  const dateMark = (issue: Issue) => {
    const moment = byDate ? momentOf(issue) : prefs.ordering === 'updated' ? { at: issue.updatedAt, kind: 'updated' as const } : { at: issue.createdAt, kind: 'created' as const }
    const label = { closed: issue.status === 'canceled' ? t('Canceled') : t('Finished'), assigned: t('Assigned'), created: t('Created'), updated: t('Last updated') }[moment.kind]
    return <span className={`lin-date${byDate ? ' timed' : ''}`} title={`${label}: ${new Date(moment.at).toLocaleString('tr-TR')}`}>{byDate ? dateTime(moment.at) : shortDate(moment.at)}</span>
  }

  const toggleSelected = (id: string) => setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const groupStyle = (id: string): CSSProperties => ({ '--group-color': prefs.grouping === 'status' ? markerColor(statusPresentation(id as Status, settings.chatTags)) : prefs.grouping === 'priority' ? markerColor(priorityPresentation(Number(id) as Priority, settings.chatTags)) : 'var(--accent)' } as CSSProperties)
  const rowStyle = (issue: Issue) => ({ '--issue-color': markerColor(statusPresentation(issue.status, settings.chatTags)) } as CSSProperties)

  const Row = (issue: Issue, groupKey: string) => {
    const who = whoOf(issue.assignee)
    const project = projectOf(issue.projectId)
    const parent = parentOf(issue)
    const compact = prefs.layout === 'compact'
    const compactLabels = issue.labels.map(id => labelOf(id)).filter((item): item is Label => !!item)
    return <div key={issue.id} ref={element => { if (element) rows.current.set(issue.id, element); else rows.current.delete(issue.id) }}
      className={`lin-row${compact ? ' lin-dense-row' : ''}${focusId === issue.id ? ' focused' : ''}${selected.has(issue.id) ? ' selected' : ''}${dropTarget === `${groupKey}|${issue.id}` ? ' drop-before' : ''}${dragging?.includes(issue.id) ? ' dragging' : ''}`}
      role="row" aria-selected={selected.has(issue.id)} data-status={issue.status} data-open={openId === issue.id || undefined} style={rowStyle(issue)} onClick={event => rowClick(event, issue)} onContextMenu={event => contextMenu(event, issue)} onMouseMove={() => { if (focusId !== issue.id && !dragging) setFocusId(issue.id) }} {...dragProps(issue, groupKey)}>
      <IssueSelection checked={selected.has(issue.id)} issueKey={key(issue)} onChange={() => toggleSelected(issue.id)} />
      {compact ? <>
        <div className="lin-dense-markers">
          <IssueMarker status={issue.status} onClick={event => chip(event, 'status', issue)} />
          <IssueMarker priority={issue.priority} onClick={event => chip(event, 'priority', issue)} />
        </div>
        <span className="lin-key">{key(issue)}</span>
        <span className={`lin-title${isClosed(issue.status) ? ' closed' : ''}`} title={`${issue.title}${issueExcerpt(issue) ? `\n${issueExcerpt(issue)}` : ''}`}>{issue.title}</span>
        <span className="lin-dense-state">{queueMark(issue)}{relationMarks(issue)}<LiveMark chats={issue.chats} sessions={sessions} /></span>
        {compactLabels.length > 0 && <div className="lin-dense-labels" title={compactLabels.map(label => label.name).join(', ')}>
          {compactLabels.slice(0, 2).map(label => <IssueLabel key={label.id} label={label} onClick={event => chip(event, 'labels', issue)} />)}
          {compactLabels.length > 2 && <button type="button" className="lin-dense-more" title={t('{count} more labels', { count: compactLabels.length - 2 })} aria-label={t('{count} more labels', { count: compactLabels.length - 2 })} onClick={event => chip(event, 'labels', issue)}>+{compactLabels.length - 2}</button>}
        </div>}
        {(scope === '*' && prefs.grouping !== 'project') && issue.projectId && <button type="button" className="lin-pill lin-dense-project" title={project?.title || issue.projectId} onClick={event => chip(event, 'project', issue)}><ProjectMark project={project} size={14} /><span>{project?.title || issue.projectId}</span></button>}
        {who && <button type="button" className="lin-owner lin-dense-owner" onClick={event => chip(event, 'assignee', issue)} title={`${who.name} ${who.sub}`} aria-label={`${t('Assignee')}: ${who.name}`}><Avatar who={who} size={20} /></button>}
        {dateMark(issue)}
      </> : <div className="lin-row-content">
        <div className="lin-row-heading">
          <span className={`lin-title${isClosed(issue.status) ? ' closed' : ''}`}>{issue.title}</span>
          <span className="lin-key">{key(issue)}</span>
        </div>
        {issueExcerpt(issue) && <p className="lin-row-description">{issueExcerpt(issue)}</p>}
        <div className="lin-row-details">
          <IssueMarker status={issue.status} onClick={event => chip(event, 'status', issue)} />
          <IssueMarker priority={issue.priority} onClick={event => chip(event, 'priority', issue)} />
          {issue.labels.map(id => labelOf(id)).filter((item): item is Label => !!item).map(label => <IssueLabel key={label.id} label={label} onClick={event => chip(event, 'labels', issue)} />)}
          {(scope === '*' && prefs.grouping !== 'project') && issue.projectId && <button type="button" className="lin-pill" onClick={event => chip(event, 'project', issue)}><ProjectMark project={project} size={14} />{project?.title || issue.projectId}</button>}
          {parent && <span className="lin-parent" title={`${t('Sub-issue of {key}', { key: key(parent) })}: ${parent.title}`}><Glyph name="sub" size={13} />{key(parent)}</span>}
          {who && <button type="button" className="lin-owner" onClick={event => chip(event, 'assignee', issue)} title={`${who.name} ${who.sub}`}><Avatar who={who} size={20} />{who.name}</button>}
          {byAi(issue) && <AiTag />}{queueMark(issue)}{relationMarks(issue)}
          <LiveMark chats={issue.chats} sessions={sessions} />
          {issue.chats.length > 0 && <span className={`lin-chats${working(issue) ? ' working' : ''}`} title={t('Sent to {count} chats', { count: issue.chats.length })}><Glyph name="chat" size={14} />{issue.chats.length}</span>}
          {dateMark(issue)}
        </div>
      </div>}
      <div className="lin-row-actions">
        <button type="button" className="lin-send-mini" disabled={!connected} onClick={event => { event.stopPropagation(); void send([issue.id]) }} title={who ? t('Send to {name}', { name: who.name }) : t('Send: choose an AI')} aria-label={t('Send')}><Glyph name="send" size={16} /></button>
        {!who && <button type="button" className="lin-avatar-button" onClick={event => chip(event, 'assignee', issue)} title={t('Assign')} aria-label={t('Assign')}><Avatar who={who} size={22} /></button>}
      </div>
    </div>
  }

  // A suggestion: a click opens it, the check puts it on the list, the cross throws it away (Undo in the toast).
  const SuggestionRow = (issue: Issue) => {
    const project = projectOf(issue.projectId)
    const compact = prefs.layout === 'compact'
    const labels = issue.labels.map(id => labelOf(id)).filter((item): item is Label => !!item)
    const parent = parentOf(issue)
    return <div key={issue.id} className={`lin-row lin-suggestion${compact ? ' lin-dense-row' : ''}${openId === issue.id ? ' focused' : ''}`} role="row" onClick={() => { setFocusId(issue.id); setOpenId(issue.id) }}>
      {compact ? <>
        <div className="lin-suggest-symbol lin-dense-suggestion-symbol" aria-hidden="true"><Icon name="bulb" size={16} /></div>
        <span className="lin-key">{key(issue)}</span>
        <span className="lin-title" title={`${issue.title}${issueExcerpt(issue) ? `\n${issueExcerpt(issue)}` : ''}`}>{issue.title}</span>
        {labels.length > 0 && <div className="lin-dense-labels" title={labels.map(label => label.name).join(', ')}>
          {labels.slice(0, 2).map(label => <IssueLabel key={label.id} label={label} />)}
          {labels.length > 2 && <span className="lin-dense-more">+{labels.length - 2}</span>}
        </div>}
        {parent && <span className="lin-dense-parent" title={`${t('Sub-issue of {key}', { key: key(parent) })}: ${parent.title}`}><Glyph name="sub" size={12} />{key(parent)}</span>}
        {scope === '*' && issue.projectId && <span className="lin-pill lin-dense-project"><ProjectMark project={project} size={14} /><span>{project?.title || issue.projectId}</span></span>}
        <span className="lin-date" title={new Date(issue.createdAt).toLocaleString('tr-TR')}>{shortDate(issue.createdAt)}</span>
      </> : <>
      <div className="lin-suggest-symbol" aria-hidden="true"><Icon name="bulb" size={20} /></div>
      <div className="lin-suggest-main">
        <div className="lin-suggest-head">
          <span className="lin-title">{issue.title}</span>
          <span className="lin-key">{key(issue)}</span>
        </div>
        {issueExcerpt(issue) && <p className="lin-suggest-plain">{issueExcerpt(issue)}</p>}
        <div className="lin-row-details">
          {issue.labels.map(id => labelOf(id)).filter((item): item is Label => !!item).map(label => <IssueLabel key={label.id} label={label} />)}
          {parent && <span className="lin-parent" title={`${t('Sub-issue of {key}', { key: key(parent) })}: ${parent.title}`}><Glyph name="sub" size={13} />{key(parent)}</span>}
          {scope === '*' && issue.projectId && <span className="lin-pill"><ProjectMark project={project} size={14} />{project?.title || issue.projectId}</span>}
          <span className="lin-date" title={new Date(issue.createdAt).toLocaleString('tr-TR')}>{shortDate(issue.createdAt)}</span>
        </div>
      </div>
      </>}
      <div className="lin-suggest-actions">
        <button type="button" className="lin-suggest-yes" onClick={event => { event.stopPropagation(); accept([issue.id]) }} title={t('Put it on the to-do list')}><Glyph name="check" size={16} />{t('Accept')}</button>
        <button type="button" className="lin-ghost icon danger" onClick={event => { event.stopPropagation(); reject([issue.id]) }} title={t('Throw away')} aria-label={t('Throw away')}><Glyph name="close" size={16} /></button>
      </div>
    </div>
  }
  const suggestionsOpen = !collapsedGroups.has('suggested')
  // Closed issues by date get day sections (Today, Yesterday, This week, Older); on Recently done every group does.
  const daySections = (groupKey: string) => byDate && (prefs.view === 'recent' || (prefs.grouping === 'status' && (groupKey === 'done' || groupKey === 'canceled')))
  const toggleSuggestions = () => setCollapsedGroups(value => { const next = new Set(value); if (next.has('suggested')) next.delete('suggested'); else next.add('suggested'); return next })

  const Card = (issue: Issue, groupKey: string) => {
    const who = whoOf(issue.assignee)
    const project = projectOf(issue.projectId)
    return <div key={issue.id} ref={element => { if (element) rows.current.set(issue.id, element); else rows.current.delete(issue.id) }}
      className={`lin-card${focusId === issue.id ? ' focused' : ''}${selected.has(issue.id) ? ' selected' : ''}${dropTarget === `${groupKey}|${issue.id}` ? ' drop-before' : ''}${dragging?.includes(issue.id) ? ' dragging' : ''}`}
      data-status={issue.status} data-open={openId === issue.id || undefined} style={rowStyle(issue)} onClick={event => rowClick(event, issue)} onContextMenu={event => contextMenu(event, issue)} {...dragProps(issue, groupKey)}>
      <div className="lin-card-top"><IssueSelection checked={selected.has(issue.id)} issueKey={key(issue)} onChange={() => toggleSelected(issue.id)} /><span className="lin-key">{key(issue)}</span><LiveMark chats={issue.chats} sessions={sessions} /><button type="button" className="lin-avatar-button" onClick={event => chip(event, 'assignee', issue)} title={who ? who.name : t('Assign')}><Avatar who={who} /></button></div>
      <div className="lin-card-title"><span className={isClosed(issue.status) ? 'closed' : ''}>{issue.title}</span>{byAi(issue) && <AiTag />}</div>
      {issueExcerpt(issue) && <p className="lin-row-description">{issueExcerpt(issue)}</p>}
      <div className="lin-card-meta">
        <IssueMarker status={issue.status} onClick={event => chip(event, 'status', issue)} />
        <IssueMarker priority={issue.priority} onClick={event => chip(event, 'priority', issue)} />
        {issue.labels.map(id => labelOf(id)).filter((item): item is Label => !!item).map(label => <IssueLabel key={label.id} label={label} />)}
        {relationMarks(issue)}
        {scope === '*' && issue.projectId && <span className="lin-pill"><ProjectMark project={project} size={12} />{project?.title}</span>}
        <button type="button" className="lin-send-mini" disabled={!connected} onClick={event => { event.stopPropagation(); void send([issue.id]) }} title={who ? t('Send to {name}', { name: who.name }) : t('Send: choose an AI')}><Glyph name="send" size={13} /></button>
      </div>
    </div>
  }

  return <div className={`lin-root${openIssue ? ' has-panel' : ''}`} data-layout={prefs.layout}>
    {/* The list stays in view; a click on its empty space (not on an issue) closes the open issue. */}
    <div className="lin-main" onClick={event => { if (openIssue && !(event.target as HTMLElement).closest('button, a, input, label, .lin-row, .lin-card, .lin-group-head, .lin-column-head, .lin-bulk, .lin-filter-chip')) setOpenId(null) }}>
        <header className="lin-header">
          <div className="lin-header-left">
            <h1 className="lin-screen-title"><Icon name="list" size={23} />{t('Issues')}<span className="lin-count">{visible.length}</span></h1>
            <button type="button" className="lin-scope" onClick={event => setPicker({ mode: 'scope', field: 'project', ids: [], anchor: anchorOf(event.currentTarget) })} title={t('Which project')}>
              {scopeProject ? <ProjectMark project={scopeProject} size={16} /> : <Glyph name="project" size={16} />}<strong>{scopeProject ? scopeProject.title : t('All projects')}</strong><Glyph name="down" size={12} />
            </button>

          </div>
          <div className="lin-header-right">
            {searching ? <label className="lin-search"><Glyph name="search" /><input autoFocus value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { setSearching(false); setSearch('') } }} onBlur={() => { if (!search) setSearching(false) }} placeholder={t('Search issues… (e.g. yesterday, 24 Oct)')} title={t('Searches the key, title, description, labels, assignee and project. A date (today, yesterday, this week, last week, this month, 24 Oct, 24.10) finds what was created, assigned or finished that day.')} />{searched.date && <span className="lin-search-date" title={t('Date in the search')}>{searched.date}</span>}</label>
              : <button type="button" className="lin-ghost icon" onClick={() => setSearching(true)} title={`${t('Search')} (/)`}><Glyph name="search" /></button>}
            <button type="button" className="lin-new" onClick={() => setCreating({})} title={`${t('New issue')} (C)`}><Glyph name="plus" /><span>{t('New issue')}</span></button>
          </div>
        </header>
        <div className="lin-viewbar"><nav className="lin-views" role="tablist" aria-label={t('Issues')}>{VIEWS.map(item => <button key={item.id} type="button" role="tab" aria-selected={prefs.view === item.id && !listId} className={prefs.view === item.id && !listId ? 'active' : ''} onClick={() => { pref('view', item.id); setListId(null) }}>{t(item.label)}</button>)}
              <SavedLists lists={data.lists || []} activeId={listId} current={{ view: prefs.view, scope, filters, search, when }} onApply={list => {
                pref('view', list.view); setScope(list.scope === '*' || projectOf(list.scope) ? list.scope : '*'); setFilters(list.filters); setSearch(list.search); setSearching(!!list.search); setWhen(list.when); setListId(list.id)
              }} /></nav></div>
        <div className="lin-toolbar">
          <div className="lin-toolbar-left">
            <button type="button" className={`lin-ghost lin-filter-button${filterCount ? ' on' : ''}`} onClick={event => setPicker({ mode: 'filter', field: 'status', ids: [], anchor: anchorOf(event.currentTarget) })} title={`${t('Filter')} (F)`}><Glyph name="filter" />{t('Filter')}</button>
            <WhenChip when={when} onClear={() => { setWhen(''); setListId(null) }} />
            {(Object.entries(filters) as [Field, string[]][]).filter(([, value]) => value?.length).map(([field, value]) => {
              const names = value.map(item => optionsFor(field).find(option => option.value === item)?.label || item)
              return <span key={field} className="lin-filter-chip">
                <span className="lin-filter-field">{t(FIELD_LABELS[field])}</span>
                <span className="lin-filter-op">{value.length > 1 ? t('is any of') : t('is')}</span>
                <button type="button" onClick={event => setPicker({ mode: 'filter-value', field, ids: [], anchor: anchorOf(event.currentTarget) })}>{names.length > 2 ? t('{count} values', { count: names.length }) : names.join(', ')}</button>
                <button type="button" className="lin-filter-x" onClick={() => setFilters(current => ({ ...current, [field]: [] }))} aria-label={t('Remove filter')}><Glyph name="close" size={11} /></button>
              </span>
            })}
          </div>
          <button type="button" className="lin-ghost" onClick={event => setDisplay(anchorOf(event.currentTarget))}><Glyph name="display" />{t('Display')}</button>
        </div>

        <div className="lin-scroll-area">
        {queue && queue.items.length > 0 && <QueueStrip queue={queue} issues={data.issues} prefix={prefix} onOpen={id => setOpenId(id)} />}

        {suggestions.length > 0 && <section className={`lin-suggestions${prefs.layout === 'compact' ? ' lin-dense-suggestions' : ''}`} aria-label={t('Suggestions')}>
          <div className="lin-group-head" onClick={toggleSuggestions}>
            <span className={`lin-caret${suggestionsOpen ? '' : ' closed'}`}><Glyph name="down" size={11} /></span>
            <span className="lin-suggest-caption"><span><Icon name="bulb" size={17} /><strong>{t('Suggestions')}</strong><span className="lin-count">{suggestions.length}</span></span><span className="lin-suggest-hint">{t('An AI added these. Accept the ones you want on the list.')}</span></span>
            <span className="lin-row-spacer" />
            {suggestions.length > 1 && <div className="lin-suggest-group-actions">
              <button type="button" className="lin-ghost" onClick={event => { event.stopPropagation(); accept(suggestions.map(item => item.id)) }}>{t('Accept all')}</button>
              <button type="button" className="lin-ghost danger" onClick={event => { event.stopPropagation(); reject(suggestions.map(item => item.id)) }}>{t('Throw all away')}</button>
            </div>}
          </div>
          {suggestionsOpen && <div className="lin-suggestions-body">{suggestions.map(SuggestionRow)}</div>}
        </section>}

        {!visible.length && !(prefs.layout === 'board' && prefs.grouping === 'status') ? <div className="lin-empty">
          <div className="lin-empty-art" aria-hidden="true"><StatusIcon status="todo" size={34} /></div>
          <h2>{data.issues.some(item => !item.suggested) ? t('No issues match') : t('Your to-do list is empty')}</h2>
          <p>{data.issues.some(item => !item.suggested) ? t('Change the filters or the tab above.') : t('Write what needs doing, pick the AI that should do it and press Send: a chat opens and starts with the issue as its prompt.')}</p>
          <button type="button" className="lin-new" onClick={() => setCreating({})}><Glyph name="plus" /><span>{t('New issue')}</span><kbd>C</kbd></button>
        </div> : prefs.layout !== 'board' ? <div className={`lin-list${prefs.layout === 'compact' ? ' lin-dense-list' : ''}`} role="grid">
          {groups.map(group => {
            const closed = collapsedGroups.has(group.key)
            return <section key={group.key} className={`lin-group${dropTarget === `${group.key}|` ? ' drop-into' : ''}`} style={groupStyle(group.key)} {...groupDrop(group.key)}>
              {prefs.grouping !== 'none' && <div className="lin-group-head" onClick={() => setCollapsedGroups(value => { const next = new Set(value); if (next.has(group.key)) next.delete(group.key); else next.add(group.key); return next })}>
                <span className={`lin-caret${closed ? ' closed' : ''}`}><Glyph name="down" size={11} /></span>
                {group.icon}<strong>{group.label}</strong><span className="lin-count">{group.issues.length}</span>
                <span className="lin-row-spacer" />
                <button type="button" className="lin-ghost icon" onClick={event => { event.stopPropagation(); setCreating(newIn(group.key)) }} title={t('New issue here')}><Glyph name="plus" /></button>
              </div>}
              {!closed && (daySections(group.key) ? group.issues.flatMap((issue, index) => {
                const bucket = dayBucket(momentOf(issue).at)
                const head = index === 0 || dayBucket(momentOf(group.issues[index - 1]).at) !== bucket
                return head ? [<div key={`day-${bucket}`} className="lin-day-head">{t(bucket)}</div>, Row(issue, group.key)] : [Row(issue, group.key)]
              }) : group.issues.map(issue => Row(issue, group.key)))}
            </section>
          })}
        </div> : <div className="lin-board">
          {groups.map(group => <section key={group.key} className={`lin-column${dropTarget?.startsWith(`${group.key}|`) ? ' drop-into' : ''}`} style={groupStyle(group.key)} {...groupDrop(group.key)}>
            <div className="lin-column-head">{group.icon}<strong>{group.label}</strong><span className="lin-count">{group.issues.length}</span><span className="lin-row-spacer" /><button type="button" className="lin-ghost icon" onClick={() => setCreating(newIn(group.key))} title={t('New issue here')}><Glyph name="plus" /></button></div>
            <div className="lin-column-body">
              {group.issues.map(issue => Card(issue, group.key))}
              {!group.issues.length && <button type="button" className="lin-column-empty" onClick={() => setCreating(newIn(group.key))}><Glyph name="plus" /></button>}
            </div>
          </section>)}
        </div>}

        </div>

        {selected.size > 0 && <div className="lin-bulk" role="toolbar">
          <span className="lin-bulk-count"><button type="button" onClick={() => setSelected(new Set())} aria-label={t('Clear selection')}><Glyph name="close" size={11} /></button>{t('{count} selected', { count: selected.size })}</span>
          {(['status', 'priority', 'assignee', 'labels', 'project'] as Field[]).map(field => <button key={field} type="button" onClick={event => openPicker(field, [...selected], anchorOf(event.currentTarget))}>{t(FIELD_LABELS[field])}</button>)}
          <button type="button" className="send" disabled={!connected} onClick={() => void send([...selected])}><Glyph name="send" size={13} />{t('Send')}</button>
          <button type="button" className="send" disabled={!connected} onClick={() => void runInOrder([...selected])} title={t('Each one in turn in a new chat, without asking you; each ends waiting for your approval')}><Glyph name="queue" size={13} />{queue?.running ? t('Add to queue') : t('Run in order')}</button>
          <button type="button" className="danger" onClick={() => remove([...selected])}>{t('Delete')}</button>
        </div>}
    </div>
    {openIssue && <>
      <div className="lin-panel-scrim" onClick={() => setOpenId(null)} aria-hidden="true" />
      <IssueDetail key={openIssue.id} issue={openIssue} prefix={prefix} labels={labels} assignees={assignees} projectOf={projectOf} sessions={sessions} connected={connected}
      position={ordered.findIndex(item => item.id === openIssue.id)} total={ordered.length}
      onStep={delta => { const index = ordered.findIndex(item => item.id === openIssue.id); const next = ordered[index + delta]; if (next) { setOpenId(next.id); setFocusId(next.id) } }}
      onClose={() => setOpenId(null)} onUpdate={patch => update([openIssue.id], patch)} onSend={() => void send([openIssue.id])} onDelete={() => openIssue.suggested ? reject([openIssue.id]) : remove([openIssue.id])}
      onAccept={() => accept([openIssue.id])}
      onPick={(field, anchor) => openPicker(field, [openIssue.id], anchor)}
      relations={relations} issueKey={key} onOpen={id => { setOpenId(id); setFocusId(id) }}
      onRelation={(kind, anchor) => setRelPicker({ kind, id: openIssue.id, anchor })}
      onAddSub={() => setCreating({ parentId: openIssue.id, projectId: openIssue.projectId, assignee: openIssue.assignee })} />
    </>}

    {picker && (picker.mode === 'filter'
      ? <Picker anchor={picker.anchor} placeholder={t('Filter by…')} selected={[]} onClose={() => setPicker(null)}
          options={(Object.keys(FIELD_LABELS) as Field[]).map(field => ({ value: field, label: t(FIELD_LABELS[field]), icon: FIELD_ICONS[field] }))}
          onPick={field => { const anchor = picker.anchor; window.setTimeout(() => setPicker({ mode: 'filter-value', field: field as Field, ids: [], anchor })) }} />
      : <Picker anchor={picker.anchor} onClose={() => setPicker(null)}
          options={picker.mode === 'scope' ? [{ value: '*', label: t('All projects'), icon: <Glyph name="board" /> }, ...optionsFor('project')] : optionsFor(picker.field)}
          multi={picker.mode === 'filter-value' || (picker.mode === 'edit' && picker.field === 'labels')}
          selected={picker.mode === 'scope' ? [scope] : picker.mode === 'filter-value' ? filters[picker.field] || [] : currentValues(picker.field, picker.ids)}
          placeholder={picker.mode === 'scope' ? t('Show which project…') : picker.mode === 'filter-value' ? t('Filter: {field}…', { field: t(FIELD_LABELS[picker.field]) }) : picker.then === 'send' ? t('Send to which AI?') : PLACEHOLDERS[picker.field]()}
          shortcut={picker.mode === 'edit' ? SHORTCUTS[picker.field] || undefined : undefined}
          onCreate={picker.mode === 'edit' && picker.field === 'labels' ? name => createLabel(name, id => pick(picker, id)) : undefined}
          onPick={value => pick(picker, value)} />)}

    {relPicker && (() => {
      const issue = relations.byId.get(relPicker.id)
      if (!issue) return null
      const choices = relationChoices(relPicker.kind, issue, data.issues, relations).map(item => ({ value: item.id, label: `${key(item)} ${item.title}`, icon: <StatusIcon status={item.status} /> }))
      const parent = relPicker.kind === 'parent'
      return <Picker anchor={relPicker.anchor} onClose={() => setRelPicker(null)} multi={!parent} width={340}
        options={parent ? [{ value: '', label: t('No parent issue'), icon: <Glyph name="close" /> }, ...choices] : choices}
        selected={parent ? [issue.parentId || ''] : issue.blockedBy || []}
        placeholder={parent ? t('Sub-issue of…') : t('Waits for…')}
        onPick={value => {
          if (parent) { update([issue.id], { parentId: value }); return }
          const now = relations.byId.get(issue.id)?.blockedBy || []
          update([issue.id], { blockedBy: now.includes(value) ? now.filter(id => id !== value) : [...now, value] })
        }} />
    })()}

    {menu && <Popover anchor={menu.anchor} onClose={() => setMenu(null)} width={250}>
      <div className="lin-menu" role="menu">
        {(['status', 'priority', 'assignee', 'labels', 'project'] as Field[]).map(field => <button key={field} type="button" role="menuitem" onClick={() => { const { ids, anchor } = menu; setMenu(null); openPicker(field, ids, anchor) }}>
          <span className="lin-option-icon">{FIELD_ICONS[field]}</span>
          {t(FIELD_LABELS[field])}{SHORTCUTS[field] && <kbd>{SHORTCUTS[field]}</kbd>}
        </button>)}
        <hr />
        <button type="button" role="menuitem" disabled={!connected} onClick={() => { const { ids } = menu; setMenu(null); void send(ids) }}><span className="lin-option-icon"><Glyph name="send" /></span>{t('Send to the AI')}<kbd>Ctrl ↵</kbd></button>
        {menu.ids.length === 1 && <button type="button" role="menuitem" onClick={() => { const issue = data.issues.find(item => item.id === menu.ids[0]); setMenu(null); if (issue) void navigator.clipboard.writeText(`${key(issue)} ${issue.title}`).then(() => setToast({ text: t('Copied: {key}', { key: key(issue) }) })) }}><span className="lin-option-icon"><Glyph name="list" /></span>{t('Copy ID and title')}</button>}
        <hr />
        <button type="button" role="menuitem" className="danger" onClick={() => { const { ids } = menu; setMenu(null); remove(ids) }}><span className="lin-option-icon"><Glyph name="close" /></span>{t('Delete')}<kbd>Ctrl ⌫</kbd></button>
      </div>
    </Popover>}

    {display && <Popover anchor={display} onClose={() => setDisplay(null)} width={300}>
      <div className="lin-display">
        <div className="lin-layouts">{(['list', 'board', 'compact'] as const).map(layout => <button key={layout} type="button" className={prefs.layout === layout ? 'active' : ''} aria-pressed={prefs.layout === layout} onClick={() => pref('layout', layout)}><span className={`lin-layout-preview ${layout}`} aria-hidden="true">{Array.from({ length: layout === 'compact' ? 5 : 3 }, (_, index) => <i key={index} />)}</span><span><Glyph name={layout === 'compact' ? 'list' : layout} size={14} />{t(layout === 'list' ? 'List' : layout === 'board' ? 'Board' : 'Compact list')}</span></button>)}</div>
        <label><span>{t('Grouping')}</span><select value={prefs.grouping} onChange={event => pref('grouping', event.target.value as Grouping)}>
          {(['status', 'priority', 'assignee', 'project', 'none'] as Grouping[]).map(item => <option key={item} value={item}>{t(({ status: 'Status', priority: 'Priority', assignee: 'Assignee', project: 'Project', none: 'No grouping' } as const)[item])}</option>)}
        </select></label>
        <label><span>{t('Ordering')}</span><select value={prefs.ordering} onChange={event => pref('ordering', event.target.value as Ordering)}>
          {(['date', 'priority', 'updated', 'created', 'manual'] as Ordering[]).map(item => <option key={item} value={item}>{t(({ date: 'Date and time', priority: 'Priority', updated: 'Last updated', created: 'Created', manual: 'Manual' } as const)[item])}</option>)}
        </select></label>
        <label className="lin-toggle"><span>{t('Show done and canceled')}</span><input type="checkbox" checked={prefs.showClosed} onChange={event => pref('showClosed', event.target.checked)} /></label>
        <p className="lin-display-hint">{t('Keys: C new · J/K move · Enter open · X select · S/P/A/L change · Ctrl+Enter send')}</p>
      </div>
    </Popover>}

    {creating && <NewIssue initial={{ projectId: scope === '*' ? entity.id : scope, ...creating }} parentName={(() => { const parent = creating.parentId ? relations.byId.get(creating.parentId) : undefined; return parent ? `${key(parent)} ${parent.title}` : undefined })()} labels={labels} assignees={assignees} projects={projects} projectOf={projectOf} connected={connected}
      onClose={() => setCreating(null)} createLabel={createLabel}
      onCreated={(issue, sent) => { setFocusId(issue.id); if (scope !== '*' && issue.projectId !== scope) setScope('*'); setToast({ text: sent ? t('{key} was created and sent. The chat has started.', { key: key(issue) }) : t('{key} was created', { key: key(issue) }) }) }} />}

    {toast && <div className="lin-toast" role="status">{toast.text}{toast.undo && <button type="button" onClick={() => { toast.undo!(); setToast(null) }}>{t('Undo')}</button>}<button type="button" className="lin-toast-x" onClick={() => setToast(null)} aria-label={t('Close')}><Glyph name="close" size={11} /></button></div>}
    {/* Keep a fresh list after reconnecting. */}
    <Reconnect connected={connected} onReconnect={refetch} />
  </div>
}

/** The queue above the list: how far it is, what runs now and how each one ended (a click opens the issue). */
function QueueStrip({ queue, issues, prefix, onOpen }: { queue: QueueState; issues: Issue[]; prefix: string; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(true)
  const ended = queue.items.filter(item => ['review', 'stuck', 'skipped'].includes(item.state))
  const stuck = queue.items.filter(item => item.state === 'stuck').length
  const current = queue.items.find(item => item.state === 'working' || item.state === 'checking')
  const issueOf = (id: string) => issues.find(item => item.id === id)
  const name = (id: string) => { const issue = issueOf(id); return issue ? `${prefix}-${issue.number} ${issue.title}` : t('Deleted issue') }
  const label: Record<QueueItem['state'], string> = { waiting: t('Waiting its turn'), working: t('Being done'), checking: t('Saving'), review: t('Waiting for approval'), stuck: t('Stuck'), skipped: t('Skipped') }
  const head = queue.running || current
    ? t('Queue: {done} of {count} done', { done: ended.length, count: queue.items.length })
    : t('Queue finished: {review} waiting for approval, {stuck} stuck', { review: queue.items.filter(item => item.state === 'review').length, stuck })
  return <section className={`lin-queue${queue.running || current ? ' running' : ''}`} aria-label={t('To-do queue')}>
    <div className="lin-group-head" onClick={() => setOpen(value => !value)}>
      <span className={`lin-caret${open ? '' : ' closed'}`}><Glyph name="down" size={11} /></span>
      <Glyph name="queue" size={13} /><strong>{head}</strong>
      {current && <span className="lin-queue-now">{t('Running now')}: {name(current.issueId)}</span>}
      <span className="lin-row-spacer" />
      {queue.running && <span className="lin-queue-limit">{t('{n} min per issue', { n: queue.limitMinutes })}</span>}
      {queue.running
        ? <button type="button" className="lin-ghost" onClick={event => { event.stopPropagation(); void api('/issues/queue/stop', {}).catch(reportError) }} title={t('The issue running now finishes; nothing new starts')}><Glyph name="stop" size={12} />{t('Stop')}</button>
        : !current && <button type="button" className="lin-ghost" onClick={event => { event.stopPropagation(); void api('/issues/queue/clear', {}).catch(reportError) }}>{t('Clear the queue')}</button>}
    </div>
    {open && <ol className="lin-queue-list">{queue.items.map(item => <li key={item.issueId} className={item.state}>
      <button type="button" onClick={() => onOpen(item.issueId)} disabled={!issueOf(item.issueId)}>
        <span className="lin-queue-state">{label[item.state]}</span>
        <span className="lin-title">{name(item.issueId)}</span>
        {item.reason && item.state !== 'skipped' && <small className="lin-queue-reason">{item.reason}</small>}
        <span className="lin-row-spacer" />
        {item.commit?.hash && <small className="lin-queue-commit" title={t('Saved as its own commit')}>{t('{n} files saved', { n: item.commit.files })} · {item.commit.hash}</small>}
        {item.commit && !item.commit.hash && item.commit.files === 0 && ['review', 'stuck'].includes(item.state) && <small className="lin-queue-commit">{t('No file changed')}</small>}
        {item.commitError && <small className="lin-queue-reason" title={item.commitError}>{t('Could not be saved')}</small>}
      </button>
    </li>)}</ol>}
  </section>
}

function Reconnect({ connected, onReconnect }: { connected: boolean; onReconnect: () => void }) {
  const was = useRef(connected)
  useEffect(() => { if (connected && !was.current) onReconnect(); was.current = connected }, [connected, onReconnect])
  return null
}

/* ── Description: Markdown with pasted screenshots ── */

function LocalImage({ src, alt }: { src?: string; alt?: string }) {
  const local = !!src && !/^(https?:|data:|blob:)/i.test(src)
  const url = useFileUrl(local ? src!.replace(/\//g, '\\') : null)
  const shown = local ? url : src
  return shown ? <img src={shown} alt={alt || ''} loading="lazy" /> : <span className="lin-missing-image">{alt || src}</span>
}
function Markdown({ text }: { text: string }) {
  return <div className="lin-md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>, img: ({ src, alt }) => <LocalImage src={typeof src === 'string' ? src : undefined} alt={alt} /> }}>{text}</ReactMarkdown></div>
}
/** Pasted or dropped pictures are saved like chat attachments and linked into the text by path. */
async function insertImages(files: File[], textarea: HTMLTextAreaElement, value: string, set: (value: string) => void) {
  const images = files.filter(file => file.type.startsWith('image/'))
  if (!images.length) return false
  let text = ''
  for (const file of images) {
    try { const saved = await uploadImage(file); text += `![${saved.name}](<${saved.path.replace(/\\/g, '/')}>)\n` } catch (error) { reportError(error) }
  }
  const start = textarea.selectionStart ?? value.length
  set(value.slice(0, start) + (start && value[start - 1] !== '\n' ? '\n' : '') + text + value.slice(start))
  return true
}
function AutoTextarea({ value, onChange, className, placeholder, autoFocus, onKeyDown, onBlur, minRows = 1 }: { value: string; onChange: (value: string) => void; className?: string; placeholder?: string; autoFocus?: boolean; onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void; onBlur?: () => void; minRows?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => { const element = ref.current; if (!element) return; element.style.height = 'auto'; element.style.height = `${element.scrollHeight}px` }, [value])
  return <textarea ref={ref} rows={minRows} className={className} value={value} placeholder={placeholder} autoFocus={autoFocus} onKeyDown={onKeyDown} onBlur={onBlur}
    onChange={event => onChange(event.target.value)}
    onPaste={event => { const files = [...event.clipboardData.files]; if (files.some(file => file.type.startsWith('image/'))) { event.preventDefault(); void insertImages(files, event.currentTarget, value, onChange) } }}
    onDrop={event => { const files = [...event.dataTransfer.files]; if (files.some(file => file.type.startsWith('image/'))) { event.preventDefault(); void insertImages(files, event.currentTarget, value, onChange) } }} />
}

/* ── New issue (Linear's modal) ── */

function NewIssue({ initial, labels, assignees, projects, projectOf, connected, onClose, onCreated, createLabel, parentName }: {
  initial: Patch; labels: Label[]; assignees: Assignee[]; projects: WorkspaceEntity[]; projectOf: (id: string) => WorkspaceEntity | undefined; connected: boolean; parentName?: string
  onClose: () => void; onCreated: (issue: Issue, sent: boolean) => void; createLabel: (name: string, then?: (id: string) => void) => Promise<unknown>
}) {
  const blank = { title: '', description: '', status: 'todo' as Status, priority: 0 as Priority, assignee: '', labels: [] as string[], projectId: '', keep: NO_KEEP, run: NO_RUN, ...initial }
  const [draft, setDraft] = useState(blank)
  const [more, setMore] = useState(false)
  // Status, priority and labels wait behind "More"; a new issue needs only what to do, where and by whom.
  const [extra, setExtra] = useState(!!(initial.priority || initial.labels?.length || (initial.status && initial.status !== 'todo')))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [picker, setPicker] = useState<{ field: Field; anchor: Anchor } | null>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const who = assignees.find(item => item.value === draft.assignee)
  const project = projectOf(draft.projectId)
  const set = (patch: Partial<typeof draft>) => setDraft(value => ({ ...value, ...patch }))
  const submit = async (andSend: boolean) => {
    if (!draft.title.trim() || busy) return
    if (andSend && !draft.assignee) { setPicker({ field: 'assignee', anchor: anchorOf(document.querySelector('.lin-modal [data-prop="assignee"]')) }); return }
    setBusy(true); setError('')
    try {
      const issue = await api<Issue>('/issues', draft)
      if (andSend) await api(`/issues/${issue.id}/send`, {})
      onCreated(issue, andSend)
      if (more) { setDraft({ ...blank, projectId: draft.projectId, status: draft.status, assignee: draft.assignee, run: draft.run, labels: [] }); titleRef.current?.focus() } else onClose()
    } catch (value) { setError(message(value)) } finally { setBusy(false) }
  }
  const options: Record<Field, Option[]> = {
    status: STATUSES.map(item => ({ value: item.id, label: t(item.label), icon: <StatusIcon status={item.id} /> })),
    priority: PRIORITIES.map(item => ({ value: String(item.id), label: t(item.label), icon: <PriorityIcon priority={item.id} /> })),
    assignee: [{ value: '', label: t('No assignee'), icon: <Avatar who={undefined} size={16} /> }, ...assignees.map(item => ({ value: item.value, label: item.name, sub: item.sub, icon: <Avatar who={item} size={16} /> }))],
    labels: labels.map(item => ({ value: item.id, label: item.name, icon: <IssueLabelSymbol label={item} /> })),
    project: [{ value: '', label: t('No project (Workshop)'), icon: <ProjectMark project={undefined} /> }, ...projects.map(item => ({ value: item.id, label: item.title, icon: <ProjectMark project={item} /> }))],
  }
  const value = (field: Field) => field === 'status' ? [draft.status] : field === 'priority' ? [String(draft.priority)] : field === 'assignee' ? [draft.assignee] : field === 'labels' ? draft.labels : [draft.projectId]
  const choose = (field: Field, choice: string) => {
    if (field === 'status') set({ status: choice as Status })
    else if (field === 'priority') set({ priority: Number(choice) as Priority })
    else if (field === 'assignee') set({ assignee: choice })
    else if (field === 'project') set({ projectId: choice })
    else setDraft(current => ({ ...current, labels: current.labels.includes(choice) ? current.labels.filter(id => id !== choice) : [...current.labels, choice] }))
  }
  const open = (field: Field) => (event: React.MouseEvent) => setPicker({ field, anchor: anchorOf(event.currentTarget) })
  const submitRef = useRef(submit)
  useLayoutEffect(() => { submitRef.current = submit })
  useEffect(() => {
    if (picker) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose() }
      else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void submitRef.current(event.shiftKey) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picker, onClose])
  return createPortal(<div className="lin-scrim" onMouseDown={event => { if (event.target === event.currentTarget && !draft.title && !draft.description) onClose() }}>
    <form className="lin-modal" onSubmit={event => { event.preventDefault(); void submit(false) }}>
      <div className="lin-modal-head">
        <button type="button" className="lin-pill" onClick={open('project')}><ProjectMark project={project} size={12} />{project?.title || t('No project (Workshop)')}</button>
        <span className="lin-crumb-sep">›</span><span className="lin-modal-title">{parentName ? t('New sub-issue') : t('New issue')}</span>{parentName && <span className="lin-modal-parent" title={parentName}><Glyph name="sub" size={12} />{parentName}</span>}
        <span className="lin-row-spacer" />
        <button type="button" className="lin-ghost icon" onClick={onClose} aria-label={t('Close')}><Glyph name="close" /></button>
      </div>
      <input ref={titleRef} className="lin-modal-name" autoFocus value={draft.title} onChange={event => set({ title: event.target.value })} placeholder={t('Issue title')} maxLength={200} />
      <AutoTextarea className="lin-modal-desc" value={draft.description} onChange={description => set({ description })} placeholder={t('Add description… (you can paste screenshots)')} minRows={3} />
      <div className="lin-modal-props">
        <button type="button" className={`lin-pill${draft.assignee ? '' : ' muted'}`} data-prop="assignee" onClick={open('assignee')} title={t('Which AI will do it')}><Avatar who={who} size={16} />{who ? who.name : t('Which AI?')}</button>
        {extra ? <>
          <IssueMarker status={draft.status} onClick={open('status')} />
          <IssueMarker priority={draft.priority} onClick={open('priority')} />
          {draft.labels.length ? draft.labels.map(id => labels.find(item => item.id === id)).filter((item): item is Label => !!item).map(label => <IssueLabel key={label.id} label={label} onClick={open('labels')} />)
            : <button type="button" className="lin-pill muted" onClick={open('labels')}><Glyph name="label" />{t('Labels')}</button>}
        </> : <button type="button" className="lin-pill muted" onClick={() => setExtra(true)} title={t('Status, priority and labels')}>{t('More fields')} …</button>}
      </div>
      <RunPicker who={who} run={draft.run} onChange={run => set({ run })} />
      <KeepPicker keep={draft.keep} onChange={keep => set({ keep })} />
      {error && <p className="lin-error" role="alert">{error}</p>}
      <div className="lin-modal-foot">
        <span className="lin-foot-hint">{t('Ctrl+Enter create · Ctrl+Shift+Enter create and send')}</span>
        <span className="lin-row-spacer" />
        <label className="lin-switch"><input type="checkbox" checked={more} onChange={event => setMore(event.target.checked)} /><i />{t('Create more')}</label>
        <button type="button" className="lin-secondary" disabled={!draft.title.trim() || busy || !connected} onClick={() => void submit(true)} title="Ctrl+Shift+Enter"><Glyph name="send" size={13} />{t('Create and send')}</button>
        <button type="submit" className="lin-primary" disabled={!draft.title.trim() || busy} title="Ctrl+Enter">{t('Create issue')}</button>
      </div>
    </form>
    {picker && <Picker anchor={picker.anchor} options={options[picker.field]} selected={value(picker.field)} multi={picker.field === 'labels'} onClose={() => { setPicker(null); titleRef.current?.focus() }}
      placeholder={PLACEHOLDERS[picker.field]()}
      onCreate={picker.field === 'labels' ? name => createLabel(name, id => choose('labels', id)) : undefined}
      onPick={choice => choose(picker.field, choice)} />}
  </div>, document.body)
}

/* ── One issue (a side panel next to the list) ── */

function IssueDetail({ issue, prefix, labels, assignees, projectOf, sessions, connected, position, total, onStep, onClose, onUpdate, onSend, onDelete, onAccept, onPick, relations, issueKey, onOpen, onRelation, onAddSub }: {
  issue: Issue; prefix: string; labels: Label[]; assignees: Assignee[]; projectOf: (id: string) => WorkspaceEntity | undefined; sessions: ChatSession[]; connected: boolean
  position: number; total: number; onStep: (delta: number) => void; onClose: () => void; onUpdate: (patch: Patch) => void; onSend: () => void; onDelete: () => void; onAccept: () => void; onPick: (field: Field, anchor: Anchor) => void
  relations: Relations; issueKey: (issue: Issue) => string; onOpen: (id: string) => void; onRelation: (kind: Relation, anchor: Anchor) => void; onAddSub: () => void
}) {
  const parent = issue.parentId ? relations.byId.get(issue.parentId) : undefined
  const subs = relations.children.get(issue.id) || []
  const waitsFor = (issue.blockedBy || []).map(id => relations.byId.get(id)).filter((item): item is Issue => !!item)
  const holds = relations.waiting(issue)
  // The work net of the issue's last chat (its project's net).
  const lastChat = sessions.find(item => item.id === issue.chats[issue.chats.length - 1]?.id)
  const net = useNets().find(item => item.id === lastChat?.netId)
  const keyOf = (id: unknown) => { const other = typeof id === 'string' ? relations.byId.get(id) : undefined; return other ? issueKey(other) : t('a deleted issue') }
  const chipOf = (other: Issue) => <button key={other.id} type="button" className="lin-rel-chip" onClick={() => onOpen(other.id)} title={other.title}><StatusIcon status={other.status} size={12} />{issueKey(other)}</button>
  // Drafts while typing (null = show the saved text); the page is keyed by issue, so they start fresh.
  const [titleDraft, setTitleDraft] = useState<string | null>(null)
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null)
  const [editing, setEditing] = useState(!issue.description)
  const [sending, setSending] = useState(false)
  const title = titleDraft ?? issue.title
  const description = descriptionDraft ?? issue.description
  const saveTitle = () => { const value = title.replace(/\s+/g, ' ').trim(); if (value && value !== issue.title) onUpdate({ title: value }); setTitleDraft(null) }
  const descriptionView = <div className="lin-detail-desc view" onClick={event => { if (!(event.target as HTMLElement).closest('a')) setEditing(true) }} title={t('Click to edit')}><Markdown text={issue.description} /></div>
  const saveDescription = () => { if (description !== issue.description) onUpdate({ description }); setDescriptionDraft(null) }
  const who = assignees.find(item => item.value === issue.assignee)
  const project = projectOf(issue.projectId)
  const key = `${prefix}-${issue.number}`
  const anchor = (event: React.MouseEvent) => anchorOf(event.currentTarget)
  const nameOf = (field: string, value: unknown) => {
    if (field === 'status') return t(statusOf(value as Status).label)
    if (field === 'priority') return t(PRIORITIES[Number(value) as Priority]?.label || 'No priority')
    if (field === 'assignee') return value ? assignees.find(item => item.value === value)?.name || String(value) : t('No assignee')
    if (field === 'projectId') return value ? projectOf(String(value))?.title || String(value) : t('No project (Workshop)')
    return String(value ?? '')
  }
  const activityText = (entry: Activity) => {
    const who = entry.by === 'chat' ? t('The chat') : entry.by === 'inbox' ? t('An AI') : entry.by === 'approve' ? t('You, on the work net') : entry.by === 'queue' ? t('The queue') : entry.by === 'beyin' ? 'Beyin' : t('You')
    if (entry.kind === 'stuck') return t('The queue could not finish it: {reason}', { reason: String(entry.to || '') })
    if (entry.kind === 'created') return t('{who} created the issue', { who })
    if (entry.kind === 'sent') return t('{who} sent it to {name}', { who, name: String(entry.to) })
    if (entry.kind === 'labels') return t('{who} changed the labels', { who })
    if (entry.kind === 'title') return t('{who} renamed it', { who })
    if (entry.kind === 'parent') return entry.to ? t('{who} made it a sub-issue of {key}', { who, key: keyOf(entry.to) }) : t('{who} took it out from under {key}', { who, key: keyOf(entry.from) })
    if (entry.kind === 'blockedBy') return t('{who} changed what it waits for', { who })
    if (entry.kind === 'note') return t('{who} added a note', { who })
    if (entry.kind === 'accepted') return t('{who} accepted the suggestion', { who })
    const vars = { who, from: nameOf(entry.kind, entry.from), to: nameOf(entry.kind, entry.to) }
    if (entry.kind === 'status') return t('{who} changed the status: {from} → {to}', vars)
    if (entry.kind === 'priority') return t('{who} changed the priority: {from} → {to}', vars)
    if (entry.kind === 'assignee') return t('{who} changed the assignee: {from} → {to}', vars)
    return t('{who} moved it to another project: {from} → {to}', vars)
  }
  const activityIcon = (entry: Activity) => entry.kind === 'status' ? <StatusIcon status={entry.to as Status} size={12} /> : entry.kind === 'priority' ? <PriorityIcon priority={entry.to as Priority} size={12} /> : entry.kind === 'sent' ? <AgentLogo agent={(entry.agent || 'claude') as AgentId} size={12} /> : entry.kind === 'assignee' ? <Glyph name="user" size={12} /> : <span className="lin-activity-dot" />
  const send = () => { setSending(true); saveDescription(); Promise.resolve(onSend()).finally(() => window.setTimeout(() => setSending(false), 800)) }
  const [history, setHistory] = useState(false)
  // Items sent to the old team tasks (GitHub, taken out 2026-10-24) keep that entry in their file; it is not shown.
  const activity = issue.activity.filter(entry => entry.kind !== 'team')
  const labelChips = issue.labels.map(id => labels.find(item => item.id === id)).filter((item): item is Label => !!item)
  // A side panel next to the list: one column, read top to bottom, closed by ✕, Esc, the mouse's back button or a click on the list.
  return <aside className="lin-detail" aria-label={key}>
    <header className="lin-detail-head">
      <button type="button" className="lin-detail-close" onClick={onClose} title={`${t('Close')} (Esc)`}><Glyph name="close" size={13} />{t('Close')}</button>
      <span className="lin-key strong">{key}</span>
      <span className="lin-row-spacer" />
      {position >= 0 && <span className="lin-pos">{position + 1} / {total}</span>}
      <button type="button" className="lin-ghost icon" disabled={position <= 0} onClick={() => onStep(-1)} title={`${t('Previous')} (K)`}><Glyph name="up" /></button>
      <button type="button" className="lin-ghost icon" disabled={position < 0 || position >= total - 1} onClick={() => onStep(1)} title={`${t('Next')} (J)`}><Glyph name="down" /></button>
    </header>
    <div className="lin-detail-body">
      {issue.suggested && <div className="lin-suggest-note"><AiTag /><span>{t('An AI suggested this. It goes on the list when you accept it.')}</span>
        <button type="button" className="lin-primary" onClick={onAccept}><Glyph name="check" size={12} />{t('Accept')}</button>
        <button type="button" className="lin-ghost danger" onClick={onDelete}>{t('Throw away')}</button></div>}
      {parent && <button type="button" className="lin-detail-parent" onClick={() => onOpen(parent.id)} title={t('Open {key}', { key: issueKey(parent) })}><Glyph name="sub" size={12} /><span>{issueKey(parent)} · {parent.title}</span></button>}
      <AutoTextarea className="lin-detail-title" value={title} onChange={value => setTitleDraft(value.replace(/\n/g, ''))} onBlur={saveTitle} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } if (event.key === 'Escape') { event.stopPropagation(); setTitleDraft(issue.title); event.currentTarget.blur() } }} />
      <div className="lin-detail-pills">
        <span data-prop="status"><IssueMarker status={issue.status} onClick={event => onPick('status', anchor(event))} /></span>
        <span data-prop="priority"><IssueMarker priority={issue.priority} onClick={event => onPick('priority', anchor(event))} /></span>
        <button type="button" className="lin-pill" data-prop="project" onClick={event => onPick('project', anchor(event))} title={t('Project')}><ProjectMark project={project} size={12} />{project?.title || t('No project (Workshop)')}</button>
        <span className="lin-prop-labels" data-prop="labels">{labelChips.map(label => <IssueLabel key={label.id} label={label} onClick={event => onPick('labels', anchor(event))} />)}
          {!labelChips.length && <button type="button" className="lin-pill muted" onClick={event => onPick('labels', anchor(event))} title={`${t('Labels')} (L)`}><Glyph name="label" />{t('Labels')}</button>}</span>
      </div>
      {issue.plain && <div className="lin-plain"><strong>{t('What does this mean?')}</strong><p>{issue.plain}</p></div>}
      {editing ? <AutoTextarea className="lin-detail-desc" autoFocus={!!issue.description} value={description} onChange={setDescriptionDraft} minRows={3} placeholder={t('Add description… (you can paste screenshots)')}
          onBlur={() => { saveDescription(); if (description.trim()) setEditing(false) }} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); event.currentTarget.blur() } }} />
        : issue.plain
          ? <details className="lin-tech"><summary>{t('Technical details')}</summary>{descriptionView}</details>
          : descriptionView}
      {issue.stuck && !isClosed(issue.status) && <p className="lin-stuck-note"><strong>{t('Stuck in the queue')}</strong>{issue.stuck.reason}</p>}
      {!isClosed(issue.status) && relations.blockers(issue).length > 0 && <p className="lin-blocked-note"><Glyph name="blocked" size={13} />{t('Blocked: finish {list} first.', { list: relations.blockers(issue).map(issueKey).join(', ') })}</p>}
      <div className="lin-send">
        <h4>{t('Give it to the AI')}</h4>
        <button type="button" className="lin-send-who" data-prop="assignee" onClick={event => onPick('assignee', anchor(event))}><Avatar who={who} size={22} /><span className="lin-send-text"><strong>{who ? who.name : t('Choose an AI')}</strong><small>{who ? who.sub : t('A role or Claude Code / Codex')}</small></span><Glyph name="down" size={12} /></button>
        <RunPicker who={who} run={issue.run} onChange={run => onUpdate({ run })} />
        <KeepPicker keep={issue.keep} onChange={keep => onUpdate({ keep })} />
        <button type="button" className="lin-primary wide" disabled={!connected || sending || isClosed(issue.status)} onClick={send} title="Ctrl+Enter"><Glyph name="send" size={14} />{issue.chats.length ? t('Send again (new chat)') : t('Send')}</button>
        <small className="lin-send-note">{t('A chat opens on the work net of {place}. When the AI is done the issue waits for your approval; approve it on the net and it is done here too.', { place: project?.title || t('the Workshop') })}</small>
        {net && lastChat && <a className="lin-ghost lin-net-link" href={workNetHash(net.id, lastChat.id)} title={net.title}>{t('Show in the work net')} ↗</a>}
        {issue.chats.length > 0 && <ul className="lin-linked">{[...issue.chats].reverse().map(chat => {
          const session = sessions.find(item => item.id === chat.id && item.open !== false)
          return <li key={chat.id}><button type="button" disabled={!session} onClick={() => session && api(`/sessions/${session.id}/focus`, {}).catch(reportError)} title={session ? t('Show this chat') : t('This chat is closed.')}>
            {session ? <SessionLogo session={session} size={14} /> : <AgentLogo agent={chat.agent as AgentId} size={14} />}<span>{session?.name || chat.name}</span>{session?.activity === 'working' ? <em>{t('working')}</em> : <time>{ago(chat.at)}</time>}
          </button></li>
        })}</ul>}
      </div>
      <LivePanel issueId={issue.id} chats={issue.chats} sessions={sessions} />
      {issue.outcome && <Outcome outcome={issue.outcome} />}
      {!!issue.notes?.length && <Notes notes={issue.notes} />}
      <section className="lin-subissues">
        <h3>{t('Sub-issues')}{subs.length > 0 && <span className="lin-count">{subs.filter(item => !item.suggested && isClosed(item.status)).length}/{subs.filter(item => !item.suggested).length}</span>}
          <button type="button" className="lin-ghost icon" onClick={onAddSub} title={t('Add sub-issue')}><Glyph name="plus" size={12} /></button></h3>
        {subs.length > 0 && <ul>{subs.map(item => <li key={item.id}><button type="button" onClick={() => onOpen(item.id)}>
          <PriorityIcon priority={item.priority} size={12} /><span className="lin-key">{issueKey(item)}</span><StatusIcon status={item.status} size={12} />
          <span className={`lin-title${isClosed(item.status) ? ' closed' : ''}`}>{item.title}</span>
          {item.suggested && <span className="lin-ai">{t('Suggestion')}</span>}
          {!isClosed(item.status) && relations.blockers(item).length > 0 && <span className="lin-blocked"><Glyph name="blocked" size={12} />{t('Blocked')}</span>}
        </button></li>)}</ul>}
      </section>
      <section className="lin-props">
        <span>{t('Parent')}</span><span className="lin-prop-rel" data-prop="parent">
          <button type="button" className={parent ? '' : 'muted'} onClick={event => onRelation('parent', anchor(event))} title={parent ? parent.title : t('Make it a sub-issue of another issue')}>{parent ? <><StatusIcon status={parent.status} size={12} />{issueKey(parent)} <span className="lin-rel-title">{parent.title}</span></> : t('None')}</button>
        </span>
        <span>{t('Blocked by')}</span><span className="lin-prop-labels" data-prop="blockedBy">{waitsFor.map(chipOf)}
          <button type="button" className="lin-ghost icon" onClick={event => onRelation('blockedBy', anchor(event))} title={t('Choose the issues this one waits for')}><Glyph name="plus" size={12} /></button></span>
        {holds.length > 0 && <><span>{t('Blocking')}</span><span className="lin-prop-labels">{holds.map(chipOf)}</span></>}
      </section>
      <section className="lin-activity">
        <button type="button" className="lin-history-toggle" aria-expanded={history} onClick={() => setHistory(value => !value)}>
          <span className={`lin-caret${history ? '' : ' closed'}`}><Glyph name="down" size={11} /></span>{t('History')}<span className="lin-count">{activity.length}</span></button>
        {history && <ol>{[...activity].reverse().map((entry, index) => <li key={index}><span className="lin-activity-icon">{activityIcon(entry)}</span><span>{activityText(entry)}</span><time title={new Date(entry.at).toLocaleString('tr-TR')}>· {ago(entry.at)}</time></li>)}</ol>}
      </section>
      <div className="lin-side-foot">
        <small>{t('Created {date}', { date: new Date(issue.createdAt).toLocaleString('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) })}</small>
        <button type="button" className="lin-ghost danger" onClick={onDelete}>{t('Delete')}</button>
      </div>
    </div>
  </aside>
}
