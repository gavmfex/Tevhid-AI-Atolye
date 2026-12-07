import { canBeBeyin, linkedToBeyin } from './beyinStatus'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import AgentChat from './AgentChat'
import Chats from './Chats'
import ChatStart from './ChatStart'
import { clearStartDraft } from './chatStartDraft'
import type { NewChatRequest } from './dock'
import { BitenHead, BitenList, useBitenler, type BitenFilter } from './Bitenler'
import { timeOf } from './beyinChat'
import { api, reportError, useDesktop } from './client'
import { AgentLogo, Icon } from './Icons'
import { UltraJobIcon } from './UltraJobIcon'
import { UltraDropStatus } from './UltraNode'
import { ultraWirePath } from './ultraWirePath'
import { chatStatusLine, helperModel, jobIcon, markSeen, saveUltra, ultraState } from './ultra'
import { openChat } from './nets'
import SessionLogo from './SessionLogo'
import { beyinOwnState, roleOf, type BeyinFocus, type BeyinView, type SubAgent } from './beyinTeam'
import { Face, Words } from './VoiceDock'
import { BeyinFace } from './BeyinFace'
import { OpenChatTags } from './UltraTags'
import { ago, agoText, chatModel } from './workNetLook'
import type { ChatSession, Helper } from './types'
import { t } from '../i18n'
import './ultra-beyin.css'

// Beyin on Ultra Takip (TOA-184; look: workspace/maketler/atolye/ultra-takip-yeni-duzen.html, approved 2026-11-11).
// Beyin's chat stands on the right as the Chats screen's own chat (AgentChat): its whole
// history, pictures in the messages, questions with buttons ("Senden beklenen", pinned above the message box) and the
// message box; it opens and closes, and its width is set and kept. The map has Beyin as a node with short lines to the chats it
// opened and dashed ones to its sub-agents. A sub-agent's own conversation opens read-only in the same place.

/** Beyin's state in one short line: its own turn only, then its team at work. */
function stateLine(view: BeyinView) {
  const { beyin, team, ask, busy } = view
  const role = team.quick.find(item => item.state === 'on')
  const tone = ask ? 'wait' : busy ? 'busy' : beyin.status === 'running' ? 'ready' : 'off'
  const own = ask ? t('Waits for you') : busy ? t('Working') : beyin.status === 'running' ? t('Ready') : t('Chat closed')
  const others = team.counts.working - (role ? 1 : 0)
  const text = [own, role && t('{name} at work', { name: role.name }), others > 0 && t('{n} at work in the team', { n: others })].filter(Boolean).join(' · ')
  return { tone, own, text }
}
const faceState = (tone: string) => tone === 'busy' ? 'working' : tone === 'wait' ? 'waiting' : 'idle'

const helperIcon = (helper: Helper) => roleOf(helper)?.key === 'sanat-yonetmeni' ? 'palette' : jobIcon({ name: helper.task, firstPrompt: helper.prompt } as ChatSession)
const stateWord = (state: string) => ({ working: t('working'), done: t('finished'), stopped: t('did not finish') }[state] || '')
const helperWhen = (helper: Helper) => helper.state === 'working' ? ago(helper.startedAt) : agoText(helper.endedAt || helper.startedAt)

// ── The big chat panel (2026-11-20: any chat, not Beyin's alone; look: workspace/maketler/atolye/ultra-sohbet-paneli.html) ──
const LARGE = 'atolye.ultra.beyinLarge'
const MIN_W = 380
export type ChatPanelSide = 'left' | 'right'

