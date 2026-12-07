import { createContext } from 'react'
import { defaultUrlTransform } from 'react-markdown'
import { api, reportError } from './client'
import { t } from '../i18n'
import { workshopRoute } from './workshopLinks'
import { localFilePath, webHref } from './linkTargets'
export { localFilePath, webHref, nativeFilePath, imagePath } from './linkTargets'

// File paths in a visual chat work as in Claude Code: a path the agent wrote (`Assets/Hero.cs:42`, a link to
// a file) opens in the file pane beside the chat; right-click offers Add to chat, Open in editor, Show in
// Explorer and Copy path. Only paths that exist become links: the service checks them in small batches.

export type Resolved = { path: string; folder: boolean; line: number | null }
export type PathActions = { chatId: string; open: (place: Resolved) => void; menu: (place: Resolved, x: number, y: number) => void; web: (url: string) => void; revise: (image: { path: string; notes: string }) => void; resolve: (text: string, explicit?: boolean) => Resolved | null | undefined; retry: (text: string) => void; subscribe: (listener: () => void) => () => void; version: () => number }

// What may be a path: a name with an extension, or something with a slash, without code punctuation.
const CANDIDATE = /^(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|[\\/])?[^\s<>|?*"'`(){};=,]+(?:[\\/ ][^<>|?*"'`(){};=,]+)*$/
const looksLikePath = (text: string) => text.length >= 3 && text.length <= 300 && !/^[a-z][\w+.-]*:\/\//i.test(text) && !/^[-$#@]/.test(text) && CANDIDATE.test(text) && (/[\\/]/.test(text) ? !/\s{2}/.test(text) : !/\s/.test(text) && /[\w-]\.[A-Za-z][\w]{0,9}(?:[:#]L?\d+(?:[:-]L?\d+)?)?$/.test(text))

/** Asks the service which texts are paths, a few at a time, and remembers the answers for this chat. */
export function pathStore(chatId: string, { open, menu, web }: Pick<PathActions, 'open' | 'menu' | 'web'>): PathActions {
  const known = new Map<string, Resolved | null>()
  const asked = new Set<string>(), listeners = new Set<() => void>()
  const waiting: string[] = []
  let timer = 0, version = 0
  const flush = () => {
    const batch = waiting.splice(0, 200); timer = 0
    if (!batch.length) return
    if (waiting.length) timer = window.setTimeout(flush, 60)
    api<{ found: Record<string, Resolved> }>(`/sessions/${chatId}/paths`, { paths: batch }).then(({ found }) => {
      for (const text of batch) known.set(text, found[text] || null)
      version++; listeners.forEach(listener => listener())
    }, () => { for (const text of batch) { asked.delete(text); known.set(text, null) }; version++; listeners.forEach(listener => listener()) })
  }
  return {
    chatId, open, menu, web,
    revise: image => attachPaths(chatId, [image.path], image.notes),
    retry(text: string) {
      known.delete(text)
      if (!waiting.includes(text)) waiting.push(text)
      asked.add(text); timer ||= window.setTimeout(flush, 0)
      version++; listeners.forEach(listener => listener())
    },
    resolve(text: string, explicit = false) {
      if (known.has(text)) return known.get(text)
      // A Markdown destination is already a path candidate, including filenames with spaces.
      if (explicit ? !text || text.length > 400 || /[\r\n]/.test(text) : !looksLikePath(text)) return null
      if (!asked.has(text)) { asked.add(text); waiting.push(text); timer ||= window.setTimeout(flush, 60) }
      return undefined
    },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    version: () => version,
  }
}

export const PathContext = createContext<PathActions | null>(null)

/** Local destinations are resolved by our components; never passed straight to the webview. */
export const chatUrlTransform = (url: string) => webHref(url) || (workshopRoute(url) || /^(?:mailto|tel):/i.test(url) || ((/^[a-z]:(?:[\\/]|%5c|%2f)/i.test(url) || /^file:/i.test(url)) && localFilePath(url) !== null) ? url : defaultUrlTransform(url))

/** Copies text; some webviews refuse the async clipboard without focus, so fall back to a selected textarea. */
export function copyText(text: string): Promise<void> {
  return navigator.clipboard.writeText(text).catch(() => {
    const area = Object.assign(document.createElement('textarea'), { value: text })
    area.style.cssText = 'position:fixed;opacity:0'
    document.body.append(area); area.select()
    const ok = document.execCommand('copy'); area.remove()
    if (!ok) throw new Error(t('Could not copy'))
  })
}

export const attachPaths = (chatId: string, paths: string[], notes?: string) => window.dispatchEvent(new CustomEvent('atolye-attach-path', { detail: { id: chatId, paths, notes } }))
export const openInEditor = (place: { path: string; line?: number | null }) => api<{ opened: string | null }>('/open-editor', { path: place.path, line: place.line || null }).catch(reportError)


/** Sends a message in this chat, for parts of a message that act on it (a review card's "Fix this one"). */
export const ChatSend = createContext<((text: string) => Promise<boolean>) | null>(null)

/** Pages on this computer that may open beside the chat; never the workshop's own address. */
export const isLocalPage = (href: string) => {
  try { const url = new URL(href); return /^https?:$/.test(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.origin !== window.location.origin } catch { return false }
}
