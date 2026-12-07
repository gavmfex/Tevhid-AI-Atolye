import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ChatSession } from './types'
import { api, authHeaders, onServiceEvent } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'
import './checkpoints.css'

type ChangedFile = { path: string; status: 'A' | 'M' | 'D'; added: number; deleted: number; binary: boolean; image: boolean; review: 'accepted' | 'reverted' | null }
type Changes = { project: { id: string; title: string }; turn: string; undone: boolean; files: ChangedFile[]; turns: { id: string; endedAt: string; total: number; undone: boolean }[] }
type FileDiff = { path: string; status: string; image: boolean; binary: boolean; patch: string; truncated: boolean; size: { before: number | null; after: number | null } }
type Group = { file: ChangedFile; meta: ChangedFile | null }
type Line = { kind: 'hunk' | 'add' | 'del' | 'ctx' | 'note'; text: string; old?: number; new?: number }

const MAX_LINES = 5000
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const base = (id: string) => `/sessions/${encodeURIComponent(id)}/changes`
const split = (file: string) => { const index = file.lastIndexOf('/'); return { name: file.slice(index + 1), folder: index > 0 ? file.slice(0, index) : '' } }
const bytes = (value: number | null) => value === null ? '—' : value < 1024 ? `${value} B` : value < 1024 * 1024 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1024 / 1024).toFixed(1)} MB`
const when = (value: string) => {
  const date = new Date(value)
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${time}`
}
const statusLabel = (status: string) => status === 'A' ? t('Added') : status === 'D' ? t('Deleted') : t('Changed')

/** Unity keeps a .meta beside every asset: show it under its asset, undo them together. */
function groupFiles(files: ChangedFile[]): Group[] {
  const paths = new Set(files.map(file => file.path))
  const byPath = new Map(files.map(file => [file.path, file]))
  return files.filter(file => !(file.path.endsWith('.meta') && paths.has(file.path.slice(0, -5)))).map(file => ({ file, meta: byPath.get(`${file.path}.meta`) || null }))
}

function parsePatch(patch: string): Line[] {
  const lines: Line[] = []
  let oldLine = 0, newLine = 0
  for (const text of patch.split('\n')) {
    if (lines.length >= MAX_LINES) { lines.push({ kind: 'note', text: t('Only the first {n} lines are shown.', { n: MAX_LINES }) }); break }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text)
    if (hunk) { oldLine = Number(hunk[1]); newLine = Number(hunk[2]); lines.push({ kind: 'hunk', text }); continue }
    if (text.startsWith('\\')) continue
    if (text.startsWith('+')) lines.push({ kind: 'add', text: text.slice(1), new: newLine++ })
    else if (text.startsWith('-')) lines.push({ kind: 'del', text: text.slice(1), old: oldLine++ })
    else if (text.startsWith(' ')) lines.push({ kind: 'ctx', text: text.slice(1), old: oldLine++, new: newLine++ })
  }
  return lines
}

/** An image from the checkpoint store; the request needs the Workshop's token, so no plain <img src>. */
function CheckpointImage({ sessionId, turn, file, side }: { sessionId: string; turn: string; file: string; side: 'before' | 'after' }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState('')
  useEffect(() => {
    let current = '', live = true
    fetch(`/api${base(sessionId)}/blob?${new URLSearchParams({ turn, path: file, side })}`, { headers: authHeaders() })
      .then(async response => { if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || String(response.status)); return response.blob() })
      .then(blob => { if (!live) return; current = URL.createObjectURL(blob); setUrl(current) })
      .catch(error => { if (live) setFailed(message(error)) })
    return () => { live = false; if (current) URL.revokeObjectURL(current) }
  }, [sessionId, turn, file, side])
  return <figure className="changes-image"><figcaption>{side === 'before' ? t('Before') : t('After')}</figcaption>{url ? <img src={url} alt="" /> : <span>{failed || t('Loading…')}</span>}</figure>
}

