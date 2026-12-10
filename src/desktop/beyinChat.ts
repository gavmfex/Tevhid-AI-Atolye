import { useEffect, useState } from 'react'
import { api, onServiceEvent, reportError } from './client'
import type { ChatSession, ServiceEvent } from './types'
import { t } from '../i18n'
import { beyinShown, noticeTurnRunning } from './beyinNotice'

// The Beyin box (VoiceDock.tsx) shows the chat the user marked as Beyin (desktop/service/conductor.mjs) as a short
// conversation: the user's messages, the last thing Beyin said in each part of a turn, and the question that ends
// a part, with its choices. Tool calls, thinking and in-between words stay in the full chat.

export type BeyinQuestion = { question?: string; header?: string; id?: string; multiSelect?: boolean; options?: { label: string; description?: string }[] }
export type BeyinPermission = { requestId: string; toolName: string; input: Record<string, unknown>; description?: string; status: string; answers?: Record<string, string[]>; feedback?: string }
type Block = { type: string; text?: string }
/** A visual chat's message (desktop/service/gui-chat.mjs), kept to what the box draws. */
export type BeyinMessage = { id: string; role: string; at?: string; text?: string; blocks?: Block[]; permission?: BeyinPermission; seconds?: number; notice?: boolean; startsTurn?: boolean }
type QueueItem = { id: string; text: string; at?: string; state?: string; notice?: boolean }

export type BeyinItem =
  | { kind: 'user'; key: string; text: string; at: string; queued?: boolean }
  /** `self`: a turn nobody sent, which Claude Code started when background work reported back (Beyin spoke up).
   *  `first`: the turn's first bubble. `ask`: the request that ends this part; `answeredAt`: when it was answered. */
  | { kind: 'bot'; key: string; text: string; at: string; self: boolean; first: boolean; ask: BeyinPermission | null; answeredAt: string; live: boolean }
  | { kind: 'note'; key: string; text: string; at: string }

const lastText = (message: BeyinMessage) => [...(message.blocks || [])].reverse().find(block => block.type === 'text' && block.text?.trim())?.text?.trim() || ''

/** Only what the box draws: the words of an answer, and a question or plan as it was asked. */
function compact(message: BeyinMessage): BeyinMessage {
  const { id, role, at, text, seconds, permission, notice, startsTurn } = message
  if (role === 'assistant') return { id, role, at, seconds, startsTurn, blocks: (message.blocks || []).filter(block => block.type === 'text' && block.text?.trim()).map(block => ({ type: 'text', text: block.text })) }
  if (role === 'permission' && permission) {
    const keep = permission.toolName === 'AskUserQuestion' || permission.toolName === 'ExitPlanMode'
    return { id, role, at, permission: { ...permission, input: keep ? permission.input : {} } }
  }
  return { id, role, at, text, ...(notice ? { notice } : {}) }
}

/**
 * The conversation as the box shows it. A turn starts with the user's message, or by itself after the previous turn
 * ended (an answer with its working time, `seconds`): then Beyin spoke up on its own. Each part of a turn, up to a
 * question or to the turn's end, shows the last thing Beyin said in it; the question comes in the same bubble.
 */
