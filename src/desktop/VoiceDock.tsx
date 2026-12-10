import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { remarkAppEmoji } from './appEmoji'
import BeyinPicture from './BeyinPicture'
import { keepPathSlashes, remarkChatPaths } from './remarkChatPaths'
import { answerBeyin, BEYIN_BOX_EVENT, beyinAsks, beyinFlow, dayLabel, dayOf, isLater, isRecommended, LATER, pendingAsk, plainLabel, questionKey, questionsOf, sendToBeyin, timeOf, useBeyinChat, visibleStart, type BeyinItem, type BeyinPermission } from './beyinChat'
import { BeyinFace, type BeyinFaceState } from './BeyinFace'
import { AskSource, BitenHead, BitenList, linkAsks, useBitenler, type BitenEntry, type BitenFilter } from './Bitenler'
import { canBeBeyin, beyinOf, beyinWorkers } from './beyinStatus'
import { helperAgents } from './chatActivity'
import { chatUrlTransform, webHref } from './chatPaths'
import { orderedChats } from './chatOrder'
import { api, reportError, sendEvent, surface, useDesktop } from './client'
import { showChats } from './dock'
import AppEmoji from './EmojiIcon'
import { Icon } from './Icons'
import { openChat } from './nets'
import { workNetFromHash } from './workNetRoute'
import { workshopRoute } from './workshopLinks'
import type { ChatSession } from './types'
import { t } from '../i18n'
import './beyin-box.css'

// The Beyin box: the pill beside the menu opens the chat the user marked as Beyin (desktop/service/conductor.mjs),
// with three tabs: the conversation, what waits for the user and Günlük: Beyin's finished work (Bitenler.tsx). What is written here goes to that
// chat; its answers, questions and history are that chat's own. While the box is closed, a turn Beyin started by
// itself (background work reported back) or a question it asks comes up as a balloon above the pill, answered there.
// Look: workspace/maketler/atolye/beyin-kutusu.html, layout B; Beyin's face: BeyinFace.tsx. Voice comes later.

/** A line of "Senden beklenen" (desktop/service/muslimo.mjs). */
type Expected = { sessionId: string; name: string; text: string }
type Tab = 'chat' | 'waiting' | 'journal'
type Bot = Extract<BeyinItem, { kind: 'bot' }>
export type Answer = (requestId: string, decision: string, extra?: { answers?: Record<string, string[]> }) => Promise<boolean>

/** The lines the user has already seen; only a new one puts the dot on the pill (kept from Müslimo's box). */
const SEEN_KEY = 'atolye-muslimo-seen-lines'
const lineKey = (item: Expected) => `${item.sessionId}:${item.text}`
/** Balloons and waiting chats the user put away with × (or "Done with this"), until something new comes. */
const HIDDEN_KEY = 'atolye-beyin-hidden'
const readSet = (key: string) => { try { return new Set<string>(JSON.parse(localStorage.getItem(key) || '[]')) } catch { return new Set<string>() } }
const writeSet = (key: string, values: Set<string>) => { try { localStorage.setItem(key, JSON.stringify([...values].slice(-60))) } catch { /* yalnızca bu oturum */ } }

/** Beyin's face (BeyinFace.tsx); idle unless Beyin itself works or waits for the user. */
export const Face = ({ state = 'idle', size }: { state?: BeyinFaceState; size?: number }) => <BeyinFace state={state} size={size} />

export const Words = memo(function Words({ text }: { text: string }) {
  return <div className="beyin-words"><ReactMarkdown remarkPlugins={[remarkGfm, remarkChatPaths, remarkAppEmoji]} urlTransform={chatUrlTransform} components={{
    a: ({ href, children }) => {
      const route = href ? workshopRoute(href) : null, web = href ? webHref(href) : null
      return route ? <a href={route}>{children}</a> : web ? <a href={web} target="_blank" rel="noreferrer">{children}</a> : <span className="beyin-path">{children}</span>
    },
    span: ({ node, children, ...props }) => { void node; const emoji = (props as Record<string, unknown>)['data-emoji']; return typeof emoji === 'string' ? <AppEmoji emoji={emoji} /> : <span {...props}>{children}</span> },
    img: ({ src, alt }) => <BeyinPicture src={typeof src === 'string' ? src : ''} alt={alt} />,
  }}>{keepPathSlashes(text)}</ReactMarkdown></div>
})

