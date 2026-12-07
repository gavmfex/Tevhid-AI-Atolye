import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { api, reportError } from './client'
import { bytes } from './galleryMedia'
import { Icon } from './Icons'
import { t } from '../i18n'
import './chat-leftovers.css'

// Deleting a chat asks what else should go: the pictures, models and temporary files it left behind
// (desktop/service/chat-leftovers.mjs). Nothing starts ticked; what is ticked goes to the Recycle Bin.
// The conversation record is not asked about: the service sends it away with the chat.

type Kind = 'temporary' | 'picture' | 'model'
interface Leftover { path: string; kind: Kind; name: string; size: number; url?: string; copyIn?: string }
interface Request { ids: string[]; purge: boolean; done: (deleted: boolean) => void }
interface Result { failed?: { error: string }[]; leftovers?: { error?: string } }

const GROUPS: { kind: Kind; label: string }[] = [
  { kind: 'temporary', label: 'Temporary files the agent made' },
  { kind: 'picture', label: 'Pictures' },
  { kind: 'model', label: 'Models' },
]

let request: Request | null = null
const listeners = new Set<() => void>()
const setRequest = (next: Request | null) => { request = next; listeners.forEach(listener => listener()) }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

/** Deletes chats after asking what else should go. Resolves to false when the user cancels. */
export const deleteChats = (ids: string[], { purge = false } = {}) => new Promise<boolean>(done => {
  request?.done(false)
  setRequest({ ids, purge, done })
})

function Row({ item, ticked, toggle }: { item: Leftover; ticked: boolean; toggle: () => void }) {
  return <label className="leftover-row" title={item.path}>
    <input type="checkbox" checked={ticked} onChange={toggle} aria-label={item.name} />
    {item.url ? <img className="leftover-thumb" src={item.url} alt="" loading="lazy" /> : <span className="leftover-thumb"><Icon name={item.kind === 'model' ? 'box' : 'file'} size={16} /></span>}
    <span className="leftover-text">
      <strong>{item.name}</strong>
      <small>{bytes(item.size)}</small>
      {item.copyIn && <span className="leftover-tags"><em>{t('Copy in the project')}</em></span>}
    </span>
  </label>
}

function Dialog({ current }: { current: Request }) {
  const [items, setItems] = useState<Leftover[] | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  const finish = async (chosen: string[]) => {
    setBusy(true)
    try {
      const result = await api<Result>(current.purge ? '/chats/trash/purge' : '/chats/delete', { ids: current.ids, leftovers: chosen })
      const problem = result.failed?.[0]?.error || result.leftovers?.error
      if (problem) reportError(new Error(problem))
      current.done(true)
    } catch (error) { reportError(error); current.done(false) }
    setRequest(null)
  }
  const cancel = () => { current.done(false); setRequest(null) }

  useEffect(() => {
    let live = true
    api<{ items: Leftover[] }>('/chats/leftovers', { ids: current.ids }).then(value => {
      if (!live) return
      // Nothing left behind: the second click on Delete has already confirmed.
      if (value.items.length) setItems(value.items); else void finish([])
    }).catch(error => { if (live) { reportError(error); void finish([]) } })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current])

  const groups = useMemo(() => GROUPS.map(group => ({ ...group, items: (items || []).filter(item => item.kind === group.kind) })).filter(group => group.items.length), [items])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) cancel() }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, current])

  const toggle = (paths: string[], on: boolean) => setTicked(old => { const next = new Set(old); for (const value of paths) if (on) next.add(value); else next.delete(value); return next })
  const size = (items || []).filter(item => ticked.has(item.path)).reduce((sum, item) => sum + item.size, 0)

  return createPortal(<div className="desk-scrim" onClick={() => { if (!busy) cancel() }}><div className="desk-dialog leftover-dialog" role="dialog" aria-modal="true" aria-label={t('Delete chat')} onClick={event => event.stopPropagation()}>
    <div className="desk-dialog-heading"><div>{current.ids.length > 1 && <span className="desk-eyebrow">{t('{count} chats', { count: current.ids.length })}</span>}<h2>{t('Delete chat')}</h2></div><button type="button" className="desk-icon" onClick={cancel} disabled={busy} aria-label={t('Close')}><Icon name="close" /></button></div>
    {!items ? <p className="leftover-intro">{t('Checking what this chat left behind…')}</p> : <>
      <p className="leftover-intro">{t('Choose what else should go. What you leave unticked stays; what you tick goes to the Recycle Bin.')}</p>
      <div className="leftover-groups">{groups.map(group => {
        const paths = group.items.map(item => item.path), all = paths.every(value => ticked.has(value))
        return <section key={group.kind}>
          <header><h3>{t(group.label)}</h3><button type="button" className="leftover-all" onClick={() => toggle(paths, !all)}>{all ? t('Clear selection') : t('Select all')}</button></header>
          {group.items.map(item => <Row key={item.path} item={item} ticked={ticked.has(item.path)} toggle={() => toggle([item.path], !ticked.has(item.path))} />)}
        </section>
      })}</div>
      <div className="leftover-actions">
        <button type="button" className="desk-secondary" onClick={cancel} disabled={busy}>{t('Cancel')}</button>
        <button type="button" className="desk-primary" onClick={() => void finish([...ticked])} disabled={busy}>{ticked.size ? t('Delete chat and {count} items ({size})', { count: ticked.size, size: bytes(size) }) : t('Delete only the chat')}</button>
      </div>
    </>}
  </div></div>, document.body)
}

export function ChatLeftoversDialog() {
  const current = useSyncExternalStore(subscribe, () => request)
  return current ? <Dialog key={current.ids.join('|')} current={current} /> : null
}
