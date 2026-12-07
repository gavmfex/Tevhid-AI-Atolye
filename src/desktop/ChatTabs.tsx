import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AgentInfo, ChatSession } from './types'
import { api, reportError } from './client'
import { chatActivityLabel, chatPhase } from './chatActivity'
import { Icon } from './Icons'
import SessionLogo from './SessionLogo'
import { t } from '../i18n'
import { ChatMarks, chatMarkColor, markOf } from './chatMarks'
import ChatMenu from './ChatMenu'
import { endChatDrag, moveChatDrag } from './chatDrag'
import ProjectMark from './ProjectMark'
import { projectOf, useChatProjects } from './chatProject'

type Drag = { id: string; pinned: boolean; startX: number; startY: number; moving: boolean }
type Drop = { id: string; position: 'before' | 'after' }

export default function ChatTabs({ items, selectedId, agents, choose, close, beside }: {
  items: ChatSession[]; selectedId?: string; agents: AgentInfo[]; choose: (id: string) => void; close: (id: string) => void
  /** Ctrl+click: the tab opens beside the chat in view. */
  beside?: (id: string) => void
}) {
  // Each tab carries its project's badge, so chats of different projects can be told apart.
  const projects = useChatProjects()
  const gesture = useRef<Drag | null>(null)
  const drop = useRef<Drop | null>(null)
  const suppressClick = useRef(false)
  const [dragging, setDragging] = useState<{ id: string; x: number; y: number } | null>(null)
  const [target, setTarget] = useState<Drop | null>(null)
  // One scrolling row: the wheel scrolls it sideways, the edges fade where tabs are hidden,
  // and the selected tab is brought into view.
  const strip = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const measure = useCallback(() => {
    const element = strip.current
    if (!element) return
    const left = element.scrollLeft > 2, right = element.scrollLeft + element.clientWidth < element.scrollWidth - 2
    setEdges(current => current.left === left && current.right === right ? current : { left, right })
  }, [])
  useEffect(() => {
    const element = strip.current
    if (!element) return
    const observer = new ResizeObserver(measure); observer.observe(element)
    const wheel = (event: WheelEvent) => { if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && element.scrollWidth > element.clientWidth) { event.preventDefault(); element.scrollLeft += event.deltaY } }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => { observer.disconnect(); element.removeEventListener('wheel', wheel) }
  }, [measure])
  useLayoutEffect(() => {
    strip.current?.querySelector<HTMLElement>(`[data-chat-tab="${selectedId}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    measure()
  }, [selectedId, items.length, measure])
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const menuChat = menu ? items.find(item => item.id === menu.id) : undefined
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  function rename(event?: React.FormEvent) {
    event?.preventDefault()
    if (!renaming) return
    const item = items.find(chat => chat.id === renaming.id), name = renaming.name.trim()
    setRenaming(null)
    if (item && name && name !== item.name) api(`/sessions/${item.id}`, { name }, 'PATCH').catch(reportError)
  }
  const clear = () => { gesture.current = null; drop.current = null; setDragging(null); setTarget(null); endChatDrag(false) }
  const clearRef = useRef(clear)
  useEffect(() => { clearRef.current = clear })
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape') clearRef.current() }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [])
  function begin(event: React.PointerEvent<HTMLButtonElement>, item: ChatSession) {
    if (event.button !== 0) return
    suppressClick.current = false
    gesture.current = { id: item.id, pinned: item.pinned, startX: event.clientX, startY: event.clientY, moving: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function move(event: React.PointerEvent<HTMLButtonElement>) {
    const current = gesture.current
    if (!current) return
    if (!current.moving && Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < 6) return
    current.moving = true; suppressClick.current = true
    setDragging({ id: current.id, x: event.clientX, y: event.clientY })
    const element = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-chat-tab]')
    const item = items.find(item => item.id === element?.dataset.chatTab)
    let next: Drop | null = null
    if (element && item && item.id !== current.id && item.pinned === current.pinned) {
      const rect = element.getBoundingClientRect()
      next = { id: item.id, position: event.clientX >= rect.left + rect.width / 2 ? 'after' : 'before' }
    }
    drop.current = next; setTarget(next)
    // Off the strip the tab may be dropped on the chat area to open side by side.
    if (!element?.closest('.chat-tabs') && !document.elementFromPoint(event.clientX, event.clientY)?.closest('.chat-tabs')) moveChatDrag(current.id, event.clientX, event.clientY)
    else endChatDrag(false)
  }
  function finish() {
    const current = gesture.current, destination = drop.current
    // Released off the strip: the chat area takes it if the pointer is over it.
    if (current?.moving && !destination) endChatDrag(true)
    clear()
    if (current?.moving && destination) api(`/sessions/${current.id}/reorder`, { targetId: destination.id, position: destination.position }).catch(reportError)
  }
  const dragged = items.find(item => item.id === dragging?.id)
  return <div ref={strip} onScroll={measure} className={`chat-tabs ${dragging ? 'is-reordering' : ''}${edges.left ? ' fade-left' : ''}${edges.right ? ' fade-right' : ''}`} role="tablist" aria-label={t('Agent chats')}>
    {items.map(item => { const mark = markOf(item), project = projectOf(item.cwd, projects); return renaming?.id === item.id ? <form key={item.id} data-chat-tab={item.id} className="chat-tab selected renaming" onSubmit={rename}>
      <span style={{ color: agents.find(a => a.id === item.agent)?.color }}><SessionLogo session={item} /></span>
      <input autoFocus value={renaming.name} maxLength={100} onFocus={event => event.currentTarget.select()} onChange={event => setRenaming({ id: item.id, name: event.target.value })} onBlur={() => rename()} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setRenaming(null) } }} aria-label={t('Chat name')} />
    </form> : <div key={item.id} data-chat-tab={item.id} data-mark={mark?.id} onContextMenu={event => { event.preventDefault(); setMenu({ id: item.id, x: event.clientX, y: event.clientY }) }} onDoubleClick={() => setRenaming({ id: item.id, name: item.name })} className={`chat-tab ${selectedId === item.id ? 'selected' : ''} ${item.tabColor ? 'has-color' : ''} ${dragging?.id === item.id ? 'dragging' : ''} ${target?.id === item.id ? `drop-${target.position}` : ''}`} style={{ '--tab-accent': item.tabColor || 'var(--accent)', ...(mark ? { '--mark': chatMarkColor(mark) } : {}) } as React.CSSProperties}>
      <button role="tab" aria-selected={selectedId === item.id} onClick={event => { if (!suppressClick.current || event.detail === 0) { if ((event.ctrlKey || event.metaKey) && beside) beside(item.id); else choose(item.id) } }} onPointerDown={event => begin(event, item)} onPointerMove={move} onPointerUp={finish} onPointerCancel={clear} onLostPointerCapture={clear}
        className="chat-tab-select" aria-label={`${item.name} · ${chatActivityLabel(item)}`} title={`${agents.find(a => a.id === item.agent)?.label} · ${item.name}\n${chatActivityLabel(item)}\n${item.pinned ? t('Drag to reorder pinned tabs') : t('Drag to reorder unpinned tabs')}\n${item.cwd}`}>
        <span className={`chat-tab-dot ${chatPhase(item)}`} aria-hidden="true" /><span style={{ color: agents.find(a => a.id === item.agent)?.color }}><SessionLogo session={item} /></span>{project && <ProjectMark entity={project} small />}<span className="chat-tab-name">{item.name}</span><ChatMarks chat={item} />{item.pinned && <span className="tab-pinned" title={t('Pinned in History')}><Icon name="pin" size={11} /></span>}
      </button>
      <button className="chat-tab-close" onClick={() => close(item.id)} aria-label={t('Close {name}', { name: item.name })} title={t('Close tab · keep in History')}><Icon name="close" size={12} /></button>
    </div> })}
    {menuChat && <ChatMenu chat={menuChat} x={menu!.x} y={menu!.y} close={closeMenu} rename={() => setRenaming({ id: menuChat.id, name: menuChat.name })} />}
    {dragging && dragged && <div className="chat-tab-ghost" style={{ left: dragging.x + 13, top: dragging.y + 13, color: dragged.tabColor || 'var(--text)' }} aria-hidden="true"><SessionLogo session={dragged} /><span>{dragged.name}</span>{dragged.pinned && <Icon name="pin" size={12} />}</div>}
  </div>
}
