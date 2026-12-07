// The right-click menu on an image, model or other file shown in the Workshop (assets, gallery, screenshots,
// plan cards, the image preview): send it to a chat, add it to the last chat, mark it up, show or copy it.
// Screens only call `openFileMenu`; ScreenSnap hosts the menu and the chat picker in every window.
// Any other Workshop picture, and one inside a page frame, gets the same menu from `listenPictureMenus`.
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from 'react'
import { api, desktopState, isDesktop, reportError, surface, uploadImage } from './client'

export type FileMenuRequest = { x: number; y: number; paths: string[] }
export type SendRequest = { paths: string[]; markUp?: boolean }

const MENU_EVENT = 'atolye-file-menu'
const SEND_EVENT = 'atolye-send-to-chat'

// A right drag turns or moves a 3D view or a board; only a click without moving opens the menu.
let rightDown: { x: number; y: number } | null = null
if (typeof window !== 'undefined') window.addEventListener('pointerdown', event => { if (event.button === 2) rightDown = { x: event.clientX, y: event.clientY } }, true)

/** Opens the file menu at the pointer for these absolute paths (`onContextMenu={event => openFileMenu(event, [path])}`). */
export function openFileMenu(event: ReactMouseEvent | MouseEvent, paths: (string | undefined | null)[]) {
  const files = paths.filter((path): path is string => !!path)
  if (!files.length) return
  event.preventDefault(); event.stopPropagation()
  if (rightDown && Math.hypot(event.clientX - rightDown.x, event.clientY - rightDown.y) > 4) return
  showMenu(event.clientX, event.clientY, files)
}
const showMenu = (x: number, y: number, paths: string[]) => window.dispatchEvent(new CustomEvent<FileMenuRequest>(MENU_EVENT, { detail: { x, y, paths } }))

const contentOrigin = () => { try { return new URL(desktopState().contentBase).origin } catch { return '' } }
/** The single picture or video of a tile, card or figure, when the click landed on its frame or caption. */
const pictureOf = (target: Element) => {
  const own = target.closest('img, video')
  if (own) return own as HTMLImageElement | HTMLVideoElement
  const found = target.closest('figure, button, a, [role="button"], [draggable="true"]')?.querySelectorAll<HTMLImageElement | HTMLVideoElement>('img, video')
  return found?.length === 1 ? found[0] : null
}
/** Shows the menu for a picture's address on the content server, once the service names its file. */
const menuFor = (href: string, x: number, y: number) => api<{ path: string }>('/files/resolve-link', { href }).then(found => { if (found?.path) showMenu(x, y, [found.path]) }, () => { /* sunucunun dosyası değil */ })

/** Right-click on any Workshop picture or video without a menu of its own, and on one inside a report,
 * asset page or mockup frame (report-chrome.mjs posts 'mak:file-menu' from there). */
export function listenPictureMenus() {
  if (!isDesktop) return () => {}
  const onMenu = (event: MouseEvent) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return
    const picture = pictureOf(event.target)
    const href = picture instanceof HTMLVideoElement ? picture.currentSrc || picture.src || picture.poster : picture?.currentSrc || picture?.src
    let url: URL
    try { url = new URL(href || '') } catch { return }
    if (url.origin !== contentOrigin()) return
    event.preventDefault()
    if (rightDown && Math.hypot(event.clientX - rightDown.x, event.clientY - rightDown.y) > 4) return
    void menuFor(url.href, event.clientX, event.clientY)
  }
  const onMessage = (event: MessageEvent) => {
    const message = event.data
    if (message?.type !== 'mak:file-menu' || typeof message.href !== 'string' || message.href.length > 4096 || event.origin !== contentOrigin()) return
    const frame = [...document.querySelectorAll('iframe')].find(item => item.contentWindow === event.source)
    if (!frame) return
    const box = frame.getBoundingClientRect()
    void menuFor(message.href, box.left + frame.clientLeft + (Number(message.x) || 0), box.top + frame.clientTop + (Number(message.y) || 0))
  }
  window.addEventListener('contextmenu', onMenu)
  window.addEventListener('message', onMessage)
  return () => { window.removeEventListener('contextmenu', onMenu); window.removeEventListener('message', onMessage) }
}
/** Opens the chat picker (new chat or an open one) for these files. */
export const sendToChat = (paths: string[], markUp = false) => window.dispatchEvent(new CustomEvent<SendRequest>(SEND_EVENT, { detail: { paths, markUp } }))

