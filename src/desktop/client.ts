import { useSyncExternalStore } from 'react'
import type { ChatSession, DesktopState, Preview, ServiceEvent, Settings } from './types'
import { t } from '../i18n'

const params = new URLSearchParams(window.location.search)
export const isDesktop = params.get('desktop') === '1'
/** The chat this window holds alone, when it was dragged out of the chat list. */
export const soloChat = params.get('surface') === 'chat' ? params.get('chat') : null
export const surface = soloChat ? 'chat' : params.get('surface') === 'chats' ? 'chats' : 'workspace'
/** The native window this page runs in. */
export const windowLabel = soloChat ? `chat-${soloChat}` : surface
export const clientId = crypto.randomUUID()
let token = params.get('token') || sessionStorage.getItem('atolye.token') || ''
if (isDesktop && token) {
  sessionStorage.setItem('atolye.token', token)
  params.delete('token')
  history.replaceState(null, '', `${location.pathname}?${params}${location.hash}`)
}
const listeners = new Set<() => void>()
const events = new Set<(event: ServiceEvent) => void>()
let state: DesktopState = {
  ready: false, connected: false, error: null, repo: '', contentBase: '', agents: [], sessions: [], selectedId: null, notices: [],
  settings: { defaultAgent: 'codex', defaultBypass: false }, coordinator: 'idle', voice: { configured: false, owner: null }, operations: [], preview: null, voiceHistory: [],
}
let socket: WebSocket | null = null
let started = false
let reconnectTimer = 0
const update = (values: Partial<DesktopState>) => { state = { ...state, ...values }; listeners.forEach(listener => listener()) }
// A chat's changes come in bursts (a turn starts and ends, sub-agents come and go, its title is written):
// they reach the screens together, at most every 100 ms, so a busy net is drawn once rather than per change.
// A new chat is there at once: whoever created it may look for it next.
const pendingSessions = new Map<string, ChatSession>()
let sessionTimer = 0
function flushSessions() {
  window.clearTimeout(sessionTimer); sessionTimer = 0
  if (!pendingSessions.size) return
  const sessions = state.sessions.map(item => pendingSessions.get(item.id) ?? item)
  pendingSessions.clear()
  update({ sessions })
}
export const desktopState = () => state
export const useDesktop = () => useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener) }, desktopState)
export const onServiceEvent = (listener: (event: ServiceEvent) => void) => { events.add(listener); return () => { events.delete(listener) } }
export const setPreview = (preview: Preview | null) => update({ preview })
export const dismissError = () => update({ error: null })
export const reportError = (error: unknown) => update({ error: error instanceof Error ? error.message : String(error) })
export const contentUrl = (relative: string) => isDesktop ? `${state.contentBase}${relative}` : relative