/** A chat's state as a tone and a short line, for the panel heads. */
function chatTone(chat: ChatSession) {
  const state = ultraState(chat)
  return { tone: state === 'working' ? 'busy' : state === 'waiting' || state === 'final' ? 'wait' : state === 'done' ? 'ready' : 'off', text: chatStatusLine(chat) }
}
/** A chat's logo, name and state line: the head of the small window and of the big panel. */
function ChatHeadName({ chat, color }: { chat: ChatSession; color?: string }) {
  const line = chatTone(chat)
  return <>
    <span className="uc-logo" style={{ color: chat.tabColor || color }}><SessionLogo session={chat} size={18} /></span>
    <span className="ub-name"><b title={chat.name}>{chat.name}</b><small className={`ub-state ${line.tone}`} title={line.text}><i />{line.text}</small></span>
  </>
}
/** A chat in a terminal has no message view here: it opens in Chats. */
function ChatBody({ chat, pinAsk, focusAt, autoFocus }: { chat: ChatSession; pinAsk?: string; focusAt?: string; autoFocus: boolean }) {
  return chat.view === 'gui'
    ? <AgentChat key={`${chat.id}:${focusAt || ''}`} session={chat} pinAsk={pinAsk} focusAt={focusAt} autoFocus={autoFocus} />
    : <p className="ub-quiet ub-side-note">{t('This chat runs in a terminal; open it in Chats.')}<button type="button" className="ut-btn" onClick={() => { openChat(chat).catch(reportError) }}>{t('Open in Chats')}</button></p>
}
/** What the user has seen in a chat shown here counts as read, as in Chats. */
function useSeen(chat: ChatSession, shown = true) {
  const { connected } = useDesktop()
  useEffect(() => {
    if (!connected || !shown || !chat.unread) return
    const viewed = () => { if (document.visibilityState === 'visible') markSeen(chat) }
    viewed()
    document.addEventListener('visibilitychange', viewed)
    return () => document.removeEventListener('visibilitychange', viewed)
  }, [chat, connected, shown])
}

/**
 * The big chat panel beside the views, on the side the user picked (kept in the settings): Beyin's chat with its
 * state, any chat picked from the list, or one of Beyin's sub-agents read-only in its place. The line on its inner
 * edge sets its width (kept); "Küçült" makes it the small window again, "Sola al / Sağa al" moves it.
 */
