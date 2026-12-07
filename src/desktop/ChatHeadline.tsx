import { useEffect, useState, type ReactNode } from 'react'
import type { ChatSession } from './types'
import { api, reportError, surface, useDesktop } from './client'
import { chatActivityLabel, chatPhase } from './chatActivity'
import { chatDragProps } from './chatDrag'
import ProjectMark from './ProjectMark'
import { placeOf, useChatProjects } from './chatProject'
import { t } from '../i18n'

/** The left of the Chats screen's single top bar (replaced the tab row, 2026-11-03; the side list
 * already tracks every chat): the open chat's status, project and name. Clicking the name renames
 * the chat, and so does F2 anywhere on the screen; `children` (the chat menu) sits right after it. */
export default function ChatHeadline({ session, children }: { session?: ChatSession; children?: ReactNode }) {
  const { repo, scratch } = useDesktop()
  const projects = useChatProjects()
  const [renaming, setRenaming] = useState<string | null>(null)
  const name = session?.name, shell = session?.agent === 'shell'
  useEffect(() => {
    if (name === undefined) return
    // A list row, a project name, the chat beside and text boxes answer for themselves; a plain terminal keeps the key.
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'F2' || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, select, .side-chat, .side-group-toggle, .chat-pane.secondary') || (shell && target?.closest('.xterm'))) return
      event.preventDefault(); event.stopPropagation(); setRenaming(name)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [name, shell])
  if (!session) return <div className="chat-headline" />
  const place = placeOf(session.cwd, projects, repo, scratch), project = place.project
  const save = () => {
    const name = (renaming || '').trim()
    setRenaming(null)
    if (name && name !== session.name) api(`/sessions/${session.id}`, { name }, 'PATCH').catch(reportError)
  }
  const phase = chatPhase(session), status = chatActivityLabel(session)
  // The bar drags the open chat: beside another one, or out of the window into its own.
  return <div className="chat-headline" data-chat-id={session.id} {...(surface !== 'chat' && renaming === null ? chatDragProps(session.id) : {})}>
    <span className="chat-headline-place" title={session.cwd}>{project && <ProjectMark entity={project} small />}<span>{place.title}</span></span>
    <svg className="chat-headline-sep" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
    {renaming !== null
      ? <input className="chat-headline-input" autoFocus value={renaming} maxLength={100} aria-label={t('Chat name')} onFocus={event => event.currentTarget.select()}
        onChange={event => setRenaming(event.target.value)} onBlur={save}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); save() } if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setRenaming(null) } }} />
      : <button className="chat-headline-name" onClick={() => setRenaming(session.name)} title={t('Rename chat')}>{session.name}</button>}
    {children}
    {phase !== 'done' && phase !== 'closed' && <span className={`chat-headline-status ${phase}`} title={status}><span className={`chat-tab-dot ${phase}`} aria-hidden="true" />{status}</span>}
  </div>
}
