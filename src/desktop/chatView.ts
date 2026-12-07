import { useSyncExternalStore } from 'react'

// How a visual chat draws its turns, as Claude Code's view modes (Ctrl+O): Normal folds tool calls into
// one summary line and hides thinking, Thinking shows thinking too, Verbose opens every tool call.
// One choice for all chats, remembered on this computer.
export type ChatView = 'normal' | 'thinking' | 'verbose'
export const chatViews: { id: ChatView; label: string; detail: string }[] = [
  { id: 'normal', label: 'Normal', detail: 'Tool calls folded into a summary, full answers' },
  { id: 'thinking', label: 'Thinking', detail: 'Also shows how the agent thought it through' },
  { id: 'verbose', label: 'Verbose', detail: 'Every tool call open, with its result' },
]
const key = 'atolye.chat.view'
let view: ChatView = (() => { try { const saved = localStorage.getItem(key); return chatViews.some(item => item.id === saved) ? saved as ChatView : 'normal' } catch { return 'normal' } })()
const listeners = new Set<() => void>()
export const useChatView = () => useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => view)
export function setChatView(next: ChatView) {
  if (next === view) return
  view = next
  try { localStorage.setItem(key, next) } catch { /* yalnızca bu oturum */ }
  listeners.forEach(listener => listener())
}
/** Ctrl+O: the next view, which it returns. */
export function cycleChatView() {
  const next = chatViews[(chatViews.findIndex(item => item.id === view) + 1) % chatViews.length]
  setChatView(next.id)
  return next
}