export function ChatSide({ chat, view, side, savedWidth, focus, helperId, closeHelper, helperFallback, close, shrink, flip, autoFocus, lit, makeBeyin }: {
  chat: ChatSession; view?: BeyinView | null; side: ChatPanelSide; savedWidth: number; focus?: BeyinFocus | null
  helperId?: string | null; closeHelper?: () => void; helperFallback?: (focus: BeyinFocus) => void
  close: () => void; shrink: () => void; flip: () => void; autoFocus: boolean; lit?: boolean
  /** "Beyin sohbeti yap" on a visual Claude or Codex chat's panel (UltraTakip.tsx makeBeyin). */
  makeBeyin?: (id: string) => void
}) {
  const beyinView = view && view.beyin.id === chat.id ? view : null
  const { agents } = useDesktop()
  const panel = useRef<HTMLElement>(null)
  const [width, setWidth] = useState<number | null>(savedWidth || null)
  const [wide, setWide] = useState(false)
  const [large, setLarge] = useState(() => localStorage.getItem(LARGE) === '1')
  const line = beyinView ? stateLine(beyinView) : null
  const left = side === 'left'
  useSeen(chat, !(helperId && beyinView && closeHelper && helperFallback))
  // The views keep 420px; the chat list beside them keeps its own width.
  const room = () => (panel.current?.parentElement?.clientWidth || window.innerWidth) - 420 - (panel.current?.parentElement?.querySelector<HTMLElement>(':scope > .chat-sidebar')?.offsetWidth || 0)
  const settle = (value: number) => saveUltra({ beyinWidth: Math.round(value) })
  function grab(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    const startX = event.clientX, start = panel.current?.offsetWidth || 520
    let value = start
    const move = (next: PointerEvent) => { value = Math.round(Math.max(MIN_W, Math.min(room(), start + (left ? next.clientX - startX : startX - next.clientX)))); setWide(false); setWidth(value) }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); if (value !== start) settle(value) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  function key(event: React.KeyboardEvent<HTMLDivElement>) {
    const grow = left ? 'ArrowRight' : 'ArrowLeft', narrow = left ? 'ArrowLeft' : 'ArrowRight'
    const step = event.key === grow ? 24 : event.key === narrow ? -24 : 0
    if (!step) return
    event.preventDefault()
    const value = Math.round(Math.max(MIN_W, Math.min(room(), (panel.current?.offsetWidth || 520) + step)))
    setWide(false); setWidth(value); settle(value)
  }
  const style = { '--ub-w': wide ? 'min(62vw, calc(100% - 420px))' : width ? `${width}px` : undefined } as CSSProperties
  const id = beyinView ? 'ultra-beyin-chat' : 'ultra-chat-side'
  const sideLabel = left ? t('Move the chat to the right') : t('Move the chat to the left')
  const split = <div className="ub-split" role="separator" tabIndex={0} aria-orientation="vertical" aria-label={beyinView ? t('Width of the Beyin chat') : t('Width of the chat')} aria-controls={id} aria-valuemin={MIN_W} aria-valuenow={width ?? undefined} onPointerDown={grab} onKeyDown={key} title={t('Drag to resize')} />
  // Any other chat is the Chats screen's own view of it, as in its own window; the panel's buttons stand where the window's would.
  const aside = !beyinView ? <aside ref={panel} className={`uc-side ${side}${wide ? ' wide' : ''}`} id={id} data-chat={chat.id} aria-label={chat.name} style={style} data-width={width ?? undefined}>
    <Chats docked soloId={chat.id} panel={<>
      {makeBeyin && canBeBeyin(chat) && !chat.conductor && <button type="button" className="desk-icon uc-make-beyin" onClick={() => makeBeyin(chat.id)} title={t('Make this the Beyin chat')} aria-label={t('Make this the Beyin chat')}><BeyinFace size={16} /></button>}
      <button type="button" className="desk-icon uc-flip" onClick={flip} title={sideLabel} aria-label={sideLabel}><Icon name="sidebar" size={16} /></button>
      <button type="button" className="desk-icon uc-shrink" onClick={shrink} title={t('Show the chat in a small window')} aria-label={t('Shrink')}><Icon name="down" size={16} /></button>
      <button type="button" className={`desk-icon${wide ? ' active' : ''}`} aria-pressed={wide} aria-label={t('Widen the chat')} title={t('Widen the chat')} onClick={() => setWide(value => !value)}><Icon name="expand" size={15} /></button>
      <button type="button" className="desk-icon uc-close" aria-label={t('Close the chat')} title={t('Close the chat')} onClick={close}><Icon name="close" size={16} /></button>
    </>} />
  </aside> : <aside ref={panel} className={`ub-side ${side}${large ? ' large' : ''}${wide ? ' wide' : ''}${lit ? ' ub-lit' : ''}`} id={id} data-chat={chat.id} aria-label={beyinView ? t('Chat with Beyin') : chat.name} style={style} data-width={width ?? undefined}>
    {helperId && beyinView && closeHelper && helperFallback ? <HelperView key={helperId} beyin={chat} helperId={helperId} close={closeHelper} fallback={helperFallback} /> : <>
      <header className="ub-side-head">
        {beyinView && line ? <>
          <span className={`ub-face ${line.tone}`}><Face state={faceState(line.tone)} size={40} /></span>
          <span className="ub-name"><b>{t('Beyin')}</b><small className={`ub-state ${line.tone}`} title={line.text}><i />{line.text}</small></span>
        </> : <><ChatHeadName chat={chat} color={agents.find(agent => agent.id === chat.agent)?.color} /><OpenChatTags chat={chat} part="head" /></>}
        <span className="ub-side-tools">
          <button type="button" className="ut-btn uc-flip" onClick={flip} title={left ? t('Move the chat to the right') : t('Move the chat to the left')}>{left ? <>{t('To the right')}<Icon name="arrow" size={13} /></> : <><Icon name="back" size={13} />{t('To the left')}</>}</button>
          <button type="button" className="ut-btn uc-shrink" onClick={shrink} title={t('Show the chat in a small window')}>{t('Shrink')}</button>
          <button type="button" className="ut-btn ghost ub-aa" aria-pressed={large} aria-label={t('Larger chat text')} title={t('Larger chat text')} onClick={() => setLarge(value => { localStorage.setItem(LARGE, value ? '0' : '1'); return !value })}>Aa</button>
          <button type="button" className="ut-btn ghost" aria-pressed={wide} aria-label={t('Widen the chat')} title={t('Widen the chat')} onClick={() => setWide(value => !value)}><Icon name="expand" size={16} /></button>
          <button type="button" className="ut-btn ghost uc-close" aria-label={beyinView ? t('Close the Beyin chat') : t('Close the chat')} title={beyinView ? t('Close the Beyin chat') : t('Close the chat')} onClick={close}><Icon name="close" size={17} /></button>
        </span>
      </header>
      {!(beyinView && line) && <OpenChatTags chat={chat} part="row" />}
      <div className="ub-side-context"><Icon name="history" size={13} />{t('Conversation history')}<span className="ub-side-model">{[chat.agent === 'codex' ? 'Codex' : chat.agent === 'claude' ? 'Claude Code' : agents.find(agent => agent.id === chat.agent)?.label || chat.agent, chatModel(chat)].filter(Boolean).join(' · ')}</span></div>
      {focus?.note && <p className="ub-drawer-note" role="status"><Icon name="help" size={15} />{focus.note}</p>}
      {beyinView && chat.view !== 'gui'
        ? <p className="ub-quiet ub-side-note">{t('The Beyin chat runs in a terminal; open it in Chats.')}<button type="button" className="ut-btn" onClick={beyinView.openFull}>{t('Open in Chats')}</button></p>
        : <ChatBody chat={chat} pinAsk={beyinView ? t('Expected from you') : undefined} focusAt={focus?.at} autoFocus={autoFocus} />}
      <p className="ub-side-foot">{t('Enter sends · Shift + Enter for a new line')}</p>
    </>}
  </aside>
  return left ? <>{aside}{split}</> : <>{split}{aside}</>
}

