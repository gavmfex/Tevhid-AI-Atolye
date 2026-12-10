import { useSyncExternalStore } from 'react'
import { api, onServiceEvent } from './client'

// The shared list of Bekleyen sorular (PendingQuestions.tsx): one request and one event listener however many views show it.
export type PendingQuestion = { key: string; header: string; question: string; multiSelect: boolean; other: boolean; recommended: string | null; secret?: boolean; options: { label: string; description: string }[] }
export type PendingItem = { id: string; kind: 'posted' | 'panel' | 'site'; chatId: string; chatName: string; agent: string; at: string | null; conductor?: boolean; requestId?: string; images: { path: string; url: string }[]; questions: PendingQuestion[] }

let items: PendingItem[] = []
let timer = 0, off: (() => void) | null = null
const listeners = new Set<() => void>()
const publish = (next: PendingItem[]) => { items = next; for (const listener of listeners) listener() }
const load = () => api<{ questions: PendingItem[] }>('/pending-questions').then(value => publish(value.questions || []), () => {})
const later = () => { clearTimeout(timer); timer = window.setTimeout(() => void load(), 180) }
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (!off) {
    off = onServiceEvent(event => {
      const value = event as unknown as { type: string; message?: { role?: string } }
      // A question panel opens or closes as a permission message; posted questions have their own event.
      if (value.type === 'pending-questions' || value.type === 'connected' || value.type === 'sessions' || (value.type === 'gui-message' && value.message?.role === 'permission')) later()
    })
    void load()
  }
  return () => { listeners.delete(listener); if (!listeners.size && off) { off(); off = null } }
}
export function usePendingQuestions() {
  return useSyncExternalStore(subscribe, () => items)
}

/** An answered or removed question leaves every view at once; the service's event confirms it. */
export const dropPending = (id: string) => publish(items.filter(item => item.id !== id))

// "Sohbette aç": the asking chat scrolls to the question. A chat already open hears the event; one that opens a moment
// later takes the waiting jump when it mounts (AgentChat takeJump; read, not consumed, so a double mount still finds it).
let waitingJump: { chatId: string; at: string; until: number } | null = null
export const JUMP_EVENT = 'atolye-pending-jump'
export function jumpToQuestion(chatId: string, at: string | null) {
  if (!at) return
  waitingJump = { chatId, at, until: Date.now() + 4000 }
  window.dispatchEvent(new CustomEvent(JUMP_EVENT, { detail: { chatId, at } }))
}
export const takeJump = (chatId: string) => waitingJump && waitingJump.chatId === chatId && waitingJump.until > Date.now() ? waitingJump.at : null
