import { useEffect, useMemo, useRef, useState } from 'react'
import { api, reportError } from './client'
import type { ChatSession } from './types'
import { Icon } from './Icons'
import { t } from '../i18n'

type Prompt = { id: string; title: string; text: string }
type Library = { file: string; groups: { name: string; prompts: Prompt[] }[] }
const fold = (text: string) => text.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Ready-made prompts from context/hazir-komutlar.md: click to type into the chat, the arrow to send. */
export default function PromptLibrary({ session, close }: { session: ChatSession; close: () => void }) {
  const [library, setLibrary] = useState<Library | null>(null)
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState({ group: '', title: '', text: '' })
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const load = () => api<Library>('/prompts').then(setLibrary).catch(error => setError(String(error.message || error)))
  useEffect(() => { void Promise.resolve().then(load) }, [])
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node) && !(event.target as Element).closest?.('.prompt-toggle')) close() }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [close])
  const groups = useMemo(() => {
    const needle = fold(query.trim())
    return (library?.groups || []).map(group => ({ ...group, prompts: group.prompts.filter(prompt => !needle || fold(`${group.name} ${prompt.title} ${prompt.text}`).includes(needle)) })).filter(group => group.prompts.length)
  }, [library, query])
  const use = (prompt: Prompt, submit: boolean) => {
    api(`/sessions/${session.id}/input`, { text: prompt.text, paste: true, submit, manual: true }).then(close).catch(reportError)
  }
  const remove = (prompt: Prompt) => {
    if (confirm !== prompt.id) { setConfirm(prompt.id); return }
    api('/prompts', { id: prompt.id }, 'DELETE').then(() => { setConfirm(''); return load() }).catch(error => setError(String(error.message || error)))
  }
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setError('')
    try { await api('/prompts', draft); setDraft({ group: draft.group, title: '', text: '' }); setAdding(false); await load() }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
  }
  const first = groups[0]?.prompts[0]
  return <div className="prompt-library" ref={box} role="dialog" aria-label={t('Ready-made prompts')}>
    <div className="prompt-search"><Icon name="search" size={14} /><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Find a prompt…')} onKeyDown={event => { if (event.key === 'Enter' && first) { event.preventDefault(); use(first, event.ctrlKey) } if (event.key === 'Escape') close() }} /></div>
    <div className="prompt-list">
      {!library && !error && <p className="desk-muted">{t('Loading…')}</p>}
      {groups.map(group => <section key={group.name}><h4>{group.name}</h4>{group.prompts.map(prompt => <div key={prompt.id} className="prompt-item">
        <button className="prompt-use" onClick={() => use(prompt, false)} title={prompt.text}><strong>{prompt.title}</strong><small>{prompt.text}</small></button>
        <button className="desk-icon" onClick={() => use(prompt, true)} title={t('Type and send')} aria-label={t('Type and send')}><Icon name="send" size={13} /></button>
        <button className={`desk-icon prompt-delete${confirm === prompt.id ? ' confirm' : ''}`} onClick={() => remove(prompt)} title={confirm === prompt.id ? t('Click again to delete') : t('Delete prompt')} aria-label={t('Delete prompt')}><Icon name="close" size={12} /></button>
      </div>)}</section>)}
      {library && !groups.length && <p className="desk-muted">{query ? t('No matching prompts.') : t('No prompts yet. Add your first one below.')}</p>}
    </div>
    {adding ? <form className="prompt-form" onSubmit={save}>
      <div><input value={draft.group} onChange={event => setDraft({ ...draft, group: event.target.value })} placeholder={t('Group, e.g. Unity')} list="prompt-groups" maxLength={40} /><datalist id="prompt-groups">{library?.groups.map(group => <option key={group.name} value={group.name} />)}</datalist>
        <input autoFocus value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} placeholder={t('Name')} maxLength={80} required /></div>
      <textarea value={draft.text} onChange={event => setDraft({ ...draft, text: event.target.value })} placeholder={t('What should the agent do?')} rows={4} required />
      <div><button type="button" onClick={() => setAdding(false)}>{t('Cancel')}</button><button type="submit" className="primary">{t('Save')}</button></div>
    </form> : <footer><button onClick={() => setAdding(true)}><Icon name="plus" size={13} />{t('New prompt')}</button><button onClick={() => library && api('/reveal', { path: library.file }).catch(reportError)} title={library?.file}>{t('Edit the file')}</button><span>Ctrl+Shift+K</span></footer>}
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
  </div>
}