const Chosen = ({ text, at }: { text: string; at: string }) => <span className="beyin-chosen"><Icon name="check" size={12} />{at ? `${text} · ${timeOf(at)}` : text}</span>

/** A question Beyin asks with AskUserQuestion: each choice is a button; several questions are asked one after another. */
function Question({ ask, text, at, answer, openFull }: { ask: BeyinPermission; text: string; at: string; answer: Answer; openFull: () => void }) {
  const questions = questionsOf(ask)
  const [step, setStep] = useState(0)
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [busy, setBusy] = useState(false)
  const pending = ask.status === 'pending'
  const current = questions[Math.min(step, Math.max(0, questions.length - 1))]
  const send = async (answers: Record<string, string[]>) => { setBusy(true); if (!(await answer(ask.requestId, 'answer', { answers }))) setBusy(false) }
  const asked = (question = current) => question?.question && !text.includes(question.question.trim()) ? <Words text={`❓ ${question.question}`} /> : null
  if (!pending) {
    const said = Object.values(ask.answers || {}).flat().map(plainLabel).join(', ')
    return <>{questions.length === 1 && asked(questions[0])}<Chosen text={ask.status === 'answered' && said ? t('{answer}, you said', { answer: said }) : ask.status === 'expired' ? t('No longer waiting') : t('Left unanswered')} at={ask.status === 'expired' ? '' : at} /></>
  }
  if (!current) return null
  const options = current.options || []
  const key = questionKey(current)
  const last = step >= questions.length - 1
  const primary = Math.max(0, options.findIndex(option => isRecommended(option.label)))
  const choose = (label: string) => {
    if (current.multiSelect) { setPicked(all => { const list = all[key] || []; return { ...all, [key]: list.includes(label) ? list.filter(item => item !== label) : [...list, label] } }); return }
    const next = { ...picked, [key]: [label] }
    setPicked(next)
    if (last) void send(next); else setStep(step + 1)
  }
  const later = () => void send(Object.fromEntries(questions.map(question => [questionKey(question), [LATER]])))
  return <>
    {questions.length > 1 && <span className="beyin-step">{step + 1}/{questions.length}</span>}
    {asked()}
    {options.length ? <div className="beyin-acts">
      {options.map((option, index) => <button key={option.label} type="button" disabled={busy} title={option.description || undefined} aria-pressed={current.multiSelect ? (picked[key] || []).includes(option.label) : undefined}
        className={`beyin-btn${isLater(option.label) ? ' ghost' : index === primary ? ' pri' : ''}${(picked[key] || []).includes(option.label) ? ' picked' : ''}`} onClick={() => choose(option.label)}><span>{plainLabel(option.label)}</span></button>)}
      {current.multiSelect && <button type="button" className="beyin-btn pri" disabled={busy || !(picked[key] || []).length} onClick={() => { if (last) void send(picked); else setStep(step + 1) }}><span>{t('Send the choices')}</span></button>}
      {!options.some(option => isLater(option.label)) && <button type="button" className="beyin-btn ghost" disabled={busy} title={t('Tell Beyin you will decide later')} onClick={later}><span>{t('Later')}</span></button>}
    </div> : <div className="beyin-acts"><button type="button" className="beyin-btn pri" onClick={openFull}><span>{t('Answer in the full chat')}</span></button></div>}
  </>
}