/**
 * The new-chat screen in the big panel's place (2026-11-23): the Chats screen's own (ChatStart.tsx), its unsent
 * message kept apart from that screen's. The chat it starts goes to `opened`; the Chats screen is not shown.
 */
const START_HERE: NewChatRequest = {}
export function ChatStartSide({ side, savedWidth, close, opened }: { side: ChatPanelSide; savedWidth: number; close: () => void; opened: (id: string) => void }) {
  return <aside className={`uc-side uc-start ${side}`} id="ultra-chat-start" aria-label={t('New chat')} style={{ '--ub-w': savedWidth ? `${savedWidth}px` : undefined } as CSSProperties}>
    <ChatStart stay slot="ultra" request={START_HERE} close={() => { clearStartDraft('ultra'); close() }} choose={opened} started={id => id ? opened(id) : close()} />
  </aside>
}

/** A chat picked from the list, small, over the view (the map): its last messages and the message box. */
export function ChatMini({ chat, view, side, grow, close }: { chat: ChatSession; view?: BeyinView | null; side: ChatPanelSide; grow: () => void; close: () => void }) {
  const { agents } = useDesktop()
  const beyinView = view && view.beyin.id === chat.id ? view : null
  useSeen(chat)
  return <section className="uc-mini" id="ultra-chat-mini" data-chat={chat.id} aria-label={beyinView ? t('Chat with Beyin') : chat.name}>
    <header className="ub-side-head uc-mini-head">
      <ChatHeadName chat={chat} color={agents.find(agent => agent.id === chat.agent)?.color} />
      <OpenChatTags chat={chat} part="head" />
      <span className="ub-side-tools">
        <button type="button" className="ut-btn uc-grow" onClick={grow} title={side === 'left' ? t('Open the chat big on the left') : t('Open the chat big on the right')}><Icon name="expand" size={13} />{t('Enlarge')}</button>
        <button type="button" className="ut-btn ghost uc-close" aria-label={t('Close the chat')} title={t('Close the chat')} onClick={close}><Icon name="close" size={16} /></button>
      </span>
    </header>
    <OpenChatTags chat={chat} part="row" />
    <ChatBody chat={chat} pinAsk={beyinView ? t('Expected from you') : undefined} autoFocus />
  </section>
}

