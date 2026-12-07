import { useSyncExternalStore, type CSSProperties } from 'react'
import { Icon } from './Icons'
import { ProjectGlyph } from './projectGlyphs'
import { groupLook } from '../../desktop/service/group-look.mjs'
import { newId, type ProjectStyle } from './sidebar-prefs'
import { api, authHeaders, onServiceEvent, reportError } from './client'
import { t } from '../i18n'
import './projects.css'

// The user's own arrangement of a project's chats: named groups (a "Mescid" group in Örnek Oyun) and a manual
// order for each list. A list without a saved order keeps following activity. Kept per computer, like the project badges.
/** A named group of chats inside one place of the chat list. */
export interface ChatFolder extends ProjectStyle { id: string; place: string; title: string }
export interface ChatLayout {
  folders: ChatFolder[]
  /** Which group a chat is in (chat id to group id). */
  homes: Record<string, string>
  /** The manual order of a list; the key is a group's id, or the place's key for chats outside groups. */
  order: Record<string, string[]>
}

const KEY = 'atolye.chatSidebar.layout'
const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
function load(): ChatLayout {
  try {
    const saved = record(JSON.parse(localStorage.getItem(KEY) || 'null'))
    const folders = Array.isArray(saved.folders) ? (saved.folders as ChatFolder[]).filter(item => item && typeof item.id === 'string' && typeof item.place === 'string' && typeof item.title === 'string') : []
    const homes = Object.fromEntries(Object.entries(record(saved.homes)).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
    const order = Object.fromEntries(Object.entries(record(saved.order)).filter((entry): entry is [string, string[]] => Array.isArray(entry[1])))
    return { folders, homes, order }
  } catch { return { folders: [], homes: {}, order: {} } }
}

const legacy = load()
let current = legacy
const listeners = new Set<() => void>()
interface SavedLayout { initialized: boolean; revision: number; layout: ChatLayout }
type Change = (layout: ChatLayout) => ChatLayout
const pending: { apply: Change; operation: Record<string, unknown> }[] = []
let remote: SavedLayout | undefined
let started = false, hydrated = false, writing = false, retry = 0
const publish = (layout: ChatLayout) => {
  current = layout
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* yalnızca bu oturum */ }
  listeners.forEach(listener => listener())
}
const remember = (saved: SavedLayout) => { if (!remote || saved.revision >= remote.revision) remote = saved }
const retryLater = (action: () => void) => { window.clearTimeout(retry); retry = window.setTimeout(action, 2000) }
const failed = () => reportError(new Error(t('Chat groups could not be saved. Keep the Workshop open until the connection returns.')))
async function persist(operations: Record<string, unknown>[]): Promise<SavedLayout> {
  const body = JSON.stringify({ changes: operations })
  // The browser can finish a small save even if the user closes this window immediately.
  const response = await fetch('/api/chat-layout', { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body, keepalive: new TextEncoder().encode(body).length < 60000 })
  const saved = await response.json()
  if (!response.ok) throw new Error(saved.error || t('Request failed ({status})', { status: response.status }))
  return saved as SavedLayout
}
async function flush() {
  if (!hydrated || writing || !pending.length) return
  writing = true
  const batch = pending.slice(0, 500)
  try {
    remember(await persist(batch.map(item => item.operation)))
    pending.splice(0, batch.length)
  } catch { failed(); retryLater(() => void flush()); return }
  finally { writing = false }
  if (pending.length) queueMicrotask(() => void flush())
  else if (remote) publish(remote.layout)
}
async function hydrate() {
  try {
    let saved = await api<SavedLayout>('/chat-layout')
    // Older versions only saved to this browser origin. Import once, before sending any new edits.
    if (!saved.initialized && legacy.folders.length) saved = await persist([{ type: 'import', layout: legacy }])
    remember(saved)
    hydrated = true
    publish(pending.reduce((layout, item) => item.apply(layout), remote!.layout))
    void flush()
  } catch { failed(); retryLater(() => void hydrate()) }
}
function start() {
  if (started) return
  started = true
  onServiceEvent(event => {
    if (event.type !== 'chat-layout-changed' || !hydrated) return
    void api<SavedLayout>('/chat-layout').then(saved => {
      remember(saved)
      if (!pending.length && !writing) publish(remote!.layout)
    }).catch(() => { /* pending saves retry; the next change refreshes the other windows */ })
  })
  window.addEventListener('online', () => { if (hydrated) void flush(); else void hydrate() })
  void hydrate()
}
const subscribe = (listener: () => void) => { listeners.add(listener); start(); return () => { listeners.delete(listener) } }
const update = (change: Change, operation: Record<string, unknown>) => {
  pending.push({ apply: change, operation })
  publish(change(current))
  start()
  // Creating a group and placing its chats is one write, without a timed autosave delay.
  queueMicrotask(() => void flush())
}
export const useChatLayout = () => useSyncExternalStore(subscribe, () => current)

