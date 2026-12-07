import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api, reportError } from './client'
import { attachPaths, copyText, isLocalPage, localFilePath, openInEditor, PathContext, type Resolved } from './chatPaths'
import { openRoute } from './routes'
import { workshopRoute } from './workshopLinks'
import { t } from '../i18n'
import ChatImage from './ChatImage'
import { imagePath } from './chatPaths'
import { scrollLinkAnchor } from './remarkLinkAnchors'
import { webHref } from './linkTargets'
import { dragFiles } from './sendToChat'

// The links and the right-click menu for file paths in a visual chat (chatPaths.ts).

/** Inline code that names an existing file becomes a link to it. */
export function PathCode({ text, children, className }: { text: string; children: React.ReactNode; className?: string }) {
  const actions = useContext(PathContext)
  useSyncExternalStore(actions?.subscribe || noSubscribe, actions?.version || noVersion)
  const local = localFilePath(text)
  const place = actions?.resolve(local ?? text, /^(?:[a-z]:[\\/]|file:|\/)/i.test(text))
  if (webHref(text) || /^(?:mailto|tel):/i.test(text) || workshopRoute(text, window.location.origin)) return <code className={className}><PathLink href={webHref(text) || text}>{children}</PathLink></code>
  if (!actions || !place) return <code className={className}>{children}</code>
  return <><code className={`${className || ''} agent-path`} role="link" tabIndex={0} draggable={!place.folder || undefined} onDragStart={place.folder ? undefined : event => dragFiles(event, [place.path])} title={`${place.path}${place.line ? `:${place.line}` : ''} · ${t('Click to open, right-click for more')}`}
    onClick={() => actions.open(place)} onKeyDown={event => { if (event.key === 'Enter') actions.open(place) }}
    onContextMenu={event => { event.preventDefault(); actions.menu(place, event.clientX, event.clientY) }}>{children}</code>{!place.folder && imagePath(place.path) && <ChatImage src={place.path} />}</>
}
const noSubscribe = () => () => {}
const noVersion = () => 0

/** A markdown link to a local file (`[Hero.cs](Assets/Hero.cs)`, `file:///C:/…`) opens it here; web links open outside. */
export function PathLink({ href, children, id, embeddedImage = false, preview = true }: { href?: string; children: React.ReactNode; id?: string; embeddedImage?: boolean; preview?: boolean }) {
  const actions = useContext(PathContext)
  useSyncExternalStore(actions?.subscribe || noSubscribe, actions?.version || noVersion)
  const local = href ? localFilePath(href) : null
  const place = local && actions ? actions.resolve(local, true) : null
  const route = href ? workshopRoute(href, window.location.origin) : null
  // An image already has its own keyboard-accessible preview control.
  if (embeddedImage) return <span className="chat-linked-image">{children}{href && <PathLink href={href} preview={false}>{t('Open link')}</PathLink>}</span>
  if (route) return <a href={route} className="agent-path-link" title={route} onClick={event => { event.preventDefault(); openRoute(route) }}>{children}</a>
  if (href?.startsWith('#')) return <a id={id} href={href} onClick={event => { event.preventDefault(); scrollLinkAnchor(event.currentTarget, href) }}>{children}</a>
  if (href && /^(?:mailto|tel):/i.test(href)) return <a href={href} onClick={event => { event.preventDefault(); void api('/open-external', { href }).catch(reportError) }}>{children}</a>
  // A page on this computer (a dev server) opens beside the chat.
  if (href && actions && isLocalPage(href)) return <a href={href} className="agent-path-link" title={href} onClick={event => { event.preventDefault(); actions.web(href) }}>{children}</a>
  // An unresolved file must never navigate the app or escape into a browser.
  if (local !== null || !href) return place && actions
    ? <><a href={href} className="agent-path-link" title={place.path} draggable={!place.folder} onDragStart={place.folder ? undefined : event => dragFiles(event, [place.path])} onClick={event => { event.preventDefault(); actions.open(place) }} onContextMenu={event => { event.preventDefault(); actions.menu(place, event.clientX, event.clientY) }}>{children}</a>{preview && !place.folder && imagePath(place.path) && <ChatImage src={place.path} />}</>
    : local && actions ? <button className="agent-path-pending" title={place === undefined ? t('Loading…') : t('File not found. Click to check again.')} onClick={() => actions.retry(local)}>{children}{place === null && <small> · {t('File not found')}</small>}</button> : <span>{children}</span>
  return /^(?:https?:|mailto:|tel:|\/\/)/i.test(href) ? <a href={href} target="_blank" rel="noreferrer" title={href}>{children}</a> : <span>{children}</span>
}

/** Claude Code's right-click menu on a file: open it here, add it to the next message, open it elsewhere, copy its path. */
export function PathMenu({ place, x, y, chatId, open, close }: { place: Resolved; x: number; y: number; chatId: string; open: (place: Resolved) => void; close: () => void }) {
  const menu = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: x, top: y })
  // The chat re-renders while the agent writes: the menu keeps its place and focus.
  const closing = useRef(close)
  useEffect(() => { closing.current = close })
  useEffect(() => {
    const close = () => closing.current()
    const element = menu.current
    if (element) setAt({ left: Math.min(x, window.innerWidth - element.offsetWidth - 8), top: Math.min(y, window.innerHeight - element.offsetHeight - 8) })
    element?.querySelector('button')?.focus()
    const down = (event: MouseEvent) => { if (!menu.current?.contains(event.target as Node)) close() }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true) }
  }, [x, y])
  const run = (action: () => unknown) => () => { close(); void action() }
  return <div ref={menu} className="agent-path-menu" role="menu" style={at}>
    <small>{place.path}</small>
    {!place.folder && <button role="menuitem" onClick={run(() => open(place))}>{t('Open the file')}</button>}
    {place.folder && <button role="menuitem" onClick={run(() => window.dispatchEvent(new CustomEvent('atolye-open-terminal', { detail: { cwd: place.path } })))}>{t('Open in terminal')}</button>}
    <button role="menuitem" onClick={run(() => attachPaths(chatId, [place.path]))}>{t('Add to chat')}</button>
    <button role="menuitem" onClick={run(() => openInEditor(place))}>{t('Open in desktop app')}</button>
    <button role="menuitem" onClick={run(() => api('/reveal', { path: place.path }).catch(reportError))}>{t('Show in Explorer')}</button>
    <button role="menuitem" onClick={run(() => copyText(place.path).catch(reportError))}>{t('Copy path')}</button>
  </div>
}