/** A sub-agent's own conversation (desktop/service/helper-transcript.mjs). */
type HelperRecord = {
  found: boolean; missing?: 'helper' | 'record'
  helper: { id: string; task: string; kind: string; state: Helper['state']; startedAt: string; endedAt: string | null; model: string | null } | null
  task?: string; report?: string; model?: string | null; more?: number
  steps?: { id: string; at: string | null; text?: string; tool?: string; detail?: string; state?: 'running' | 'done' | 'failed' }[]
}
const helperWord = (state?: Helper['state']) => state === 'working' ? t('working') : state === 'done' ? t('finished') : state ? t('did not finish') : ''

/**
 * A sub-agent Beyin started (a long job, a quick-team role), read-only in the chat's place: its task, its steps and
 * its last report, read again while it works. Without a record of its own (Claude Code kept none) the Beyin chat
 * opens where Beyin started it (`fallback`), so a click never does nothing.
 */
export function HelperView({ beyin, helperId, close, fallback }: { beyin: ChatSession; helperId: string; close: () => void; fallback: (focus: BeyinFocus) => void }) {
  const closeButton = useRef<HTMLButtonElement>(null)
  const [record, setRecord] = useState<HelperRecord | null>(null)
  const [error, setError] = useState('')
  const known = beyin.helpers?.find(item => item.id === helperId)
  const working = (record?.helper?.state || known?.state) === 'working'
  useEffect(() => { closeButton.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    let live = true, timer = 0
    const read = () => api<HelperRecord>(`/sessions/${beyin.id}/helpers/${encodeURIComponent(helperId)}`)
      .then(value => { if (live) { setRecord(value); setError('') } }, reason => { if (live) setError(reason instanceof Error ? reason.message : String(reason)) })
      .finally(() => { if (live && working) timer = window.setTimeout(read, 3000) })
    void read()
    return () => { live = false; clearTimeout(timer) }
  }, [beyin.id, helperId, working])
  const started = record?.helper?.startedAt || known?.startedAt || ''
  const name = record?.helper?.task || known?.task || 'Alt ajan'
  useEffect(() => {
    if (record && !record.found) fallback({ at: started, note: `“${name}” için ayrı bir konuşma kaydı bulunamadı. Beyin'in onu başlattığı yer gösteriliyor${started ? ` (${timeOf(started)})` : ''}.` })
  }, [record, started, name, fallback])
  // The last words are the report, shown under it once.
  const steps = (record?.steps || []).filter((step, index, all) => !(index === all.length - 1 && step.text && record?.report && record.report.startsWith(step.text.replace(/…$/, ''))))
  const model = known ? helperModel({ ...known, ranModel: record?.model || known.ranModel }, beyin) : ''
  return <section className="ub-pane ub-helper" id="ultra-beyin-helper" aria-label={`${name} · alt ajan konuşması`} data-helper-view={helperId}>
    <header className="ub-side-head">
      <span className={`ub-face ub-helper-face ${working ? 'busy' : 'ready'}`}>{known ? <UltraJobIcon name={helperIcon(known)} size={22} /> : <Icon name="tree" size={22} />}</span>
      <span className="ub-name"><b title={name}>{name}</b>
        <small className={`ub-state ${working ? 'busy' : 'ready'}`}><i />{["Beyin'in alt ajanı", model, helperWord(record?.helper?.state || known?.state), started && timeOf(started)].filter(Boolean).join(' · ')}</small></span>
      <span className="ub-side-tools">
        <button type="button" className="ut-btn" onClick={() => fallback({ at: started, note: '' })} title="Beyin sohbetinde başlatıldığı yere git">Beyin sohbetinde göster</button>
        <button ref={closeButton} type="button" className="ut-btn ghost" aria-label="Alt ajan konuşmasını kapat" title="Kapat · Esc" onClick={close}><Icon name="close" size={17} /></button>
      </span>
    </header>
    <div className="beyin-msgs ub-helper-body">
      <p className="ub-helper-ro"><Icon name="eye" size={14} />Salt okunur: alt ajana buradan yazılmaz.</p>
      {error ? <p className="beyin-note">{error}</p> : !record ? <p className="beyin-typing"><i /><i /><i />{t('Loading…')}</p> : <>
        <h2>Görev</h2>
        <div className="ub-helper-task"><Words text={record.task || '—'} /></div>
        <h2>Adımlar <small>{steps.length + (record.more || 0)}</small></h2>
        {!steps.length ? <p className="ub-quiet">Henüz adım yok.</p> : <ol className="ub-helper-steps">
          {!!record.more && <li className="more">… {record.more} eski adım</li>}
          {steps.map(step => step.text ? <li key={step.id} className="said"><Words text={step.text} /></li>
            : <li key={step.id} className={`tool ${step.state || ''}`}><b>{step.tool}</b>{step.detail && <span>{step.detail}</span>}{step.state === 'failed' && <em>hata</em>}</li>)}
        </ol>}
        <h2>{working ? 'Şu an' : 'Son rapor'}</h2>
        <div className="ub-helper-report">{record.report ? <Words text={record.report} /> : <p className="ub-quiet">{working ? 'Hâlâ çalışıyor; rapor bitince burada.' : 'Rapor yok.'}</p>}</div>
      </>}
    </div>
  </section>
}

