import { Suspense, lazy, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react'
import { t } from '../i18n'
import { MarkdownView } from '../components/MarkdownDocument'
import { ZoomImage } from '../components/ImagePreview'
import { contentUrl, reportError, useDesktop } from './client'
import { openFileMenu } from './sendToChat'
import { Icon } from './Icons'
import { planHash } from './planRoute'
import { STATUSES, isImageFile, newId, planFile, planImage, uploadPlanImage, type Entry, type PlanCard, type Section } from './planData'
import type { GalleryFile } from './galleryMedia'

// A card's 3D model (`model`, a GLB/FBX path in the plan folder) is its main view, in the Assets screen's orbit viewer.
const ModelStage = lazy(() => import('./AssetGallery').then(module => ({ default: module.ModelStage })))
const planModel = (plan: string, file: string): GalleryFile => {
  const name = file.split('/').pop() || file
  return { path: file, name, kind: 'model', ext: (name.split('.').pop() || '').toLowerCase(), size: 0, mtime: 0, url: planImage(plan, file) }
}
const learnNothing = () => {}

// The plan's non-board sections: documents (Genel Plan, Stil Dili), lists (prompts, skills, rules),
// tables (levels and rewards) and cards with their detail pages (buildings, characters, avatars,
// screens). Every section shares one contract: it gets its section and hands back a changed copy;
// `mark` says whether the change starts a new undo step (a string groups keystrokes in one field).

export type Mark = boolean | string
export interface SectionProps { planId: string; section: Section; onChange: (section: Section, mark: Mark) => void; readOnly: boolean }

function useCopied() {
  const [copied, setCopied] = useState('')
  useEffect(() => { if (!copied) return; const timer = window.setTimeout(() => setCopied(''), 1500); return () => window.clearTimeout(timer) }, [copied])
  const copy = (id: string, text: string) => navigator.clipboard.writeText(text).then(() => setCopied(id), reportError)
  return [copied, copy] as const
}

/** Free text with headings and pictures (Markdown). Pictures go into the plan's gorseller folder. */
export function DocSection({ planId, section, onChange, readOnly }: SectionProps) {
  const [editing, setEditing] = useState(() => !readOnly && !(section.text || '').trim())
  const area = useRef<HTMLTextAreaElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const text = section.text || ''
  const insertPictures = async (files: File[]) => {
    const lines: string[] = []
    for (const file of files.filter(isImageFile)) {
      try { lines.push(`![${file.name.replace(/\.[^.]+$/, '')}](${await uploadPlanImage(planId, file, file.name || 'gorsel.png')})`) } catch (error) { reportError(error) }
    }
    if (!lines.length) return
    const at = area.current?.selectionStart ?? text.length
    onChange({ ...section, text: `${text.slice(0, at)}\n${lines.join('\n\n')}\n${text.slice(at)}` }, true)
    setEditing(true)
  }
  if (readOnly) return <div className="pl-doc read"><MarkdownView text={text} baseUrl={contentUrl(`/workspace/planlar/${planId}/`)} /></div>
  return <div className="pl-doc" onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }} onDrop={event => { if (!event.dataTransfer.files.length) return; event.preventDefault(); void insertPictures([...event.dataTransfer.files]) }}>
    <div className="pl-bar">
      <div className="pt-seg" role="tablist">
        <button type="button" aria-selected={!editing} onClick={() => setEditing(false)}>{t('Preview')}</button>
        <button type="button" aria-selected={editing} onClick={() => setEditing(true)}>{t('Edit')}</button>
      </div>
      <button type="button" className="pt-tool" onClick={() => input.current?.click()}><Icon name="camera" size={14} />{t('Add a picture')}</button>
      {editing && <span className="pl-hint">{t('# heading, - list, **bold**, ![](picture). Pictures can be dropped here.')}</span>}
    </div>
    {editing
      ? <textarea ref={area} className="pl-doc-editor" value={text} onChange={event => onChange({ ...section, text: event.target.value }, `doc:${section.id}`)} spellCheck={false} placeholder={t('Write the plan…')}
          onPaste={event => { const files = [...event.clipboardData.files].filter(isImageFile); if (files.length) { event.preventDefault(); void insertPictures(files) } }} />
      : <div className="pl-doc-read" onDoubleClick={() => setEditing(true)} title={t('Double-click to edit')}>{text.trim() ? <MarkdownView text={text} baseUrl={contentUrl(`/workspace/planlar/${planId}/`)} /> : <p className="pt-note">{t('Empty. Click Edit to write.')}</p>}</div>}
    <input ref={input} type="file" accept="image/*" multiple hidden onChange={event => { const files = [...(event.target.files || [])]; event.target.value = ''; void insertPictures(files) }} />
  </div>
}

