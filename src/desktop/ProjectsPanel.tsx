import { useCallback, useEffect, useState } from 'react'
import { api } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'
import './projects.css'

type Candidate = { path: string; name: string; kind: string; version: string | null; label: string; modified: string | null; buildTarget?: string | null; cardId: string | null }
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

export default function ProjectsPanel({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<Candidate[] | null>(null)
  const [busy, setBusy] = useState('')
  const [typed, setTyped] = useState('')
  const [error, setError] = useState('')
  const refresh = useCallback(() => api<Candidate[]>('/projects').then(value => { setList(value); setError('') }).catch(error => setError(message(error))), [])
  useEffect(() => { void Promise.resolve().then(refresh) }, [refresh])
  const toggle = async (item: Candidate) => {
    setBusy(item.path); setError('')
    try {
      if (item.cardId) await api(`/projects/${encodeURIComponent(item.cardId)}`, {}, 'DELETE')
      else await api('/projects', { path: item.path })
      await refresh()
    } catch (error) { setError(message(error)) } finally { setBusy('') }
  }
  const add = async (event: React.FormEvent) => {
    event.preventDefault(); if (!typed.trim()) return
    setBusy('typed'); setError('')
    try { await api('/projects', { path: typed.trim() }); setTyped(''); await refresh() } catch (error) { setError(message(error)) } finally { setBusy('') }
  }
  const included = list?.filter(item => item.cardId) || []
  const others = list?.filter(item => !item.cardId) || []
  const option = (item: Candidate) => <label key={item.path} className={`project-option${item.cardId ? ' included' : ''}`} title={item.path}>
    <input type="checkbox" checked={!!item.cardId} disabled={!!busy} onChange={() => void toggle(item)} aria-label={t(item.cardId ? 'Remove {name} from the Workshop' : 'Add {name} to the Workshop', { name: item.name })} />
    <span><strong>{item.name}</strong><small>{item.label}{item.buildTarget ? ` · ${item.buildTarget}` : ''}{item.modified ? ` · ${item.modified.slice(0, 10)}` : ''}</small><code>{item.path}</code></span>
  </label>
  return <div className="files-panel"><header><h2>{t('Projects')}</h2><div>
    <button className="desk-icon" onClick={() => void refresh()} title={t('Search again')}><Icon name="refresh" size={15} /></button>
    <button className="desk-icon" onClick={onClose} aria-label={t('Close')}><Icon name="close" size={17} /></button>
  </div></header>
    <p className="projects-intro">{t('Tick the projects you work on. Each one gets a card on the home page with buttons to open a chat in its folder. Removing a card never touches the project files.')}</p>
    <div className="projects-scroll">
      {!list && !error && <p className="desk-muted">{t('Searching for projects…')}</p>}
      {included.length > 0 && <><h3>{t('In the Workshop')}</h3>{included.map(option)}</>}
      {others.length > 0 && <><h3>{t('Found on this computer')}</h3>{others.map(option)}</>}
      {list && list.length === 0 && <p className="desk-muted">{t('No Unity, Godot or Expo projects were found. Add a folder below.')}</p>}
      {error && <p className="desk-error-inline" role="alert">{error}</p>}
    </div>
    <form className="project-add" onSubmit={add}><input value={typed} onChange={event => setTyped(event.target.value)} placeholder={t('Another folder, full path')} spellCheck={false} aria-label={t('Project folder path')} /><button disabled={!!busy || !typed.trim()}>{t('Add')}</button></form>
  </div>
}
