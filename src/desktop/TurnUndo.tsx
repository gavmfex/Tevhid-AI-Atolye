import { useCallback, useEffect, useState } from 'react'
import type { ChatSession } from './types'
import { api, onServiceEvent } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'
import './checkpoints.css'

type TurnFile = { status: 'A' | 'M' | 'D' | string; path: string }
type Turn = {
  id: string; startedAt: string; endedAt: string; approximate: boolean; overlap: boolean
  counts: { added: number; modified: number; deleted: number }; files: TurnFile[]; total: number
  undone: { at: string; skipped: string[] } | null
}
type Turns = { project: { id: string; title: string } | null; entries: Turn[]; working: string[]; error?: string | null }
type Pending = { turn: Turn; action: 'undo' | 'redo'; files: number; skipped: string[] }

const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const when = (value: string) => {
  const date = new Date(value)
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${time}`
}
const fileName = (file: string) => file.split('/').pop() || file
const mark = { A: '+', M: '~', D: '−' } as Record<string, string>

/** "Undo this turn": checkpoints recorded around each agent turn in a project folder. */
export function TurnUndo({ session, showChanges }: { session: ChatSession; showChanges: () => void }) {
  const [turns, setTurns] = useState<Turns | null>(null)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const load = useCallback(() => api<Turns>(`/sessions/${encodeURIComponent(session.id)}/turns`).then(setTurns).catch(() => setTurns(null)), [session.id])
  useEffect(() => { void Promise.resolve().then(load) }, [load, session.activity])
  useEffect(() => onServiceEvent(event => { if (event.type === 'turns-changed' && event.sessionId === session.id) void load() }), [session.id, load])
  if (!turns?.project || !turns.entries.length) return null
  const working = session.activity === 'working'
  const latest = turns.entries.find(turn => !turn.undone)

  const ask = async (turn: Turn, action: 'undo' | 'redo') => {
    setNote('')
    if (action === 'redo') { setPending({ turn, action, files: turn.total - (turn.undone?.skipped.length || 0), skipped: [] }); return }
    setBusy(true)
    try {
      const preview = await api<{ files: number; skipped: string[] }>(`/sessions/${encodeURIComponent(session.id)}/turns/${turn.id}/undo`, { dryRun: true })
      setPending({ turn, action, files: preview.files, skipped: preview.skipped })
    } catch (error) { setNote(message(error)) } finally { setBusy(false) }
  }
  const run = async () => {
    if (!pending) return
    setBusy(true)
    try {
      const result = await api<{ restored: number; deleted: number; skipped: string[] }>(`/sessions/${encodeURIComponent(session.id)}/turns/${pending.turn.id}/${pending.action}`, {})
      setNote(pending.action === 'undo'
        ? t('Undone: {restored} restored, {deleted} removed.', { restored: result.restored, deleted: result.deleted }) + (result.skipped.length ? ' ' + t('{n} files changed later were kept.', { n: result.skipped.length }) : '')
        : t('The turn is back: {n} files.', { n: result.restored + result.deleted }))
      setPending(null)
      await load()
    } catch (error) { setNote(message(error)) } finally { setBusy(false) }
  }

  return <>
    <button className={`desk-icon turn-undo-button ${open ? 'active' : ''}`} onClick={() => { setOpen(value => !value); setPending(null) }}
      title={latest ? t('Undo a turn · last turn changed {n} files', { n: latest.total }) : t('Checkpoints of this chat')} aria-label={t('Checkpoints of this chat')} aria-expanded={open}>
      <Icon name="undo" size={15} />
    </button>
    {open && <div className="turn-panel" role="dialog" aria-label={t('Checkpoints of this chat')}>
      <header><strong>{t('Checkpoints')}</strong><small>{turns.project.title}</small><button className="desk-icon" onClick={() => setOpen(false)} aria-label={t('Close')}><Icon name="close" size={13} /></button></header>
      {pending ? <div className="turn-confirm">
        <p>{pending.action === 'undo'
          ? t('{n} files go back to how they were before this turn. Files you changed elsewhere stay as they are.', { n: pending.files })
          : t('{n} files return to how the agent left them.', { n: pending.files })}</p>
        {pending.skipped.length > 0 && <div className="turn-skipped"><span>{t('Changed again after this turn, so kept:')}</span><ul>{pending.skipped.slice(0, 8).map(file => <li key={file} title={file}>{fileName(file)}</li>)}</ul>{pending.skipped.length > 8 && <small>{t('and {n} more', { n: pending.skipped.length - 8 })}</small>}</div>}
        {pending.turn.overlap && <p className="turn-warning">{t('Another chat was working in this project at the same time; its changes may be included.')}</p>}
        <div className="turn-actions"><button className="desk-secondary" onClick={() => setPending(null)} disabled={busy}>{t('Cancel')}</button><button className="desk-primary" onClick={run} disabled={busy || working || !pending.files}>{pending.action === 'undo' ? t('Undo turn') : t('Redo turn')}</button></div>
      </div> : <ul className="turn-list">{turns.entries.slice(0, 10).map(turn => <li key={turn.id} className={turn.undone ? 'undone' : ''}>
        <div className="turn-row">
          <span className="turn-time">{when(turn.endedAt)}</span>
          <span className="turn-counts" title={t('{added} added · {modified} changed · {deleted} deleted', turn.counts)}>{turn.counts.added > 0 && <b className="added">+{turn.counts.added}</b>}{turn.counts.modified > 0 && <b className="modified">~{turn.counts.modified}</b>}{turn.counts.deleted > 0 && <b className="deleted">−{turn.counts.deleted}</b>}</span>
          {(turn.approximate || turn.overlap) && <span className="turn-flag" title={turn.overlap ? t('Another chat was working in this project at the same time; its changes may be included.') : t('The start of this turn was missed; earlier changes may be included.')}>!</span>}
          <button className="turn-action" disabled={busy || working} title={working ? t('Wait until the agent finishes.') : undefined} onClick={() => void ask(turn, turn.undone ? 'redo' : 'undo')}>{turn.undone ? t('Redo') : t('Undo')}</button>
        </div>
        <div className="turn-files" title={turn.files.map(file => `${mark[file.status] || file.status} ${file.path}`).join('\n')}>{turn.files.slice(0, 3).map(file => fileName(file.path)).join(', ')}{turn.total > 3 && ` +${turn.total - 3}`}</div>
      </li>)}</ul>}
      {working && !pending && <p className="turn-note">{t('Wait until the agent finishes.')}</p>}
      {turns.working.length > 0 && !working && <p className="turn-note">{t('Still working in this project: {names}', { names: turns.working.join(', ') })}</p>}
      {note && <p className="turn-note" role="status">{note}</p>}
      {turns.error && <p className="turn-note error">{t('Last checkpoint failed: {error}', { error: turns.error })}</p>}
      {!pending && <button className="turn-changes-link" onClick={() => { setOpen(false); showChanges() }}>{t('See the changes')} <Icon name="arrow" size={11} /></button>}
      <footer>{t('Kept for 14 days or 50 turns per chat. Local only, no tokens.')}</footer>
    </div>}
  </>
}
