import type { ChatSession } from './types'
import { listedChat } from './nets'

/** Chats the user has not closed yet: an approved or dropped chat is finished, a chat kept only as a reference is not work. */
export function isUnfinished(chat: ChatSession) {
  if (!listedChat(chat) || chat.agent === 'shell' || !(chat.firstPrompt || chat.lastInputAt)) return false
  if (chat.mark === 'green' || chat.mark === 'dropped') return false
  return !(!chat.mark && chat.tags?.includes('reference'))
}

const lastTime = (chat: ChatSession) => chat.lastOutputAt || chat.lastInputAt || chat.createdAt
export const byLastWork = (a: ChatSession, b: ChatSession) => lastTime(b).localeCompare(lastTime(a))
/** What needs the user soonest: a question first, then what to fix and try, the deliberately postponed last. */
const MARK_RANK: Record<string, number> = { red: 0, cyan: 1, blocked: 2, yellow: 5 }
const rankOf = (chat: ChatSession) => chat.activity === 'waiting' ? -1 : chat.mark ? MARK_RANK[chat.mark] ?? 3 : 4
export const byUrgency = (a: ChatSession, b: ChatSession) => rankOf(a) - rankOf(b) || byLastWork(a, b)
/** The chat the user last wrote to. */
export const lastWritten = (list: ChatSession[]) => [...list].sort((a, b) => (b.lastInputAt || lastTime(b)).localeCompare(a.lastInputAt || lastTime(a)))[0]

const clean = (line: string) => line.replace(/\*\*|__|`/g, '').replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s+/g, ' ').trim()
/** One line about where a chat stands: its last finished work, else what it was asked. */
export const chatLine = (chat: ChatSession) => clean(chat.result?.summary?.[0] || chat.firstPrompt || '')

export const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
export const dayNumber = (date: Date) => Math.floor(new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12).getTime() / 86400000)

export type DayDigest = { summary: string[]; chats: number; done: number; added: number; finished: string[] }
const section = (text: string, title: string) => new RegExp(`^${title}[^\\n]*\\n([\\s\\S]*?)(?=^#{2,3} |(?![\\s\\S]))`, 'm').exec(text)?.[1] ?? ''
const lines = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean)
/** Reads the numbers and the summary out of a journal day (desktop/service/journal.mjs writes the headings). */
export function readJournalDay(text: string): DayDigest {
  const todo = lines(section(text, '### Yapılacaklar'))
  const finishedLines = todo.filter(line => line.startsWith('- Bitti'))
  return {
    summary: lines(section(text, '## Özet')).map(line => line.replace(/^[-*]\s*/, '')),
    chats: Number(/^### Sohbetler \((\d+)\)/m.exec(text)?.[1] ?? 0),
    done: finishedLines.length,
    added: todo.filter(line => line.startsWith('- Eklendi')).length,
    finished: finishedLines.flatMap(line => /[A-Z]+-\d+/.exec(line)?.[0] ?? []),
  }
}
