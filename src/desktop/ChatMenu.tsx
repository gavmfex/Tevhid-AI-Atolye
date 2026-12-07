import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, reportError } from './client'
import type { ChatSession } from './types'
import { MarkMenuItems } from './chatMarks'
import { deleteChats } from './ChatLeftovers'
import { t } from '../i18n'

/** A chat's right-click menu at the pointer, shared by the left bar and the chat tabs:
 * rename, the user's marks, close the tab and delete (the second click deletes). */
export default function ChatMenu({ chat, x, y, close, rename }: {
  chat: ChatSession; x: number; y: number; close: () => void; rename?: () => void
}) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    const dismiss = (event: Event) => { if (!(event.target as HTMLElement | null)?.closest?.('.ws-chat-menu')) close() }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('pointerdown', dismiss); window.addEventListener('keydown', escape); window.addEventListener('blur', dismiss)
    return () => { window.removeEventListener('pointerdown', dismiss); window.removeEventListener('keydown', escape); window.removeEventListener('blur', dismiss) }
  }, [close])
  const item = (label: string, action: () => void, className = '') =>
    <button type="button" role="menuitem" className={`chat-mark-item ${className}`} onClick={action}><span className="chat-mark-none" aria-hidden="true" /><span>{label}</span></button>
  return createPortal(<div className="ws-chat-menu" role="menu" aria-label={chat.name} style={{ left: Math.max(8, Math.min(x, window.innerWidth - 220)), top: Math.max(8, Math.min(y, window.innerHeight - 380)), maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}>
    {rename && item(t('Rename chat'), () => { close(); rename() })}
    {rename && <hr />}
    <MarkMenuItems chat={chat} after={close} />
    <hr />
    {chat.open && item(t('Close chat · keep in History'), () => { close(); api(`/sessions/${chat.id}`, {}, 'DELETE').catch(reportError) })}
    {item(armed ? t('Click again to delete') : t('Delete chat'), () => {
      if (!armed) { setArmed(true); return }
      close(); void deleteChats([chat.id])
    }, `danger${armed ? ' armed' : ''}`)}
  </div>, document.body)
}