/** Akış (stream) istekleri için yetki başlığı. */
export const authHeaders = () => ({ Authorization: `Bearer ${token}` })
export async function api<T>(path: string, data?: unknown, method?: string): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: method || (data === undefined ? 'GET' : 'POST'),
    headers: { Authorization: `Bearer ${token}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || t('Request failed ({status})', { status: response.status }))
  return value as T
}
/** Apply the confirmed response immediately; websocket updates keep other windows in sync. */
export async function saveWorkspaceSettings(patch: Partial<Settings>): Promise<Settings> {
  const settings = await api<Settings>('/settings', patch)
  for (const key of ['appearance', 'colorScheme', 'accentColor', 'chatStyle', 'chatResultTheme', 'chatResultDensity'] as const) {
    const expected = key === 'accentColor' ? patch[key]?.toLowerCase() : patch[key]
    if (expected !== undefined && settings[key] !== expected) {
      throw new Error(t('The chat theme was not saved. The running Workshop may need an update.'))
    }
  }
  for (const key of ['claudeChatTheme', 'codexChatTheme', 'kimiChatTheme'] as const) {
    if (typeof patch[key] === 'boolean' && settings[key] !== patch[key]) {
      throw new Error(t('The chat theme was not saved. The running Workshop may need an update.'))
    }
  }
  update({ settings })
  return settings
}

/** Native file dialog, opening in `start` when given. */
export function pickFiles(start?: string): Promise<string[]> {
  const requestId = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    const cleanup = () => { window.removeEventListener('atolye-picked-files', picked); window.removeEventListener('pagehide', closed) }
    const picked = (event: Event) => {
      const detail = (event as CustomEvent<{ requestId: string; paths: string[] }>).detail
      if (detail?.requestId !== requestId) return
      cleanup(); resolve(detail.paths)
    }
    const closed = () => { cleanup(); reject(new Error(t('The file picker window was closed.'))) }
    window.addEventListener('atolye-picked-files', picked)
    window.addEventListener('pagehide', closed)
    api('/files/pick', { requestId, window: windowLabel, start }).catch(error => { cleanup(); reject(error) })
  })
}
/** Native folder dialog; resolves null when the user cancels. */
export function pickFolder(start?: string): Promise<string | null> {
  const requestId = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    const cleanup = () => { window.removeEventListener('atolye-picked-folder', picked); window.removeEventListener('pagehide', closed) }
    const picked = (event: Event) => {
      const detail = (event as CustomEvent<{ requestId: string; path: string | null }>).detail
      if (detail?.requestId !== requestId) return
      cleanup(); resolve(detail.path)
    }
    const closed = () => { cleanup(); reject(new Error(t('The folder picker window was closed.'))) }
    window.addEventListener('atolye-picked-folder', picked)
    window.addEventListener('pagehide', closed)
    api('/files/pick-folder', { requestId, start, window: windowLabel }).catch(error => { cleanup(); reject(error) })
  })
}
export async function uploadImage(file: File): Promise<{ path: string; name: string }> {
  const response = await fetch('/api/attachments', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name || 'Screenshot.png') }, body: file })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || t('Image could not be saved'))
  return value
}
export async function uploadAttachment(file: File): Promise<{ path: string; name: string }> {
  const response = await fetch(`/api/attachments/file?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: file })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || t('File could not be copied'))
  return value
}
export async function uploadFile(file: File, folder: string): Promise<{ path: string; name: string; renamed: boolean }> {
  const response = await fetch(`/api/files/import?folder=${encodeURIComponent(folder)}&name=${encodeURIComponent(file.name)}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: file,
  })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || t('File could not be copied'))
  return value
}
export function sendEvent(value: unknown) {
  if (socket?.readyState !== WebSocket.OPEN) return false
  socket.send(JSON.stringify(value)); return true
}
// The chat the selection fell back to after the picked one closed: nobody's choice.
let fallbackSelection: string | null = null
export const selectionIsFallback = (id: string) => id === fallbackSelection
export function selectChat(id: string) {
  // A chat in its own window opens there; a chat's own window leaves every other chat to the Workshop.
  if (surface === 'chat' || state.settings.chatWindows?.includes(id)) { if (id !== soloChat) api(`/sessions/${id}/focus`, {}).catch(reportError); return }
  fallbackSelection = null
  update({ selectedId: id }); sendEvent({ type: 'selected', id })
  localStorage.setItem('atolye.selectedChat', id)
}
// A message waiting for a chat's message box (a handoff opens a chat with its first message ready).
const drafts = new Map<string, string>()
// Kept a moment after it is read: React may run a state initializer twice while checking the app.
export const takeDraft = (id: string) => { const text = drafts.get(id) || ''; if (text) window.setTimeout(() => { if (drafts.get(id) === text) drafts.delete(id) }, 1500); return text }
export function queueDraft(id: string, text: string) {
  // From a chat's own window another chat opens in the Workshop: the service hands the text to its message box there.
  if (surface === 'chat' && id !== soloChat) { window.setTimeout(() => { api(`/sessions/${id}/input`, { text, submit: false }).catch(reportError) }, 900); return }
  drafts.set(id, text)
  window.dispatchEvent(new CustomEvent('atolye-draft', { detail: { id } }))
}
// What the user typed in a chat's message box and has not sent yet: it stays there when the chat closes, another
// screen opens or the app restarts, until it is sent or emptied. Kept on this computer, the newest 200 chats.
const UNSENT_KEY = 'atolye.chat.unsent'
const readUnsent = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(UNSENT_KEY) || '{}') as Record<string, string> } catch { return {} } }
export const unsentText = (id: string) => readUnsent()[id] || ''
export function keepUnsent(id: string, text: string) {
  const all = readUnsent()
  if ((all[id] || '') === text) return
  delete all[id]
  if (text.trim()) all[id] = text
  const ids = Object.keys(all)
  for (const old of ids.slice(0, Math.max(0, ids.length - 200))) delete all[old]
  try { localStorage.setItem(UNSENT_KEY, JSON.stringify(all)) } catch { /* yalnızca bu oturum */ }
}
/** Opens a chat with `text` ready in its message box; the user reviews and sends it. */
export function openWithDraft(id: string, text: string) {
  api(`/sessions/${id}/focus`, {}).catch(reportError)
  if (state.settings.chatsDocked !== false || surface !== 'workspace') { queueDraft(id, text); selectChat(id); return }
  // Chats live in their own window: the service hands the text to that window's message box once it shows the chat.
  window.setTimeout(() => { api(`/sessions/${id}/input`, { text, submit: false }).catch(reportError) }, 900)
}
/** Lets the user drag an area of the screen; the image is saved as an attachment. Shift keeps the Atölye window visible. */
export const captureRegion = (hide = true) => api<{ path: string; name: string } | { cancelled: true }>('/capture-region', { window: windowLabel, hide })
export type PhoneDevice = { serial: string; model: string }
/** A screenshot of the USB-connected Android phone, saved as an attachment; several phones and no serial → { choose }. */
export const phoneScreenshot = (serial?: string) => api<{ path: string; name: string; device?: string } | { choose: PhoneDevice[] }>('/phone-screenshot', serial ? { serial } : {})
export const windowAction = (window: string, action = 'show', value?: boolean | number | string) => api('/window', { window, action, value }).catch(reportError)
/** One chat in a window of its own; dragged out, the window appears where the chat was dropped. */
export const openChatWindow = (id: string, atCursor = false) => api('/chats/window', { id, atCursor }).catch(reportError)
/** Closes a chat's own window and opens the chat in the Workshop again. */
export const bringChatBack = (id: string) => api('/chats/window', { id, open: false }).catch(reportError)

export async function startDesktop() {
  if (started) return
  started = true
  try {
    const initial = await api<DesktopState>('/bootstrap')
    const selected = localStorage.getItem('atolye.selectedChat')
    update({ ...initial, ready: true, error: null, selectedId: initial.sessions.some(item => item.id === selected) ? selected : initial.selectedId })
    connect()
  } catch (error) { started = false; reportError(error) }
}
function connect() {
  socket = new WebSocket(`${location.origin.replace('http:', 'ws:')}/events`)
  socket.onopen = () => socket?.send(JSON.stringify({ type: 'auth', token, clientId, surface }))
  socket.onmessage = ({ data }) => {
    const event = JSON.parse(data) as ServiceEvent
    if (event.type === 'connected') pendingSessions.clear()
    if (event.type === 'removed') flushSessions()
    if (event.type === 'connected') update({ connected: true, sessions: event.sessions || state.sessions, selectedId: event.selectedId ?? state.selectedId, coordinator: event.state || state.coordinator, error: null })
    if (event.type === 'selection') { fallbackSelection = event.closed ? event.selectedId || null : null; update({ selectedId: event.selectedId || null }) }
    if (event.type === 'session' && event.session) {
      const next = event.session
      if (!state.sessions.some(item => item.id === next.id)) { pendingSessions.delete(next.id); update({ sessions: [...state.sessions, next] }) }
      else { pendingSessions.set(next.id, next); if (!sessionTimer) sessionTimer = window.setTimeout(flushSessions, 100) }
    }
    if (event.type === 'removed') {
      const sessions = state.sessions.filter(item => item.id !== event.id)
      if (state.selectedId === event.id) fallbackSelection = sessions[0]?.id || null
      update({ sessions, selectedId: state.selectedId === event.id ? sessions[0]?.id || null : state.selectedId })
    }
    if (event.type === 'service-error') reportError(event.error || t('Connection error'))
    if (event.type === 'coordinator-state') update({ coordinator: event.state || 'idle' })
    if (event.type === 'coordinator-result' && event.operation) {
      const operation = event.operation
      update({ operations: [...state.operations.filter(item => item.id !== operation.id), operation].slice(-50) })
    }
    if (event.type === 'settings' && event.settings) update({ settings: event.settings })
    if (event.type === 'notice' && event.notice) update({ notices: [...state.notices, event.notice].slice(-100) })
    if (event.type === 'voice-owner') update({ voice: { ...state.voice, owner: event.owner || null } })
    if (event.type === 'navigate') {
      if (event.sessionId && surface !== 'chat') selectChat(event.sessionId)
      if (event.dock && surface === 'workspace') window.dispatchEvent(new Event('atolye-dock-open'))
      // A new-chat request goes to the window that holds the chats (see dock.ts).
      if (event.newChat && surface === (event.dock ? 'workspace' : 'chats')) window.dispatchEvent(new CustomEvent('atolye-new-chat-request', { detail: event.newChat }))
      if (surface === 'workspace' && event.window === 'workspace') {
        if (event.route !== undefined) { setPreview(null); location.hash = event.route || '' }
        if (event.preview) setPreview(event.preview)
      }
    }
    if (event.type === 'workspace-changed') window.dispatchEvent(new Event('atolye-workspace-changed'))
    if (event.type === 'handoff-ready' && event.sessionId && surface !== 'chat' && (surface === 'workspace') === (state.settings.chatsDocked !== false)) { if (event.sent) { selectChat(event.sessionId); api(`/sessions/${event.sessionId}/focus`, {}).catch(reportError) } else openWithDraft(event.sessionId, event.prompt || '') }
    events.forEach(listener => listener(event))
  }
  socket.onclose = () => {
    update({ connected: false })
    clearTimeout(reconnectTimer)
    reconnectTimer = window.setTimeout(connect, 1500)
    events.forEach(listener => listener({ type: 'disconnected' }))
  }
  socket.onerror = () => socket?.close()
}

// Exposing a capability through a DOM attribute would give report pages access to it.
// It lives only in this UI origin, which is separate from the report server.
window.addEventListener('pagehide', () => { token = ''; socket?.close(); clearTimeout(reconnectTimer) })
