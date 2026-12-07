import { useSyncExternalStore } from 'react'
import { openChatWindow } from './client'

// A chat being dragged toward the chat area to open it side by side. Tabs drag with the
// pointer (they also reorder), the left bar and the chat list with native drag and drop;
// both report here, and the chat area shows where the chat would land and takes the drop.
// Let go outside the window, the chat opens in a window of its own.
export interface ChatDrag { id: string; x: number; y: number }
let drag: ChatDrag | null = null
type ChatDropHandler = (id: string, x: number, y: number) => void
const drops = new Set<ChatDropHandler>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export const useChatDrag = () => useSyncExternalStore(subscribe, () => drag)
/** Only the dragged chat's id: a list that needs to know a drag is on does not redraw at every pointer move. */
export const useChatDragId = () => useSyncExternalStore(subscribe, () => drag?.id ?? null)
/** The chat being dragged, for lists that only need it when something passes over them. */
export const chatDragId = () => drag?.id
export const moveChatDrag = (id: string, x: number, y: number) => { drag = { id, x, y }; notify() }
/** Ends the drag; with `dropped` the chat area decides whether the point was over it. */
export function endChatDrag(dropped: boolean) {
  const last = drag
  if (!last) return
  drag = null; notify()
  if (dropped) drops.forEach(handler => handler(last.id, last.x, last.y))
}
/** With two projects side by side each has its own chat area; each checks whether the point was over it. */
export const addChatDropHandler = (handler: ChatDropHandler) => { drops.add(handler); return () => { drops.delete(handler) } }
export type DropPart = 'left' | 'right' | 'top' | 'bottom'
/** Where a point falls in a chat area: the top and bottom quarters stack, the middle splits left and right. */
export const dropPartAt = (rect: DOMRect, x: number, y: number): DropPart => {
  if (y < rect.top + rect.height / 4) return 'top'
  if (y > rect.bottom - rect.height / 4) return 'bottom'
  return x < rect.left + rect.width / 2 ? 'left' : 'right'
}

// A project's heading dragged out of the chat list, toward the chat area (projectSplit.tsx).
let projectDrag: string | null = null
export const useProjectDrag = () => useSyncExternalStore(subscribe, () => projectDrag)
export const setProjectDrag = (path: string | null) => { if (path === projectDrag) return; projectDrag = path; notify() }

// A drag's end does not always come with a position, so leaving the page counts as well.
let leftWindow = false
if (typeof window !== 'undefined') {
  window.addEventListener('dragover', () => { leftWindow = false }, true)
  window.addEventListener('dragleave', event => { if (!event.relatedTarget) leftWindow = true }, true)
}
const endedOutside = (event: React.DragEvent) => event.dataTransfer.dropEffect === 'none'
  && (leftWindow || event.clientX < 0 || event.clientY < 0 || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight)

const MIME = 'application/x-atolye-chat'
/** Native drag props for a chat row in a list. */
export const chatDragProps = (id: string) => ({
  draggable: true,
  onDragStart: (event: React.DragEvent) => { leftWindow = false; event.dataTransfer.setData(MIME, id); event.dataTransfer.effectAllowed = 'move'; moveChatDrag(id, event.clientX, event.clientY) },
  onDragEnd: (event: React.DragEvent) => { endChatDrag(false); if (endedOutside(event)) void openChatWindow(id, true) },
})
export const isChatDrag = (event: React.DragEvent) => event.dataTransfer.types.includes(MIME)
