import { useSyncExternalStore } from 'react'
import { api, onServiceEvent, selectChat } from './client'
import { workNetFromHash, workNetHash } from './workNetRoute'
import type { ChatSession, WorkNet } from './types'

// One picture of the work for every window: the Work net screen, the left bar and the Chats window
// read the same nets and follow the same rules, so a chat closed, deleted or picked in one of them
// changes in all of them (knowledge/atolye-uyum.md).

let nets: WorkNet[] = []
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()
const set = (next: WorkNet[]) => { nets = next; listeners.forEach(listener => listener()) }
const load = () => { loading = api<{ networks: WorkNet[] }>('/networks').then(value => set(value.networks)).catch(() => { loading = null }); return loading }
onServiceEvent(event => {
  if (event.type === 'networks' && event.networks) set(event.networks)
  if (event.type === 'connected') void load()
})
const subscribe = (listener: () => void) => { listeners.add(listener); if (!loading) void load(); return () => { listeners.delete(listener) } }

/** Every work net, open and closed, kept current by the service. */
export const useNets = () => useSyncExternalStore(subscribe, () => nets)

/** Whether a chat belongs in the chat lists: a chat closed in its net has left the work and waits in History. */
export function listedChat(chat: ChatSession) {
  return !chat.netHidden && !chat.archived
}

/** Opens a chat where chats live: the Workshop's Chats screen (or the separate Chats window). The chat
 * becomes the picked one in every window; a closed tab comes back; a closed visual chat may still read "running". */
export async function openChat(chat: ChatSession) {
  await api(!chat.open || chat.status !== 'running' ? `/sessions/${chat.id}/resume` : `/sessions/${chat.id}/focus`, {})
  selectChat(chat.id)
  showChatsScreen()
}
/** Brings the Chats screen up for a chat, unless it is already shown. */
function showChatsScreen() {
  if (!workNetFromHash()) window.location.hash = workNetHash()
}
