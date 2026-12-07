import { questionsOf, timeOf, type BeyinItem } from './beyinChat'
import { chatPhase, helpersAtWork } from './chatActivity'
import type { BeyinFaceState } from './BeyinFace'
import type { ChatSession } from './types'
import { t } from '../i18n'

// What the Beyin chat (desktop/service/conductor.mjs) is doing, told in one short line: the Beyin section at the top of
// Chats (ChatSidebar.tsx) shows it under Beyin's name. The Beyin box (VoiceDock.tsx) counts its team at work the same way.

export const canBeBeyin = (chat: Pick<ChatSession, 'agent' | 'view'>) => (chat.agent === 'claude' || chat.agent === 'codex') && chat.view === 'gui'

/** The Beyin chat: the one chat the user marked, unless it was archived. */
export const beyinOf = (sessions: ChatSession[]) => sessions.find(item => item.conductor && !item.archived) || null

/**
 * Work opened as Beyin belongs to the current Beyin, even if the original opener is gone.
 * Older records omit the beyin flag. A regular sub-chat still belongs to its own opener.
 */
export function belongsToBeyin(chat: ChatSession, beyinId: string) {
  const opener = chat.openedBy
  return chat.id !== beyinId && !!opener && (opener.id === beyinId || opener.beyin !== false)
}

/**
 * Whether a chat tells Beyin when it finishes or asks (desktop/service/beyin-notify.mjs linkedToBeyin): a chat Beyin
 * opened is linked unless the link was cut; any other chat only when it was linked on purpose.
 */
export const linkedToBeyin = (chat: ChatSession, beyinId: string) => chat.id !== beyinId && !chat.conductor && chat.agent !== 'shell' && chat.beyinLink !== false && (chat.beyinLink === true || (!!chat.openedBy?.id && chat.openedBy.beyin !== false))

/**
 * Beyin's team at work: its sub-agents (helpers, desktop/service/helpers.mjs) and the chats it opened (openedBy) while
 * they work. Each is counted once: a sub-agent runs inside the Beyin chat, an opened chat is a chat of its own. Other
 * background work of the Beyin chat (a long shell command) counts only when none of them works, since a background
 * sub-agent is in both numbers.
 */
export function beyinWorkers(beyin: ChatSession, sessions: ChatSession[]) {
  const running = beyin.status === 'running'
  const opened = sessions.filter(item => belongsToBeyin(item, beyin.id) && !item.archived && chatPhase(item) === 'working')
  const workers = (running ? helpersAtWork(beyin) : 0) + opened.length
  const background = running ? beyin.backgroundTasks || 0 : 0
  return { workers, background, opened, team: workers || background }
}

/** Beyin's own requests waiting for the user: each question of an AskUserQuestion, a plan or a permission is one. */
export const beyinQuestions = (items: BeyinItem[]) => items.reduce((sum, item) =>
  item.kind === 'bot' && item.ask?.status === 'pending' ? sum + (item.ask.toolName === 'AskUserQuestion' ? Math.max(1, questionsOf(item.ask).length) : 1) : sum, 0)

/** When Beyin last answered: its last words in the conversation, else when the chat last changed. */
export const lastAnswerAt = (beyin: ChatSession, items: BeyinItem[] | null) =>
  [...(items || [])].reverse().find(item => item.kind === 'bot' && item.at)?.at || beyin.lastOutputAt || beyin.updatedAt || ''

export type BeyinTone = 'ready' | 'working' | 'waiting' | 'closed'
export interface BeyinLine { tone: BeyinTone; text: string; /** Beyin's own questions waiting (shown on the right). */ questions: number; /** Its team, or background work, at work. */ team: number
  /** Beyin's face (BeyinFace.tsx): working only while Beyin itself answers, not while only its team works. */
  face: BeyinFaceState }

/**
 * The line under Beyin's name: its own questions first, then its team at work, then when it last answered. `items` is
 * the Beyin conversation (beyinChat.ts beyinFlow), null while it loads.
 */
export function beyinLine(beyin: ChatSession, sessions: ChatSession[], items: BeyinItem[] | null): BeyinLine {
  const phase = chatPhase(beyin)
  const { workers, background, team } = beyinWorkers(beyin, sessions)
  const questions = items ? beyinQuestions(items) : 0
  // chatPhase counts the chat's sub-agents as its work too; the face shows Beyin's own turn only (as the Beyin box).
  const face: BeyinFaceState = questions || phase === 'waiting' ? 'waiting' : phase === 'working' && beyin.activity === 'working' ? 'working' : 'idle'
  if (questions || phase === 'waiting') return { tone: 'waiting', text: questions ? t('Beyin waits for you · {n} questions', { n: questions }) : t('Beyin waits for you'), questions, team, face }
  if (workers) return { tone: 'working', text: t('{n} jobs at work', { n: workers }), questions, team, face }
  if (phase === 'working') return { tone: 'working', text: t('Working'), questions, team, face }
  if (phase === 'starting') return { tone: 'working', text: t('Starting'), questions, team, face }
  if (background) return { tone: 'working', text: t('{n} running in the background', { n: background }), questions, team, face }
  const at = timeOf(lastAnswerAt(beyin, items))
  const ready = phase === 'closed' ? t('Not running') : t('Ready')
  return { tone: phase === 'closed' ? 'closed' : 'ready', text: at ? t('{state} · last answer {time}', { state: ready, time: at }) : ready, questions, team, face }
}
