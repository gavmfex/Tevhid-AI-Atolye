// Ekran görüntüsünün gideceği yer: kullanıcının en son yazı kutusunu kullandığı sohbet ya da yeni bir sohbet.
import { api, reportError, sendEvent } from './client'
import type { AgentId, ChatSession } from './types'

const LAST_KEY = 'atolye.snap.lastChat'

/** The chat whose message box the user last clicked or typed in (on this computer). */
export const lastChat = () => { try { return localStorage.getItem(LAST_KEY) } catch { return null } }
/** Remembers the chat for screenshots; the service uses it for Ctrl+Alt+S from outside the Workshop. */
export function rememberChat(id: string) {
  try { localStorage.setItem(LAST_KEY, id) } catch { /* yalnızca bu oturum */ }
  sendEvent({ type: 'chat-focus', id })
}
/** Shows a chat on the Chats screen (or its own window). Only for an explicit "Go to chat": handing a chat a
 * screenshot or file never moves the user off the screen they are on (user, 2026-11-25). */
export const showChat = (id: string) => { api(`/sessions/${id}/focus`, {}).catch(reportError) }

export type ShotOptions = { text?: string; submit?: boolean }
/** Puts files and the request in a chat's message box, or sends them at once (`submit`), in the background:
 * the user stays where they are and gets a short note with a "Go to chat" link. */
export async function addToChat(id: string, paths: string[], { text = '', submit = false }: ShotOptions = {}) {
  await api(`/sessions/${id}/snap`, { paths, text, submit })
  rememberChat(id)
}
/** Opens a chat with the default view and permissions in `cwd` (a visual chat on `model` and `guiEffort`),
 * then hands it the files as `addToChat` does. */
export async function addToNewChat(agent: AgentId, cwd: string, paths: string[], options: ShotOptions = {}, start: { permissionMode?: string; model?: string; guiEffort?: string; bypass?: boolean } = {}) {
  const session = await api<ChatSession>('/sessions', { agent, cwd, ...start, focus: false })
  await addToChat(session.id, paths, options)
  return session
}
