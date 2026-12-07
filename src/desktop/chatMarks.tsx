import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { api, desktopState, reportError, useDesktop } from './client'
import type { BuiltInMark, ChatMark, ChatSession, ChatTagSettings } from './types'
import { Icon } from './Icons'
import { openChatLabels } from './ChatLabels'
import { t } from '../i18n'
import './chat-menu.css'

/** Review states are exclusive; Important and Reference can accompany any state. */
export const CHAT_MARKS: { id: ChatMark; label: string; hint: string; color: string; icon: string; tone: string; tag?: boolean; quiet?: boolean; name?: string; custom?: boolean; archived?: boolean }[] = [
  { id: 'green', label: 'Review approved', hint: 'Checked and accepted', color: '#5fcf8f', icon: 'check-circle', tone: 'green' },
  { id: 'yellow', label: 'Review later', hint: 'Come back to this chat later', color: '#f2c94c', icon: 'clock', tone: 'yellow' },
  { id: 'red', label: 'Needs changes', hint: 'There is something to fix', color: '#f0908a', icon: 'edit', tone: 'red' },
  { id: 'cyan', label: 'Try result', hint: 'You will try it, then approve it', color: '#2dd4bf', icon: 'flask', tone: 'cyan' },
  { id: 'blocked', label: 'Stuck', hint: 'Waiting on something outside: an asset, a decision or other work', color: '#ffc080', icon: 'blocked', tone: 'orange', quiet: true },
  { id: 'dropped', label: 'Dropped', hint: 'Given up on this', color: '#b7bfce', icon: 'dropped', tone: 'muted', quiet: true },
  { id: 'blue', label: 'Important', hint: 'Keep this chat in sight', color: '#b48cff', icon: 'star', tone: 'purple', tag: true },
  { id: 'reference', label: 'Reference chat', hint: 'Information to use again', color: '#93b8e8', icon: 'bookmark', tone: 'reference', tag: true },
]
/** Resolve presentation only; stored IDs, hints, single/multiple choice and issue actions stay fixed. The user's own marks follow the built-in ones of their kind. */
export const chatMarks = (tags = desktopState().settings.chatTags) => {
  const builtIn = CHAT_MARKS.map(mark => {
    const style = tags?.marks?.[mark.id as BuiltInMark]
    return style ? { ...mark, name: style.name, icon: style.glyph || mark.icon, tone: style.color || mark.tone, color: style.color ? `var(--tag-${style.color})` : mark.color } : mark
  })
  const custom = (tags?.customMarks || []).map(item => ({ id: item.id, label: item.name, hint: '', name: item.name, icon: item.glyph, tone: item.color, color: `var(--tag-${item.color})`, tag: item.id.startsWith('mf-'), quiet: true, custom: true, archived: item.archived }))
  return [...builtIn.filter(mark => !mark.tag), ...custom.filter(mark => !mark.tag), ...builtIn.filter(mark => mark.tag), ...custom.filter(mark => mark.tag)]
}
export const chatMarkName = (mark: typeof CHAT_MARKS[number]) => mark.name || t(mark.label)
export const chatMarkColor = (mark: typeof CHAT_MARKS[number]) => mark.color.startsWith('var(') ? mark.color : `var(--chat-mark-${mark.id}, ${mark.color})`

/** The flag strip of the chat list keeps its six; the two later states are reached through Filter. */
export const MARK_ORDER = CHAT_MARKS.filter(mark => !mark.quiet)
export const hasChatMark = (chat: ChatSession, id: ChatMark) => chat.mark === id || !!chat.tags?.some(tag => tag === id)
export const marksOf = (chat: ChatSession, tags?: ChatTagSettings) => chatMarks(tags).filter(mark => hasChatMark(chat, mark.id))
export const markOf = (chat: ChatSession) => marksOf(chat)[0]
export const setChatMark = (chat: ChatSession, mark: ChatMark | null) => {
  const definition = chatMarks().find(item => item.id === mark)
  const patch = mark === null ? { mark: null, clearTags: true }
    : definition?.tag ? { tag: mark, enabled: !hasChatMark(chat, mark) }
      : { mark: chat.mark === mark ? null : mark }
  return api(`/sessions/${chat.id}`, patch, 'PATCH').catch(reportError)
}

export function MarkIcon({ mark, size = 14 }: { mark: typeof CHAT_MARKS[number]; size?: number }) {
  const tags = useDesktop().settings.chatTags
  const current = chatMarks(tags).find(item => item.id === mark.id) || mark
  return <Icon name={current.icon} size={size} className={`chat-mark-glyph chat-mark-${current.id}`} style={{ color: chatMarkColor(current), flexShrink: 0 }} />
}