function DiffBody({ sessionId, turn, file }: { sessionId: string; turn: string; file: ChangedFile }) {
  const [diff, setDiff] = useState<FileDiff | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    api<FileDiff>(`${base(sessionId)}/diff?${new URLSearchParams({ turn, path: file.path })}`).then(value => { if (live) { setDiff(value); setError('') } }).catch(reason => { if (live) setError(message(reason)) })
    return () => { live = false }
  }, [sessionId, turn, file.path, file.added, file.deleted, file.status])
  const lines = useMemo(() => diff ? parsePatch(diff.patch) : [], [diff])
  if (error) return <p className="changes-empty">{error}</p>
  if (!diff || diff.path !== file.path) return <p className="changes-empty">{t('Loading…')}</p>
  if (diff.image) return <div className="changes-images">
    {diff.size.before !== null && <CheckpointImage sessionId={sessionId} turn={turn} file={file.path} side="before" />}
    {diff.size.after !== null && <CheckpointImage sessionId={sessionId} turn={turn} file={file.path} side="after" />}
    <p className="changes-sizes">{bytes(diff.size.before)} → {bytes(diff.size.after)}</p>
  </div>
  if (diff.binary) return <p className="changes-empty">{t('Binary file · {before} → {after}', { before: bytes(diff.size.before), after: bytes(diff.size.after) })}</p>
  if (!lines.length) return <p className="changes-empty">{t('No content difference.')}</p>
  return <div className="changes-diff" role="table" aria-label={t('Line changes')}>
    {lines.map((line, index) => line.kind === 'hunk' || line.kind === 'note'
      ? <div key={index} className={`diff-line ${line.kind}`}><span className="diff-text">{line.text}</span></div>
      : <div key={index} className={`diff-line ${line.kind}`}><span className="diff-num">{line.old ?? ''}</span><span className="diff-num">{line.new ?? ''}</span><span className="diff-text">{line.text || ' '}</span></div>)}
    {diff.truncated && <div className="diff-line note"><span className="diff-text">{t('The change is too large to show in full; open the file to see the rest.')}</span></div>}
  </div>
}