export const onFileMenu = (listen: (request: FileMenuRequest) => void) => {
  const handler = (event: Event) => listen((event as CustomEvent<FileMenuRequest>).detail)
  window.addEventListener(MENU_EVENT, handler); return () => window.removeEventListener(MENU_EVENT, handler)
}
export const onSendToChat = (listen: (request: SendRequest) => void) => {
  const handler = (event: Event) => listen((event as CustomEvent<SendRequest>).detail)
  window.addEventListener(SEND_EVENT, handler); return () => window.removeEventListener(SEND_EVENT, handler)
}

/** A full-screen preview (the image lightbox is a modal <dialog> in the top layer) must hold the menu and the picker, or they open behind it. */
export const topLayer = () => [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].pop() || document.body
/** The mark-up editor opens in the page, so a lightbox in the top layer gives way to it. */
export const closePreviews = () => document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach(dialog => dialog.close())
/** Whether the menu or the picker is open, so a preview under it leaves Escape and the arrows to them. */
export const sendingOpen = () => !!document.querySelector('.file-send-menu, .snap-picker, .annotator-scrim')

export const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path
/** Pictures the mark-up editor can draw on. */
export const markable = (path: string) => /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(path)


// ── Dragging files onto a chat ──
// In the Workshop window the drag goes to Windows with the real paths (like the Files rail), so it also drops
// into the separate Chats window, Explorer, Blender or Unity. Within one window a chat's message box takes
// the kept paths: the Workshop window's own drop only sees copies, and the Chats window's native drop
// reports a drag from inside it without paths. Each drag is taken once, whichever drop arrives first.
const DRAG_TYPE = 'application/x-atolye-paths'
let current: { paths: string[]; used: boolean } | null = null
if (typeof window !== 'undefined') {
  const forget = () => { const drag = current; window.setTimeout(() => { if (current === drag) current = null }, 800) }
  window.addEventListener('atolye-native-drag-result', forget)
  window.addEventListener('dragend', forget, true)
}

/** `onDragStart` of a tile or picture: drags these files with their own paths. */
export function dragFiles(event: ReactDragEvent, paths: (string | undefined | null)[]) {
  const files = paths.filter((path): path is string => !!path)
  if (!files.length) return
  event.stopPropagation()
  current = { paths: files, used: false }
  event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(files))
  event.dataTransfer.setData('text/plain', files.join('\n'))
  event.dataTransfer.effectAllowed = 'copy'
  if (!isDesktop || surface !== 'workspace') return
  event.preventDefault()
  api('/files/drag', { paths: files }).catch(() => { current = null })
}
/** On a browser drop: the paths of a drag started in the Workshop ([] when another drop already took it),
 * or null for files from elsewhere. */
export function draggedPaths(event: ReactDragEvent): string[] | null {
  let own: string[] | null = null
  try { const data = event.dataTransfer.getData(DRAG_TYPE); if (data) own = JSON.parse(data) } catch { /* bir dosya listesi değil */ }
  if (current) { const drag = current; current = null; return drag.used ? [] : own || drag.paths }
  return own
}
/** On a native drop that came without paths (a drag inside the Chats window): the kept paths, once. */
export function takeDragged(): string[] {
  const drag = current
  if (!drag || drag.used) return []
  drag.used = true
  return drag.paths
}
/** Whether a drag over a message box is one of ours (its paths are readable only on drop). */
export const draggingOwn = (event: ReactDragEvent) => event.dataTransfer.types.includes(DRAG_TYPE) || !!current