/** All selected labels are visible on rows and tabs, with names on hover and for screen readers. */
export function ChatMarks({ chat, size = 14 }: { chat: ChatSession; size?: number }) {
  const marks = marksOf(chat, useDesktop().settings.chatTags)
  return marks.length ? <span className="chat-marks">{marks.map(mark => <span key={mark.id} title={chatMarkName(mark)} aria-label={chatMarkName(mark)} className="chat-mark-icon"><MarkIcon mark={mark} size={size} /></span>)}</span> : null
}

/** `opener`: where the label picker opens for "Other labels", when the menu is not in the chat list or a chat's top. */
export function MarkMenuItems({ chat, after, onOther, opener: given }: { chat: ChatSession; after?: () => void; onOther?: () => void; opener?: HTMLElement | null }) {
  const marks = chatMarks(useDesktop().settings.chatTags).filter(mark => !mark.archived || hasChatMark(chat, mark.id))
  return <>
    {marks.map((mark, index) => {
      const on = hasChatMark(chat, mark.id)
      return <span className="chat-mark-entry" key={mark.id}>
        {mark.tag && !marks[index - 1]?.tag && <hr />}
        <button type="button" role={mark.tag ? 'menuitemcheckbox' : 'menuitemradio'} aria-checked={on} className={`chat-mark-item${on ? ' on' : ''}`} style={{ '--mc': chatMarkColor(mark) } as CSSProperties} title={t(mark.hint)} onClick={() => { void setChatMark(chat, mark.id); after?.() }}>
          <MarkIcon mark={mark} size={15} /><span>{chatMarkName(mark)}</span>{on && <Icon name="check" size={13} />}
        </button>
      </span>
    })}
    {chat.agent !== 'shell' && <button type="button" role="menuitem" className="chat-mark-item" onClick={event => { const opener = given !== undefined ? given : event.currentTarget.closest<HTMLElement>('[data-chat-id]')?.querySelector<HTMLElement>('.side-chat-more') ?? document.querySelector<HTMLElement>('.mark-picker-button'); after?.(); onOther?.(); openChatLabels({ chatId: chat.id, group: 'all', opener }) }}><Icon name="tag" size={15} /><span>{t('Other labels')}</span></button>}
    {marksOf(chat).length > 0 && <button type="button" role="menuitem" className="chat-mark-item" onClick={() => { void setChatMark(chat, null); after?.() }}><Icon name="close" size={15} /><span>{t('Clear marks')}</span></button>}
  </>
}

/** A compact label picker replaces the growing row of flags on result cards. */
export function MarkButtons({ chat, icons = false, marks = true }: { chat: ChatSession; icons?: boolean; marks?: boolean }) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState({ left: 8, top: 8 })
  const menuId = useId()
  const box = useRef<HTMLSpanElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return
    const anchor = button.current.getBoundingClientRect(), height = menu.current.offsetHeight
    setPosition({ left: Math.max(8, Math.min(anchor.left, window.innerWidth - 210)), top: Math.max(8, Math.min(anchor.bottom + 6, window.innerHeight - height - 8)) })
    menu.current.querySelector<HTMLButtonElement>('[aria-checked="true"],button')?.focus()
  }, [open])
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node) && !menu.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); button.current?.focus() } }
    const close = () => setOpen(false)
    document.addEventListener('pointerdown', dismiss); document.addEventListener('keydown', escape, true); window.addEventListener('resize', close); window.addEventListener('blur', close)
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape, true); window.removeEventListener('resize', close); window.removeEventListener('blur', close) }
  }, [open])
  return <span ref={box} className="mark-picker" onClick={event => event.stopPropagation()}>
    <button ref={button} type="button" className={`mark-picker-button${open ? ' on' : ''}`} aria-label={t('Chat labels')} title={t('Chat labels')} aria-haspopup="menu" aria-controls={open ? menuId : undefined} aria-expanded={open} onClick={() => setOpen(value => !value)} onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true) } }}>
      <Icon name="tag" size={14} />{!icons && <span>{t('Chat labels')}</span>}
    </button>
    {marks && <ChatMarks chat={chat} />}
    {open && createPortal(<div ref={menu} id={menuId} className="mark-picker-menu" role="menu" aria-label={t('Chat labels')} style={position} onKeyDown={event => {
      const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
      const index = items.indexOf(document.activeElement as HTMLButtonElement)
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault()
        items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length]?.focus()
      }
      if (event.key === 'Tab') setOpen(false)
    }}><MarkMenuItems chat={chat} onOther={() => setOpen(false)} /></div>, document.body)}
  </span>
}
