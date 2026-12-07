import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../i18n'
import { Icon } from './Icons'
import { planHash } from './planRoute'
import { decisionColumns, newId, type Plan, type PlanCard, type PlanNote } from './planData'

// The Notlar tab: a timeline of the notes dropped along the way (plan.notes) and, read-only, the rows of
// the plan's decision record. Entries go under date headings, newest first.

interface Entry { id: string; day: string; order: number; kind: 'not' | 'karar'; text: string; topic?: string; status?: string; card?: string; own: boolean }

const pad = (value: number) => String(value).padStart(2, '0')
/** The local day of a date ("2026-11-06", with or without a time); '' when it cannot be read. */
function dayOf(date: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date
  const value = new Date(date)
  return Number.isNaN(value.getTime()) ? '' : `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
}
function dayTitle(day: string) {
  if (!day) return t('Undated')
  const value = new Date(`${day}T12:00`)
  return value.toLocaleDateString('tr-TR', value.getFullYear() === new Date().getFullYear() ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' })
}

function entriesOf(plan: Plan): Entry[] {
  const own: Entry[] = (plan.notes || []).map((note, index) => {
    const stamp = note.date.length > 10 ? Date.parse(note.date) : NaN
    return { id: note.id, day: dayOf(note.date), order: Number.isNaN(stamp) ? 1e6 - index : stamp, kind: note.kind, text: note.text, topic: note.topic, card: note.card, own: true }
  })
  const rows = plan.sections.filter(section => !section.hidden).flatMap(section => {
    const at = decisionColumns(section)
    return at ? (section.rows || []).map((row, index): Entry => ({ id: `${section.id}:${index}`, day: dayOf((row[at.date] || '').trim()), order: index, kind: 'karar', text: (row[at.text] || '').replace(/`|\*\*/g, ''), topic: row[at.topic] || undefined, status: at.status >= 0 ? row[at.status] || undefined : undefined, own: false })) : []
  })
  return [...own, ...rows].sort((a, b) => (a.day === b.day ? b.order - a.order : !a.day ? 1 : !b.day ? -1 : b.day.localeCompare(a.day)))
}

/** The card a note is bound to: "<section id>/<card id>", or a bare card id from a hand edit. */
export function cardOfNote(plan: Plan, ref?: string): { section: string; card: PlanCard } | null {
  if (!ref) return null
  const [first, second] = ref.split('/')
  for (const section of plan.sections) {
    if (section.kind !== 'cards' || (second && section.id !== first)) continue
    const card = section.cards?.find(item => item.id === (second || first))
    if (card) return { section: section.id, card }
  }
  return null
}

/** A new note goes first; `date` keeps the time so notes of one day stay in order. */
export const addNote = (plan: Plan, value: Pick<PlanNote, 'kind' | 'text' | 'card'>): Plan => ({ ...plan, notes: [{ id: newId(), date: new Date().toISOString(), ...value }, ...(plan.notes || [])] })
export const removeNote = (plan: Plan, id: string): Plan => ({ ...plan, notes: (plan.notes || []).filter(note => note.id !== id) })

export function NotesTab({ planId, plan, update, draft, setDraft, focusTick, onFocused, onOpenCard }: { planId: string; plan: Plan; update: (plan: Plan) => void; draft: string; setDraft: (value: string) => void; focusTick: number; onFocused: () => void; onOpenCard: (section: string, card: string) => void }) {
  const [kind, setKind] = useState<PlanNote['kind']>('not')
  const [filter, setFilter] = useState<'all' | PlanNote['kind']>('all')
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (focusTick) { area.current?.focus(); onFocused() } }, [focusTick, onFocused])
  const all = useMemo(() => entriesOf(plan), [plan])
  const shown = filter === 'all' ? all : all.filter(entry => entry.kind === filter)
  const days = [...new Set(shown.map(entry => entry.day))]
  const record = plan.sections.find(section => !section.hidden && decisionColumns(section))
  const add = () => {
    const text = draft.trim()
    if (text) { update(addNote(plan, { kind, text })); setDraft('') }
    area.current?.focus()
  }
  return <div className="pl-scroll"><div className="pl-wrap"><div className="pl-notes">
    <section className="pl-paper pl-compose">
      <textarea ref={area} value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); add() } }} placeholder={t('Write what comes to mind: a note or a decision taken')} aria-label={t('Note')} />
      <div className="pl-compose-row">
        <div className="pl-chips" role="group" aria-label={t('Kind')}>
          <button type="button" aria-pressed={kind === 'not'} onClick={() => setKind('not')}>{t('Note')}</button>
          <button type="button" aria-pressed={kind === 'karar'} onClick={() => setKind('karar')}>{t('Decision')}</button>
        </div>
        <span className="pl-grow" />
        <button type="button" className="pl-btn primary pl-compose-add" onClick={add} title="Ctrl+Enter">{t('Add')}</button>
      </div>
    </section>
    <div className="pl-notes-filter">
      <div className="pl-chips" role="group" aria-label={t('Show')}>
        <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>{t('Everything')}</button>
        <button type="button" aria-pressed={filter === 'not'} onClick={() => setFilter('not')}>{t('Notes')}</button>
        <button type="button" aria-pressed={filter === 'karar'} onClick={() => setFilter('karar')}>{t('Decisions')}</button>
      </div>
      <span className="pl-grow" />
      {record && <a className="pl-link" href={planHash(planId, record.id)}>{t('Open the decision record')}</a>}
    </div>
    {!all.length ? <button type="button" className="pl-drop" onClick={() => area.current?.focus()}>{t('No notes yet. Write your first thought.')}</button>
      : !shown.length ? <p className="pl-empty">{t('Nothing of this kind yet.')}</p>
      : days.map(day => <section key={day} className="pl-day">
        <h3>{dayTitle(day)}</h3>
        <div className="pl-paper">{shown.filter(entry => entry.day === day).map(entry => {
          const bound = cardOfNote(plan, entry.card)
          return <div key={entry.id} className="pl-entry-row" data-kind={entry.kind} data-own={entry.own ? '1' : undefined}>
            <span className={`pl-kind${entry.kind === 'karar' ? ' karar' : ''}`}>{entry.kind === 'karar' ? t('Decision') : t('Note')}</span>
            <div className="pl-entry-body">
              {entry.topic && <b>{entry.topic}</b>}
              <p>{entry.text}</p>
              {(bound || entry.status) && <small>
                {bound && <button type="button" className="pl-note-card" onClick={() => onOpenCard(bound.section, bound.card.id)}>{bound.card.title}</button>}
                {entry.status && <span>{entry.status}</span>}
              </small>}
            </div>
            {entry.own && <button type="button" className="pl-note-remove" onClick={() => update(removeNote(plan, entry.id))} aria-label={t('Delete')} title={t('Delete (Ctrl+Z brings it back)')}><Icon name="close" size={13} /></button>}
          </div>
        })}</div>
      </section>)}
  </div></div></div>
}