/** Prompts, skills, rules: entries with a title, a text and a tag; each can be copied. */
export function ListSection({ section, onChange, readOnly }: SectionProps) {
  const [query, setQuery] = useState('')
  const [copied, copy] = useCopied()
  const entries = section.entries || []
  const q = query.trim().toLocaleLowerCase('tr')
  const shown = q ? entries.filter(entry => [entry.title, entry.text, entry.tag].some(value => value?.toLocaleLowerCase('tr').includes(q))) : entries
  const tags = [...new Set(entries.map(entry => entry.tag).filter(Boolean))] as string[]
  const set = (next: Entry[], mark: Mark = true) => onChange({ ...section, entries: next }, mark)
  const patch = (id: string, value: Partial<Entry>, mark: Mark) => set(entries.map(entry => entry.id === id ? { ...entry, ...value } : entry), mark)
  const move = (index: number, by: number) => { const next = [...entries]; const [item] = next.splice(index, 1); next.splice(Math.max(0, Math.min(next.length, index + by)), 0, item); set(next) }
  const add = () => { const entry = { id: newId(), title: '', text: '' }; set([...entries, entry]); window.setTimeout(() => document.querySelector<HTMLInputElement>(`[data-entry="${entry.id}"]`)?.focus(), 30) }
  return <div className="pl-list">
    <div className="pl-bar">
      <span className="em-summary">{t('{count} entries', { count: entries.length })}</span>
      {entries.length > 4 && <input className="pl-search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Search…')} />}
      {tags.slice(0, 8).map(tag => <button key={tag} type="button" className={`pl-tag${query === tag ? ' on' : ''}`} onClick={() => setQuery(query === tag ? '' : tag)}>{tag}</button>)}
      {!readOnly && <button type="button" className="pt-tool" onClick={add}><Icon name="plus" size={14} />{t('New entry')}</button>}
    </div>
    {!entries.length && <p className="pt-note">{readOnly ? t('Nothing here yet.') : t('Nothing here yet. Add the first entry; a prompt, a skill or a rule.')}</p>}
    <ol className={`pl-entries${section.numbered ? ' numbered' : ''}`}>
      {shown.map(entry => {
        const index = entries.indexOf(entry)
        return <li key={entry.id} className="pl-entry">
          <div className="pl-entry-head">
            {section.numbered && <span className="pl-num">{index + 1}</span>}
            {readOnly ? <strong>{entry.title || t('Untitled')}</strong> : <input data-entry={entry.id} className="pl-entry-title" value={entry.title} onChange={event => patch(entry.id, { title: event.target.value }, `t:${entry.id}`)} placeholder={t('Title')} />}
            {readOnly ? entry.tag && <span className="pl-tag">{entry.tag}</span> : <input className="pl-entry-tag" value={entry.tag || ''} onChange={event => patch(entry.id, { tag: event.target.value || undefined }, `g:${entry.id}`)} placeholder={t('Tag')} />}
            {(section.copy || readOnly) && entry.text && <button type="button" className="pt-tool" onClick={() => void copy(entry.id, entry.text)}>{copied === entry.id ? <><Icon name="check" size={13} />{t('Copied')}</> : <><Icon name="files" size={13} />{t('Copy')}</>}</button>}
            {!readOnly && <span className="pl-entry-tools">
              <button type="button" onClick={() => move(index, -1)} disabled={!index} aria-label={t('Move up')}><Icon name="up" size={13} /></button>
              <button type="button" onClick={() => move(index, 1)} disabled={index === entries.length - 1} aria-label={t('Move down')}><Icon name="down" size={13} /></button>
              <button type="button" className="danger" onClick={() => set(entries.filter(item => item.id !== entry.id))} aria-label={t('Delete')}><Icon name="trash" size={13} /></button>
            </span>}
          </div>
          {readOnly ? entry.text && <p className={`pl-entry-text${section.copy ? ' mono' : ''}`}>{entry.text}</p>
            : <textarea className={`pl-entry-text${section.copy ? ' mono' : ''}`} value={entry.text} onChange={event => patch(entry.id, { text: event.target.value }, `x:${entry.id}`)} placeholder={section.copy ? t('The text to copy…') : t('Description…')} rows={2} />}
        </li>
      })}
    </ol>
  </div>
}

/** An editable grid: header cells and rows; used for a table section and a card's levels. */
export function GridEditor({ columns, rows, onChange, readOnly, mark }: { columns: string[]; rows: string[][]; onChange: (columns: string[], rows: string[][], mark: Mark) => void; readOnly: boolean; mark: string }) {
  const width = Math.max(columns.length, 1)
  const fill = (row: string[]) => Array.from({ length: width }, (_, index) => row[index] ?? '')
  const setCell = (r: number, c: number, value: string) => onChange(columns, rows.map((row, index) => index === r ? fill(row).map((cell, at) => at === c ? value : cell) : row), `${mark}:${r}:${c}`)
  const moveRow = (index: number, by: number) => { const next = [...rows]; const [row] = next.splice(index, 1); next.splice(index + by, 0, row); onChange(columns, next, true) }
  if (readOnly) return <div className="pl-grid-wrap"><table className="pl-grid read"><thead><tr>{columns.map((column, index) => <th key={index}>{column}</th>)}</tr></thead>
    <tbody>{rows.map((row, r) => <tr key={r}>{fill(row).map((cell, c) => <td key={c}>{cell}</td>)}</tr>)}</tbody></table></div>
  return <div className="pl-grid-wrap"><table className="pl-grid">
    <thead><tr>{columns.map((column, c) => <th key={c}><input value={column} onChange={event => onChange(columns.map((item, index) => index === c ? event.target.value : item), rows, `${mark}:h${c}`)} aria-label={t('Column name')} />
      <button type="button" className="pl-grid-x" onClick={() => onChange(columns.filter((_, index) => index !== c), rows.map(row => row.filter((_, index) => index !== c)), true)} title={t('Remove the column')}>×</button></th>)}
      <th className="pl-grid-add"><button type="button" onClick={() => onChange([...columns, t('New column')], rows, true)} title={t('Add a column')}>+</button></th></tr></thead>
    <tbody>{rows.map((row, r) => <tr key={r}>{fill(row).map((cell, c) => <td key={c}><input value={cell} onChange={event => setCell(r, c, event.target.value)} /></td>)}
      <td className="pl-grid-row"><button type="button" onClick={() => moveRow(r, -1)} disabled={!r} aria-label={t('Move up')}><Icon name="up" size={12} /></button><button type="button" onClick={() => moveRow(r, 1)} disabled={r === rows.length - 1} aria-label={t('Move down')}><Icon name="down" size={12} /></button><button type="button" className="danger" onClick={() => onChange(columns, rows.filter((_, index) => index !== r), true)} aria-label={t('Remove the row')}>×</button></td></tr>)}</tbody>
  </table>
  <button type="button" className="pt-tool pl-grid-new" onClick={() => {
    // A new row continues a number in the first column (level 3 after 2).
    const last = rows[rows.length - 1]?.[0], next = last && /^\d+$/.test(last) ? String(Number(last) + 1) : ''
    onChange(columns, [...rows, fill([next])], true)
  }}><Icon name="plus" size={13} />{t('Add a row')}</button></div>
}

export function TableSection({ section, onChange, readOnly }: SectionProps) {
  return <div className="pl-table">
    {section.note && <p className="pl-note-line">{section.note}</p>}
    <GridEditor columns={section.columns || []} rows={section.rows || []} readOnly={readOnly} mark={`tb:${section.id}`} onChange={(columns, rows, mark) => onChange({ ...section, columns, rows }, mark)} />
  </div>
}

const statusOf = (id?: string) => STATUSES.find(item => item.id === id) ?? null

/** Cards as compact buttons (or a bigger gallery for showing); each opens its own detail page. */
export function CardsSection({ planId, section, onChange, readOnly, onOpen }: SectionProps & { onOpen: (card: string) => void }) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [dragged, setDragged] = useState<string | null>(null)
  const cards = section.cards || []
  const q = query.trim().toLocaleLowerCase('tr')
  const shown = cards.filter(card => (!status || card.status === status) && (!q || [card.title, card.line, ...Object.values(card.values)].some(value => value?.toLocaleLowerCase('tr').includes(q))))
  const gallery = section.view === 'gallery' || readOnly
  const add = () => { const card: PlanCard = { id: newId(), title: t('New card'), values: {}, gallery: [], levels: [], status: 'fikir' }; onChange({ ...section, cards: [...cards, card] }, true); onOpen(card.id) }
  const drop = (event: ReactDragEvent, target: string) => {
    event.preventDefault()
    if (!dragged || dragged === target) return
    const next = cards.filter(card => card.id !== dragged), at = next.findIndex(card => card.id === target)
    next.splice(at < 0 ? next.length : at, 0, cards.find(card => card.id === dragged)!)
    onChange({ ...section, cards: next }, true); setDragged(null)
  }
  const line = (card: PlanCard) => card.line || (section.fields || []).map(field => card.values[field.id]).filter(Boolean).slice(0, 2).join(' · ') || t('No description yet')
  return <div className="pl-cards">
    <div className="pl-bar">
      <span className="em-summary">{t('{count} cards', { count: cards.length })}</span>
      {cards.length > 6 && <input className="pl-search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Search…')} />}
      <span className="pl-status-filter">{STATUSES.map(item => { const count = cards.filter(card => card.status === item.id).length; return count ? <button key={item.id} type="button" className={status === item.id ? 'on' : ''} onClick={() => setStatus(status === item.id ? '' : item.id)}><i style={{ background: item.color }} />{t(item.label)} {count}</button> : null })}</span>
      {!readOnly && <div className="pt-seg"><button type="button" aria-pressed={!gallery} onClick={() => onChange({ ...section, view: 'tiles' }, true)}>{t('Buttons')}</button><button type="button" aria-pressed={gallery} onClick={() => onChange({ ...section, view: 'gallery' }, true)}>{t('Gallery')}</button></div>}
      {!readOnly && <button type="button" className="pt-tool" onClick={add}><Icon name="plus" size={14} />{t('New card')}</button>}
    </div>
    {!cards.length && <p className="pt-note">{readOnly ? t('Nothing here yet.') : t('No cards yet. Each card gets its own page: pictures, fields, levels and its prompt.')}</p>}
    <div className={gallery ? 'pl-gallery' : 'pt-tiles'}>
      {shown.map(card => {
        const state = statusOf(card.status)
        return <a key={card.id} href={planHash(planId, section.id, card.id)} onClick={event => { event.preventDefault(); onOpen(card.id) }} draggable={!readOnly}
          onDragStart={() => setDragged(card.id)} onDragOver={event => { if (dragged) event.preventDefault() }} onDrop={event => drop(event, card.id)} onDragEnd={() => setDragged(null)}
          className={`${gallery ? 'pl-gcard' : 'pt-tile'}${dragged === card.id ? ' dragging' : ''}`} title={card.text?.slice(0, 200) || card.title}>
          <span className={gallery ? 'pl-gcard-art' : 'pt-tile-art'} aria-hidden="true">{card.image ? <img src={planImage(planId, card.image)} alt="" /> : card.emoji || section.emoji}{gallery && card.model && <b className="pl-3d">3D</b>}</span>
          <span className={gallery ? 'pl-gcard-body' : 'pt-tile-body'}><strong>{card.title}</strong><span>{state && <i className="pl-lamp" style={{ background: state.color }} title={t(state.label)} />}{line(card)}</span></span>
          {!gallery && <span className="pt-tile-go" aria-hidden="true">›</span>}
        </a>
      })}
    </div>
  </div>
}

/** One card's page: its picture, name, status and fields, the description, levels, the gallery and its prompt. */
export function CardPage({ planId, section, card, onChange, readOnly, onBack, onOpen }: SectionProps & { card: PlanCard; onBack: () => void; onOpen: (card: string) => void }) {
  const [copied, copy] = useCopied()
  const [editingText, setEditingText] = useState(false)
  const [newField, setNewField] = useState<string | null>(null)
  const [busy, setBusy] = useState(0)
  const [armed, setArmed] = useState(false)
  const cards = useMemo(() => section.cards || [], [section.cards])
  const index = cards.findIndex(item => item.id === card.id)
  const fields = section.fields || []
  const set = (value: Partial<PlanCard>, mark: Mark = true) => onChange({ ...section, cards: cards.map(item => item.id === card.id ? { ...item, ...value } : item) }, mark)
  const gallery = card.gallery
  // The preview steps through the main picture and the gallery together.
  const { repo } = useDesktop()
  const shots = [...new Set([...(card.image ? [card.image] : []), ...gallery])].map(file => ({ file, url: planImage(planId, file), title: card.title, path: planFile(repo, planId, file) }))
  const addPictures = async (files: File[], main = false) => {
    const pictures = files.filter(isImageFile)
    if (!pictures.length) return
    setBusy(count => count + pictures.length)
    const added: string[] = []
    for (const file of pictures) { try { added.push(await uploadPlanImage(planId, file, file.name || 'gorsel.png')) } catch (error) { reportError(error) } finally { setBusy(count => count - 1) } }
    if (!added.length) return
    set({ image: main || !card.image ? added[0] : card.image, gallery: [...gallery, ...added] })
  }
  const main = useRef<HTMLInputElement>(null), more = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) || document.querySelector('.desk-scrim, dialog.mak-lightbox[open]')) return
      if (event.key === 'Escape') onBack()
      else if (event.key === 'ArrowLeft' && index > 0) onOpen(cards[index - 1].id)
      else if (event.key === 'ArrowRight' && index < cards.length - 1) onOpen(cards[index + 1].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, cards, onBack, onOpen])
  const state = statusOf(card.status)
  const columns = section.levelColumns || []

  return <div className="pl-card-page"
    onDragOver={event => { if (!readOnly && event.dataTransfer.types.includes('Files')) event.preventDefault() }}
    onDrop={event => { if (readOnly || !event.dataTransfer.files.length) return; event.preventDefault(); void addPictures([...event.dataTransfer.files]) }}>
    <nav className="pt-crumbs pl-card-crumbs">
      <button type="button" className="pt-back" onClick={onBack} title={`${t('Back')} (Esc)`} aria-label={t('Back')}><Icon name="back" size={16} /></button>
      <button type="button" className="as-crumb" onClick={onBack}>{section.emoji} {section.title}</button><span>›</span><span className="as-crumb" aria-current="page">{card.title}</span>
      <span className="pl-card-nav">
        <button type="button" className="pt-icon" disabled={index <= 0} onClick={() => onOpen(cards[index - 1].id)} title={`${t('Previous')} (←)`}><Icon name="back" size={14} /></button>
        <small>{index + 1} / {cards.length}</small>
        <button type="button" className="pt-icon" disabled={index >= cards.length - 1} onClick={() => onOpen(cards[index + 1].id)} title={`${t('Next')} (→)`}><Icon name="arrow" size={14} /></button>
      </span>
    </nav>

    <header className={`pl-card-hero${card.model ? ' with-model' : ''}`}>
      {card.model ? <div className="pl-model" onContextMenu={event => openFileMenu(event, [planFile(repo, planId, card.model)])}><Suspense fallback={null}><ModelStage key={card.model} file={planModel(planId, card.model)} onLearn={learnNothing} /></Suspense></div>
      : <div className={`pl-card-main${card.image ? '' : ' empty'}`}>
        {card.image ? <ZoomImage src={planImage(planId, card.image)} alt={card.title} path={planFile(repo, planId, card.image)} images={shots} index={0} /> : <span className="pl-card-emoji">{card.emoji || section.emoji}</span>}
        {!readOnly && <button type="button" className="pt-tool pl-card-main-pick" onClick={() => main.current?.click()}><Icon name="camera" size={13} />{card.image ? t('Change picture') : t('Add the main picture')}</button>}
      </div>}
      <div className="pl-card-info">
        {readOnly ? <h2>{card.emoji ? `${card.emoji} ` : ''}{card.title}</h2> : <div className="pl-card-title">
          <input className="pl-card-emoji-input" value={card.emoji || ''} onChange={event => set({ emoji: [...event.target.value.trim()].slice(-2).join('') || undefined }, 'emoji')} placeholder="🙂" aria-label={t('Emoji icon')} />
          <input className="pl-card-name" value={card.title} onChange={event => set({ title: event.target.value }, 'title')} aria-label={t('Name')} />
        </div>}
        {readOnly ? card.line && <p className="pl-card-line">{card.line}</p> : <input className="pl-card-line" value={card.line || ''} onChange={event => set({ line: event.target.value || undefined }, 'line')} placeholder={t('One line about it')} />}
        <div className="pl-card-status">
          {readOnly ? state && <span className="pl-pill"><i style={{ background: state.color }} />{t(state.label)}</span>
            : STATUSES.map(item => <button key={item.id} type="button" className={card.status === item.id ? 'on' : ''} onClick={() => set({ status: card.status === item.id ? undefined : item.id })}><i style={{ background: item.color }} />{t(item.label)}</button>)}
        </div>
        <dl className="pl-fields">
          {fields.map(field => readOnly ? card.values[field.id] && <div key={field.id}><dt>{field.label}</dt><dd>{card.values[field.id]}</dd></div>
            : <div key={field.id}><dt>{field.label}</dt><dd><input value={card.values[field.id] || ''} onChange={event => set({ values: { ...card.values, [field.id]: event.target.value } }, `f:${field.id}`)} /></dd></div>)}
          {!readOnly && (newField === null ? <button type="button" className="pl-add-field" onClick={() => setNewField('')}><Icon name="plus" size={12} />{t('Field')}</button>
            : <form className="pl-add-field-form" onSubmit={event => { event.preventDefault(); const label = newField.trim(); if (label) onChange({ ...section, fields: [...fields, { id: newId(), label }] }, true); setNewField(null) }}>
              <input autoFocus value={newField} onChange={event => setNewField(event.target.value)} onBlur={event => { if (!event.target.value.trim()) setNewField(null) }} placeholder={t('Field name (for every card here)')} /></form>)}
        </dl>
      </div>
    </header>

    <section className="pl-block">
      <div className="pl-block-head"><h3>{t('Description')}</h3>{!readOnly && <button type="button" className="pt-tool" onClick={() => setEditingText(value => !value)}>{editingText ? t('Done') : t('Edit')}</button>}</div>
      {editingText && !readOnly ? <textarea className="pl-doc-editor small" autoFocus value={card.text || ''} onChange={event => set({ text: event.target.value || undefined }, 'text')} placeholder={t('What it is, how it works in the game, what it gives the child…')} />
        : card.text ? <div onDoubleClick={() => !readOnly && setEditingText(true)}><MarkdownView text={card.text} baseUrl={contentUrl(`/workspace/planlar/${planId}/`)} /></div>
        : <p className="pt-note" onDoubleClick={() => !readOnly && setEditingText(true)}>{t('No description yet.')}</p>}
    </section>

    {(columns.length > 0 || !readOnly) && <section className="pl-block">
      <div className="pl-block-head"><h3>{t('Levels and rewards')}</h3>{columns.length > 0 && <small>{t('The columns are shared by every card in {name}.', { name: section.title })}</small>}</div>
      {columns.length ? <GridEditor columns={columns} rows={card.levels} readOnly={readOnly} mark={`lv:${card.id}`} onChange={(next, rows, mark) => onChange({ ...section, levelColumns: next, cards: cards.map(item => item.id === card.id ? { ...item, levels: rows } : item) }, mark)} />
        : <button type="button" className="pt-tool" onClick={() => onChange({ ...section, levelColumns: ['Seviye', 'Maliyet', 'Süre', 'Kazanç', 'Açılan'], cards: cards.map(item => item.id === card.id ? { ...item, levels: [['1', '', '', '', '']] } : item) }, true)}><Icon name="plus" size={13} />{t('Add a level table')}</button>}
    </section>}

    <section className="pl-block">
      <div className="pl-block-head"><h3>{t('Pictures')}</h3><small>{gallery.length ? t('{count} pictures', { count: gallery.length }) : ''}</small>{!readOnly && <button type="button" className="pt-tool" onClick={() => more.current?.click()}><Icon name="plus" size={13} />{t('Add pictures')}</button>}</div>
      {busy > 0 && <p className="pl-hint">{t('Copying {count} pictures into the plan…', { count: busy })}</p>}
      {gallery.length ? <div className="pl-shots">{gallery.map(file => <figure key={file} className={card.image === file ? 'main' : ''}>
        <ZoomImage src={planImage(planId, file)} alt="" path={planFile(repo, planId, file)} images={shots} index={shots.findIndex(shot => shot.file === file)} />
        {!readOnly && <figcaption>
          <button type="button" onClick={() => set({ image: file })} disabled={card.image === file}>{card.image === file ? t('Main picture') : t('Make main')}</button>
          <button type="button" className="danger" onClick={() => set({ gallery: gallery.filter(item => item !== file), image: card.image === file ? undefined : card.image })} aria-label={t('Remove')}><Icon name="trash" size={12} /></button>
        </figcaption>}
      </figure>)}</div> : <p className="pt-note">{readOnly ? t('No pictures.') : t('Concept drawings, references, variations: drop them anywhere on this page.')}</p>}
    </section>

    {(card.prompt || !readOnly) && <section className="pl-block">
      <div className="pl-block-head"><h3>{t('Prompt text')}</h3><small>{t('For drawing or modelling it')}</small>{card.prompt && <button type="button" className="pt-tool" onClick={() => void copy('prompt', card.prompt || '')}>{copied === 'prompt' ? <><Icon name="check" size={13} />{t('Copied')}</> : <><Icon name="files" size={13} />{t('Copy')}</>}</button>}</div>
      {readOnly ? <p className="pl-entry-text mono">{card.prompt}</p> : <textarea className="pl-entry-text mono" value={card.prompt || ''} onChange={event => set({ prompt: event.target.value || undefined }, 'prompt')} placeholder={t('The prompt that draws it in the style language…')} rows={3} />}
    </section>}

    {!readOnly && <div className="pl-card-foot">
      <button type="button" className={`pt-tool em-delete${armed ? ' armed' : ''}`} onClick={() => { if (!armed) { setArmed(true); window.setTimeout(() => setArmed(false), 3000); return } onChange({ ...section, cards: cards.filter(item => item.id !== card.id) }, true); onBack() }}>
        <Icon name="trash" size={14} />{armed ? t('Click again to delete') : t('Delete the card')}</button>
    </div>}
    <input ref={main} type="file" accept="image/*" hidden onChange={event => { const files = [...(event.target.files || [])]; event.target.value = ''; void addPictures(files, true) }} />
    <input ref={more} type="file" accept="image/*" multiple hidden onChange={event => { const files = [...(event.target.files || [])]; event.target.value = ''; void addPictures(files) }} />
  </div>
}
