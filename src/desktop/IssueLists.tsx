import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import { api, reportError } from './client'
import { WHEN_LABEL, type ListView, type SavedList, type When } from './savedLists'
import './issue-lists.css'

// The to-do screen's own lists: tabs after the built-in ones, a "+" that saves what the screen shows now
// under a name (with an optional time window), and the time window's chip in the toolbar.

export interface ListState { view: ListView; scope: string; filters: Record<string, string[] | undefined>; search: string; when: When }

export function SavedLists({ lists, activeId, current, onApply }: { lists: SavedList[]; activeId: string | null; current: ListState; onApply: (list: SavedList) => void }) {
  const [saving, setSaving] = useState<DOMRect | null>(null)
  const remove = (list: SavedList) => api(`/issues/lists/${list.id}`, undefined, 'DELETE').catch(reportError)
  return <>
    {lists.map(list => <span key={list.id} className={`lin-list-tab${activeId === list.id ? ' active' : ''}`}>
      <button type="button" role="tab" aria-selected={activeId === list.id} onClick={() => onApply(list)} title={t('Your list')}>{list.name}</button>
      <button type="button" className="lin-list-x" onClick={() => void remove(list)} aria-label={t('Delete the list {name}', { name: list.name })} title={t('Delete the list')}>×</button>
    </span>)}
    <button type="button" className="lin-list-add" onClick={event => setSaving(event.currentTarget.getBoundingClientRect())} title={t('Save what you see as a list of your own')}>＋ {t('List')}</button>
    {saving && <SaveList anchor={saving} current={current} close={() => setSaving(null)} onSaved={onApply} />}
  </>
}

function SaveList({ anchor, current, close, onSaved }: { anchor: DOMRect; current: ListState; close: () => void; onSaved: (list: SavedList) => void }) {
  const [name, setName] = useState('')
  const [when, setWhen] = useState<When>(current.when)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const away = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) close() }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key) }
  }, [close])
  const filters = Object.fromEntries(Object.entries(current.filters).filter(([, value]) => value?.length)) as Record<string, string[]>
  const save = (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    api<SavedList>('/issues/lists', { name, view: current.view, scope: current.scope, filters, search: current.search, when })
      .then(list => { onSaved(list); close() }).catch(reportError).finally(() => setBusy(false))
  }
  const parts = [Object.keys(filters).length ? t('{n} filters', { n: Object.keys(filters).length }) : '', current.search ? `“${current.search}”` : ''].filter(Boolean)
  return createPortal(<form ref={box} className="lin-popover lin-list-save" style={{ left: Math.max(8, Math.min(anchor.left, window.innerWidth - 300)), top: anchor.bottom + 6 }} onSubmit={save}>
    <label><span>{t('List name')}</span><input autoFocus value={name} maxLength={40} onChange={event => setName(event.target.value)} placeholder={t('For example: Today, Unity work')} /></label>
    <fieldset><legend>{t('Time')}</legend>
      {(['', 'today', 'week'] as When[]).map(item => <label key={item || 'any'} className="lin-list-when"><input type="radio" name="when" checked={when === item} onChange={() => setWhen(item)} />{item ? t(WHEN_LABEL[item]) : t('Any time')}</label>)}
    </fieldset>
    <small>{t('It keeps the tab, the project and what is filtered now')}{parts.length ? `: ${parts.join(' · ')}` : ''}.</small>
    <div className="lin-list-actions"><button type="button" className="lin-ghost" onClick={close}>{t('Cancel')}</button><button type="submit" className="lin-primary" disabled={!name.trim() || busy}>{t('Save list')}</button></div>
  </form>, document.body)
}

/** The time window in force, as a removable chip beside the filters. */
export function WhenChip({ when, onClear }: { when: When; onClear: () => void }) {
  if (!when) return null
  return <span className="lin-filter-chip"><span className="lin-filter-field">{t('Time')}</span><button type="button" onClick={onClear}>{t(WHEN_LABEL[when])}</button>
    <button type="button" className="lin-filter-x" onClick={onClear} aria-label={t('Remove filter')}>×</button></span>
}