export function beyinFlow(all: BeyinMessage[], working: boolean, queue: QueueItem[] = []): BeyinItem[] {
  // A Workshop notice and its turn stay in the background; only Beyin's last words of it show (beyinNotice.ts).
  const messages = beyinShown(all, { working, tools: true })
  const items: BeyinItem[] = []
  // `said`: every word of this part; a question shows with all of them, as Beyin wrote its summary before asking (2026-12-08).
  const part = { text: '', said: [] as string[], at: '', key: '', self: false, first: true }
  let inTurn = false, ended = false
  // An answered request: the message after it comes right after the answer, so it tells when that was.
  let answered: Extract<BeyinItem, { kind: 'bot' }> | undefined
  const flush = (ask: BeyinPermission | null = null, askAt = '', askId = '') => {
    if (!part.text && !ask) return undefined
    const item: Extract<BeyinItem, { kind: 'bot' }> = { kind: 'bot', key: ask ? askId || ask.requestId : part.key, text: ask ? part.said.join('\n\n') : part.text, at: askAt || part.at, self: part.self, first: part.first, ask, answeredAt: '', live: false }
    items.push(item)
    Object.assign(part, { text: '', said: [], key: '', first: false })
    return item
  }
  const startTurn = (self: boolean) => { Object.assign(part, { self, first: true }); inTurn = true; ended = false }
  for (const message of messages) {
    if (answered && message.at) answered.answeredAt = message.at
    answered = undefined
    if (message.role === 'user') {
      flush()
      items.push({ kind: 'user', key: message.id, text: message.text || '', at: message.at || '' })
      startTurn(false)
    } else if (message.role === 'assistant') {
      if (!inTurn || ended) { flush(); startTurn(ended) }
      const said = lastText(message)
      if (said) Object.assign(part, { text: said, at: message.at || part.at, key: message.id })
      for (const block of message.blocks || []) if (block.type === 'text' && block.text?.trim()) part.said.push(block.text.trim())
      if (typeof message.seconds === 'number') { flush(); ended = true }
    } else if (message.role === 'permission' && message.permission) {
      if (!inTurn || ended) startTurn(ended)
      const item = flush(message.permission, message.at || '', message.id)
      if (item && message.permission.status !== 'pending') answered = item
    } else if (message.role === 'error' && message.text) {
      flush()
      items.push({ kind: 'note', key: message.id, text: message.text, at: message.at || '' })
    }
  }
  flush()
  const last = items[items.length - 1]
  if (working && !noticeTurnRunning(all, working) && last?.kind === 'bot' && !last.ask) last.live = true
  // Notices waiting in the queue stay in the background too.
  for (const item of queue) if (item.state !== 'steering' && !item.notice) items.push({ kind: 'user', key: `queued-${item.id}`, text: item.text, at: item.at || '', queued: true })
  return items
}

/** The request waiting for the user, newest first: a question, a plan or a permission. */
export const pendingAsk = (items: BeyinItem[]) => [...items].reverse().find((item): item is Extract<BeyinItem, { kind: 'bot' }> => item.kind === 'bot' && item.ask?.status === 'pending') || null

/** Every request Beyin made (waiting or ended), newest first: Bitenler matches its finished work to them. */
export const beyinAsks = (items: BeyinItem[]) => items.filter((item): item is Extract<BeyinItem, { kind: 'bot' }> => item.kind === 'bot' && !!item.ask).reverse()

/**
 * Beyin's latest message on Ultra Takip's Beyin panel and strip: the last thing it said, with or without a "📊 Durum"
 * line (most replies have none; an older Durum shown instead looked stale to the user).
 */
export const latestSaid = (items: BeyinItem[]) =>
  [...items].reverse().find((item): item is Extract<BeyinItem, { kind: 'bot' }> => item.kind === 'bot' && !!item.text) || null

/** Ultra Takip's "Open in the box": the Beyin box (VoiceDock.tsx) opens on its conversation. */
export const BEYIN_BOX_EVENT = 'atolye:beyin-box'
export const openBeyinBox = () => window.dispatchEvent(new Event(BEYIN_BOX_EVENT))

/** Answering Beyin's request (a question's choice, a plan, a permission); false when it did not go. */
export const answerBeyin = (id: string, requestId: string, decision: string, extra?: { answers?: Record<string, string[]> }) =>
  api(`/gui/${id}/permission`, { requestId, decision, ...extra }).then(() => true, error => { reportError(error); return false })

/**
 * What the user writes to Beyin, from the Beyin box or Ultra Takip's Beyin panel. While Beyin waits on its one
 * question, the words answer it in the user's own words (a new message would wait behind the question); otherwise
 * they go to the chat, which is opened again first when it was closed.
 */
export async function sendToBeyin(beyin: ChatSession, text: string, ask: Extract<BeyinItem, { kind: 'bot' }> | null) {
  const asked = ask?.ask?.toolName === 'AskUserQuestion' ? questionsOf(ask.ask) : []
  if (ask?.ask && asked.length === 1) { await api(`/gui/${beyin.id}/permission`, { requestId: ask.ask.requestId, decision: 'answer', answers: { [questionKey(asked[0])]: [text] } }); return }
  if (!beyin.open) await api(`/sessions/${beyin.id}/resume`, {})
  await api(`/gui/${beyin.id}/send`, { text })
}