// ── The header's "Bitenler": Beyin's finished work, under the button ──
export function BitenlerButton({ view, answer }: { view: BeyinView; answer: () => void }) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const bitenler = useBitenler()
  const [filter, setFilter] = useState<BitenFilter>('today')
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key) }
  }, [open])
  return <div ref={wrap} className="ut-pop-wrap ub-done-wrap">
    <button type="button" className={`ut-btn ub-done-btn${open ? ' on' : ''}`} aria-expanded={open} onClick={() => setOpen(value => !value)} title={t('Beyin’s finished work')}><Icon name="check" size={14} />{t('Finished work')}{!!bitenler?.unread && <span className="ub-nb">{bitenler.unread}</span>}</button>
    {open && <div className="ub-drop ub-done" role="dialog" aria-label={t('Beyin’s finished work')}>
      <div className="ub-drop-h"><Icon name="check" size={14} /><b>{t('Finished work')}</b>{!!bitenler?.unread && <em>{t('{n} new', { n: bitenler.unread })}</em>}<BitenHead list={bitenler} filter={filter} setFilter={setFilter} title={false} /></div>
      <BitenList list={bitenler} filter={filter} setFilter={setFilter} asks={view.asks} answer={() => { setOpen(false); answer() }} />
    </div>}
  </div>
}

// ── The free canvas: Beyin's node and its sub-agents' nodes ──
/** Beyin on the free canvas: its face in a big circle; a click opens its chat on the right. */
export function BeyinNode({ view, left, top, dragging, dim }: { view: BeyinView; left?: number; top?: number; dragging?: boolean; dim?: boolean }) {
  const { beyin } = view
  const state = beyinOwnState(view), line = stateLine(view)
  return <article className={`ut-node ub-node ub-root${dragging ? ' dragging' : ''}${dim ? ' dim' : ''}`} data-team-id="b:beyin" data-ultra-chat-drop={beyin.id} data-state={state} data-agent={beyin.agent} style={left === undefined ? undefined : { left, top }}>
    <div className="ut-hub-wrap"><button type="button" className="ut-hub" aria-label={`${t('Beyin')}, ${line.own}`} aria-controls="ultra-beyin-chat" title={t('Open the chat with Beyin on the right')}>
      <span className="ut-halo" /><span className="ub-root-face"><Face state={faceState(line.tone)} size={66} /></span>
      {state === 'waiting' && <span className="ut-mark q">?</span>}
      {state === 'final' && <span className="ut-dot" />}
    </button><UltraDropStatus /></div>
    <div className="ut-text" title={line.text}><div className="ut-name">{t('Beyin')}</div><div className="ut-meta">{line.own}</div></div>
  </article>
}