// ── Dropping onto a chat in a list ──
// A chat's row or card (Chats screen list and net, tabs, the sidebar, "Waiting on you") takes a dragged
// picture or file into that chat's message box, without opening it. Ultra Takip cards send their drops directly.
const CHAT_TARGET = '[data-ultra-chat-drop], [data-chat-drop], [data-chat-tab], .side-chat[data-chat-id], [data-chat]'
const targetOf = (element: Element | null) => element?.closest<HTMLElement>(CHAT_TARGET) || null
const movingPaths = (data: DataTransfer | null) => data?.types.includes(DRAG_TYPE) || !!current
const movingImages = (data: DataTransfer | null) => data && Array.from(data.items).some(item => item.kind === 'file' && (!item.type || item.type.startsWith('image/')))
export const CHAT_DROP_SENT = 'atolye-chat-drop-sent'
let lit: HTMLElement | null = null
const light = (next: HTMLElement | null) => {
  if (next === lit) return
  lit?.classList.remove('chat-drop-target'); next?.classList.add('chat-drop-target'); lit = next
}

/** Lets every chat row, card and tab in this window take dropped files; `done` reports where they went. */
export function listenChatDrops(done: (chat: string, paths: string[], id: string) => void) {
  const send = (target: HTMLElement, paths: string[]) => {
    const { ultraChatDrop, chatDrop, chatTab, chatId, chat } = target.dataset
    const id = ultraChatDrop || chatDrop || chatTab || chatId || chat
    if (!id || !paths.length) return
    const name = desktopState().sessions.find(item => item.id === id)?.name || ''
    api(`/sessions/${id}/snap`, { paths, text: '', submit: !!ultraChatDrop }).then(() => {
      if (ultraChatDrop) target.dispatchEvent(new Event(CHAT_DROP_SENT))
      else done(name, paths, id)
    }, reportError)
  }
  const over = (event: DragEvent) => {
    const target = event.target instanceof Element ? targetOf(event.target) : null
    if (!target || !(movingPaths(event.dataTransfer) || target.dataset.ultraChatDrop && movingImages(event.dataTransfer))) { light(null); return }
    event.preventDefault(); event.stopPropagation()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    light(target)
  }
  const drop = (event: DragEvent) => {
    light(null)
    const target = event.target instanceof Element ? targetOf(event.target) : null
    if (!target) return
    const kept = movingPaths(event.dataTransfer)
    const images = !kept && target.dataset.ultraChatDrop
      ? Array.from(event.dataTransfer?.files || []).filter(file => file.type.startsWith('image/') || markable(file.name))
      : []
    if (!kept && !images.length) return
    event.preventDefault(); event.stopPropagation()
    if (images.length) {
      // The Workspace window receives copies from Explorer, without their original paths.
      Promise.all(images.map(uploadImage)).then(saved => send(target, saved.map(file => file.path)), reportError)
      return
    }
    let own: string[] | null = null
    try { const data = event.dataTransfer?.getData(DRAG_TYPE); if (data) own = JSON.parse(data) } catch { /* bir dosya listesi değil */ }
    const drag = current; current = null
    send(target, drag?.used ? [] : own || drag?.paths || [])
  }
  // Native drops carry paths from Explorer, or use the kept paths for a drag from inside the window.
  const native = (event: Event) => {
    const detail = (event as CustomEvent<{ phase: string; paths?: string[]; x?: number; y?: number }>).detail
    if (!detail || detail.phase === 'leave' || !Number.isFinite(detail.x) || !Number.isFinite(detail.y)) { light(null); return }
    const target = targetOf(document.elementFromPoint(detail.x!, detail.y!))
    if (detail.phase !== 'drop') { light(target); return }
    light(null)
    if (target) send(target, detail.paths?.length ? detail.paths : takeDragged())
  }
  const leave = (event: DragEvent) => { if (!event.relatedTarget) light(null) }
  window.addEventListener('dragover', over, true)
  window.addEventListener('drop', drop, true)
  window.addEventListener('dragleave', leave, true)
  window.addEventListener('atolye-file-drop', native)
  return () => { window.removeEventListener('dragover', over, true); window.removeEventListener('drop', drop, true); window.removeEventListener('dragleave', leave, true); window.removeEventListener('atolye-file-drop', native) }
}
