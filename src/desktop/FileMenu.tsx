// The file menu itself (sendToChat.ts opens it; ScreenSnap hosts it in every window).
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, reportError, useDesktop } from './client'
import { copyText } from './chatPaths'
import { addToChat, lastChat } from './snapTarget'
import { fileName, markable, sendToChat, topLayer, type FileMenuRequest } from './sendToChat'
import { Icon } from './Icons'
import { t } from '../i18n'

export default function FileMenu({ request, close, done }: { request: FileMenuRequest; close: () => void; done: (note: string, chat?: string) => void }) {
  const { sessions, selectedId } = useDesktop()
  const menu = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: request.x, top: request.y })
  const { paths } = request
  const chats = sessions.filter(item => item.open !== false && item.agent !== 'shell')
  const recent = chats.find(item => item.id === lastChat()) || chats.find(item => item.id === selectedId)
  const single = paths.length === 1 ? paths[0] : ''
  useEffect(() => {
    const element = menu.current
    if (element) setAt({ left: Math.max(8, Math.min(request.x, window.innerWidth - element.offsetWidth - 8)), top: Math.max(8, Math.min(request.y, window.innerHeight - element.offsetHeight - 8)) })
    element?.querySelector('button')?.focus()
    const down = (event: MouseEvent) => { if (!menu.current?.contains(event.target as Node)) close() }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } }
    const away = () => close()
    document.addEventListener('mousedown', down, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', away)
    window.addEventListener('resize', away)
    return () => { document.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true); window.removeEventListener('blur', away); window.removeEventListener('resize', away) }
  }, [request, close])
  const run = (action: () => unknown) => () => { close(); void action() }
  const quickAdd = async () => {
    if (!recent) return
    try { await addToChat(recent.id, paths); done(t('Added to "{chat}". Send it from the chat.', { chat: recent.name }), recent.id) } catch (error) { reportError(error) }
  }
  return createPortal(<div ref={menu} className="agent-path-menu file-send-menu" role="menu" style={at} onContextMenu={event => event.preventDefault()}>
    <small title={paths.join('\n')}>{single ? fileName(single) : t('{count} files', { count: paths.length })}</small>
    <button role="menuitem" onClick={run(() => sendToChat(paths))}><Icon name="chats" size={13} />{t('Send to a chat…')}</button>
    {recent && <button role="menuitem" onClick={run(quickAdd)} title={t('Put it in the message box; you send it from the chat.')}><Icon name="attach" size={13} />{t('Add to "{chat}"', { chat: recent.name })}</button>}
    {single && markable(single) && <button role="menuitem" onClick={run(() => sendToChat(paths, true))}><Icon name="edit" size={13} />{t('Mark up and send')}</button>}
    <hr />
    {single && <button role="menuitem" onClick={run(() => api('/reveal', { path: single }).catch(reportError))}><Icon name="folder" size={13} />{t('Show in Explorer')}</button>}
    <button role="menuitem" onClick={run(() => copyText(paths.join('\n')).catch(reportError))}><Icon name="files" size={13} />{paths.length > 1 ? t('Copy paths') : t('Copy path')}</button>
  </div>, topLayer())
}