/** The questions of an AskUserQuestion request; their answers are keyed by id or by the question's words. */
export const questionsOf = (ask: BeyinPermission) => (Array.isArray(ask.input?.questions) ? ask.input.questions : []) as BeyinQuestion[]
export const questionKey = (question: BeyinQuestion) => String(question.id ?? question.question ?? '')
/** "Sonra" written by the user, and the same choice when Beyin offers it itself. */
export const LATER = 'Sonra'
export const isLater = (label: string) => /^(sonra|daha sonra|later)$/i.test(label.trim())
/** The label the agent marks as its recommendation ("… (Önerilen)"), shown without the mark. */
const RECOMMENDED = /\s*\((önerilen|recommended)\)\s*$/i
export const isRecommended = (label: string) => RECOMMENDED.test(label)
export const plainLabel = (label: string) => label.replace(RECOMMENDED, '')

const pad = (value: number) => String(value).padStart(2, '0')
export const dayOf = (iso: string) => { const date = new Date(iso); return Number.isNaN(date.getTime()) ? '' : `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` }
export const timeOf = (iso: string) => { const date = new Date(iso); return Number.isNaN(date.getTime()) ? '' : `${pad(date.getHours())}:${pad(date.getMinutes())}` }
export function dayLabel(day: string) {
  if (day === dayOf(new Date().toISOString())) return t('Today')
  if (day === dayOf(new Date(Date.now() - 86400000).toISOString())) return t('Yesterday')
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date).toLocaleDateString(document.documentElement.lang === 'en' ? 'en-GB' : 'tr-TR', { day: 'numeric', month: 'long', weekday: 'long' })
}

/**
 * Where the box starts showing: the last two days with messages (at least the last four items), the rest behind
 * "Older conversations". Each step back adds one more day.
 */
export function visibleStart(items: BeyinItem[], extraDays: number) {
  const days: string[] = []
  for (let index = items.length - 1; index >= 0; index--) {
    const day = dayOf(items[index].at)
    if (day && days[days.length - 1] !== day) days.push(day)
    if (days.length > 2 + extraDays) return Math.min(index + 1, Math.max(0, items.length - 4))
  }
  return 0
}

/**
 * The Beyin chat's messages, loaded once and then kept up by the service's events (as the full chat does), so the
 * box knows Beyin's words and questions even while it is closed.
 */
export function useBeyinChat(chat: ChatSession | null) {
  const id = chat?.agent === 'claude' && chat.view === 'gui' ? chat.id : null
  const [messages, setMessages] = useState<BeyinMessage[] | null>(null)
  const [working, setWorking] = useState(false)
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [loaded, setLoaded] = useState<string | null>(null)
  if (loaded !== id) { setLoaded(id); setMessages(null); setWorking(false); setQueue([]) }
  useEffect(() => {
    if (!id) return
    let live = true
    const load = () => api<{ messages: BeyinMessage[]; working?: boolean; queue?: QueueItem[] }>(`/gui/${id}`).then(value => {
      if (!live) return
      setMessages(value.messages.map(compact)); setWorking(!!value.working); setQueue(value.queue || [])
    }).catch(() => { /* bağlantı dönünce yeniden yüklenir */ })
    void load()
    const stop = onServiceEvent(event => {
      const value = event as ServiceEvent & { message?: BeyinMessage; working?: boolean; queue?: QueueItem[]; from?: string }
      if (value.type === 'connected') { void load(); return }
      if (value.id !== id) return
      if (value.type === 'gui-message' && value.message) {
        const message = compact(value.message)
        setMessages(current => {
          if (!current) return current
          const index = current.findIndex(item => item.id === message.id)
          return index < 0 ? [...current, message] : current.map((item, position) => position === index ? message : item)
        })
      }
      if (value.type === 'gui-state') { setWorking(!!value.working); if (Array.isArray(value.queue)) setQueue(value.queue) }
      if (value.type === 'gui-rewound') setMessages(current => { const at = current ? current.findIndex(item => item.id === value.from) : -1; return current && at >= 0 ? current.slice(0, at) : current })
    })
    return () => { live = false; stop() }
  }, [id])
  return { messages, working, queue }
}
