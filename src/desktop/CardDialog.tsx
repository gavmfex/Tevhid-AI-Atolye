import { useEffect, useRef, useState } from 'react'
import type { WorkspaceEntity } from '../types'
import { entityHash } from '../lib/route'
import { categoryLabel } from '../lib/categories'
import { api, isDesktop, reportError } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'
import { TaskDialog } from './TaskBoard'
import './cards.css'

const openCard = (id: string) => { window.location.hash = entityHash(id) }
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

/** Create a card (title, description, category, first notes) or edit an existing one. */
export function CardDialog({ entity, parent, categories, close }: { entity?: WorkspaceEntity; parent?: WorkspaceEntity; categories: string[]; close: () => void }) {
  const [title, setTitle] = useState(entity?.title || '')
  const [description, setDescription] = useState(entity?.description || '')
  const [category, setCategory] = useState(entity ? t(categoryLabel(entity.category)) : '')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Show translated names, save the slug the label belongs to (or the typed text).
  const options = categories.map(slug => ({ slug, label: t(categoryLabel(slug)) }))
  const toSlug = (value: string) => options.find(option => option.label.toLocaleLowerCase('tr') === value.trim().toLocaleLowerCase('tr'))?.slug || value.trim() || 'other'
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      if (entity) await api(`/workspace/cards/${encodeURIComponent(entity.id)}`, { title, description, category: toSlug(category) }, 'PATCH')
      else { const made = await api<WorkspaceEntity>('/workspace/cards', { title, description, category: toSlug(category), note, ...(parent ? { parent: parent.id } : {}) }); openCard(made.id) }
      close()
    } catch (error) { setError(message(error)); setBusy(false) }
  }
  return <div className="desk-scrim" onClick={close}><form className="desk-dialog card-dialog" onClick={event => event.stopPropagation()} onSubmit={save}>
    <div className="desk-dialog-heading"><div>{parent && <span className="desk-eyebrow">{parent.title}</span>}<h2>{entity ? t('Edit card') : t('New card')}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>
    <label className="desk-field">{t('Title')}<input autoFocus value={title} onChange={event => setTitle(event.target.value)} maxLength={120} required placeholder={t('e.g. Level 2 art ideas')} /></label>
    <label className="desk-field">{t('Short description')}<input value={description} onChange={event => setDescription(event.target.value)} maxLength={400} placeholder={t('One line shown on the card')} /></label>
    <label className="desk-field">{t('Category')}<input value={category} onChange={event => setCategory(event.target.value)} list="card-categories" maxLength={40} placeholder={t('Choose or type a new one')} /><datalist id="card-categories">{options.map(option => <option key={option.slug} value={option.label} />)}</datalist></label>
    {!entity && <label className="desk-field">{t('Notes')}<textarea value={note} onChange={event => setNote(event.target.value)} rows={5} placeholder={t('Optional · Markdown. You can keep writing on the card’s Notes tab.')} /></label>}
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <button className="desk-primary" disabled={busy || !title.trim()}>{entity ? t('Save') : t('Create card')}<Icon name="arrow" size={16} /></button>
  </form></div>
}

/** Card page menu: edit, notes, pin, done and archive. */
export function CardMenu({ entity, entities, categories, onStep }: { entity: WorkspaceEntity; entities: WorkspaceEntity[]; categories: string[]; onStep: (id: string, index: number) => void }) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [tasking, setTasking] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  if (!isDesktop) return null
  const patch = (value: Partial<WorkspaceEntity>) => { setOpen(false); api(`/workspace/cards/${encodeURIComponent(entity.id)}`, value, 'PATCH').catch(reportError) }
  const notesIndex = entity.steps.findIndex(step => step.path === 'notlar.md')
  const notes = () => { setOpen(false); if (notesIndex >= 0) { onStep(entity.id, notesIndex); return } api<{ step: number }>(`/workspace/cards/${encodeURIComponent(entity.id)}/notes`, {}).then(result => window.setTimeout(() => onStep(entity.id, result.step), 400)).catch(reportError) }
  return <div className="card-menu" ref={box}>
    <button className="desk-icon" onClick={() => setOpen(value => !value)} title={t('Card options')} aria-label={t('Card options')} aria-expanded={open}><Icon name="more" size={18} /></button>
    {open && <div className="card-menu-list" role="menu">
      <button role="menuitem" onClick={() => { setOpen(false); setEditing(true) }}>{t('Edit title and description')}</button>
      <button role="menuitem" onClick={() => { setOpen(false); setTasking(true) }}>{entity.task ? t('Edit task') : t('Track as a task')}</button>
      <button role="menuitem" onClick={notes}>{notesIndex >= 0 ? t('Open notes') : t('Add notes')}</button>
      <button role="menuitem" onClick={() => patch({ pinned: !entity.pinned })}>{entity.pinned ? t('Unpin') : t('Pin to the top')}</button>
      {entity.status !== 'done' ? <button role="menuitem" onClick={() => patch({ status: 'done' })}>{t('Mark as done')}</button> : <button role="menuitem" onClick={() => patch({ status: 'active' })}>{t('Mark as active')}</button>}
      {entity.status !== 'archived' ? <button role="menuitem" className="danger" onClick={() => patch({ status: 'archived' })}>{t('Archive')}</button> : <button role="menuitem" onClick={() => patch({ status: 'active' })}>{t('Restore from archive')}</button>}
    </div>}
    {editing && <CardDialog entity={entity} categories={categories} close={() => setEditing(false)} />}
    {tasking && <TaskDialog entity={entity} entities={entities} close={() => setTasking(false)} />}
  </div>
}
