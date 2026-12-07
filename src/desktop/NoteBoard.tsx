import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { api, reportError } from './client'
import { Icon } from './Icons'
import { dayNumber } from './homeWork'
import { t } from '../i18n'

export type HomeNote = { id: string; text: string; color: string; x: number; y: number; rotate: number; at: string }
const PAPERS = [
  { id: 'sari', name: 'Yellow', color: '#ffd966' }, { id: 'pembe', name: 'Pink', color: '#ff9ec4' }, { id: 'mavi', name: 'Blue', color: '#8fd3ff' },
  { id: 'yesil', name: 'Green', color: '#a8e69a' }, { id: 'turuncu', name: 'Orange', color: '#ffb877' }, { id: 'mor', name: 'Purple', color: '#c9b3ff' },
]
const paperOf = (id: string) => PAPERS.find(item => item.id === id) ?? PAPERS[0]
const NOTE_W = 150, NOTE_H = 132, GAP = 8, MAX_TEXT = 140
const clampUnit = (value: number) => Math.min(1, Math.max(0, value))
const newNote = (color: string, place: { x: number; y: number }): HomeNote => ({ id: `not-${Date.now().toString(36)}`, text: '', color, ...place, rotate: Math.round((Math.random() * 4 - 2) * 10) / 10, at: new Date().toISOString() })

function whenLabel(at: string) {
  const date = new Date(at), gap = dayNumber(new Date()) - dayNumber(date)
  return gap <= 0 ? t('today') : gap === 1 ? t('yesterday') : date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })
}

/** The board's notes, kept by the service (desktop/service/home-notes.mjs). An empty note lives only here until it has text. */
export function useHomeNotes() {
  const [notes, setNotes] = useState<HomeNote[] | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    api<{ notes: HomeNote[] }>('/home-notes').then(value => { if (live) setNotes(value.notes) }).catch(error => { if (live) { setNotes([]); reportError(error) } })
    return () => { live = false }
  }, [])
  const save = useCallback((next: HomeNote[]) => {
    setNotes(next)
    api('/home-notes', { notes: next.filter(item => item.text.trim()) }).catch(reportError)
  }, [])
  return { notes, editing, setEditing, setNotes, save }
}
export type NoteStore = ReturnType<typeof useHomeNotes>

