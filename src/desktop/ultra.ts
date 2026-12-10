import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { chatPhase, stopLabel } from './chatActivity'
import { api, desktopState, onServiceEvent, reportError, saveWorkspaceSettings, sendEvent, useDesktop } from './client'
import { ultraFromHash } from './ultraRoute'
import { ago, helperModel, linesOf } from './workNetLook'
import type { ChatSession, Helper, Settings, UltraSettings } from './types'
import { t } from '../i18n'

export { helperModel } from './workNetLook'

// What Ultra Takip knows beyond the chats themselves: which chats it follows and how they are arranged (kept in
// the settings, desktop/service/ultra.mjs), and what each coordinator last said, for its speech bubble. The
// chats keep running in the Chats section; this screen only shows them differently.

export type UltraState = 'working' | 'waiting' | 'final' | 'done' | 'stopped'
/** A chat's state here: "final" is the last message of finished work, unread; sub-agents still at work count as working. */
export function ultraState(chat: ChatSession): UltraState {
  const phase = chatPhase(chat)
  if (phase === 'working' || phase === 'starting') return 'working'
  if (phase === 'waiting') return 'waiting'
  if (phase === 'unread') return 'final'
  return phase === 'done' ? 'done' : 'stopped'
}

/** When the chat last finished something: its last output or turn, whichever came later. */
export const finishedAt = (chat: ChatSession) => [chat.lastOutputAt, chat.updatedAt, chat.lastInputAt].filter(Boolean).sort().pop() || chat.createdAt
/** One short line on where a chat stands: working for how long, waiting, or how long ago it finished. */
export function chatStatusLine(chat: ChatSession) {
  const state = ultraState(chat)
  if (state === 'working') return chat.doing ? t('Working · {time} · {doing}', { time: ago(chat.lastInputAt || chat.createdAt), doing: chat.doing }) : t('Working · {time}', { time: ago(chat.lastInputAt || chat.createdAt) })
  if (state === 'waiting') return t('Waits for you')
  if (!chat.hasConversation && !chat.firstPrompt) return t('Not started yet')
  const time = ago(finishedAt(chat)), now = time === t('now')
  if (chat.stopInfo && state !== 'stopped') return `${stopLabel(chat.stopInfo)} · ${now ? t('just now') : t('{time} ago', { time })}`
  if (state === 'final') return now ? t('New result · just now') : t('New result · {time} ago', { time })
  if (state === 'stopped') return t('Closed · {time} ago', { time })
  return now ? t('Just finished') : t('Finished {time} ago', { time })
}

// ── Followed chats and their arrangement ──
const EMPTY: UltraSettings = { chats: [], left: [], view: 'free', places: {}, order: [], icons: {}, beyinChat: true, beyinWidth: 0, framed: false, chatSide: 'right' }
const stored = (settings: Settings): UltraSettings => ({ ...EMPTY, ...settings.ultra })
// What this window just chose, until the service confirms it: a dropped icon stays where it was dropped.
let own: UltraSettings | null = null
let saves = 0
const ownListeners = new Set<() => void>()
const subscribeOwn = (listener: () => void) => { ownListeners.add(listener); return () => { ownListeners.delete(listener) } }
const setOwn = (next: UltraSettings | null) => { own = next; ownListeners.forEach(listener => listener()) }
const current = () => own ?? stored(desktopState().settings)

export function useUltra() {
  const { settings } = useDesktop()
  const mine = useSyncExternalStore(subscribeOwn, () => own)
  return useMemo(() => mine ?? stored(settings), [mine, settings])
}
/** Following changes by id on the service's own list (ultra.mjs applyUltra): a list this window had not updated yet
 *  would drop a chat Beyin or the service followed meanwhile. */