/** What Beyin waits on in a bubble: a question, a plan to approve or a permission, and how it ended. */
export function Request({ ask, text, at, answer, openFull }: { ask: BeyinPermission; text: string; at: string; answer: Answer; openFull: () => void }) {
  const [busy, setBusy] = useState(false)
  if (ask.toolName === 'AskUserQuestion') return <Question ask={ask} text={text} at={at} answer={answer} openFull={openFull} />
  const pending = ask.status === 'pending'
  const decide = async (decision: string) => { setBusy(true); if (!(await answer(ask.requestId, decision))) setBusy(false) }
  if (ask.toolName === 'ExitPlanMode') return pending
    ? <><Words text={`📋 ${t('A plan is waiting for your approval.')}`} /><div className="beyin-acts"><button type="button" className="beyin-btn pri" onClick={openFull}><span>{t('Open in the full chat')}</span></button></div></>
    : <Chosen text={ask.status === 'denied' || ask.status === 'revise' ? t('You sent the plan back') : ask.status === 'expired' ? t('No longer waiting') : t('You approved the plan')} at={ask.status === 'expired' ? '' : at} />
  return pending
    ? <><Words text={t('Beyin asks for permission: {action}', { action: ask.description ? `${ask.toolName} · ${ask.description}` : ask.toolName })} /><div className="beyin-acts"><button type="button" className="beyin-btn pri" disabled={busy} onClick={() => void decide('allow')}><span>{t('Allow')}</span></button><button type="button" className="beyin-btn" disabled={busy} onClick={() => void decide('deny')}><span>{t('Decline')}</span></button></div></>
    : <Chosen text={ask.status === 'denied' ? t('You declined it') : ask.status === 'expired' ? t('No longer waiting') : t('You allowed it')} at={ask.status === 'expired' ? '' : at} />
}

function Bubble({ item, answer, openFull, pinnedRequest, focused }: { item: Bot; answer: Answer; openFull: () => void; pinnedRequest?: string; focused?: boolean }) {
  return <div className={`beyin-row bot${focused ? ' beyin-focus' : ''}`} data-key={item.key}><Face size={22} /><div className={`beyin-bub${item.self ? ' self' : ''}`}>
    {item.text && <Words text={item.text} />}
    {item.ask && item.ask.requestId !== pinnedRequest && <Request key={item.ask.requestId} ask={item.ask} text={item.text} at={item.ask.status === 'pending' ? item.at : item.answeredAt || item.at} answer={answer} openFull={openFull} />}
  </div></div>
}

const SpokeUp = ({ at }: { at: string }) => <div className="beyin-self-tag"><Icon name="bolt" size={12} />{t('Beyin spoke up · {time}', { time: timeOf(at) })}</div>

