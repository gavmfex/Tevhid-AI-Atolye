import { belongsToBeyin, beyinOf } from './beyinStatus'
import { shownWhileAtWork } from './beyinTeam'
import { leftUltra, ultraState } from './ultra'
import { subChatsTo } from './ultraSubChats'
import type { ChatSession, Settings, UltraSettings } from './types'

// The chats Ultra Takip's map shows as chat nodes, worked out in one place so the screen's filter counts and the
// side menu's "Senden beklenen" badge count the same chats (2026-11-25, U3).

type Shown = Pick<UltraSettings, 'chats' | 'left' | 'places'>

/**
 * Followed chats that still exist and are not archived; with a Beyin chat, Beyin itself leaves the list (its node
 * is its own) and the chats it opened come in while they work or just finished. Each shown chat's own sub-chats
 * come with it, and a sub-chat whose opener left the map stays where it stood while it works.
 */
export function ultraShownChats(sessions: ChatSession[], ultra: Shown, now = Date.now()) {
  const beyin = beyinOf(sessions)
  const followed = ultra.chats.flatMap(id => sessions.find(chat => chat.id === id) || []).filter(chat => !chat.archived)
  const free = (chat: ChatSession) => !ultra.chats.includes(chat.id) && !leftUltra(ultra, chat.id)
  const shown = !beyin ? followed
    : [...followed.filter(chat => chat.id !== beyin.id), ...sessions.filter(chat => belongsToBeyin(chat, beyin.id) && !chat.archived && free(chat) && shownWhileAtWork(chat, now))]
  const atWork = (chat: ChatSession) => chat.id !== beyin?.id && free(chat) && shownWhileAtWork(chat, now)
  const subs = subChatsTo(shown, sessions, atWork), ids = new Set([...shown, ...subs].map(chat => chat.id))
  const orphans = sessions.filter(chat => chat.openedBy?.beyin === false && !ids.has(chat.id) && !chat.archived && !!ultra.places[`b:${chat.id}`] && atWork(chat))
  return [...shown, ...subs, ...orphans, ...subChatsTo([...shown, ...subs, ...orphans], sessions, atWork)]
}

const wants = (chat: ChatSession) => ['final', 'waiting'].includes(ultraState(chat))
/** Whether the followed Beyin chat waits for the user: its node on the map counts with the chats. */
export function beyinWants(sessions: ChatSession[], ultra: Pick<UltraSettings, 'chats'>) {
  const beyin = beyinOf(sessions)
  return !!beyin && ultra.chats.includes(beyin.id) && wants(beyin)
}

/** How many chats on Ultra Takip want the user (a new result or a question): the map's "Senden beklenen". */
export function ultraAttention(sessions: ChatSession[], settings: Settings) {
  const ultra = { chats: [], left: [], places: {}, ...settings.ultra }
  return ultraShownChats(sessions, ultra).filter(wants).length + (beyinWants(sessions, ultra) ? 1 : 0)
}
