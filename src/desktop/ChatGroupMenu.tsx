import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'

/** Portal keeps the same menu visible beside both wide and collapsed lists, including near screen edges. */
export default function ChatGroupMenu({ at, title, close, children }: { at: { left: number; top: number }; title: string; close: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)
  const opener = useRef(document.activeElement as HTMLElement | null)
  useLayoutEffect(() => () => { if (opener.current?.isConnected) opener.current.focus() }, [])
  useLayoutEffect(() => {
    const element = panel.current
    if (!element) return
    const box = element.getBoundingClientRect()
    element.style.left = `${Math.max(8, Math.min(at.left, innerWidth - box.width - 8))}px`
    element.style.top = `${Math.max(8, Math.min(at.top, innerHeight - box.height - 8))}px`
    element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }, [at])
  return createPortal(<div ref={panel} className="side-menu side-group-menu side-group-popover" role="menu" aria-label={t('Options for {name}', { name: title })} style={{ left: at.left, top: at.top }} onClick={event => { event.stopPropagation(); close() }} onKeyDown={event => {
    if (event.key === 'Escape' || event.key === 'Tab') { if (event.key === 'Escape') event.preventDefault(); event.stopPropagation(); close(); return }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    event.preventDefault(); event.stopPropagation()
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length]?.focus()
  }}><div className="side-group-menu-title">{title}</div>{children}</div>, document.querySelector('.desktop-root') || document.body)
}
