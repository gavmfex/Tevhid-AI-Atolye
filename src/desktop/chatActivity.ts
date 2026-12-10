import type { ChatSession, StopInfo } from './types'
import { t } from '../i18n'

export function chatActivityLabel(session: ChatSession) {
  const working = session.status === 'running' && session.activity === 'working'
  if (!working && session.status === 'running' && helpersAtWork(session)) return t('Sub-agents at work')
  // Who stopped the last turn says more than its unread result (2026-12-10).
  if (!working && session.stopInfo && session.status === 'running' && session.activity !== 'waiting') return stopLabel(session.stopInfo)
  if (session.unread) return working ? t('Working · unread result') : t('Finished · unread result')
  if (working) return session.doing ? t('Working · {doing}', { doing: session.doing }) : t('Working')
  if (session.status !== 'running') return session.status === 'starting' ? t('Starting') : t('Stopped')
  if (session.activity === 'waiting') return t('Needs attention · check terminal')
  if (session.backgroundTasks) return t('{n} running in the background', { n: session.backgroundTasks })
  return ['codex', 'claude'].includes(session.agent) ? t('Ready') : t('Terminal open')
}

/** The chat's status dot, in the colours the Work net uses (knowledge/atolye-uyum.md): working,
 * waiting for you, a new result, finished; a chat whose agent is not running is hollow. */
export type ChatPhase = 'working' | 'waiting' | 'unread' | 'done' | 'starting' | 'closed'
/** Sub-agents of the chat still at work: the chat counts as working while its agent waits for them. */
export const helpersAtWork = (session: ChatSession) => (session.helpers || []).filter(helper => helper.state === 'working').length
/** The agents those sub-agents run on, one each: the chat's own unless it started another agent. */
export const helperAgents = (session: ChatSession) => [...new Set((session.helpers || []).filter(helper => helper.state === 'working').map(helper => helper.agent || session.agent))]
export function chatPhase(session: ChatSession): ChatPhase {
  if (!session.open) return 'closed'
  if (session.status === 'starting') return 'starting'
  if (session.status !== 'running') return 'closed'
  if (session.activity === 'working') return 'working'
  if (session.activity === 'waiting') return 'waiting'
  if (helpersAtWork(session)) return 'working'
  if (session.unread) return 'unread'
  return 'done'
}
const lastUsed = (chat: ChatSession) => Date.parse(chat.lastInputAt || chat.createdAt) || 0
export const atWork = (chat: ChatSession) => ['working', 'waiting'].includes(chatPhase(chat))
/** The chats a file or screenshot can go to, the likeliest first: `first`, those at work, then the most recently used. */
export function chatsByUse(chats: ChatSession[], first?: string | null) {
  return [...chats].sort((a, b) => Number(b.id === first) - Number(a.id === first) || Number(atWork(b)) - Number(atWork(a)) || lastUsed(b) - lastUsed(a))
}

/** Who stopped a chat's last turn, in one short line (desktop/service/gui-chat.mjs interrupt, 2026-12-10). */
export function stopLabel(stop: StopInfo) {
  if (stop.reason === 'goal-limit') return t('Stopped · the goal reached its turn limit')
  if (stop.reason === 'goal-clear') return t('Stopped · you ended the goal')
  if (stop.kind === 'user') return t('Stopped by you')
  if (stop.kind === 'beyin') return t('Stopped by Beyin')
  if (stop.kind === 'chat') return stop.name ? t('Stopped by the {name} chat', { name: stop.name }) : t('Stopped by another chat')
  if (stop.kind === 'assistant') return t('Stopped by the assistant')
  return stop.reason === 'error' ? t('Stopped · an error ended the turn') : t('Stopped by the system')
}
