import { useEffect, useRef, useState } from 'react'
import { api, reportError } from './client'
import type { ChatSession } from './types'
import { Icon } from './Icons'
import { chatViews, setChatView, useChatView } from './chatView'
import { t } from '../i18n'

// The toolbar menu holds view options and working-folder actions. The chat name lives in its tab;
// choosing Rename here temporarily opens an inline input.
export default function ChatTitle({ session }: { session: ChatSession }) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const view = useChatView()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false) } }
    window.addEventListener('pointerdown', away); window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', key, true) }
  }, [open])
  const save = () => {
    const name = (renaming || '').trim()
    setRenaming(null)
    if (name && name !== session.name) api(`/sessions/${session.id}`, { name }, 'PATCH').catch(reportError)
  }
  const copyPath = () => navigator.clipboard.writeText(session.cwd).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1400) }).catch(reportError)

  if (renaming !== null) return <input className="chat-title-input" autoFocus value={renaming} maxLength={100} aria-label={t('Chat name')}
    onChange={event => setRenaming(event.target.value)} onBlur={save}
    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); save() } if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setRenaming(null) } }} />
  return <div className="chat-title" ref={box}>
    <button className={`chat-title-caret${open ? ' active' : ''}`} onClick={() => setOpen(value => !value)} aria-haspopup="menu" aria-expanded={open} aria-label={t('Chat menu')} title={t('Chat menu')}><Icon name="down" size={12} /></button>
    {open && <div className="chat-title-menu" role="menu">
      {session.view === 'gui' && <>
        <h4>{t('View')} <kbd>Ctrl+O</kbd></h4>
        {chatViews.map(item => <button key={item.id} role="menuitemradio" aria-checked={view === item.id} onClick={() => { setChatView(item.id); setOpen(false) }}>
          <span><strong>{t(item.label)}</strong><small>{t(item.detail)}</small></span>{view === item.id && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>}
        </button>)}
        <hr />
        <button role="menuitem" onClick={() => { setOpen(false); window.dispatchEvent(new CustomEvent('atolye-chat-changes', { detail: { id: session.id } })) }}><span><strong>{t('Changes')}</strong><small>{t('Every file this chat changed, line by line')}</small></span></button>
        {session.agent === 'claude' && <button role="menuitem" onClick={() => { setOpen(false); window.dispatchEvent(new CustomEvent('atolye-chat-fork', { detail: { id: session.id } })) }}><span><strong>{t('Fork chat')}</strong><small>{t('A new chat goes on from a copy of this one')}</small></span></button>}
        {session.agent === 'claude' && <button role="menuitem" onClick={() => { setOpen(false); window.dispatchEvent(new CustomEvent('atolye-chat-tasks', { detail: { id: session.id } })) }}><span><strong>{t('Background tasks')}</strong><small>{t('Sub-agents and commands running inside this chat')}</small></span></button>}
      </>}
      <button role="menuitem" onClick={() => { setOpen(false); setRenaming(session.name) }}><span><strong>{t('Rename chat')}</strong></span></button>
      <button role="menuitem" onClick={() => { setOpen(false); api('/reveal', { path: session.cwd }).catch(reportError) }}><span><strong>{t('Show working folder')}</strong><small>{session.cwd}</small></span></button>
      <button role="menuitem" onClick={() => { setOpen(false); window.dispatchEvent(new Event('atolye-chat-keys')) }}><span><strong>{t('Keyboard shortcuts')}</strong></span><kbd>Ctrl+/</kbd></button>
      <button role="menuitem" onClick={copyPath}><span><strong>{copied ? t('Copied') : t('Copy folder path')}</strong></span></button>
    </div>}
  </div>
}
