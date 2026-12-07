import { canBeBeyin } from './beyinStatus'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, reportError } from './client'
import { Icon } from './Icons'
import { BeyinFace } from './BeyinFace'
import { MarkMenuItems } from './chatMarks'
import { openChat } from './nets'
import { UltraJobIcon } from './UltraJobIcon'
import { followChat, JOB_ICONS, saveUltra, unfollowChat, useUltra } from './ultra'
import type { ChatSession } from './types'
import { t } from '../i18n'
import './ultra-menu.css'

// A chat's right-click menu on Ultra Takip (the user, 2026-11-23): on its circle on the map or its row of a group.
// The review states and marks come first, one click each (the Chats menu's own list,
// chatMarks.tsx), then what the coordinator panel alone offered: the other labels, its name, its work icon, the whole
// chat in Chats and leaving Ultra Takip.

export interface UltraMenuAt { id: string; x: number; y: number }

export default function UltraMenu({ chat, x, y, icon, anchor, close, makeBeyin }: {
  chat: ChatSession; x: number; y: number
  /** The work icon it shows now. */
  icon: string
  /** What was right-clicked: the label picker opens beside it. */
  anchor: HTMLElement | null
  close: () => void
  /** Marks this chat as Beyin (UltraTakip.tsx makeBeyin). */
  makeBeyin?: () => void
}) {
  const menu = useRef<HTMLDivElement>(null)
  const ultra = useUltra()
  const [at, setAt] = useState({ left: x, top: y })
  const [part, setPart] = useState<'rename' | 'icon' | null>(null)
  const [name, setName] = useState(chat.name)
  const followed = ultra.chats.includes(chat.id)
  useLayoutEffect(() => {
    const box = menu.current
    if (box) setAt({ left: Math.max(8, Math.min(x, window.innerWidth - box.offsetWidth - 8)), top: Math.max(8, Math.min(y, window.innerHeight - box.offsetHeight - 8)) })
  }, [x, y, part])
  useEffect(() => { menu.current?.querySelector<HTMLElement>('[aria-checked="true"],button')?.focus() }, [])
  useEffect(() => {
    const dismiss = (event: Event) => { if (!menu.current?.contains(event.target as Node)) close() }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); close() } }
    window.addEventListener('pointerdown', dismiss); document.addEventListener('keydown', escape, true); window.addEventListener('blur', close); window.addEventListener('resize', close)
    return () => { window.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape, true); window.removeEventListener('blur', close); window.removeEventListener('resize', close) }
  }, [close])
  function keys(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || (event.target as HTMLElement).tagName === 'INPUT') return
    event.preventDefault()
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')], index = items.indexOf(document.activeElement as HTMLButtonElement)
    items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length]?.focus()
  }
  function rename(event: React.FormEvent) {
    event.preventDefault()
    const next = name.trim()
    if (next && next !== chat.name) api(`/sessions/${chat.id}`, { name: next }, 'PATCH').catch(reportError)
    close()
  }
  const item = (glyph: string, label: string, action: () => void) =>
    <button type="button" role="menuitem" className="chat-mark-item" onClick={action}><Icon name={glyph} size={15} /><span>{label}</span></button>
  return createPortal(<div ref={menu} className="ws-chat-menu ut-menu" role="menu" aria-label={chat.name} data-ultra-menu={chat.id} style={at} onKeyDown={keys} onContextMenu={event => event.preventDefault()}>
    <div className="ut-menu-head" title={chat.name}>{chat.name}</div>
    <MarkMenuItems chat={chat} after={close} opener={anchor} />
    <hr />
    {part === 'rename' ? <form className="ut-menu-rename" onSubmit={rename}>
      <input autoFocus value={name} maxLength={100} aria-label={t('Chat name')} onFocus={event => event.currentTarget.select()} onChange={event => setName(event.target.value)} />
      <button type="submit" className="ut-menu-save" disabled={!name.trim()}>{t('Save')}</button>
    </form> : item('edit', t('Rename chat'), () => setPart('rename'))}
    <button type="button" role="menuitem" className="chat-mark-item" aria-expanded={part === 'icon'} onClick={() => setPart(value => value === 'icon' ? null : 'icon')}>
      <UltraJobIcon name={icon} size={15} /><span>{t('Change the work icon')}</span><Icon name={part === 'icon' ? 'down' : 'arrow'} size={12} />
    </button>
    {part === 'icon' && <div className="ut-menu-icons" role="group" aria-label={t('Change the work icon')}>
      {JOB_ICONS.map(glyph => <button key={glyph} type="button" className={icon === glyph ? 'on' : ''} data-icon={glyph} aria-pressed={icon === glyph} aria-label={glyph} onClick={() => { saveUltra({ icons: { ...ultra.icons, [chat.id]: glyph } }); close() }}><UltraJobIcon name={glyph} size={16} /></button>)}
    </div>}
    {item('external', t('Open in Chats'), () => { close(); openChat(chat).catch(reportError) })}
    {canBeBeyin(chat) && (chat.conductor
      ? <button type="button" role="menuitem" className="chat-mark-item ut-menu-beyin" disabled aria-disabled="true"><BeyinFace size={15} /><span>{t('The Beyin chat')}</span></button>
      : makeBeyin && <button type="button" role="menuitem" className="chat-mark-item ut-menu-beyin" onClick={() => { close(); makeBeyin() }}><BeyinFace size={15} /><span>{t('Make this the Beyin chat')}</span></button>)}
    <hr />
    {followed ? item('close', t('Stop following (the chat stays)'), () => { close(); unfollowChat(chat.id) })
      : item('plus', t('Follow in Ultra Tracking'), () => { close(); followChat(chat.id) })}
  </div>, document.body)
}