export type UltraChange = Partial<UltraSettings> & { follow?: string[]; unfollow?: string[]; drop?: string[] }
/** `patch` shows here at once; `change` (the patch itself unless given) goes to the service. */
export function saveUltra(patch: Partial<UltraSettings>, change: UltraChange = patch) {
  setOwn({ ...current(), ...patch })
  const save = ++saves
  saveWorkspaceSettings({ ultra: change } as Partial<Settings>).catch(reportError).finally(() => { if (save === saves) setOwn(null) })
}
export const followsChat = (id: string) => current().chats.includes(id)
export const followChat = (id: string) => { if (!followsChat(id)) saveUltra({ chats: [...current().chats, id], left: (current().left || []).filter(item => item !== id) }, { follow: [id] }) }
/** The chat itself stays in the Chats section. A chat taken out does not come back on its own (ultra.mjs `left`). */
export const unfollowChat = (id: string) => { forgetSaid(id); saveUltra({ chats: current().chats.filter(item => item !== id), left: [...(current().left || []).filter(item => item !== id), id] }, { unfollow: [id] }) }
/** Followed chats deleted elsewhere leave the list; nothing else in it changes. */
export const dropChats = (ids: string[]) => { if (ids.length) saveUltra({ chats: current().chats.filter(item => !ids.includes(item)) }, { drop: ids }) }

/** The service keeps the places of at most this many of Beyin's team (ultra.mjs MAX_TEAM). */
export const TEAM_PLACES = 40
/**
 * The places to store: the team places of nodes no longer shown go first, so the service's limit drops those and
 * never a node on the map, whose place would be found missing and sent again in a loop (2026-11-25, U2).
 */
export function placesKeeping(places: UltraSettings['places'], shown: Set<string>, extra: UltraSettings['places'] = {}) {
  const entries = Object.entries(places).filter(([key]) => !(key in extra))
  const team = (key: string) => key.startsWith('b:')
  const order = [...entries.filter(([key]) => !team(key)), ...entries.filter(([key]) => team(key) && !shown.has(key)), ...entries.filter(([key]) => team(key) && shown.has(key)), ...Object.entries(extra)]
  return Object.fromEntries(order)
}
/** Whether the user took the chat out of Ultra Takip. */
export const leftUltra = (ultra: Pick<UltraSettings, 'left'>, id: string) => !!ultra.left?.includes(id)

// ── The work icon ──
export const JOB_ICONS = ['box', 'palette', 'terrain', 'bone', 'layout', 'sound', 'code', 'package', 'emoji', 'book', 'bug', 'research', 'gamepad', 'video', 'plan', 'sparkle']
const ROLE_ICONS: Record<string, string> = { modelleme: 'box', rig: 'bone', kod: 'code', tasarim: 'palette', hata: 'bug' }
const JOB_RULES: [string, RegExp][] = [
  ['emoji', /emoji/], ['box', /\b3d\b|üç boyut|model(?:leme|i\b|\b)|blender|mesh|glb|fbx/], ['bone', /animasyon|animation|\brig\b|iskelet|yürüyüş/],
  ['sound', /\bses|müzik|sound|audio|dublaj/], ['video', /video|montaj|davinci|kurgu/], ['terrain', /harita|arazi|sahne|yerleşim|seviye|level|terrain/],
  ['palette', /doku|texture|görsel|resim|çizim|tema|renk|ikon|image|logo|konsept/], ['bug', /hata|\bbug|düzelt|sorun|crash|\bfix/],
  ['package', /yayın|derleme|kurulum|\bbuild|release|\bapk\b|sürüm|deploy/], ['research', /araştır|incele|analiz|research|karşılaştır/],
  ['book', /hikâye|hikaye|metin|yazı|senaryo|çeviri|doküman|belge/], ['plan', /\bplan|yol haritası|görev/],
  ['layout', /ekran|arayüz|maket|menü|\bui\b|\bux\b|tasarım|panel|sayfa/], ['gamepad', /oyun|unity|mekanik|\bgame/], ['code', /\bkod|\bcode|script|fonksiyon|typescript|react|servis/],
]
// Both lower cases: Turkish makes "UI" into "uı", which an English word's rule would miss.
const guess = (text = '') => { const value = `${text.toLocaleLowerCase('tr')} ${text.toLowerCase()}`; return JOB_RULES.find(([, rule]) => rule.test(value))?.[0] }
/** What the chat is working on, as a symbol: the user's pick, else guessed from its role, name and first message. */
export const jobIcon = (chat: Pick<ChatSession, 'name' | 'role' | 'firstPrompt'>, chosen?: string) => chosen || (chat.role && ROLE_ICONS[chat.role]) || guess(chat.name) || guess(chat.firstPrompt?.slice(0, 400)) || 'sparkle'

