import { useEffect, useRef, useState } from 'react'
import { api } from './client'
import { Icon } from './Icons'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { t } from '../i18n'

// Claude Code's side chat (/btw, Ctrl+;): a quick question beside the chat. It can read the conversation so far but
// adds nothing to it, so the main work goes on undisturbed. Its questions live only while it is open.

type Exchange = { question: string; response: string | null; error?: string }

export default function ChatSide({ chatId, first, close }: { chatId: string; first: string; close: () => void }) {
  const [list, setList] = useState<Exchange[]>([])
  const [draft, setDraft] = useState('')
  const [asking, setAsking] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const ask = async (question: string, past: Exchange[]) => {
    const text = question.trim()
    if (!text || asking) return
    setDraft(''); setAsking(true)
    setList([...past, { question: text, response: null }])
    try {
      const history = past.filter(item => item.response !== null).map(item => ({ question: item.question, response: item.response }))
      const { response } = await api<{ response: string | null }>(`/gui/${chatId}/side`, { question: text, history })
      setList([...past, { question: text, response: response ?? '', error: response === null ? t('No answer came.') : undefined }])
    } catch (error) {
      setList([...past, { question: text, response: '', error: error instanceof Error ? error.message : String(error) }])
    } finally { setAsking(false); box.current?.focus() }
  }
  const started = useRef(false)
  useEffect(() => { if (first && !started.current) { started.current = true; void ask(first, []) } })
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [list])
  return <section className="agent-sidechat" aria-label={t('Side question')}>
    <header className="agent-side-head">
      <Icon name="chats" size={14} />
      <strong>{t('Side question')}</strong>
      <span className="agent-sidechat-note">{t('Reads the chat, adds nothing to it')}</span>
      <button className="desk-icon" onClick={close} title={`${t('Close')} · Esc`} aria-label={t('Close')}><Icon name="close" size={14} /></button>
    </header>
    <div className="agent-sidechat-list">
      {!list.length && <p className="agent-side-empty">{t('Ask something quick about this chat; the agent keeps working on the main task.')}</p>}
      {list.map((item, index) => <div key={index} className="agent-sidechat-item">
        <p className="agent-sidechat-q">{item.question}</p>
        {item.response === null ? <p className="agent-sidechat-wait"><i className="agent-spinner" />{t('Thinking…')}</p>
          : item.error ? <p className="agent-sidechat-error">{item.error}</p> : <div className="agent-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]}>{item.response}</ReactMarkdown></div>}
      </div>)}
      <div ref={end} />
    </div>
    <form className="agent-sidechat-box" onSubmit={event => { event.preventDefault(); void ask(draft, list) }}>
      <textarea ref={box} autoFocus rows={2} value={draft} placeholder={t('Ask a side question · Enter sends')} aria-label={t('Side question')}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void ask(draft, list) } }} />
      <button className="desk-icon" type="submit" disabled={asking || !draft.trim()} title={t('Send')} aria-label={t('Send')}><Icon name="send" size={14} /></button>
    </form>
  </section>
}
