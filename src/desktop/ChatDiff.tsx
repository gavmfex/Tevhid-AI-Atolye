import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './Icons'
import { commentMessage, shortPath, type DiffComment, type FileChange, type Turn } from './chatChanges'
import { t } from '../i18n'

// Claude Code's diff pane beside a visual chat: the files a turn (or the whole chat) changed on the left, their
// lines on the right. A click on a line writes a comment there; Ctrl+Enter sends every comment as one message.

type Row = { key: string; kind: 'add' | 'del' | 'ctx' | 'gap'; text: string; old: number | null; next: number | null }

/** A file's lines, numbered when Claude Code said where the change is. */
function rowsOf(file: FileChange): Row[] {
  const rows: Row[] = []
  file.hunks.forEach((hunk, index) => {
    const numbered = hunk.oldStart > 0 || hunk.newStart > 0
    let old = hunk.oldStart, next = hunk.newStart
    if (index > 0 || numbered) rows.push({ key: `${index}`, kind: 'gap', text: numbered ? t('Line {n}', { n: hunk.newStart || hunk.oldStart }) : '', old: null, next: null })
    hunk.lines.forEach((line, at) => {
      const kind = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : 'ctx'
      rows.push({ key: `${index}:${at}`, kind, text: line.slice(1), old: numbered && kind !== 'add' ? old : null, next: numbered && kind !== 'del' ? next : null })
      if (kind !== 'add') old++
      if (kind !== 'del') next++
    })
  })
  return rows
}