/** The conversation: recent days, older ones a step at a time; it stays at the newest unless the user scrolled up. */
export function Conversation({ items, working, answer, openFull, pinnedRequest, focusAt }: { items: BeyinItem[] | null; working: boolean; answer: Answer; openFull: () => void; pinnedRequest?: string; focusAt?: string }) {
  const list = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const keep = useRef<number | null>(null)
  const [extraDays, setExtraDays] = useState(0)
  const all = useMemo(() => items || [], [items])
  // While the box stays open nothing it shows goes away, even when a new day starts below.
  const [lowest, setLowest] = useState<number | null>(null)
  const computed = Math.max(visibleStart(all, extraDays), all.length - 80 * (extraDays + 1))
  // `focusAt`: the place of a moment (where Beyin started a sub-agent): the last message before it, shown and scrolled to.
  const focusIndex = useMemo(() => {
    const time = focusAt ? Date.parse(focusAt) : NaN
    if (Number.isNaN(time)) return -1
    let found = -1
    all.forEach((item, index) => { if (Date.parse(item.at) <= time) found = index })
    return found < 0 && all.length ? 0 : found
  }, [all, focusAt])
  const focusKey = focusIndex >= 0 ? all[focusIndex].key : ''
  const kept = items && lowest !== null ? Math.min(lowest, computed) : computed
  const start = focusIndex >= 0 ? Math.min(kept, focusIndex) : kept
  if (items && start !== lowest) setLowest(start)
  const shown = all.slice(start)
  const lastItem = shown[shown.length - 1]
  const tail = lastItem ? `${lastItem.key}:${lastItem.kind === 'bot' ? `${lastItem.text.length}:${lastItem.ask?.status || ''}` : ''}` : ''
  useLayoutEffect(() => {
    const element = list.current
    if (!element) return
    if (keep.current !== null) { element.scrollTop = element.scrollHeight - keep.current; keep.current = null; return }
    if (stick.current) element.scrollTop = element.scrollHeight
  }, [tail, shown.length, working])
  useLayoutEffect(() => {
    const row = focusKey ? list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`) : null
    if (!row) return
    stick.current = false
    row.scrollIntoView({ block: 'center' })
  }, [focusKey])
  const older = () => { const element = list.current; if (element) keep.current = element.scrollHeight - element.scrollTop; setExtraDays(extraDays + 1) }
  return <div className="beyin-msgs" ref={list} onScroll={event => { const element = event.currentTarget; stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40 }}>
    <div className="beyin-flow">
      {items && !all.length && <p className="beyin-empty">{t('No conversation with Beyin yet. Write below.')}</p>}
      {start > 0 && <button type="button" className="beyin-older" onClick={older}><Icon name="up" size={12} />{t('Older conversations')}</button>}
      {shown.map((item, index) => {
        const day = dayOf(item.at), before = index ? dayOf(shown[index - 1].at) : ''
        return <Fragment key={item.key}>
          {day && day !== before && <div className="beyin-sep">{dayLabel(day)}</div>}
          {item.kind === 'user' ? <div className={`beyin-row user${item.queued ? ' queued' : ''}${item.key === focusKey ? ' beyin-focus' : ''}`} data-key={item.key}><p className="beyin-bub" title={item.queued ? t('Queued') : undefined}>{item.text}</p></div>
            : item.kind === 'note' ? <p className={`beyin-note${item.key === focusKey ? ' beyin-focus' : ''}`} data-key={item.key}>{item.text}</p>
            : <>{item.self && item.first && <SpokeUp at={item.at} />}<Bubble item={item} answer={answer} openFull={openFull} pinnedRequest={pinnedRequest} focused={item.key === focusKey} /></>}
        </Fragment>
      })}
      {working && <p className="beyin-typing" aria-live="polite"><i /><i /><i />{t('Beyin is thinking')}</p>}
    </div>
  </div>
}

/** Shared by the Beyin box and Ultra Takip; both send to the same chat and pending request. */
export function BeyinComposer({ beyin, ask, multiline, sent }: { beyin: ChatSession | null; ask: Bot | null; multiline?: boolean; sent?: () => void }) {
  const { connected } = useDesktop()
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  async function send(event: React.FormEvent) {
    event.preventDefault()
    const text = draft.trim()
    if (!beyin || sending || !connected) return
    if (!text) { input.current?.focus(); return }
    setDraft(''); setSending(true); sent?.()
    try { await sendToBeyin(beyin, text, ask) } catch (error) { reportError(error); setDraft(text) } finally { setSending(false) }
  }
  const field = { ref: input, value: draft, onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(event.target.value), placeholder: beyin ? t('Write to Beyin or say it with Win + H…') : t('Mark a Beyin chat first'), 'aria-label': t('Message to Beyin'), disabled: !beyin }
  return <form className="voice-compose" onSubmit={send}>
    <span className="beyin-mic" title={t('Talking by voice comes later')}><Icon name="mic" size={15} />{t('voice · later')}</span>
    {multiline ? <textarea {...field} rows={2} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} /> : <input {...field} />}
    <button type="submit" className="beyin-send" title={t('Send to Beyin')} aria-label={t('Send to Beyin')} disabled={!beyin || sending || !connected}><Icon name="send-up" size={15} /></button>
  </form>
}

/** The address, so the box knows when the Chats screen is showing. */
function useHash() {
  const [hash, setHash] = useState(() => window.location.hash)
  useEffect(() => { const update = () => setHash(window.location.hash); window.addEventListener('hashchange', update); return () => window.removeEventListener('hashchange', update) }, [])
  return hash
}

export default function VoiceDock() {
  const state = useDesktop()
  const hash = useHash()
  const [panel, setPanel] = useState(false)
  const [tab, setTab] = useState<Tab>('chat')
  const [writing, setWriting] = useState(false)
  // Bitenler (Günlük tab): the list, its filter, and the line or question the user was sent to.
  const bitenler = useBitenler()
  const [filter, setFilter] = useState<BitenFilter>('today')
  const [flashEntry, setFlashEntry] = useState<string | null>(null)
  const [flashAsk, setFlashAsk] = useState<string | null>(null)
  const askList = useRef<HTMLDivElement>(null)
  const [expected, setExpected] = useState<Expected[]>([])
  const [seen, setSeen] = useState(() => readSet(SEEN_KEY))
  const [hidden, setHidden] = useState(() => readSet(HIDDEN_KEY))
  // The Beyin chat: the one visual Claude or Codex chat the user marked in the chat menu.
  const beyin = beyinOf(state.sessions)
  const { messages, working, queue } = useBeyinChat(beyin)
  const flow = useMemo(() => messages ? beyinFlow(messages, working, queue) : null, [messages, working, queue])
  const ask = flow ? pendingAsk(flow) : null
  // Beyin's requests: the waiting ones under "Senden beklenen", each with the finished work it is about.
  const asks = useMemo(() => flow ? beyinAsks(flow) : [], [flow])
  const waitingAsks = useMemo(() => asks.filter(item => item.ask?.status === 'pending'), [asks])
  const { byAsk } = useMemo(() => linkAsks(bitenler?.entries || [], asks), [bitenler, asks])
  // The list changes only when a chat finishes, starts or closes.
  const turns = state.sessions.map(item => `${item.id}:${item.completionVersion}:${item.activity}`).join()
  useEffect(() => {
    api<{ items: Expected[] }>('/muslimo/expected').then(value => setExpected(value.items)).catch(() => { /* liste bir sonraki turda gelir */ })
  }, [turns])
  // The work journal (desktop/service/journal.mjs): today's is written and opened in Workspace from the Günlük tab's foot.
  const openJournal = (data: { date?: string; profile?: boolean }) => api('/journal/open', data).catch(reportError)
  async function writeToday() {
    setWriting(true)
    try { await api('/journal/write', {}); await openJournal({}) } catch (error) { reportError(error) } finally { setWriting(false) }
  }
  // Opening or closing the panel counts every line in it as seen.
  const showPanel = useCallback((value: boolean) => {
    const keys = expected.map(lineKey)
    if (keys.some(key => !seen.has(key))) { const next = new Set(keys); writeSet(SEEN_KEY, next); setSeen(next) }
    setPanel(value)
  }, [expected, seen])
  // Ultra Takip's Beyin panel opens the box on its conversation ("Open in the box").
  useEffect(() => {
    const open = () => { setTab('chat'); showPanel(true) }
    window.addEventListener(BEYIN_BOX_EVENT, open)
    return () => window.removeEventListener(BEYIN_BOX_EVENT, open)
  }, [showPanel])
  // A click anywhere outside the box closes its panel.
  const dock = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!panel) return
    const outside = (event: PointerEvent) => { if (dock.current && !dock.current.contains(event.target as Node)) showPanel(false) }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [panel, showPanel])
  // Beyin's answers read in the box count as read, as in the full chat.
  const beyinId = beyin?.id, unread = !!beyin?.unread, version = beyin?.completionVersion ?? 0
  useEffect(() => {
    if (panel && tab === 'chat' && beyinId && unread) sendEvent({ type: 'seen', id: beyinId, completionVersion: version, split: true, docked: true })
  }, [panel, tab, beyinId, unread, version])
  const hide = (key: string) => { const next = new Set(hidden); next.add(key); writeSet(HIDDEN_KEY, next); setHidden(next) }
  // "Cevapla" on a finished work: its question under "Senden beklenen", lit; "Bitenlerde gör" the way back.
  const goAsk = (item: Bot) => { setTab('waiting'); setFlashAsk(item.key) }
  const showEntry = (entry: BitenEntry) => { if (bitenler && entry.date !== bitenler.today) setFilter('all'); setTab('journal'); setFlashEntry(entry.id) }
  useEffect(() => {
    if (!flashAsk || tab !== 'waiting') return
    askList.current?.querySelector<HTMLElement>(`[data-ask="${CSS.escape(flashAsk)}"]`)?.scrollIntoView({ block: 'nearest' })
    const timer = window.setTimeout(() => setFlashAsk(null), 1900)
    return () => clearTimeout(timer)
  }, [flashAsk, tab])
  useEffect(() => {
    if (!flashEntry) return
    const timer = window.setTimeout(() => setFlashEntry(null), 1900)
    return () => clearTimeout(timer)
  }, [flashEntry])

  const answer: Answer = useCallback((requestId, decision, extra) => !beyinId ? Promise.resolve(false) : answerBeyin(beyinId, requestId, decision, extra), [beyinId])
  const openFull = useCallback(() => { if (beyin) { openChat(beyin).catch(reportError); showPanel(false) } }, [beyin, showPanel])
  const openOther = (sessionId: string) => { api(`/sessions/${sessionId}/focus`, {}).catch(reportError); showPanel(false) }
  const markDone = (sessionId: string) => api<{ items: Expected[] }>('/muslimo/done', { sessionId }).then(value => setExpected(value.items)).catch(reportError)
  const mark = (chat: ChatSession) => api(`/sessions/${chat.id}`, { conductor: true }, 'PATCH').catch(reportError)

  // What waits for the user. Beyin's own question has its place under the list ("What Beyin asked").
  // Chats held up right now (a permission, a question, a login or an error); "Done with this" hides one until it changes.
  const waiting = state.sessions.filter(item => item.activity === 'waiting' && item.id !== beyinId)
  const stuck = waiting.filter(item => !hidden.has(`chat:${item.id}:${item.updatedAt}`))
  const reason = (sessionId: string, name: string) => [...state.notices].reverse().find(notice => notice.sessionId === sessionId && notice.kind === 'attention')?.text.replace(`${name}: `, '') || t('Needs you')
  const lines = expected.filter(item => !waiting.some(chat => chat.id === item.sessionId) && !(item.sessionId === beyinId && ask))
  const count = stuck.length + lines.length
  const busy = !!beyin && !ask && (beyin.activity === 'working' || working)
  // Beyin's team: its sub-agents and the long-work chats it opened while they work, counted as the Chats list's Beyin
  // section and Ultra Takip count them (beyinStatus.ts beyinWorkers). Other background work counts only when none of them works.
  const running = beyin?.status === 'running'
  const { workers, background, opened, team } = beyin ? beyinWorkers(beyin, state.sessions) : { workers: 0, background: 0, opened: [], team: 0 }
  const teamText = workers ? t('{n} jobs at work', { n: workers }) : background ? t('{n} running in the background', { n: background }) : ''
  // As in the mockup, a question waiting for the user leaves Beyin "ready": the question itself shows it.
  const tone = !state.connected || !beyin ? 'off' : busy || team ? 'busy' : 'ready'
  const status = !state.connected ? t('No connection') : !beyin ? t('No Beyin chat is marked')
    : busy ? workers ? t('Working · {n} jobs', { n: workers }) : t('Working') : teamText || t('Ready')
  // The face: working only while Beyin itself answers (not its team), waiting only on its own question or permission.
  const face: BeyinFaceState = !state.connected || !beyin ? 'idle' : busy ? 'working' : ask ? 'waiting' : 'idle'
  const attention = stuck.length > 0 || lines.some(item => !seen.has(lineKey(item))) || unread || !!ask

  // The balloon: Beyin's question, or the turn it started by itself, while the box is closed and the chat is not on screen.
  // The Chats screen shows the picked chat, else the first open one (Chats.tsx).
  const listed = orderedChats(state.sessions).filter(item => !state.settings.chatWindows?.includes(item.id))
  const shown = listed.find(item => item.id === state.selectedId) || listed[0]
  const viewing = !!beyin && shown?.id === beyin.id && (surface === 'chats' || (!!hash && workNetFromHash() !== null))
  const lastItem = flow ? flow[flow.length - 1] : undefined
  const spoke = lastItem?.kind === 'bot' && lastItem.self && !lastItem.live && !lastItem.ask && unread ? lastItem : null
  const balloon: Bot | null = panel || !beyin || viewing ? null
    : ask && !hidden.has(`ask:${ask.key}`) ? ask
    : spoke && !hidden.has(`said:${beyin.id}:${version}`) ? spoke : null
  const closeBalloon = () => {
    if (!balloon || !beyin) return
    if (balloon.ask) { hide(`ask:${balloon.key}`); return }
    hide(`said:${beyin.id}:${version}`)
    sendEvent({ type: 'seen', id: beyin.id, completionVersion: version, split: true, docked: true })
  }
  const openTab = (next: Tab) => { setTab(next); showPanel(true) }
  const candidates = state.sessions.filter(item => canBeBeyin(item) && !item.archived && item.name.trim().toLocaleLowerCase('tr') === 'beyin').slice(0, 3)

  return <div ref={dock} className={`voice-dock ${surface} ${panel ? 'panel-open' : ''}`}>
    {balloon && <section key={balloon.key} className="beyin-balloon" aria-label={t('Beyin')} aria-live="polite">
      <div className="beyin-balloon-head"><Icon name={balloon.self ? 'bolt' : 'help'} size={12} />{balloon.self ? t('Beyin spoke up · {time}', { time: timeOf(balloon.at) }) : t('Beyin asks · {time}', { time: timeOf(balloon.at) })}<button type="button" className="desk-icon" title={t('Close')} aria-label={t('Close')} onClick={closeBalloon}><Icon name="close" size={13} /></button></div>
      <div className="beyin-balloon-body" onClick={event => { if (!(event.target as HTMLElement).closest('button, a')) openTab('chat') }}>
        {balloon.text && <Words text={balloon.text} />}
        {balloon.ask && <Request key={balloon.ask.requestId} ask={balloon.ask} text={balloon.text} at={balloon.at} answer={answer} openFull={openFull} />}
      </div>
    </section>}
    {panel && <section className="voice-panel" aria-label={t('Beyin')}>
      <header><span className="voice-who"><Face state={face} size={34} /><span><strong>{t('Beyin')}</strong><small className={`voice-status ${tone}`}><i />{status}</small></span></span><span className="voice-head-tools"><button type="button" className="desk-icon" title={t('Open in the full chat')} aria-label={t('Open in the full chat')} disabled={!beyin} onClick={openFull}><Icon name="expand" size={15} /></button><button type="button" className="desk-icon" title={t('Close')} aria-label={t('Close')} onClick={() => showPanel(false)}><Icon name="close" size={16} /></button></span></header>
      <div className="voice-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'chat'} className={tab === 'chat' ? 'selected' : ''} onClick={() => setTab('chat')}>{t('Chat')}</button>
        <button type="button" role="tab" aria-selected={tab === 'waiting'} className={tab === 'waiting' ? 'selected' : ''} onClick={() => setTab('waiting')}>{t('Expected from you')}{count + waitingAsks.length > 0 && <span>{count + waitingAsks.length}</span>}</button>
        <button type="button" role="tab" aria-selected={tab === 'journal'} className={tab === 'journal' ? 'selected' : ''} onClick={() => setTab('journal')}>{t('Journal')}{!!bitenler?.unread && <span className="new" title={t('{n} new finished jobs', { n: bitenler.unread })}>{bitenler.unread}</span>}</button>
      </div>
      <div className="beyin-body">
        {tab === 'chat' ? beyin ? <Conversation key={beyin.id} items={flow} working={busy} answer={answer} openFull={openFull} />
          : <div className="beyin-unmarked">
            <p><strong>{t('No Beyin chat is marked')}</strong></p>
            <p>{t('This box talks to the Claude or Codex chat you mark as Beyin: what you write here goes to that chat, and its answers and history show here.')}</p>
            <p>{t('In Chats, open the ⋯ menu of a Claude or Codex chat and choose “Make this the Beyin chat”.')}</p>
            <div className="beyin-acts">{candidates.map(chat => <button type="button" key={chat.id} className="beyin-btn pri" onClick={() => void mark(chat)}><span>{t('Make “{name}” the Beyin chat', { name: chat.name })}</span></button>)}<button type="button" className="beyin-btn" onClick={() => { showChats(); showPanel(false) }}><span>{t('Go to Chats')}</span></button></div>
          </div>
        : tab === 'waiting' ? <div className="beyin-exp-list" ref={askList}>
          {count === 0 && !waitingAsks.length && <p className="beyin-empty">{t('Nothing is expected from you.')}</p>}
          {stuck.map(chat => <div className="beyin-exp" key={chat.id}><button type="button" className="beyin-exp-open" onClick={() => openOther(chat.id)}><Icon name="help" size={16} className="wait" /><span><strong>{chat.name}</strong><small>{reason(chat.id, chat.name)}</small></span></button><button type="button" className="desk-icon" title={t('Done with this')} aria-label={t('Done with this')} onClick={() => hide(`chat:${chat.id}:${chat.updatedAt}`)}><Icon name="check-circle" size={16} /></button></div>)}
          {lines.map(item => <div className="beyin-exp" key={item.sessionId}><button type="button" className="beyin-exp-open" onClick={() => item.sessionId === beyinId ? setTab('chat') : openOther(item.sessionId)}><Icon name="chats" size={16} /><span><strong>{item.name}</strong><small>{item.text}</small></span></button><button type="button" className="desk-icon" title={t('Done with this')} aria-label={t('Done with this')} onClick={() => void markDone(item.sessionId)}><Icon name="check-circle" size={16} /></button></div>)}
          {waitingAsks.length > 0 && <><div className="beyin-sep">{t('What Beyin asked')}<span className="beyin-sep-n">{waitingAsks.length}</span></div>
            {waitingAsks.map(item => <div key={item.key} data-ask={item.key} className={`beyin-q${item.self ? ' self' : ''}${flashAsk === item.key ? ' bt-ask-flash' : ''}`}>
              <AskSource ask={item} entry={byAsk.get(item.key)} show={showEntry} />
              {item.text && <Words text={item.text} />}
              {item.ask && <Request key={item.ask.requestId} ask={item.ask} text={item.text} at={item.at} answer={answer} openFull={openFull} />}
            </div>)}</>}
        </div>
        : <div className="beyin-done">
          <BitenHead list={bitenler} filter={filter} setFilter={setFilter} />
          <BitenList list={bitenler} filter={filter} setFilter={setFilter} asks={asks} answer={goAsk} flash={flashEntry} opened={how => { if (how === 'route' || how === 'preview') showPanel(false) }} />
          <div className="beyin-journal-foot"><Icon name="defter" size={13} />{t('Work journal')}<button type="button" onClick={writeToday} disabled={writing}>{writing ? t('Writing…') : t('Write today')}</button><button type="button" onClick={() => void openJournal({ profile: true })}>{t('Work profile')}</button></div>
        </div>}
      </div>
      <BeyinComposer beyin={beyin} ask={ask} sent={() => setTab('chat')} />
    </section>}
    <div className="voice-controls"><button type="button" className={`voice-nose ${tone}${busy ? ' working' : ''}${team && state.connected ? ' team' : ''}${!panel && count > 0 ? ' counted' : ''}`} title={tone === 'busy' ? `${t('Beyin')} · ${status}` : t('Beyin')} aria-label={t('Open Beyin')} aria-expanded={panel} onClick={() => showPanel(!panel)}>
      <Face state={face} size={44} />{!panel && attention && <i className="voice-attention" />}{team > 0 && state.connected && beyin && <i className="voice-team" data-agent={(running ? helperAgents(beyin)[0] : null) || opened[0]?.agent || beyin.agent} title={teamText}>{team}</i>}
      <span className="voice-label">{busy ? t('Working') : teamText || t('Beyin')}</span>{!panel && count > 0 && <span className="voice-count">{count}</span>}
    </button></div>
  </div>
}