function NoteCard({ note, editing, wall, onEdit, onDone, onDropped, onNudged, onColor, onDelete, onChat, onTodo }: {
  note: HomeNote; editing: boolean; wall: React.RefObject<HTMLDivElement | null>
  onEdit: () => void; onDone: (text: string) => void; onDropped: (x: number, y: number) => void; onNudged: (x: number, y: number) => void
  onColor: () => void; onDelete: () => void; onChat: () => void; onTodo: () => void
}) {
  const paper = paperOf(note.color)
  const root = useRef<HTMLElement>(null), text = useRef<HTMLDivElement>(null)
  const drag = useRef<{ startX: number; startY: number; x: number; y: number; moved: boolean; id: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  // The text box is not bound to React while typing: a redraw must not move the caret.
  useLayoutEffect(() => { if (text.current && text.current.textContent !== note.text && !editing) text.current.textContent = note.text }, [note.text, editing])
  useEffect(() => {
    const box = text.current
    if (!editing || !box) return
    box.focus()
    const range = document.createRange(); range.selectNodeContents(box); range.collapse(false)
    const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range)
  }, [editing])
  const place = (x: number, y: number) => { root.current?.style.setProperty('--x', String(x)); root.current?.style.setProperty('--y', String(y)) }
  const down = (event: React.PointerEvent) => {
    if (editing || (event.target as HTMLElement).closest('button') || event.button !== 0) return
    drag.current = { startX: event.clientX, startY: event.clientY, x: note.x, y: note.y, moved: false, id: event.pointerId }
    root.current?.setPointerCapture(event.pointerId)
  }
  const move = (event: React.PointerEvent) => {
    const now = drag.current
    if (!now || now.id !== event.pointerId || !root.current || !wall.current) return
    const dx = event.clientX - now.startX, dy = event.clientY - now.startY
    if (!now.moved && Math.hypot(dx, dy) < 4) return
    if (!now.moved) { now.moved = true; setDragging(true) }
    const nextX = clampUnit(note.x + dx / Math.max(1, wall.current.clientWidth - root.current.offsetWidth))
    const nextY = clampUnit(note.y + dy / Math.max(1, wall.current.clientHeight - root.current.offsetHeight))
    now.x = nextX; now.y = nextY
    place(nextX, nextY)
  }
  const up = (event: React.PointerEvent) => {
    const now = drag.current
    if (!now || now.id !== event.pointerId) return
    drag.current = null; setDragging(false)
    if (now.moved) onDropped(now.x, now.y); else onEdit()
  }
  const keyDown = (event: React.KeyboardEvent) => {
    if (editing) {
      if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey)) { event.preventDefault(); text.current?.blur(); root.current?.focus() }
      return
    }
    if (event.target !== root.current) return
    const step = ({ ArrowLeft: [-.04, 0], ArrowRight: [.04, 0], ArrowUp: [0, -.05], ArrowDown: [0, .05] } as Record<string, [number, number]>)[event.key]
    if (step) { event.preventDefault(); onNudged(clampUnit(note.x + step[0]), clampUnit(note.y + step[1])) }
    if (event.key === 'Enter') { event.preventDefault(); onEdit() }
    if (event.key === 'Delete') { event.preventDefault(); onDelete() }
  }
  const style = { '--n': paper.color, '--mercan-n': `var(--mercan-paper-${paper.id})`, '--x': note.x, '--y': note.y, '--rot': note.rotate } as CSSProperties
  const description = t('{color} note: {text}. Arrows move it, Enter edits it.', { color: t(paper.name), text: note.text })
  return <article ref={root} className={`hs-note${dragging ? ' drag' : ''}`} tabIndex={0} style={style} aria-label={description} data-name={t(paper.name).toLocaleLowerCase('tr')} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onKeyDown={keyDown}>
    <div ref={text} className="hs-note-text" data-empty={t('Write here…')} contentEditable={editing ? 'plaintext-only' : undefined} suppressContentEditableWarning role={editing ? 'textbox' : undefined} aria-label={editing ? t('Note text') : undefined} spellCheck={false}
      onBeforeInput={event => { const kind = (event.nativeEvent as InputEvent).inputType; if (kind?.startsWith('insert') && (text.current?.textContent?.length ?? 0) >= MAX_TEXT) event.preventDefault() }}
      onBlur={() => { if (editing) onDone(text.current?.textContent?.trim() ?? '') }} />
    <div className="hs-note-foot">
      <span className="hs-note-when">{whenLabel(note.at)}</span>
      <div className="hs-note-acts">
        <button type="button" title={t('Start a chat with this note')} aria-label={t('Start a chat with this note')} onClick={onChat}><Icon name="send" size={14} /></button>
        <button type="button" title={t('Add to the to-do list')} aria-label={t('Add to the to-do list')} onClick={onTodo}><Icon name="list" size={14} /></button>
        <button type="button" title={t('Change colour')} aria-label={t('Change colour')} onClick={onColor}><Icon name="refresh" size={14} /></button>
        <button type="button" title={t('Remove note')} aria-label={t('Remove note')} onClick={onDelete}><Icon name="trash" size={14} /></button>
      </div>
    </div>
  </article>
}

