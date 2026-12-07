import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceEntity } from '../types'
import { api, useDesktop } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'
import './annotator.css'
import './context-pack.css'

// The task's context package: the user ticks what goes in, sees the size, previews the exact text
// and picks the chat. Built by desktop/service/context-pack.mjs without AI; nothing is added on its
// own, secrets are kept out, and sending refuses if anything changed after the preview.

type Item = { id: string; group: string; label: string; detail?: string; path?: string; tokens: number; contentTokens?: number; selected: boolean; suggested?: boolean; blocked?: string; missing?: boolean; link?: boolean; content?: boolean }
type Pack = { text: string; tokens: number; removed: number; hash: string; mode: 'inline' | 'file'; file: string | null; message: string }
const GROUPS: [string, string][] = [['task', 'Task'], ['reference', 'Reference'], ['file', 'Related files'], ['brain', 'Project decisions'], ['rule', 'Scoped rules'], ['handoff', 'Handoff notes'], ['feedback', 'Visual feedback'], ['build', 'Latest build']]
const approx = (value: number) => value >= 1000 ? `~${(value / 1000).toFixed(1)}K` : `~${value}`
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

export default function ContextPack({ entity, close }: { entity: WorkspaceEntity; close: () => void }) {
  const { sessions } = useDesktop()
  const chats = sessions.filter(item => item.open !== false && item.agent !== 'shell')
  const linked = chats.find(item => entity.task!.chats.some(chat => chat.id === item.id))
  const [items, setItems] = useState<Item[] | null>(null)
  const [selection, setSelection] = useState<Record<string, true | 'content'>>({})
  const [mode, setMode] = useState<'inline' | 'file'>('inline')
  const [chatId, setChatId] = useState(linked?.id || '')
  const [pack, setPack] = useState<Pack | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const base = `/workspace/cards/${encodeURIComponent(entity.id)}/context`
  useEffect(() => {
    api<{ items: Item[] }>(base).then(value => { setItems(value.items); setSelection(Object.fromEntries(value.items.filter(item => item.selected).map(item => [item.id, true]))) }).catch(value => setError(message(value)))
  }, [base])
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { if (pack) setPack(null); else close() } }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [close, pack])
  const size = (item: Item) => selection[item.id] === 'content' && item.contentTokens ? item.contentTokens : item.tokens
  const estimate = (items || []).filter(item => selection[item.id]).reduce((sum, item) => sum + size(item), 0)
  // The package is built locally without AI, so the exact size follows the selection (shortly after a change).
  const [exact, setExact] = useState<{ key: string; tokens: number } | null>(null)
  const key = JSON.stringify(selection)
  useEffect(() => {
    if (!items || !Object.keys(selection).length) return
    const timer = window.setTimeout(() => { api<Pack>(`${base}/preview`, { selection, mode: 'inline' }).then(value => setExact({ key, tokens: value.tokens })).catch(() => {}) }, 250)
    return () => window.clearTimeout(timer)
  }, [items, selection, key, base])
  const total = exact?.key === key ? exact.tokens : estimate
  const toggle = (item: Item) => setSelection(current => { const next = { ...current }; if (next[item.id]) delete next[item.id]; else next[item.id] = true; return next })
  const preview = () => { setBusy('preview'); setError(''); api<Pack>(`${base}/preview`, { selection, mode }).then(setPack).catch(value => setError(message(value))).finally(() => setBusy('')) }
  const send = (submit: boolean) => {
    if (!pack) return
    setBusy(submit ? 'send' : 'add'); setError('')
    api<{ file: string | null }>(`${base}/send`, { selection, mode, hash: pack.hash, sessionId: chatId || undefined, submit }).then(close).catch(value => { setError(message(value)); setBusy('') })
  }
  const chat = chats.find(item => item.id === chatId)
  return createPortal(<div className="desk-scrim" onClick={close}><div className="desk-dialog context-dialog" role="dialog" aria-label={t('Context package')} onClick={event => event.stopPropagation()}>
    <div className="desk-dialog-heading"><div><span className="desk-eyebrow">{entity.title}</span><h2>{pack ? t('Check before sending') : t('Context package')}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>
    {!pack ? <>
      <p className="recipe-hint">{t('Pick what the chat should know. Only the task is ticked to start with; nothing is summarised by AI and keys or passwords are left out.')}</p>
      {!items ? <p className="desk-muted">{error || t('Loading…')}</p> : <div className="context-groups">{GROUPS.map(([group, label]) => {
        const list = items.filter(item => item.group === group)
        if (!list.length) return null
        return <section key={group}><h4>{t(label)}</h4><ul>{list.map(item => {
          const disabled = !!item.blocked || !!item.missing
          return <li key={item.id} className={disabled ? 'disabled' : ''}>
            <label><input type="checkbox" checked={!!selection[item.id]} disabled={disabled} onChange={() => toggle(item)} /><span title={item.path || item.label}>{item.label}{item.detail && <small> · {item.detail}</small>}</span></label>
            {item.suggested && !selection[item.id] && <em className="asset-badge info">{t('looks related')}</em>}
            {item.blocked && <em className="asset-badge bad">{t('left out: {reason}', { reason: item.blocked })}</em>}
            {item.missing && <em className="asset-badge bad">{t('file missing')}</em>}
            {!!selection[item.id] && item.contentTokens && !item.content && <select value={selection[item.id] === 'content' ? 'content' : 'path'} onChange={event => setSelection(current => ({ ...current, [item.id]: event.target.value === 'content' ? 'content' : true }))} aria-label={t('How to include {name}', { name: item.label })}>
              <option value="path">{t('path only')}</option><option value="content">{t('with its content')}</option>
            </select>}
            {!disabled && <small className="context-size">{approx(size(item))}</small>}
          </li>
        })}</ul></section>
      })}</div>}
      <div className="context-foot">
        <span className="context-total">{t('About {tokens} tokens', { tokens: approx(total) })}</span>
        <label>{t('Send as')}<select aria-label={t('Send as')} value={mode} onChange={event => setMode(event.target.value as 'inline' | 'file')}><option value="inline">{t('the full text in the message')}</option><option value="file">{t('a file the chat reads')}</option></select></label>
        <label>{t('Chat')}<select aria-label={t('Chat')} value={chatId} onChange={event => setChatId(event.target.value)}><option value="">{t('No chat (save only)')}</option>{chats.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      </div>
      {error && items && <p className="desk-error-inline" role="alert">{error}</p>}
      <button type="button" className="desk-primary" disabled={!items || !!busy || !Object.keys(selection).length || (!chatId && mode === 'inline')} onClick={preview}>{busy === 'preview' ? t('Preparing…') : t('Preview')}<Icon name="arrow" size={16} /></button>
    </> : <>
      <dl className="annotator-targets">
        <dt>{t('Chat')}</dt><dd>{chat?.name || t('No chat (save only)')}</dd>
        <dt>{t('Size')}</dt><dd>{t('About {tokens} tokens', { tokens: approx(pack.tokens) })}{pack.removed ? ` · ${t('{count} secret values removed', { count: pack.removed })}` : ''}</dd>
        {pack.file && <><dt>{t('File')}</dt><dd>{pack.file}</dd></>}
      </dl>
      {pack.mode === 'file' && <>{chat && <><h4 className="context-h">{t('Message')}</h4><pre className="annotator-message">{pack.message}</pre></>}<h4 className="context-h">{t('File content')}</h4></>}
      {pack.mode === 'inline' && <h4 className="context-h">{t('Message')}</h4>}
      <pre className="annotator-message context-text">{pack.text}</pre>
      {error && <p className="desk-error-inline" role="alert">{error}</p>}
      <div className="annotator-send">
        <button type="button" onClick={() => setPack(null)} disabled={!!busy}>{t('Back to editing')}</button>
        {chat ? <>
          <button type="button" disabled={!!busy} onClick={() => send(false)}>{busy === 'add' ? t('Adding…') : t('Add to chat')}</button>
          <button type="button" className="desk-primary" disabled={!!busy} onClick={() => send(true)}>{busy === 'send' ? t('Sending…') : t('Add and send')}</button>
        </> : <button type="button" className="desk-primary" disabled={!!busy} onClick={() => send(false)}>{t('Save the file')}</button>}
      </div>
    </>}
  </div></div>, document.body)
}
