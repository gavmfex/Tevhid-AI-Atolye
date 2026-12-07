import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceEntity } from '../types'
import { api, reportError } from './client'
import { Icon } from './Icons'
import ProjectMark from './ProjectMark'
import { ProjectLookPicker } from './SidebarEditor'
import { BrainDialog, useBrain } from './BrainDialog'
import { t } from '../i18n'
import './projects.css'

const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const changed = () => window.dispatchEvent(new Event('atolye-workspace-changed'))

/** Renames a project card everywhere in the Workshop; the project folder keeps its name. */
export const renameProject = (entity: WorkspaceEntity, title: string) => {
  const next = title.trim()
  if (!next || next === entity.title) return Promise.resolve()
  return api(`/workspace/cards/${encodeURIComponent(entity.id)}`, { title: next }, 'PATCH').then(changed)
}

/** Project settings, as in Claude Code: name, icon and one line; the agents' instructions; the folder;
 * and removing it from the Workshop (the project files are never touched). */
export default function ProjectSettings({ entity, close }: { entity: WorkspaceEntity; close: () => void }) {
  const [title, setTitle] = useState(entity.title)
  const [description, setDescription] = useState(entity.description || '')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [armed, setArmed] = useState(false)
  const [brainOpen, setBrainOpen] = useState(false)
  const workshop = entity.project?.kind === 'workshop'
  const brain = useBrain(entity.id)
  const dirty = title.trim() !== entity.title || description.trim() !== (entity.description || '')
  const run = async (key: string, action: () => Promise<unknown>, done?: () => void) => {
    setBusy(key); setError('')
    try { await action(); done?.() } catch (value) { setError(message(value)) } finally { setBusy('') }
  }
  const save = (event: React.FormEvent) => {
    event.preventDefault()
    if (!title.trim()) { setError(t('Give the project a name.')); return }
    void run('save', () => api(`/workspace/cards/${encodeURIComponent(entity.id)}`, { title: title.trim(), description: description.trim() }, 'PATCH').then(changed), close)
  }
  const remove = () => {
    if (!armed) { setArmed(true); return }
    void run('remove', () => api(`/projects/${encodeURIComponent(entity.id)}`, {}, 'DELETE').then(changed), close)
  }
  const guide = brain.status && (brain.status.claude || brain.status.agents) ? t('Every new chat in this project starts with this guide.') : t('This project has no guide for the agents yet.')

  return createPortal(<div className="desk-scrim ps-scrim" onClick={close}><form className="desk-dialog project-settings" role="dialog" aria-label={t('Project settings')} onClick={event => event.stopPropagation()} onSubmit={save} onKeyDown={event => { if (event.key === 'Escape' && event.currentTarget.contains(event.target as Node)) { event.stopPropagation(); close() } }}>
    <div className="desk-dialog-heading"><div><span className="desk-eyebrow">{t('Project settings')}</span><h2>{entity.title}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>

    <h3 className="ps-heading">{t('General')}</h3>
    <label className="desk-field">{t('Project name')}<input autoFocus value={title} onChange={event => setTitle(event.target.value)} maxLength={120} required /></label>
    <label className="desk-field">{t('Short description')}<input value={description} onChange={event => setDescription(event.target.value)} maxLength={400} placeholder={t('One line: what this project is for')} /></label>
    <div className="desk-field">{t('Icon and colour')}<div className="ps-look"><ProjectMark entity={entity} size={30} /><ProjectLookPicker entity={entity} /></div></div>

    {!workshop && <>
      <h3 className="ps-heading">{t('Instructions')}</h3>
      <div className="ps-row"><span><strong>{t('Project brain')}</strong><small>{guide} CLAUDE.md · AGENTS.md</small></span>
        <button type="button" className="desk-secondary" disabled={!brain.status} onClick={() => setBrainOpen(true)}><Icon name="skills" size={14} />{t('Open guide')}</button></div>
    </>}

    <h3 className="ps-heading">{t('Folder')}</h3>
    <div className="ps-row"><span><code title={entity.project?.path}>{entity.project?.path}</code><small>{t('Renaming the project does not rename its folder.')}</small></span>
      <span className="ps-buttons">
        <button type="button" className="desk-icon" onClick={() => api('/reveal', { path: entity.project?.path }).catch(reportError)} title={t('Show folder')} aria-label={t('Show folder')}><Icon name="folder" size={15} /></button>
        <button type="button" className="desk-icon" disabled={!!busy} onClick={() => void run('refresh', () => api(`/projects/${encodeURIComponent(entity.id)}/refresh`, {}).then(changed))} title={t('Refresh the project summary')} aria-label={t('Refresh the project summary')}><Icon name="refresh" size={15} /></button>
      </span></div>

    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <div className="ps-footer">
      <button type="button" className={`ps-remove${armed ? ' armed' : ''}`} disabled={!!busy} onClick={remove} onBlur={() => setArmed(false)} title={t('The project files stay; you can add it again from Projects.')}>{armed ? t('Click again to remove') : t('Remove from the Workshop')}</button>
      <span className="ps-buttons">
        <button type="button" className="desk-secondary" onClick={close}>{t('Cancel')}</button>
        <button className="desk-primary" disabled={!!busy || !dirty || !title.trim()}>{busy === 'save' ? t('Saving…') : t('Save changes')}</button>
      </span>
    </div>
    {brainOpen && brain.status && <BrainDialog entity={entity} status={brain.status} onStatus={brain.setStatus} close={() => { setBrainOpen(false); void brain.reload() }} />}
  </form></div>, document.querySelector('.desktop-root') || document.body)
}

/** The gear beside a project's actions that opens its settings. */
export function ProjectSettingsButton({ entity }: { entity: WorkspaceEntity }) {
  const [open, setOpen] = useState(false)
  return <>
    <button className="desk-icon" onClick={() => setOpen(true)} title={t('Project settings')} aria-label={t('Project settings')}><Icon name="settings" size={13} /></button>
    {open && <ProjectSettings entity={entity} close={() => setOpen(false)} />}
  </>
}