/** A wall of coloured notes the user leaves for themselves: dragged anywhere, typed on directly, kept across restarts. */
export default function NoteBoard({ store, toast, onChat, onTodo }: {
  store: NoteStore
  toast: (text: string, undo?: () => void) => void
  onChat: (text: string) => void
  onTodo: (text: string) => void
}) {
  const { notes, editing, setEditing, setNotes, save } = store
  const wall = useRef<HTMLDivElement>(null)
  const list = notes ?? []
  const spot = (index: number) => {
    const width = wall.current?.clientWidth ?? 480, height = wall.current?.clientHeight ?? 400
    const columns = Math.max(1, Math.floor((width + GAP) / (NOTE_W + GAP))), rows = Math.max(1, Math.floor((height + GAP) / (NOTE_H + GAP)))
    return { x: columns > 1 ? (index % columns) / (columns - 1) : 0, y: rows > 1 ? (Math.floor(index / columns) % rows) / (rows - 1) : 0 }
  }
  const freeSpot = () => {
    const width = wall.current?.clientWidth ?? 480, height = wall.current?.clientHeight ?? 400
    const dx = (NOTE_W + 6) / Math.max(1, width - NOTE_W), dy = (NOTE_H + 6) / Math.max(1, height - NOTE_H)
    for (let index = 0; index < 24; index++) { const place = spot(index); if (!list.some(item => Math.abs(item.x - place.x) < dx && Math.abs(item.y - place.y) < dy)) return place }
    return { x: .45, y: .4 }
  }
  const add = (color: string, place = freeSpot()) => {
    const note = newNote(color, place)
    setNotes([...list, note]); setEditing(note.id)
  }
  const change = (id: string, patch: Partial<HomeNote>) => save(list.map(item => item.id === id ? { ...item, ...patch } : item))
  const remove = (note: HomeNote) => {
    const at = list.indexOf(note), rest = list.filter(item => item !== note)
    save(rest)
    if (note.text) toast(t('The note left the board.'), () => { const again = [...rest]; again.splice(at, 0, note); save(again) })
  }
  const finish = (note: HomeNote, text: string) => {
    setEditing(null)
    if (!text) { remove(note); return }
    if (text !== note.text) change(note.id, { text })
  }
  // A dropped note lands on top of the others.
  const dropped = (note: HomeNote, x: number, y: number) => save([...list.filter(item => item !== note), { ...note, x, y }])
  const doubleClick = (event: React.MouseEvent) => {
    if (event.target !== wall.current || !wall.current) return
    const box = wall.current.getBoundingClientRect()
    add('sari', { x: clampUnit((event.clientX - box.left - NOTE_W / 2) / Math.max(1, box.width - NOTE_W)), y: clampUnit((event.clientY - box.top - NOTE_H / 2) / Math.max(1, box.height - NOTE_H)) })
  }
  return <section aria-labelledby="hs-board-title">
    <div className="hs-board-head">
      <h2 id="hs-board-title">{t('Note board')}</h2>{list.length > 0 && <small>{t('{count} notes', { count: list.length })}</small>}
      <div className="hs-papers" role="group" aria-label={t('Add a new note')}>
        {PAPERS.map(paper => <button type="button" key={paper.id} style={{ '--n': paper.color, '--mercan-n': `var(--mercan-paper-${paper.id})` } as CSSProperties} title={t('Add a {color} note', { color: t(paper.name).toLocaleLowerCase('tr') })} aria-label={t('Add a {color} note', { color: t(paper.name).toLocaleLowerCase('tr') })} onClick={() => add(paper.id)}><Icon name="plus" size={13} /></button>)}
      </div>
      <button type="button" className="hs-tidy" title={t('Put the notes in neat rows')} disabled={!list.length} onClick={() => save(list.map((item, index) => ({ ...item, ...spot(index) })))}>{t('Tidy')}</button>
    </div>
    <div ref={wall} className="hs-wall" role="group" aria-label={t('Notes')} onDoubleClick={doubleClick}>
      {notes && !list.length && <div className="hs-wall-empty"><div className="hs-wall-ghost" /><h3>{t('The board is empty')}</h3><p>{t('Pick a paper colour above or double-click here to leave your first note.')}</p><button type="button" className="hs-btn hs-primary" onClick={() => add('sari')}><Icon name="plus" size={14} />{t('Add the first note')}</button></div>}
      {list.map(note => <NoteCard key={note.id} note={note} editing={editing === note.id} wall={wall}
        onEdit={() => setEditing(note.id)} onDone={text => finish(note, text)} onDropped={(x, y) => dropped(note, x, y)} onNudged={(x, y) => change(note.id, { x, y })}
        onColor={() => change(note.id, { color: PAPERS[(PAPERS.findIndex(item => item.id === note.color) + 1) % PAPERS.length].id })}
        onDelete={() => remove(note)} onChat={() => onChat(note.text)} onTodo={() => onTodo(note.text)} />)}
    </div>
    <p className="hs-note-tip">{t('Drag to move, click to write. Double-click an empty spot to drop a new note there.')}</p>
  </section>
}