// ── Sub-agents ──
/** The sub-agents of the chat's current work: those still at work and those started since the user's last message. */
export function subAgents(chat: ChatSession) {
  const since = Date.parse(chat.lastInputAt || '') || 0
  return (chat.helpers || []).filter(helper => helper.state === 'working' || Date.parse(helper.startedAt) >= since)
}
/** The word under a sub-agent's node: its model's first word, else its agent's name when that is not the chat's own. */
export const helperWord = (helper: Helper, chat: ChatSession) => helperModel(helper, chat).split(' ')[0] || (helper.agent && helper.agent !== chat.agent ? AGENT_WORD[helper.agent] || helper.agent : '')
const AGENT_WORD: Record<string, string> = { codex: 'Codex', claude: 'Claude', kimi: 'Kimi' }

// ── What the coordinators say ──
/** A message as one short line for a bubble: its first sentence or item, without headings and Markdown. */
export function bubbleLine(text = '', size = 120) {
  const lines = linesOf(text), line = (lines.find(item => item.kind !== 'head') || lines[0])?.text || ''
  return line.length > size ? `${line.slice(0, size - 1).trimEnd()}…` : line
}
type Block = { type: string; text?: string }
export type UltraPermission = { requestId: string; toolName: string; input: Record<string, unknown>; description?: string; status: string; canRemember?: boolean }
export type UltraMessage = { id: string; role: string; text?: string; blocks?: Block[]; permission?: UltraPermission }
/** An assistant message's words: its last text, what a turn ends on. */
export const messageText = (message: UltraMessage) => [...(message.blocks || [])].reverse().find(block => block.type === 'text' && block.text)?.text || message.text || ''
const askText = (permission: UltraPermission) => {
  const questions = permission.input?.questions
  const first = Array.isArray(questions) ? (questions[0] as { question?: string } | undefined)?.question : ''
  return first || permission.description || ''
}

/** One coordinator's bubble: the last thing it said, whether the bubble is up now, whether the user missed it, and its open question. */
export interface Said { last: string; ask: string; live: boolean; marked: boolean }
const NOTHING: Said = { last: '', ask: '', live: false, marked: false }
const BUBBLE_MS = 8000, SETTLE_MS = 1200
const said = new Map<string, Said>()
const saidListeners = new Set<() => void>()
const settling = new Map<string, number>(), fading = new Map<string, number>()
let openChat: string | null = null
const changed = () => saidListeners.forEach(listener => listener())
const patch = (id: string, values: Partial<Said>) => { said.set(id, { ...(said.get(id) || NOTHING), ...values }); saidListeners.forEach(listener => listener()) }
const subscribeSaid = (listener: () => void) => { saidListeners.add(listener); return () => { saidListeners.delete(listener) } }
export const useSaid = (id: string) => useSyncExternalStore(subscribeSaid, () => said.get(id) || NOTHING)
/** A chat deleted or taken out: its bubble, its mark and its timers go (2026-11-25, U5). */
function forgetSaid(id: string) {
  window.clearTimeout(settling.get(id)); window.clearTimeout(fading.get(id))
  settling.delete(id); fading.delete(id)
  if (said.delete(id)) changed()
}
export const clearMark = (id: string) => { if (said.get(id)?.marked) patch(id, { marked: false }) }
/** The chat whose small panel is open: what it says shows there, so nothing is missed. */
export const setPanelChat = (id: string | null) => { openChat = id; if (id) clearMark(id) }
/** The panel showed the result: the chat counts as read everywhere, as it does when opened in Chats. */
export const markSeen = (chat: ChatSession) => sendEvent({ type: 'seen', id: chat.id, completionVersion: chat.completionVersion, split: true, docked: true, ultra: true })

