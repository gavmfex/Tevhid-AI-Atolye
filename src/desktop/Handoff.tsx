import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, openWithDraft, reportError, selectChat, useDesktop } from './client'
import type { ChatSession } from './types'
import { AgentLogo, Icon } from './Icons'
import { t } from '../i18n'
import './handoff.css'

type HandoffResult = { pending?: boolean; file: string; prompt?: string; sessionId?: string; sent?: boolean }
export type HandoffSource = { sessionId: string } | { key: string; cwd: string }

const message = (error: unknown) => error instanceof Error ? error.message : String(error)

/**
 * "Hand over": the work of one conversation goes to another agent through a short note in the
 * project's .atolye/devir/ folder. The quick note costs no tokens; the agent-written one costs
 * the outgoing agent about 1–2K tokens.
 */
export function HandoffMenu({ source, canWrite }: { source: HandoffSource; canWrite: boolean }) {
  const { settings, connected } = useDesktop()
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState('codex')
  const [mode, setMode] = useState<'quick' | 'ai'>('quick')
  const [send, setSend] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  // The menu floats above everything, next to its button, so a scrolling panel cannot clip it.
  const [place, setPlace] = useState<React.CSSProperties>({})
  const toggle = () => {
    const rect = box.current?.getBoundingClientRect()
    if (rect && !open) {
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 288))
      setPlace(rect.bottom + 380 > window.innerHeight && rect.top > 380 ? { left, bottom: window.innerHeight - rect.top + 6 } : { left, top: rect.bottom + 6 })
    }
    setOpen(value => !value); setStatus('')
  }
  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node) && !pop.current?.contains(event.target as Node)) setOpen(false) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key) }
  }, [open])
  const copy = target === 'copy'
  const run = async () => {
    setBusy(true); setStatus('')
    try {
      const result = await api<HandoffResult>('/handoff', { source, target, mode: copy || !canWrite ? 'quick' : mode, send: !copy && send })
      if (result.pending) { setStatus(t('The chat is writing its handoff note. The new chat opens when it finishes.')); return }
      if (copy && result.prompt) {
        await navigator.clipboard.writeText(result.prompt).catch(() => {})
        setStatus(t('Copied. Paste it into the other app; the note is in {file}.', { file: result.file.split(/[\\/]/).slice(-3).join('/') }))
        return
      }
      if (result.sessionId) {
        setOpen(false)
        if (result.sent) { selectChat(result.sessionId); api(`/sessions/${result.sessionId}/focus`, {}).catch(reportError) } else openWithDraft(result.sessionId, result.prompt || '')
      }
    } catch (error) { setStatus(message(error)) } finally { setBusy(false) }
  }
  const roles = settings.roles || []
  return <div className="handoff" ref={box}>
    <button className="desk-icon" disabled={!connected} onClick={toggle} aria-expanded={open} title={t('Hand this work over to another AI')} aria-label={t('Hand over')}><Icon name="handoff" size={16} /></button>
    {open && createPortal(<div className="handoff-pop" ref={pop} style={place} role="dialog" aria-label={t('Hand over')}>
      <strong>{t('Who takes over?')}</strong>
      <div className="handoff-targets">
        {(['claude', 'codex'] as const).map(agent => <label key={agent}><input type="radio" name="handoff-target" checked={target === agent} onChange={() => setTarget(agent)} /><AgentLogo agent={agent} size={13} />{agent === 'claude' ? 'Claude' : 'Codex'}</label>)}
        {roles.map(role => <label key={role.id}><input type="radio" name="handoff-target" checked={target === `role:${role.id}`} onChange={() => setTarget(`role:${role.id}`)} /><AgentLogo agent={role.agent} size={13} />{role.name}</label>)}
        <label><input type="radio" name="handoff-target" checked={copy} onChange={() => setTarget('copy')} /><Icon name="external" size={13} />{t('Another app (copy)')}</label>
      </div>
      <strong>{t('Note')}</strong>
      <div className="handoff-modes">
        <label><input type="radio" name="handoff-mode" checked={mode === 'quick' || !canWrite || copy} onChange={() => setMode('quick')} /><span>{t('Quick note')}<small>{t('From the conversation file · 0 tokens')}</small></span></label>
        <label className={!canWrite || copy ? 'disabled' : ''} title={!canWrite ? t('Only a Workshop chat can write its own note.') : undefined}><input type="radio" name="handoff-mode" disabled={!canWrite || copy} checked={mode === 'ai' && canWrite && !copy} onChange={() => setMode('ai')} /><span>{t('The agent writes it')}<small>{t('Fuller: goals, decisions, next step · ≈1–2K tokens')}</small></span></label>
      </div>
      {!copy && <label className="handoff-send"><input type="checkbox" checked={send} onChange={event => setSend(event.target.checked)} />{t('Send the first message right away')}</label>}
      <button className="handoff-go" disabled={busy} onClick={() => void run()}>{busy ? t('Working…') : copy ? t('Write the note and copy') : t('Hand over')}</button>
      {status && <p className="handoff-status" role="status">{status}</p>}
    </div>, document.body)}
  </div>
}

/** The handoff button in a chat's header: only for Claude and Codex chats with a conversation. */
export function ChatHandoff({ session }: { session: ChatSession }) {
  if (!['claude', 'codex'].includes(session.agent) || !session.hasConversation) return null
  return <HandoffMenu source={{ sessionId: session.id }} canWrite={session.activity !== 'working'} />
}