/** "What did this chat change?": every file, its diff, and per-file undo or "reviewed". */
export function ChangesView({ session, close }: { session: ChatSession; close: () => void }) {
  const [turn, setTurn] = useState('all')
  const [changes, setChanges] = useState<Changes | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(() => api<Changes>(`${base(session.id)}?turn=${encodeURIComponent(turn)}`).then(value => { setChanges(value); setError('') }).catch(reason => setError(message(reason))), [session.id, turn])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  useEffect(() => onServiceEvent(event => { if (event.type === 'turns-changed' && event.sessionId === session.id) void load() }), [session.id, load])
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) }, [close])

  const groups = useMemo(() => groupFiles(changes?.files || []), [changes])
  const current = groups.find(group => group.file.path === selected || group.meta?.path === selected) || null
  const shown = current ? (current.meta?.path === selected ? current.meta : current.file) : null
  const working = session.activity === 'working'
  const locked = working || !!changes?.undone || busy
  const reviewed = changes?.files.filter(file => file.review).length || 0

  const act = async (action: 'revert' | 'restore' | 'accept' | 'unaccept', paths: string[], force = false) => {
    setBusy(true); setNote('')
    try {
      if (action === 'accept' || action === 'unaccept') await api(`${base(session.id)}/accept`, { paths, accepted: action === 'accept' })
      else if (action === 'restore') { const result = await api<{ restored: number; deleted: number }>(`${base(session.id)}/restore`, { paths }); setNote(t('Brought back: {n} files.', { n: result.restored + result.deleted })) }
      else {
        const result = await api<{ restored: number; deleted: number; conflicts: string[] }>(`${base(session.id)}/revert`, { turn, paths, force })
        if (result.conflicts.length && !force) { setConfirm(paths); return }
        setNote(t('Undone: {restored} restored, {deleted} removed.', { restored: result.restored, deleted: result.deleted }))
      }
      setConfirm(null)
      await load()
    } catch (reason) { setNote(message(reason)) } finally { setBusy(false) }
  }

  const paths = (group: Group) => [group.file.path, ...(group.meta ? [group.meta.path] : [])]
  const row = (file: ChangedFile, child = false) => {
    const { name, folder } = split(file.path)
    return <button key={file.path} className={`changes-row ${child ? 'child' : ''} ${selected === file.path ? 'selected' : ''} ${file.review || ''}`} onClick={() => { setSelected(file.path); setConfirm(null); setNote('') }} title={file.path}>
      <i className={`status-${file.status}`} title={statusLabel(file.status)}>{file.status === 'A' ? '+' : file.status === 'D' ? '−' : '~'}</i>
      <span className="changes-name"><b>{name}</b>{!child && folder && <small>{folder}</small>}</span>
      {file.binary ? <small className="changes-bin">{file.image ? t('image') : t('binary')}</small> : <span className="changes-lines">{file.added > 0 && <b className="added">+{file.added}</b>}{file.deleted > 0 && <b className="deleted">−{file.deleted}</b>}</span>}
      {file.review === 'accepted' && <span className="changes-mark" title={t('Reviewed')}>✓</span>}
      {file.review === 'reverted' && <span className="changes-mark" title={t('Undone')}>↶</span>}
    </button>
  }

  return <section className={`changes-view ${shown ? 'has-selection' : ''}`} aria-label={t('Changes in this chat')}>
    <header>
      <strong>{t('Changes')}</strong>
      {changes && <small>{changes.project.title}</small>}
      <select value={turn} onChange={event => { setTurn(event.target.value); setSelected(null); setConfirm(null) }} aria-label={t('Which changes')}>
        <option value="all">{t('Whole chat')}</option>
        {changes?.turns.map(item => <option key={item.id} value={item.id}>{t('Turn {time} · {n} files', { time: when(item.endedAt), n: item.total })}{item.undone ? ` · ${t('undone')}` : ''}</option>)}
      </select>
      <button className="desk-icon" onClick={close} aria-label={t('Close')} title={`${t('Close')} · Esc`}><Icon name="close" size={15} /></button>
    </header>
    {error ? <p className="changes-empty">{error}</p> : !changes ? <p className="changes-empty">{t('Loading…')}</p> : !groups.length ? <p className="changes-empty">{turn === 'all' ? t('This chat has not changed any files yet.') : t('This turn left no changed files.')}</p> : <div className="changes-columns">
      <nav className="changes-list" aria-label={t('Files this chat changed')}>
        <p className="changes-summary">{t('{n} files', { n: changes.files.length })}{reviewed > 0 && ` · ${t('{n} reviewed', { n: reviewed })}`}{changes.undone && ` · ${t('this turn was undone')}`}</p>
        {groups.slice(0, 500).map(group => <div key={group.file.path} className="changes-group">{row(group.file)}{group.meta && row(group.meta, true)}</div>)}
        {groups.length > 500 && <p className="changes-summary">{t('and {n} more', { n: groups.length - 500 })}</p>}
      </nav>
      <div className="changes-detail">
        {current && shown ? <>
          <div className="changes-detail-head">
            <button className="desk-icon changes-back" onClick={() => setSelected(null)} aria-label={t('Back to the file list')}><Icon name="back" size={14} /></button>
            <span className="changes-path" title={shown.path}>{shown.path}</span>
            <span className="changes-actions">
              {current.file.review === 'reverted'
                ? <button onClick={() => void act('restore', paths(current))} disabled={locked}>{t('Bring back')}</button>
                : <>
                  <button onClick={() => void act(current.file.review === 'accepted' ? 'unaccept' : 'accept', paths(current))} disabled={busy || !!changes.undone} aria-pressed={current.file.review === 'accepted'}>{current.file.review === 'accepted' ? t('Reviewed ✓') : t('Mark reviewed')}</button>
                  <button className="danger" onClick={() => void act('revert', paths(current))} disabled={locked} title={current.meta ? t('Also undoes its .meta file') : undefined}>{t('Undo file')}</button>
                </>}
            </span>
          </div>
          {confirm && <div className="changes-confirm" role="alert">
            <p>{t('This file was changed again after the agent. Undoing it also removes those later changes; you can bring them back afterwards.')}</p>
            <span><button onClick={() => setConfirm(null)} disabled={busy}>{t('Cancel')}</button><button className="danger" onClick={() => void act('revert', confirm, true)} disabled={locked}>{t('Undo anyway')}</button></span>
          </div>}
          {working && <p className="changes-note">{t('Wait until the agent finishes.')}</p>}
          {note && <p className="changes-note" role="status">{note}</p>}
          <DiffBody key={`${turn}:${shown.path}`} sessionId={session.id} turn={turn} file={shown} />
        </> : <p className="changes-empty">{t('Choose a file to see what changed.')}{note && <><br />{note}</>}</p>}
      </div>
    </div>}
  </section>
}
