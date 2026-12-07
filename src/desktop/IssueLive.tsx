import { useEffect, useState } from 'react'
import { t } from '../i18n'
import type { ChatSession } from './types'
import { api, reportError } from './client'
import './issue-live.css'

// A to-do item's latest chat, live (2026-10-24): on its row whether the AI is working, waits for the
// user or finished unseen; on its page also the result line of the last answer and the files the chat
// changed (desktop/service/server.mjs /api/issues/:id/live, read from the chat's checkpoints).

type LiveKind = 'working' | 'waiting' | 'unseen' | 'idle' | 'closed'
interface Live { chat: string | null; result: string; files: { path: string; status: 'A' | 'M' | 'D' }[]; total: number }

const LABEL: Record<LiveKind, string> = { working: 'The AI is working', waiting: 'Waits for you', unseen: 'Finished, not seen yet', idle: 'Chat is idle', closed: 'Chat is closed' }
const SHORT: Partial<Record<LiveKind, string>> = { working: 'Working', waiting: 'Waits for you', unseen: 'Finished' }
const STATUS: Record<string, string> = { A: 'Added', M: 'Changed', D: 'Deleted' }

/** The item's newest chat that is still in the Workshop, and how it stands. */
function liveOf(chats: { id: string }[], sessions: ChatSession[]): { kind: LiveKind; session: ChatSession | null } | null {
  if (!chats.length) return null
  const session = [...chats].reverse().map(chat => sessions.find(item => item.id === chat.id)).find(Boolean) || null
  if (!session || session.open === false) return { kind: 'closed', session }
  const kind: LiveKind = session.activity === 'working' ? 'working' : session.activity === 'waiting' || session.attention ? 'waiting' : session.unread ? 'unseen' : 'idle'
  return { kind, session }
}

/** The row's small mark: only while there is something to see (working, waiting, finished unseen). */
export function LiveMark({ chats, sessions }: { chats: { id: string }[]; sessions: ChatSession[] }) {
  const live = liveOf(chats, sessions)
  if (!live || !SHORT[live.kind]) return null
  return <span className={`lin-live ${live.kind}`} title={`${t(LABEL[live.kind])}${live.session ? ` · ${live.session.name}` : ''}`}><i />{t(SHORT[live.kind]!)}</span>
}

/** The item page's "Latest state": the chat's state, its result line and the files it changed. */
export function LivePanel({ issueId, chats, sessions }: { issueId: string; chats: { id: string }[]; sessions: ChatSession[] }) {
  const live = liveOf(chats, sessions)
  const [data, setData] = useState<Live | null>(null)
  // Read again when the chat finishes a turn or another chat is linked.
  const version = live?.session ? `${live.session.id}:${live.session.completionVersion}:${live.kind === 'working'}` : String(chats.length)
  useEffect(() => {
    let current = true
    api<Live>(`/issues/${issueId}/live`).then(value => { if (current) setData(value) }).catch(() => { if (current) setData(null) })
    return () => { current = false }
  }, [issueId, version])
  if (!live) return null
  const files = data?.files || []
  const open = () => live.session && api(`/sessions/${live.session.id}/focus`, {}).catch(reportError)
  return <section className="lin-live-panel">
    <h3><span className={`lin-live ${live.kind}`}><i />{t(LABEL[live.kind])}</span>
      {live.session && live.kind !== 'closed' && <button type="button" className="lin-ghost" onClick={open}>{t('Open the chat')}</button>}</h3>
    {data?.result && <p className="lin-live-result">{data.result}</p>}
    {files.length > 0 && <>
      <h4>{t('Files it changed ({count})', { count: data!.total })}</h4>
      <ul>{files.slice(0, 12).map(file => <li key={file.path} title={file.path}><b className={`st-${file.status}`}>{t(STATUS[file.status] || 'Changed')}</b><span>{file.path.split('/').pop()}</span><small>{file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : ''}</small></li>)}</ul>
      {data!.total > 12 && <small className="lin-live-more">{t('and {n} more; the chat\'s Changes view lists them all', { n: data!.total - 12 })}</small>}
    </>}
    {data && !data.result && !files.length && live.kind !== 'working' && <small className="lin-live-more">{t('No result line or changed files yet.')}</small>}
  </section>
}
