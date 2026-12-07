import { api, desktopState, reportError, setPreview, surface } from './client'
import type { Preview } from './types'
import { nativeFilePath } from './linkTargets'
import { openInEditor, type Resolved } from './chatPaths'
import { workshopRoute } from './workshopLinks'
import { openRoute } from './routes'

/** Shared by rendered Markdown and trusted local HTML frames. */
export async function openDocumentLink(href: string, base?: string) {
  const route = workshopRoute(href, location.origin)
  if (route) { setPreview(null); openRoute(route); return }
  if (/^(?:mailto|tel):/i.test(href)) { await api('/open-external', { href }); return }
  const place = await api<Resolved>('/files/resolve-link', { href, base })
  if (place.folder || nativeFilePath(place.path) || surface !== 'workspace') { await openInEditor(place); return }
  const file = await api<Preview>(`/preview?path=${encodeURIComponent(place.path)}`)
  if (file.kind === 'unsupported') { await openInEditor(place); return }
  setPreview(file)
}

/** Reports run on the separate content origin; only an actual local frame can request navigation. */
export function listenDocumentLinks() {
  const onMessage = (event: MessageEvent) => {
    const message = event.data
    if (message?.type !== 'mak:open-link' || typeof message.href !== 'string' || message.href.length > 4096) return
    const content = desktopState().contentBase
    if (!content || event.origin !== new URL(content).origin) return
    if (![...document.querySelectorAll('iframe')].some(frame => frame.contentWindow === event.source)) return
    void openDocumentLink(message.href, message.base).catch(reportError)
  }
  window.addEventListener('message', onMessage)
  return () => window.removeEventListener('message', onMessage)
}