export default function ChatDiff({ turns, all, scope, setScope, cwd, comments, setComments, send, openFile, close }: {
  turns: Turn[]; all: FileChange[]; scope: string; setScope: (scope: string) => void; cwd: string
  comments: DiffComment[]; setComments: (update: (current: DiffComment[]) => DiffComment[]) => void
  send: (text: string) => Promise<boolean>; openFile: (path: string, line: number | null) => void; close: () => void
}) {
  const turn = turns.find(item => item.id === scope)
  const files = scope === 'all' ? all : turn?.changes || []
  const [picked, setPicked] = useState<string | null>(null)
  const file = files.find(item => item.path === picked) || files[0] || null
  const rows = useMemo(() => file ? rowsOf(file) : [], [file])
  const [writing, setWriting] = useState<{ key: string; text: string } | null>(null)
  const [sending, setSending] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => { body.current?.scrollTo({ top: 0 }) }, [file?.path, scope])
  const keyOf = (row: Row) => `${file?.path}|${row.key}`
  const add = (row: Row, text: string) => {
    if (!file || !text.trim()) return
    setComments(current => [...current, { id: keyOf(row), path: file.path, line: row.next ?? row.old, kind: row.kind === 'gap' ? 'ctx' : row.kind, code: row.text, text: text.trim() }])
    setWriting(null)
  }
  const sendAll = async () => {
    if (!comments.length || sending) return
    setSending(true)
    if (await send(commentMessage(comments, cwd))) setComments(() => [])
    setSending(false)
  }
  const sendRef = useRef(sendAll)
  useEffect(() => { sendRef.current = sendAll })
  const pane = useRef<HTMLElement>(null)
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.ctrlKey && event.key === 'Enter' && pane.current?.contains(document.activeElement)) { event.preventDefault(); void sendRef.current() } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

  return <section ref={pane} className="agent-diffpane" aria-label={t('Changes')}>
    <header className="agent-side-head">
      <strong>{t('Changes')}</strong>
      <select value={scope} onChange={event => { setScope(event.target.value); setPicked(null); setWriting(null) }} aria-label={t('Which changes')}>
        {turns.map((item, index) => <option key={item.id} value={item.id}>{t('Turn {n}', { n: index + 1 })}{item.prompt ? ` · ${item.prompt.slice(0, 40)}` : ''} · +{item.added} −{item.deleted}</option>)}
        <option value="all">{t('Whole chat')}</option>
      </select>
      <button className="desk-icon" onClick={close} title={`${t('Close')} · Esc`} aria-label={t('Close')}><Icon name="close" size={14} /></button>
    </header>
    {!files.length ? <p className="agent-side-empty">{t('No file changes in this chat yet.')}</p> : <div className="agent-diff-columns">
      <nav className="agent-diff-files" aria-label={t('Files this turn changed')}>
        {files.map(item => { const shown = shortPath(item.path, cwd), name = shown.split('/').pop(), folder = shown.slice(0, shown.length - (name?.length || 0)).replace(/\/$/, ''); const notes = comments.filter(comment => comment.path === item.path).length
          return <button key={item.path} className={item === file ? 'active' : ''} onClick={() => { setPicked(item.path); setWriting(null) }} title={item.path}>
            <span><b>{name}</b>{folder && <small>{folder}</small>}</span>
            {notes > 0 && <i className="agent-diff-notes" title={t('{n} comments', { n: notes })}>{notes}</i>}
            <em><b className="added">+{item.added}</b> <b className="deleted">−{item.deleted}</b></em>
          </button> })}
      </nav>
      {file && <div className="agent-diff-file">
        <div className="agent-diff-path">
          <button onClick={() => openFile(file.path, rows.find(row => row.next)?.next ?? null)} title={t('Open the file')}>{shortPath(file.path, cwd)}</button>
          {file.created && <span className="agent-diff-new">{t('new')}</span>}
          <em><b className="added">+{file.added}</b> <b className="deleted">−{file.deleted}</b></em>
        </div>
        <div className="agent-diff-lines" ref={body} role="table" aria-label={t('Line changes')}>
          {rows.map(row => {
            if (row.kind === 'gap') return <div key={row.key} className="agent-diff-gap">{row.text || '⋯'}</div>
            const own = comments.filter(comment => comment.id === keyOf(row))
            return <div key={row.key}>
              <button className={`agent-diff-line ${row.kind}${writing?.key === keyOf(row) ? ' writing' : ''}`} onClick={() => setWriting({ key: keyOf(row), text: '' })} title={t('Comment on this line')}>
                <span className="num">{row.old ?? ''}</span><span className="num">{row.next ?? ''}</span><span className="sign">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}</span><span className="code">{row.text || ' '}</span>
              </button>
              {own.map((comment, index) => <div key={index} className="agent-diff-comment"><p>{comment.text}</p><button className="desk-icon" onClick={() => setComments(current => current.filter(item => item !== comment))} title={t('Remove comment')} aria-label={t('Remove comment')}><Icon name="close" size={12} /></button></div>)}
              {writing?.key === keyOf(row) && <div className="agent-diff-write">
                <textarea autoFocus rows={2} value={writing.text} placeholder={t('What should change here? Enter adds the comment')} aria-label={t('Comment on this line')}
                  onChange={event => setWriting({ key: writing.key, text: event.target.value })}
                  onKeyDown={event => {
                    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setWriting(null) }
                    else if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.nativeEvent.isComposing) { event.preventDefault(); add(row, writing.text) }
                  }} />
                <span><button onClick={() => setWriting(null)}>{t('Cancel')}</button><button className="primary" disabled={!writing.text.trim()} onClick={() => add(row, writing.text)}>{t('Add comment')}</button></span>
              </div>}
            </div>
          })}
          {file.cut && <p className="agent-diff-gap">{t('Only the first lines of this change are shown.')}</p>}
          {!file.numbered && <p className="agent-diff-gap">{t('Line numbers are not known for some of these edits.')}</p>}
        </div>
      </div>}
    </div>}
    {comments.length > 0 && <footer className="agent-diff-send">
      <span>{t('{n} comments', { n: comments.length })}</span>
      <button onClick={() => setComments(() => [])} disabled={sending}>{t('Clear')}</button>
      <button className="primary" onClick={() => void sendAll()} disabled={sending}>{t('Send comments')} <kbd>Ctrl+Enter</kbd></button>
    </footer>}
  </section>
}
