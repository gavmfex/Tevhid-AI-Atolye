import { t } from '../i18n'
import { modelLabel } from './modelLabel'
import type { AgentRole, ChatSession, Helper } from './types'
import { helpersAtWork } from './chatActivity'

export { modelLabel } from './modelLabel'

// How a chat looks on the Work net screen, shared by the tree (WorkNet.tsx) and the
// desk (WorkDesk.tsx): its phase and the word for it, its role's icon and colour, its model's short name,
// times as "5 min", and the chats of a net as a tree.

export type Phase = 'working' | 'waiting' | 'starting' | 'unread' | 'done' | 'approved' | 'closed'
export const PHASE_LABEL: Record<Phase, string> = { working: 'Working', waiting: 'Waits for you', starting: 'Starting up', unread: 'New result', done: 'Finished', approved: 'Approved', closed: 'Tab closed' }
const ROLE_STYLE: Record<string, { icon: string; color: string }> = {
  modelleme: { icon: '🧊', color: '#a78bfa' }, rig: { icon: '🏃', color: '#e879f9' }, kod: { icon: '🎮', color: '#38bdf8' },
  tasarim: { icon: '🎨', color: '#f472b6' }, hata: { icon: '🐞', color: '#fb923c' },
}
const AGENT_STYLE: Record<string, { icon: string; color: string }> = { claude: { icon: '✳', color: '#e08a6a' }, codex: { icon: '⬡', color: '#cfd3dc' } }
const HUES = ['#4ade80', '#facc15', '#2dd4bf', '#f472b6', '#60a5fa', '#fb923c', '#c084fc']

/** What a chat is doing, as its card shows it. A green mark is the user's approval. */
export function phaseOf(chat: ChatSession): Phase {
  if (chat.mark === 'green') return 'approved'
  if (!chat.open) return 'closed'
  if (chat.status === 'running' && chat.activity === 'working') return 'working'
  if (chat.activity === 'waiting') return 'waiting'
  if (chat.status === 'running' && helpersAtWork(chat)) return 'working'
  if (chat.unread) return 'unread'
  if (!chat.hasConversation && !chat.firstPrompt) return 'starting'
  return 'done'
}
export const busy = (phase: Phase) => phase === 'working' || phase === 'waiting' || phase === 'starting'
export const finished = (phase: Phase) => phase === 'approved' || phase === 'closed'
/** A role's (or a plain agent's) name, icon and colour. */
export function roleLook(chat: { role?: string; roleName?: string; agent: string }, roles: AgentRole[]) {
  const role = chat.role ? roles.find(item => item.id === chat.role) : undefined
  const name = role?.name || chat.roleName || (chat.agent === 'codex' ? 'Codex' : chat.agent === 'claude' ? 'Claude' : chat.agent)
  const style = (chat.role && ROLE_STYLE[chat.role]) || (chat.role ? { icon: '◆', color: HUES[[...chat.role].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % HUES.length] } : AGENT_STYLE[chat.agent] || { icon: '💬', color: '#8d7f86' })
  const tool = role?.mcp?.length ? role.mcp[0].replace(/-?mcp$/i, '').replace(/^./, ch => ch.toUpperCase()) : null
  return { name, tool, ...style }
}
/** The model a chat runs on: the one its agent reported, else the one picked for it. */
export const chatModel = (chat: ChatSession) => modelLabel(chat.runModel || chat.model)
/** A sub-agent's model: its own, else its chat's, but only when it runs on the chat's agent (a Claude chat's shell
 *  running Codex is not on the chat's Fable or Opus). */
export const helperModel = (helper: Helper, chat: ChatSession) => modelLabel(helper.ranModel || helper.model) || (helper.agent && helper.agent !== chat.agent ? '' : chatModel(chat))
export const agentName = (chat: ChatSession) => `${chat.agent === 'codex' ? 'Codex' : chat.agent === 'claude' ? 'Claude' : chat.agent}`
/** Markdown and code taken out: a short line for a card. */
export const plain = (value = '') => value.replace(/```[\s\S]*?```/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#*_`>|~]/g, '').replace(/\s+/g, ' ').trim()
export const lastWork = (chat: ChatSession) => [chat.lastInputAt, chat.lastOutputAt].filter(Boolean).sort().pop() || chat.createdAt
export function ago(iso: string | null | undefined) {
  if (!iso) return ''
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000)
  if (minutes < 1) return t('now')
  if (minutes < 60) return t('{n} min', { n: minutes })
  if (minutes < 60 * 24) return t('{n} h', { n: Math.round(minutes / 60) })
  return t('{n} d', { n: Math.round(minutes / 1440) })
}
/** "5 min ago", or "now" for the last minute. */
export const agoText = (iso: string | null | undefined) => { const value = ago(iso); return !value || value === t('now') ? value : t('{time} ago', { time: value }) }
export type Line = { kind: 'head' | 'item' | 'text' | 'done'; text: string }
const BULLET = /^(?:[-•*+]|(\d+[.)]))\s+/
/** An answer as lines to read: short headings, list items and sentences, markdown taken out. */
export function linesOf(value = ''): Line[] {
  const rows = value.replace(/```[\s\S]*?```/g, '\n').split('\n').map(row => row.trim()).filter(Boolean)
  // Previews saved before answerTail were the last 350 characters: their first row starts mid-word.
  if (value.length === 350 && rows.length > 1) rows.shift()
  return rows.flatMap((row, index): Line[] => {
    const bullet = BULLET.exec(row)
    const text = plain(bullet ? `${bullet[1] ? `${bullet[1]} ` : ''}${row.slice(bullet[0].length)}` : row)
    if (!text) return []
    if (bullet) return [{ kind: 'item', text }]
    const head = /^#{1,6}\s/.test(row) || (text.length <= 60 && (/:$/.test(text) || BULLET.test(rows[index + 1] || '')))
    return [{ kind: head ? 'head' : 'text', text: head ? text.replace(/:$/, '') : text }]
  })
}
/** Chats of a net as a tree; a missing or looping parent puts a chat under the goal. */
export function treeOf(chats: ChatSession[]) {
  const ids = new Set(chats.map(chat => chat.id))
  const kids = new Map<string | null, ChatSession[]>()
  for (const chat of [...chats].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const parent = chat.parentId && ids.has(chat.parentId) && chat.parentId !== chat.id ? chat.parentId : null
    kids.set(parent, [...(kids.get(parent) || []), chat])
  }
  return kids
}
export const subtree = (id: string, kids: Map<string | null, ChatSession[]>, seen = new Set<string>()): string[] => {
  if (seen.has(id)) return []
  seen.add(id)
  return [id, ...(kids.get(id) || []).flatMap(child => subtree(child.id, kids, seen))]
}

/** How long finished sub-agents keep the badge (green, or red when one failed). */
const RECENT = 5 * 60000

/** The badge: what the chat's sub-agents are doing, or null when none worked lately. */
export function teamOf(chat: ChatSession, now: number) {
  const list = chat.helpers || [], working = list.filter(helper => helper.state === 'working').length
  if (working) return { look: 'team' as const, count: working }
  const recent = list.filter(helper => helper.endedAt && now - Date.parse(helper.endedAt) < RECENT)
  if (!recent.length) return null
  return { look: recent.some(helper => helper.state === 'failed') ? 'failed' as const : 'done' as const, count: recent.length }
}
