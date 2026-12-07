import { useSyncExternalStore } from 'react'
import { api, desktopState, reportError, surface } from './client'
import { WORKNET_ID } from './workNetRoute'

// Chat panel of the Work net, beside the project's net. Open state and width are remembered per
// computer. The user can move the chats to the separate Chats window instead (settings.chatsDocked).
const openKey = 'atolye.dock.open', widthKey = 'atolye.dock.width'
const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* yalnızca bu oturum */ } }
let open = read(openKey) !== '0'
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const dockOpen = () => open
export const setDockOpen = (next: boolean) => { if (next === open) return; open = next; write(openKey, next ? '1' : '0'); listeners.forEach(listener => listener()) }
export const useDockOpen = () => useSyncExternalStore(subscribe, dockOpen)
window.addEventListener('atolye-dock-open', () => { setDockOpen(true); if (!window.location.hash.startsWith(`#/${WORKNET_ID}`)) window.location.hash = `#/${WORKNET_ID}` })

/** Saved width, or about 42% of the window; 0 resets to the default. */
export function dockWidth() {
  const stored = Number(read(widthKey))
  return Number.isFinite(stored) && stored >= 360 ? stored : Math.round(Math.max(440, Math.min(720, window.innerWidth * 0.42)))
}
export const rememberWidth = (width: number) => write(widthKey, width ? String(Math.round(width)) : '')

/** Asks the chat panel for its new-chat form (in a folder). The panel may still be loading, so
 * the request waits until it takes it. */
export type NewChatRequest = { cwd?: string; attach?: string[]; folder?: string; text?: string; agent?: string }
let pendingNewChat: NewChatRequest | null = null
/** `attach`: files (e.g. a screenshot) that wait in the new chat's message box; `start`: its text and agent, ready to send. */
export function requestNewChat(cwd?: string, attach?: string[], start?: { text?: string; agent?: string; folder?: string }) {
  if (!chatsDocked()) { api('/chats/show', { newChat: { cwd, attach, ...start } }).catch(reportError); return }
  pendingNewChat = { cwd, attach, ...start }
  if (surface === 'workspace') { setDockOpen(true); if (!window.location.hash.startsWith(`#/${WORKNET_ID}`)) window.location.hash = `#/${WORKNET_ID}` }
  window.dispatchEvent(new Event('atolye-new-chat'))
}
export function takeNewChat() { const request = pendingNewChat; pendingNewChat = null; return request }
window.addEventListener('atolye-new-chat-request', event => { const detail = (event as CustomEvent<NewChatRequest>).detail; requestNewChat(detail?.cwd, detail?.attach, { text: detail?.text, agent: detail?.agent, folder: detail?.folder }) })

/** Chats sit in the panel beside the Work net unless the user moved them to the separate window (true inside that window: its requests stay there; a chat's own window asks the service). */
export const chatsDocked = () => surface === 'chats' || (surface === 'workspace' && desktopState().settings.chatsDocked !== false)
/** Shows chats where they live: the Work net with its chat panel open, or the separate Chats window.
 * With `newChat` the panel (or that window) opens its new-chat form (in a folder). */
export function showChats(newChat?: { cwd?: string }) {
  if (!chatsDocked()) { api('/chats/show', newChat ? { newChat } : {}).catch(reportError); return }
  setDockOpen(true)
  if (!window.location.hash.startsWith(`#/${WORKNET_ID}`)) window.location.hash = `#/${WORKNET_ID}`
  if (newChat) requestNewChat(newChat.cwd)
}

/** The Work net's new-chat start screen, shown in the chat panel in place of the chat. The panel
 * gives the place (`slot`); the Work net draws its form there and is told when the panel closes it. */
let startShown = false, startSlot: HTMLElement | null = null
const startListeners = new Set<() => void>()
const subscribeStart = (listener: () => void) => { startListeners.add(listener); return () => { startListeners.delete(listener) } }
const notifyStart = () => startListeners.forEach(listener => listener())
export const setChatStart = (next: boolean) => { if (next === startShown) return; startShown = next; notifyStart() }
export const setChatStartSlot = (element: HTMLElement | null) => { if (element === startSlot) return; startSlot = element; notifyStart() }
export const useChatStart = () => useSyncExternalStore(subscribeStart, () => startShown)
export const useChatStartSlot = () => useSyncExternalStore(subscribeStart, () => startSlot)