export function createChatFolder(place: string, details: Partial<Pick<ChatFolder, 'title' | 'glyph' | 'emoji' | 'color' | 'initials'>> = {}) {
  const id = newId()
  const folder = { id, place, title: t('New group'), ...details }
  update(layout => ({ ...layout, folders: [...layout.folders, folder] }), { type: 'create', folder })
  return id
}
/** Brings back groups the service removed as empty ("Geri al"): same id, name and look; it waits for chats until the next start. */
export const restoreChatFolders = (folders: ChatFolder[]) => folders.forEach(folder => update(layout => layout.folders.some(item => item.id === folder.id) ? layout : { ...layout, folders: [...layout.folders, folder] }, { type: 'create', folder }))
export const updateChatFolder = (id: string, change: Partial<ChatFolder>) => update(layout => ({ ...layout, folders: layout.folders.map(item => item.id === id ? { ...item, ...change } : item) }), { type: 'update', id, patch: Object.fromEntries(Object.entries(change).map(([key, value]) => [key, value ?? null])) })
/** Deleting a group never touches its chats: they return to the project's own list. */
export const removeChatFolder = (id: string) => update(layout => {
  const order = { ...layout.order }
  delete order[id]
  return { folders: layout.folders.filter(item => item.id !== id), homes: Object.fromEntries(Object.entries(layout.homes).filter(([, home]) => home !== id)), order }
}, { type: 'remove', id })
export const moveChatFolder = (from: string, to: string) => update(layout => {
  const folders = [...layout.folders], source = folders.findIndex(item => item.id === from), target = folders.findIndex(item => item.id === to)
  if (source < 0 || target < 0 || source === target) return layout
  const [item] = folders.splice(source, 1)
  folders.splice(target, 0, item)
  return { ...layout, folders }
}, { type: 'moveFolder', from, to })
const moved = (layout: ChatLayout, chat: string, folder: string | null, list: string, ids?: string[]): ChatLayout => {
  const homes = { ...layout.homes }
  if (folder) homes[chat] = folder
  else delete homes[chat]
  const kept = (layout.order[list] || []).filter(id => id !== chat)
  return { ...layout, homes, order: ids ? { ...layout.order, [list]: ids } : kept.length ? { ...layout.order, [list]: kept } : layout.order }
}
/** A chat arriving in a list goes to its top: only chats the user placed keep a saved position. */
export const putChatInFolder = (chat: string, folder: string) => update(layout => moved(layout, chat, folder, folder), { type: 'placeChat', chat, folder, list: folder })
export const takeChatOutOfFolder = (chat: string, place: string) => update(layout => moved(layout, chat, null, place), { type: 'placeChat', chat, folder: null, list: place })
/** Saves a list's order after the user placed `chat` in it; `folder` is null for chats outside groups. */
export const orderChats = (chat: string, folder: string | null, list: string, ids: string[]) => update(layout => moved(layout, chat, folder, list, ids), { type: 'placeChat', chat, folder, list, ids })

/** A place's chats sorted into its groups and the rest. `items` come newest first: chats with no saved position stay on top in that order. */
export function arrangeChats<T extends { id: string }>(place: string, items: T[], layout: ChatLayout) {
  const folders = layout.folders.filter(item => item.place === place)
  const homeOf = (item: T) => { const home = layout.homes[item.id]; return folders.some(folder => folder.id === home) ? home : null }
  const sorted = (list: string, members: T[]) => { const order = layout.order[list] || []; return [...members].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)) }
  return {
    folders: folders.map(folder => ({ folder, items: sorted(folder.id, items.filter(item => homeOf(item) === folder.id)) })),
    loose: sorted(place, items.filter(item => !homeOf(item))),
  }
}

export const FOLDER_LOOK = { glyph: 'folder', tone: '#9aa3ad' }

/** The icon and colour a group shows: the user's own choice first, else what its name suggests (group-look.mjs, also
 *  used by Beyin's tools), else the plain folder. */
export function folderLook(folder: Pick<ChatFolder, 'title' | 'glyph' | 'color'>) {
  if (folder.glyph) return { glyph: folder.glyph, color: folder.color || FOLDER_LOOK.tone }
  const named = groupLook(folder.title)
  return { glyph: named?.glyph || FOLDER_LOOK.glyph, color: folder.color || named?.color || FOLDER_LOOK.tone }
}

/** A chat group's badge, drawn as a project's badge is. `named`: a group without its own icon shows the one its name
 *  suggests (the chat list and the free canvas; Project clusters keep the plain folder). */
export function ChatFolderMark({ folder, size, named }: { folder: ChatFolder; size?: number; named?: boolean }) {
  const box: CSSProperties = size ? { width: size, height: size, borderRadius: Math.round(size * 0.28), fontSize: Math.round(size * (folder.emoji ? 0.75 : 0.58)) } : {}
  const small = size ? '' : ' ws-mark-sm'
  if (folder.emoji) return <span className={`ws-mark${small} ws-mark-emoji`} style={box} aria-hidden="true">{folder.emoji}</span>
  if (folder.initials) return <span className={`ws-mark${small}`} style={{ ...box, ...(folder.color ? { background: folder.color, color: '#14110d' } : {}) }} aria-hidden="true">{folder.title.trim().slice(0, 1).toLocaleUpperCase('tr-TR')}</span>
  const { glyph, color } = named ? folderLook(folder) : { glyph: folder.glyph || FOLDER_LOOK.glyph, color: folder.color || FOLDER_LOOK.tone }
  return <span className={`ws-mark ws-mark-glyph${small}`} data-glyph={glyph} style={{ ...box, '--glyph': color } as CSSProperties} aria-hidden="true">{glyph.startsWith('label:') ? <Icon name={glyph.slice(6)} size={size ? Math.round(size * .65) : 14} /> : <ProjectGlyph name={glyph} />}</span>
}