/** One of Beyin's sub-agents on a branch: a quick-team role by its studio title, or long work by its task. */
export function HelperNode({ item, beyin, left, top, dragging, dim }: { item: SubAgent; beyin: ChatSession; left?: number; top?: number; dragging?: boolean; dim?: boolean }) {
  const { helper, state } = item, model = helperModel(helper, beyin)
  return <article className={`ut-node ut-job-node ub-node ub-bg${dragging ? ' dragging' : ''}${dim ? ' dim' : ''}`} data-team-id={`b:${helper.id}`} data-state={state} data-agent={helper.agent || beyin.agent} style={left === undefined ? undefined : { left, top }} title={[item.task || item.name, model, stateWord(state), helperWhen(helper)].filter(Boolean).join(' · ')}>
    <div className="ut-hub-wrap"><button type="button" className="ut-hub" aria-label={`${item.name}, ${stateWord(state)}`} aria-controls="ultra-beyin-helper" title={`${item.task || item.name} · ${t('open its conversation')}`}>
      <span className="ut-halo" /><UltraJobIcon name={helperIcon(helper)} size={32} />
      <span className="ut-agent-badge"><AgentLogo agent={helper.agent || beyin.agent} size={12} /></span>
      {state === 'done' && <span className="ut-mark ok"><Icon name="check" size={11} /></span>}
      {state === 'stopped' && <span className="ut-mark warn">!</span>}
    </button></div>
    <div className="ut-text"><div className="ut-name" title={item.name}>{item.name}</div></div>
  </article>
}

// ── The lines joined to Beyin on the free canvas ──
type Line = { id: string; d: string; kind: string; color: string; link?: string }
type SubLink = { chat: ChatSession; from: string }
const NO_SUBS: SubLink[] = []
const wireKind = (state: string) => state === 'working' ? 'on' : state === 'waiting' ? 'wait' : state === 'done' || state === 'final' ? 'done' : 'q'

/**
 * Drawn over the free canvas and measured from what is on screen, so they follow moving, zooming and dragging. Each
 * runs from the edge of Beyin's circle to the edge of the other's, short and gently bent: solid to a chat Beyin
 * opened, dashed to a sub-agent. A sub-chat (opened by another chat, ultraSubChats.ts) gets the same solid line, a little
 * thinner, from the chat that opened it, not from Beyin. A click on Beyin's line to a chat offers "Bağı kopar" (or, on a
 * cut line, drawn dotted, "Bağla"): a chat whose link is cut no longer tells Beyin when it finishes or asks (2026-12-06).
 */