/** Whether the chat's node stands inside the visible part of the map (2026-11-25, U4: the tab alone is not enough). */
function nodeOnScreen(id: string) {
  const node = document.querySelector<HTMLElement>(`.ut-node[data-chat-id="${CSS.escape(id)}"]`), stage = node?.closest('.ut-stage')
  if (!node || !stage) return false
  const box = (node.querySelector('.ut-hub') || node).getBoundingClientRect(), view = stage.getBoundingClientRect()
  return box.width > 0 && box.right > view.left && box.left < view.right && box.bottom > view.top && box.top < view.bottom
}
const seenNow = (id: string) => document.visibilityState === 'visible' && !!ultraFromHash() && nodeOnScreen(id)

function say(id: string, text: string) {
  settling.delete(id)
  const line = bubbleLine(text)
  if (!line) return
  // Off this screen, or with the node outside the view, there is no bubble to see: the mark says a message waits.
  const watching = seenNow(id)
  window.clearTimeout(fading.get(id)); fading.delete(id)
  patch(id, { last: line, live: watching, marked: !watching && openChat !== id })
  if (watching) fading.set(id, window.setTimeout(() => { fading.delete(id); patch(id, { live: false, marked: openChat !== id && !(document.hasFocus() && seenNow(id)) }) }, BUBBLE_MS))
}
onServiceEvent(event => {
  if (event.type === 'removed' && event.id) { forgetSaid(event.id); return }
  if (event.type !== 'gui-message' || !event.id || !followsChat(event.id)) return
  const id = event.id, message = (event as unknown as { message?: UltraMessage }).message
  if (message?.permission) { patch(id, { ask: message.permission.status === 'pending' ? askText(message.permission) : '' }); return }
  if (message?.role !== 'assistant') return
  const text = messageText(message)
  if (!text) return
  // A message grows while it streams: its bubble comes when the words have settled.
  window.clearTimeout(settling.get(id))
  settling.set(id, window.setTimeout(() => say(id, text), SETTLE_MS))
})

/** A visual chat's last words and open request, from its record; a terminal chat has only its preview. */
export function useLastWords(chat: ChatSession) {
  const [words, setWords] = useState<string | null>(null)
  const [pending, setPending] = useState<UltraPermission | null>(null)
  const { id, view, completionVersion } = chat
  useEffect(() => {
    if (view !== 'gui') return
    let live = true
    api<{ messages: UltraMessage[] }>(`/gui/${id}`).then(value => {
      if (!live) return
      const said = [...value.messages].reverse().find(message => message.role === 'assistant' && messageText(message))
      setWords(said ? messageText(said) : null)
      setPending([...value.messages].reverse().find(message => message.permission?.status === 'pending')?.permission || null)
    }).catch(reportError)
    const off = onServiceEvent(event => {
      if (event.type !== 'gui-message' || event.id !== id) return
      const message = (event as unknown as { message?: UltraMessage }).message
      if (message?.permission) { const permission = message.permission; setPending(current => permission.status === 'pending' ? permission : current?.requestId === permission.requestId ? null : current) }
      else if (message?.role === 'assistant' && messageText(message)) setWords(messageText(message))
    })
    return () => { live = false; off() }
  }, [id, view, completionVersion])
  return { words: words ?? (chat.preview || ''), pending }
}
