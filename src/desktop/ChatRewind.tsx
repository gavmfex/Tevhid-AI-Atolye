import { useEffect, useRef, useState } from 'react'
import { api } from './client'
import { relativeTime } from './chatChoices'
import { t } from '../i18n'

// Claude Code's rewind menu (Esc Esc, or the rewind button on a message): pick one of your messages,
// then go back to just before it with the code and the conversation, the conversation only, or the
// code only. The files come from Claude Code's own copies, taken before each edit; changes made by
// commands are not among them. Going back in the conversation puts the message back in the box.

export type RewindPrompt = { id: string; text: string; at: string }
type Preview = { state: 'loading' } | { state: 'none'; text: string } | { state: 'ready'; counted: boolean; files: string[]; insertions: number; deletions: number }
type Action = 'both' | 'conversation' | 'code'

const firstLine = (text: string) => { const line = text.trim().split('\n')[0]; return line.length > 140 ? `${line.slice(0, 139)}…` : line }

export default function ChatRewind({ chatId, prompts, startAt, close, done }: {
  chatId: string; prompts: RewindPrompt[]
  /** Opened from a message: its actions show at once. */
  startAt: string | null
  close: () => void
  /** A short note on what happened, shown in the chat. */
  done: (note: string) => void
}) {
  const [picked, setPicked] = useState<string | null>(startAt)
  const [cursor, setCursor] = useState(() => Math.max(0, prompts.length - 1))
  const [preview, setPreview] = useState<Preview>({ state: 'loading' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const prompt = prompts.find(item => item.id === picked) || null
  const [now] = useState(() => Date.now())

  useEffect(() => { box.current?.focus() }, [picked])
  useEffect(() => {
    if (!picked) return
    let live = true
    void Promise.resolve().then(() => { if (live) setPreview({ state: 'loading' }) })
    api<{ counted: boolean; files?: string[]; insertions?: number; deletions?: number }>(`/gui/${chatId}/rewind`, { files: true, dryRun: true, messageId: picked })
      .then(value => { if (live) setPreview({ state: 'ready', counted: value.counted, files: value.files || [], insertions: value.insertions || 0, deletions: value.deletions || 0 }) })
      .catch(reason => { if (live) setPreview({ state: 'none', text: reason instanceof Error ? reason.message : String(reason) }) })
    return () => { live = false }
  }, [chatId, picked])

  // The code can go back when Claude kept copies from this message on and something changed since.
  const code = preview.state === 'ready' && (!preview.counted || preview.files.length > 0)
  const actions: { id: Action; label: string; detail: string }[] = [
    ...(code ? [{ id: 'both' as const, label: t('Restore code and conversation'), detail: t('Files and chat go back to just before this message') }] : []),
    { id: 'conversation', label: t('Restore conversation'), detail: t('The chat goes back; files stay as they are now') },
    ...(code ? [{ id: 'code' as const, label: t('Restore code'), detail: t('Files go back; the chat stays as it is') }] : []),
  ]
  async function run(action: Action) {
    if (!prompt || busy) return
    setBusy(true); setError('')
    try {
      const result = await api<{ skipped?: number }>(`/gui/${chatId}/rewind`, action === 'conversation' ? { messageId: prompt.id } : { files: true, conversation: action === 'both', messageId: prompt.id })
      const files = preview.state === 'ready' && preview.counted ? preview.files.length : 0
      done(action === 'conversation' ? t('The chat went back; the message is in the box again.')
        : action === 'both' ? t('Files and chat went back; the message is in the box again.')
        : files ? t('{count} files went back.', { count: files }) + (result.skipped ? ` ${t('{count} linked files were skipped.', { count: result.skipped })}` : '') : t('The files went back.'))
      close()
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); setBusy(false) }
  }
  const keyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (picked && !startAt) setPicked(null); else close(); return }
    if (!picked) {
      if (event.key === 'ArrowUp') { event.preventDefault(); setCursor(index => Math.max(0, index - 1)) }
      if (event.key === 'ArrowDown') { event.preventDefault(); setCursor(index => Math.min(prompts.length - 1, index + 1)) }
      if (event.key === 'Enter' && prompts[cursor]) { event.preventDefault(); setPicked(prompts[cursor].id) }
      return
    }
    const digit = Number(event.key)
    if (digit >= 1 && digit <= actions.length && preview.state !== 'loading') { event.preventDefault(); void run(actions[digit - 1].id) }
  }

  return <div className="agent-rewind" ref={box} tabIndex={-1} role="dialog" aria-label={t('Rewind')} onKeyDown={keyDown}>
    <header><strong>{t('Rewind')}</strong><small>{picked ? t('Where should the chat go back to?') : t('Pick the message to go back to · ↑↓ and Enter')}</small><button className="desk-icon" onClick={close} title={t('Close')} aria-label={t('Close')}>×</button></header>
    {!picked ? <ol className="agent-rewind-list">
      {prompts.map((item, index) => <li key={item.id}><button className={index === cursor ? 'active' : ''} onMouseEnter={() => setCursor(index)} onClick={() => setPicked(item.id)}>
        <span>{firstLine(item.text)}</span><time dateTime={item.at}>{relativeTime(item.at, now)}</time>
      </button></li>)}
      {!prompts.length && <li className="agent-rewind-empty">{t('There is no message in this chat to go back to.')}</li>}
    </ol> : prompt && <div className="agent-rewind-pick">
      <blockquote>{firstLine(prompt.text)}</blockquote>
      <p className={`agent-rewind-files ${preview.state}`}>{preview.state === 'loading' ? t('Counting the changed files…')
        : preview.state === 'none' ? preview.text
        : !preview.counted ? t('The chat has just restarted, so the files are counted when they go back.')
        : preview.files.length ? t('{count} files go back to how they were before this message (+{insertions} −{deletions}).', { count: preview.files.length, insertions: preview.insertions, deletions: preview.deletions })
        : t('No file changed after this message.')}</p>
      {preview.state === 'ready' && preview.counted && preview.files.length > 0 && <ul className="agent-rewind-names">{preview.files.slice(0, 6).map(file => <li key={file} title={file}>{file.split(/[\\/]/).pop()}</li>)}{preview.files.length > 6 && <li>{t('{count} more', { count: preview.files.length - 6 })}</li>}</ul>}
      <div className="agent-rewind-actions">
        {actions.map((action, index) => <button key={action.id} disabled={busy || preview.state === 'loading'} onClick={() => void run(action.id)}>
          <kbd>{index + 1}</kbd><span><strong>{action.label}</strong><small>{action.detail}</small></span>
        </button>)}
      </div>
      <p className="agent-rewind-note">{t('Changes made by commands (for example a file deleted from the terminal) do not go back.')}</p>
      {error && <p className="agent-rewind-error" role="alert">{error}</p>}
    </div>}
  </div>
}