export function BeyinWires({ stage, view, helpers, subs = NO_SUBS }: { stage: RefObject<HTMLDivElement | null>; view: BeyinView | null; helpers: SubAgent[]; subs?: SubLink[] }) {
  const [box, setBox] = useState({ left: 0, top: 0, width: 0, height: 0 })
  const [lines, setLines] = useState<Line[]>([])
  const team = view?.team, beyinId = view?.beyin.id || ''
  const svg = useRef<SVGSVGElement>(null)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const targets = useMemo((): { sel: string; id: string; kind: string; from: string; link?: string }[] => [
    ...helpers.map(item => ({ sel: `[data-team-id="b:${item.id}"]`, id: `b:${item.id}`, kind: `helper ${wireKind(item.state)}`, from: '[data-team-id="b:beyin"]' })),
    ...(team?.opened || []).map(chat => ({ sel: `[data-chat-id="${chat.id}"]`, id: chat.id, kind: `${wireKind(ultraState(chat))}${linkedToBeyin(chat, beyinId) ? '' : ' cut'}`, from: '[data-team-id="b:beyin"]', link: chat.id })),
    ...subs.map(({ chat, from }) => ({ sel: `[data-chat-id="${chat.id}"]`, id: `s:${chat.id}`, kind: `sub ${wireKind(ultraState(chat))}`, from: `[data-chat-id="${from}"]` })),
  ], [helpers, team, subs, beyinId])
  useEffect(() => {
    const area = stage.current, holder = area?.parentElement
    if (!area || !holder) return
    let frame = 0
    const measure = () => {
      frame = 0
      const s = area.getBoundingClientRect(), p = holder.getBoundingClientRect()
      setBox(old => old.left === s.left - p.left && old.top === s.top - p.top && old.width === s.width && old.height === s.height ? old : { left: s.left - p.left, top: s.top - p.top, width: s.width, height: s.height })
      const circle = (sel: string) => { const r = area.querySelector<HTMLElement>(`${sel} .ut-hub`)?.getBoundingClientRect(); return r && r.width ? { x: r.left + r.width / 2 - s.left, y: r.top + r.height / 2 - s.top, r: r.width / 2 } : null }
      const next: Line[] = []
      for (const target of targets) {
        const root = circle(target.from), end = root && circle(target.sel)
        if (!root || !end) continue
        const destination = area.querySelector<HTMLElement>(target.sel)
        const d = ultraWirePath(root, end)
        if (!d) continue
        const color = target.kind.includes('helper') && destination ? getComputedStyle(destination).getPropertyValue('--ut-model-ink').trim() : ''
        next.push({ id: target.id, kind: target.kind, color, d, ...(target.link ? { link: target.link } : {}) })
      }
      setLines(old => JSON.stringify(old) === JSON.stringify(next) ? old : next)
    }
    const soon = () => { if (!frame) frame = requestAnimationFrame(measure) }
    soon()
    const changes = new MutationObserver(soon)
    changes.observe(area, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class', 'data-state'] })
    const size = new ResizeObserver(soon)
    size.observe(area); size.observe(holder)
    window.addEventListener('resize', soon)
    // Hubs grow on hover and settle after a drop: a slow look keeps the ends on them.
    const slow = window.setInterval(soon, 1000)
    return () => { cancelAnimationFrame(frame); changes.disconnect(); size.disconnect(); window.removeEventListener('resize', soon); clearInterval(slow) }
  }, [stage, targets])
  // The link menu closes on a click elsewhere, Escape, or when its line goes.
  useEffect(() => {
    if (!menu) return
    const away = (event: PointerEvent) => { if (!(event.target as HTMLElement).closest?.('.ub-link-menu, .ub-wire-hit')) setMenu(null) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(null) }
    document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key) }
  }, [menu])
  const menuChat = menu ? team?.opened.find(chat => chat.id === menu.id) : undefined
  const linked = !!menuChat && linkedToBeyin(menuChat, beyinId)
  const pick = (event: React.MouseEvent, id: string) => {
    const r = svg.current?.getBoundingClientRect()
    if (!r) return
    event.stopPropagation()
    setMenu({ id, x: box.left + event.clientX - r.left, y: box.top + event.clientY - r.top })
  }
  const toggle = () => { if (!menuChat) return; setMenu(null); api(`/sessions/${menuChat.id}`, { beyinLink: !linked }, 'PATCH').catch(reportError) }
  return <>
    <svg ref={svg} className="ub-wires" style={{ left: box.left, top: box.top, width: box.width, height: box.height }} aria-hidden="true">
      {lines.map(line => <g key={line.id} data-wire={line.id}><path className={`ub-wire ${line.kind}`} style={line.color ? { '--wire-agent': line.color } as CSSProperties : undefined} d={line.d} />
        {line.link && <path className="ub-wire-hit" data-link={line.link} d={line.d} onClick={event => pick(event, line.link!)}><title>{line.kind.includes('cut') ? t('Link cut: Beyin is not told about this chat.') : t('Linked to Beyin: it tells Beyin when it finishes or asks.')}</title></path>}</g>)}
    </svg>
    {menu && menuChat && <div className="ub-link-menu" role="menu" aria-label={t('The link to Beyin')} style={{ left: menu.x, top: menu.y }}>
      <p>{linked ? t('Linked to Beyin: it tells Beyin when it finishes or asks.') : t('Link cut: Beyin is not told about this chat.')}</p>
      <button type="button" role="menuitem" autoFocus data-link-action={linked ? 'cut' : 'link'} onClick={toggle}>{linked ? t('Cut the link') : t('Link to Beyin')}</button>
    </div>}
  </>
}
