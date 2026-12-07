import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from './client'
import type { Preview } from './types'
import { Icon } from './Icons'
import { attachPaths, copyText, openInEditor } from './chatPaths'
import { t } from '../i18n'
import { ZoomImage } from '../components/ImagePreview'

// Claude Code's file pane beside a visual chat: the file a path in the chat points at, at its line. Text can be
// edited and saved (not over a newer copy on disk without asking); pictures, videos, HTML and PDF show as they are.

const LINE = 18
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

export default function ChatFile({ chatId, path, line, close }: { chatId: string; path: string; line: number | null; close: () => void }) {
  const [file, setFile] = useState<Preview | null>(null)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)
  const [note, setNote] = useState('')
  const body = useRef<HTMLDivElement>(null)
  const load = () => api<Preview>(`/preview?path=${encodeURIComponent(path)}`).then(value => { setFile(value); setError('') }, reason => setError(message(reason)))
  useEffect(() => { void load() }, [path]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!note) return; const timer = window.setTimeout(() => setNote(''), 2500); return () => clearTimeout(timer) }, [note])
  // The line the agent named comes into view, a few lines below the top.
  useLayoutEffect(() => { if (file?.kind === 'text' && line && draft === null) body.current?.scrollTo({ top: Math.max(0, (line - 4) * LINE) }) }, [file, line, draft])
  const save = async (force = false) => {
    if (!file || draft === null) return
    try {
      const revision = force ? (await api<Preview>(`/preview?path=${encodeURIComponent(file.path)}`)).revision : file.revision
      const saved = await api<Preview>('/files/text', { path: file.path, text: draft, revision })
      setFile(saved); setDraft(null); setConflict(false); setNote(t('Saved')); window.setTimeout(() => body.current?.focus())
    } catch (reason) {
      if ((reason as { status?: number }).status === 409 || /changed on disk|diskte değişti/.test(message(reason))) setConflict(true)
      else setNote(message(reason))
    }
  }
  const leave = () => { if (draft === null || draft === file?.text || window.confirm(t('Close without saving your changes?'))) close() }
  const name = path.split(/[\\/]/).pop() || path
  const lines = file?.kind === 'text' ? (file.text || '').split('\n') : []

  return <section className="agent-file" aria-label={name} onKeyDown={event => {
    if (event.key === 'Escape' && draft === null) { event.stopPropagation(); close() }
    if (event.ctrlKey && event.key === 's' && draft !== null) { event.preventDefault(); void save() }
  }}>
    <header className="agent-side-head">
      <Icon name="files" size={14} />
      <span className="agent-file-name"><strong>{name}</strong><button onClick={() => copyText(file?.path || path).then(() => setNote(t('Path copied')), () => {})} title={t('Copy the full path')}>{file?.path || path}</button></span>
      {file?.kind === 'text' && draft === null && <button className="desk-icon" onClick={() => setDraft(file.text || '')} title={t('Edit')} aria-label={t('Edit')}><Icon name="edit" size={14} /></button>}
      <button className="desk-icon" onClick={() => attachPaths(chatId, [file?.path || path])} title={t('Add to chat')} aria-label={t('Add to chat')}><Icon name="attach" size={14} /></button>
      <button className="desk-icon" onClick={() => void openInEditor({ path: file?.path || path, line })} title={t('Open in desktop app')} aria-label={t('Open in desktop app')}><Icon name="external" size={14} /></button>
      <button className="desk-icon" onClick={() => void api('/reveal', { path: file?.path || path }).catch(reason => setNote(message(reason)))} title={t('Show in Explorer')} aria-label={t('Show in Explorer')}><Icon name="folder" size={14} /></button>
      <button className="desk-icon" onClick={leave} title={`${t('Close')} · Esc`} aria-label={t('Close')}><Icon name="close" size={14} /></button>
    </header>
    {note && <p className="agent-file-note" role="status">{note}</p>}
    {conflict && <div className="agent-file-conflict" role="alert">
      <p>{t('This file changed on disk after you opened it.')}</p>
      <span><button onClick={() => { setDraft(null); setConflict(false); void load() }}>{t('Discard mine and reload')}</button><button className="primary" onClick={() => void save(true)}>{t('Save mine over it')}</button></span>
    </div>}
    {error ? <p className="agent-side-empty">{error}</p> : !file ? <p className="agent-side-empty">{t('Loading…')}</p>
      : file.kind === 'text' ? draft !== null ? <div className="agent-file-edit">
        <textarea value={draft} onChange={event => setDraft(event.target.value)} spellCheck={false} autoFocus aria-label={t('Edit')} />
        <footer><span>{draft === file.text ? t('No changes') : t('Not saved')}</span><button onClick={() => { setDraft(null); setConflict(false) }}>{t('Discard')}</button><button className="primary" onClick={() => void save()} disabled={draft === file.text}>{t('Save')} <kbd>Ctrl+S</kbd></button></footer>
      </div> : <div className="agent-file-text" ref={body} tabIndex={0}>
        <pre className="agent-file-gutter" aria-hidden="true">{lines.map((_, index) => index + 1).join('\n')}</pre>
        <pre className="agent-file-code">{file.text}</pre>
        {line && line <= lines.length && <i className="agent-file-mark" style={{ top: 8 + (line - 1) * LINE }} />}
      </div>
      : file.kind === 'image' ? <div className="agent-file-media"><ZoomImage src={file.url} alt={name} path={file.path} /></div>
      : file.kind === 'video' ? <div className="agent-file-media"><video src={file.url} controls /></div>
      : file.kind === 'audio' ? <div className="agent-file-media"><audio src={file.url} controls /></div>
      : file.kind === 'document' ? <iframe className="agent-file-page" src={file.url} title={name} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads" />
      : <div className="agent-side-empty"><p>{file.reason}</p><button onClick={() => void openInEditor({ path: file.path, line })}>{t('Open in desktop app')}</button></div>}
  </section>
}
