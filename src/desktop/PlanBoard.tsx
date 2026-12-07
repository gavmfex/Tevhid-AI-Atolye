import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import ImagePreview from '../components/ImagePreview'
import { t } from '../i18n'
import { reportError, useDesktop } from './client'
import { Icon } from './Icons'
import { NOTE_COLORS, imageSize, isImageFile, newId, planFile, planImage, typing, uploadPlanImage, type Board, type BoardItem, type BoardLink, type ItemType } from './planData'

// The plan's board (Plan Ağı): pictures, notes, text and frames placed freely on an endless surface,
// joined by arrows, like Miro. Drag the empty surface to move around, the wheel zooms, Shift+drag
// selects with a box. Pictures come by dropping files, pasting (Ctrl+V) or the picture button; they
// are copied into the plan's gorseller folder. A frame carries what lies inside it. Any item can point
// to a card's detail page (a building on the board opens its page). The view is kept per computer.

type Tool = 'select' | 'note' | 'text' | 'frame' | 'link'
interface View { x: number; y: number; k: number }
type Drag =
  | { mode: 'pan'; sx: number; sy: number; vx: number; vy: number; moved: boolean }
  | { mode: 'move'; sx: number; sy: number; starts: Map<string, { x: number; y: number }>; moved: boolean }
  | { mode: 'resize'; id: string; sx: number; sy: number; w: number; h: number; ratio: number; moved: boolean }
  | { mode: 'marquee'; x0: number; y0: number; x1: number; y1: number; base: Set<string> }

const GRID = 20
const MIN_K = 0.08, MAX_K = 4
let clipboard: { items: BoardItem[]; links: BoardLink[] } | null = null

const readView = (key: string): View | null => { try { const value = JSON.parse(localStorage.getItem(key) || 'null'); return value && Number.isFinite(value.k) ? value : null } catch { return null } }
const center = (item: BoardItem) => ({ x: item.x + item.w / 2, y: item.y + item.h / 2 })
/** Where the line from a box's centre towards a point leaves the box. */
function edge(item: BoardItem, toward: { x: number; y: number }) {
  const c = center(item), dx = toward.x - c.x, dy = toward.y - c.y
  if (!dx && !dy) return c
  const scale = Math.min(Math.abs((item.w / 2 + 6) / (dx || 1e-9)), Math.abs((item.h / 2 + 6) / (dy || 1e-9)))
  return { x: c.x + dx * scale, y: c.y + dy * scale }
}
const inside = (item: BoardItem, frame: BoardItem) => item.id !== frame.id && item.x >= frame.x && item.y >= frame.y && item.x + item.w <= frame.x + frame.w && item.y + item.h <= frame.y + frame.h
const ink = (color: string | undefined) => color === '#1f2937' ? '#f8fafc' : '#1c1917'

export default function PlanBoard({ planId, board, onChange, readOnly = false, viewKey, cards, onOpenCard }: {
  planId: string; board: Board; onChange: (board: Board, mark: boolean) => void; readOnly?: boolean; viewKey: string
  cards: { key: string; label: string }[]; onOpenCard: (key: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<View>(() => readView(viewKey) || { x: 80, y: 60, k: 1 })
  const [tool, setTool] = useState<Tool>('select')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [link, setLink] = useState<string | null>(null)
  const [linkFrom, setLinkFrom] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const { repo } = useDesktop()
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [uploading, setUploading] = useState(0)
  const [dropping, setDropping] = useState(false)
  const [space, setSpace] = useState(false)
  const drag = useRef<Drag | null>(null)
  const [dragMode, setDragMode] = useState<Drag['mode'] | null>(null)
  const latest = useRef({ board, view })
  useLayoutEffect(() => { latest.current = { board, view } })
  const fileInput = useRef<HTMLInputElement>(null)
  const byId = useMemo(() => new Map(board.items.map(item => [item.id, item])), [board.items])
  // The preview steps through the board's pictures in reading order, top to bottom and left to right.
  const pictures = useMemo(() => board.items.filter(item => item.type === 'image' && item.src).sort((a, b) => a.y - b.y || a.x - b.x), [board.items])
  const ordered = useMemo(() => [...board.items].sort((a, b) => (a.type === 'frame' ? 0 : 1) - (b.type === 'frame' ? 0 : 1) || a.z - b.z), [board.items])
  const cardLabel = useMemo(() => new Map(cards.map(card => [card.key, card.label])), [cards])

  useEffect(() => { const timer = window.setTimeout(() => { try { localStorage.setItem(viewKey, JSON.stringify(view)) } catch { /* yalnızca bu oturum */ } }, 300); return () => window.clearTimeout(timer) }, [view, viewKey])

  const toWorld = useCallback((clientX: number, clientY: number) => {
    const rect = host.current!.getBoundingClientRect(), { x, y, k } = latest.current.view
    return { x: (clientX - rect.left - x) / k, y: (clientY - rect.top - y) / k }
  }, [])
  const snap = (value: number) => latest.current.board.snap ? Math.round(value / GRID) * GRID : Math.round(value)
  const commit = (items: BoardItem[], mark = true, links = latest.current.board.links) => onChange({ ...latest.current.board, items, links }, mark)
  const topZ = () => latest.current.board.items.reduce((max, item) => Math.max(max, item.z), 0) + 1

  const fit = useCallback((items = latest.current.board.items) => {
    const rect = host.current?.getBoundingClientRect()
    if (!rect) return
    if (!items.length) { setView({ x: rect.width / 2 - 200, y: rect.height / 2 - 150, k: 1 }); return }
    const minX = Math.min(...items.map(item => item.x)), minY = Math.min(...items.map(item => item.y))
    const maxX = Math.max(...items.map(item => item.x + item.w)), maxY = Math.max(...items.map(item => item.y + item.h))
    const k = Math.max(MIN_K, Math.min(1.5, (rect.width - 120) / (maxX - minX || 1), (rect.height - 120) / (maxY - minY || 1)))
    setView({ k, x: rect.width / 2 - (minX + maxX) / 2 * k, y: rect.height / 2 - (minY + maxY) / 2 * k })
  }, [])
  // A presentation (and a board seen for the first time) opens with everything in view.
  useLayoutEffect(() => { if (readOnly || !readView(viewKey)) fit() }, [readOnly, viewKey, fit])

  const zoomAt = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const rect = host.current!.getBoundingClientRect()
    const px = (clientX ?? rect.left + rect.width / 2) - rect.left, py = (clientY ?? rect.top + rect.height / 2) - rect.top
    setView(current => {
      const k = Math.min(MAX_K, Math.max(MIN_K, current.k * factor))
      return { k, x: px - (px - current.x) * (k / current.k), y: py - (py - current.y) * (k / current.k) }
    })
  }, [])
  useEffect(() => {
    const element = host.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest('textarea')) return
      event.preventDefault()
      // A trackpad's two-finger scroll pans; the mouse wheel (or a pinch, which arrives with Ctrl) zooms.
      if (!event.ctrlKey && event.deltaMode === 0 && Math.abs(event.deltaX) > 0) { setView(current => ({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY })); return }
      zoomAt(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), event.clientX, event.clientY)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [zoomAt])

  /** Copies pictures into the plan and puts them on the board side by side from a point. */
  const addImages = useCallback(async (files: File[], at?: { x: number; y: number }) => {
    const pictures = files.filter(isImageFile)
    if (!pictures.length || readOnly) return
    const rect = host.current!.getBoundingClientRect()
    const start = at ?? toWorld(rect.left + rect.width / 2 - 150, rect.top + rect.height / 2 - 120), y = start.y
    let x = start.x
    setUploading(count => count + pictures.length)
    const added: BoardItem[] = []
    let z = topZ()
    for (const file of pictures) {
      try {
        const [size, src] = await Promise.all([imageSize(file), uploadPlanImage(planId, file, file.name || 'gorsel.png')])
        const scale = Math.min(1, 360 / Math.max(size.w, size.h))
        const item: BoardItem = { id: newId(), type: 'image', x: snap(x), y: snap(y), w: Math.round(size.w * scale), h: Math.round(size.h * scale), z: z++, src }
        added.push(item); x += item.w + 30
      } catch (error) { reportError(error) } finally { setUploading(count => count - 1) }
    }
    if (added.length) { commit([...latest.current.board.items, ...added]); setSelected(new Set(added.map(item => item.id))) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planId, readOnly, toWorld])

  const create = (type: ItemType, at: { x: number; y: number }) => {
    const size = type === 'note' ? { w: 200, h: 200 } : type === 'frame' ? { w: 640, h: 420 } : { w: 280, h: 60 }
    const item: BoardItem = { id: newId(), type, x: snap(at.x - (type === 'text' ? 0 : size.w / 2)), y: snap(at.y - (type === 'text' ? 20 : size.h / 2)), ...size, z: topZ(),
      ...(type === 'note' ? { color: NOTE_COLORS[0], text: '' } : type === 'frame' ? { text: t('Frame') } : { text: '', size: 24 }) }
    commit([...latest.current.board.items, item])
    setSelected(new Set([item.id])); setTool('select')
    // After the click's own focus change, or the new editor would lose its focus at once.
    if (type !== 'frame') window.setTimeout(() => setEditing(item.id), 0)
  }

  const removeSelected = () => {
    const { items, links } = latest.current.board
    if (link) { commit(items, true, links.filter(item => item.id !== link)); setLink(null); return }
    if (!selected.size) return
    commit(items.filter(item => !selected.has(item.id)), true, links.filter(item => !selected.has(item.from) && !selected.has(item.to)))
    setSelected(new Set())
  }
  const paste = (source: { items: BoardItem[]; links: BoardLink[] }, offset = 30) => {
    const ids = new Map(source.items.map(item => [item.id, newId()]))
    let z = topZ()
    const items = source.items.map(item => ({ ...item, id: ids.get(item.id)!, x: item.x + offset, y: item.y + offset, z: z++ }))
    const links = source.links.filter(item => ids.has(item.from) && ids.has(item.to)).map(item => ({ ...item, id: newId(), from: ids.get(item.from)!, to: ids.get(item.to)! }))
    commit([...latest.current.board.items, ...items], true, [...latest.current.board.links, ...links])
    setSelected(new Set(items.map(item => item.id)))
  }
  const copySelection = () => {
    const items = latest.current.board.items.filter(item => selected.has(item.id))
    if (items.length) clipboard = { items, links: latest.current.board.links.filter(item => selected.has(item.from) && selected.has(item.to)) }
  }
  const restack = (front: boolean) => {
    const { items } = latest.current.board
    const edgeZ = front ? Math.max(...items.map(item => item.z)) + 1 : Math.min(...items.map(item => item.z)) - 1
    commit(items.map(item => selected.has(item.id) ? { ...item, z: edgeZ } : item))
  }
  const patchSelected = (patch: Partial<BoardItem>) => commit(latest.current.board.items.map(item => selected.has(item.id) ? { ...item, ...patch } : item))
  /** Lays the chosen items (or every picture when none is chosen) out in a tidy grid, top-left first. */
  const arrange = (sameHeight = false) => {
    const { items } = latest.current.board
    const chosen = items.filter(item => item.type !== 'frame' && (selected.size ? selected.has(item.id) : item.type === 'image')).sort((a, b) => a.y - b.y || a.x - b.x)
    if (chosen.length < 2) return
    const height = sameHeight ? [...chosen].sort((a, b) => a.h - b.h)[Math.floor(chosen.length / 2)].h : 0
    const sized = new Map(chosen.map(item => [item.id, sameHeight ? { w: Math.round(item.w * height / item.h), h: height } : { w: item.w, h: item.h }]))
    const columns = Math.ceil(Math.sqrt(chosen.length)), gap = 40
    const cellW = Math.max(...[...sized.values()].map(size => size.w)), cellH = Math.max(...[...sized.values()].map(size => size.h))
    const startX = Math.min(...chosen.map(item => item.x)), startY = Math.min(...chosen.map(item => item.y))
    const place = new Map(chosen.map((item, index) => [item.id, { ...sized.get(item.id)!, x: snap(startX + (index % columns) * (cellW + gap)), y: snap(startY + Math.floor(index / columns) * (cellH + gap)) }]))
    commit(items.map(item => place.has(item.id) ? { ...item, ...place.get(item.id)! } : item))
    setSelected(new Set(chosen.map(item => item.id)))
  }

  useEffect(() => {
    if (readOnly) return
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target) || document.querySelector('.desk-scrim, dialog.mak-lightbox[open]')) return
      if (event.code === 'Space' && !event.repeat) { setSpace(event.type === 'keydown'); if (event.type === 'keydown') event.preventDefault(); return }
      if (event.type !== 'keydown') return
      const ctrl = event.ctrlKey || event.metaKey, key = event.key.toLowerCase()
      if (key === 'delete' || key === 'backspace') { event.preventDefault(); removeSelected() }
      else if (ctrl && key === 'a') { event.preventDefault(); setSelected(new Set(latest.current.board.items.map(item => item.id))) }
      else if (ctrl && key === 'd') { event.preventDefault(); copySelection(); if (clipboard) paste(clipboard) }
      else if (ctrl && key === 'c') copySelection()
      else if (ctrl || event.altKey) return
      else if (key === 'escape') { setSelected(new Set()); setLink(null); setLinkFrom(null); setTool('select') }
      else if (key === 'v') setTool('select')
      else if (key === 'n') setTool('note')
      else if (key === 't') setTool('text')
      else if (key === 'f' && event.shiftKey) setTool('frame')
      else if (key === 'f') fit()
      else if (key === 'l') { setTool('link'); setLinkFrom(null) }
      else if (key === '+' || key === '=') zoomAt(1.2)
      else if (key === '-') zoomAt(1 / 1.2)
      else if (key === ']') restack(true)
      else if (key === '[') restack(false)
      else if (key.startsWith('arrow') && selected.size) {
        event.preventDefault()
        const step = event.shiftKey ? GRID * 2 : latest.current.board.snap ? GRID : 1
        const dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0, dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0
        commit(latest.current.board.items.map(item => selected.has(item.id) ? { ...item, x: item.x + dx, y: item.y + dy } : item), !event.repeat)
      }
    }
    // Pasting: pictures from the clipboard (a screenshot, a copied image), else items copied on the board.
    const onPaste = (event: ClipboardEvent) => {
      if (typing(event.target) || document.querySelector('.desk-scrim, dialog.mak-lightbox[open]')) return
      const files = [...(event.clipboardData?.files || [])].filter(isImageFile)
      if (files.length) { event.preventDefault(); void addImages(files) }
      else if (clipboard) { event.preventDefault(); paste(clipboard) }
    }
    window.addEventListener('keydown', onKey); window.addEventListener('keyup', onKey); window.addEventListener('paste', onPaste)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey); window.removeEventListener('paste', onPaste) }
  })

  const onMove = useCallback((event: PointerEvent | ReactPointerEvent) => {
    const state = drag.current
    if (!state) return
    const { k } = latest.current.view
    if (state.mode === 'pan') { state.moved = true; setView(current => ({ ...current, x: state.vx + event.clientX - state.sx, y: state.vy + event.clientY - state.sy })); return }
    if (state.mode === 'marquee') {
      const point = toWorld(event.clientX, event.clientY)
      state.x1 = point.x; state.y1 = point.y
      const box = { x: Math.min(state.x0, state.x1), y: Math.min(state.y0, state.y1), w: Math.abs(state.x1 - state.x0), h: Math.abs(state.y1 - state.y0) }
      setMarquee(box)
      const hit = latest.current.board.items.filter(item => item.x < box.x + box.w && item.x + item.w > box.x && item.y < box.y + box.h && item.y + item.h > box.y).map(item => item.id)
      setSelected(new Set([...state.base, ...hit]))
      return
    }
    const dx = (event.clientX - state.sx) / k, dy = (event.clientY - state.sy) / k
    if (!state.moved && Math.abs(dx) * k < 3 && Math.abs(dy) * k < 3) return
    const first = !state.moved
    state.moved = true
    const { items } = latest.current.board
    if (state.mode === 'move') commit(items.map(item => { const start = state.starts.get(item.id); return start ? { ...item, x: snap(start.x + dx), y: snap(start.y + dy) } : item }), first)
    else {
      // A picture keeps its proportions unless Shift is held.
      const w = snap(Math.max(40, state.w + dx)), h = state.ratio && !event.shiftKey ? Math.round(w / state.ratio) : snap(Math.max(30, state.h + dy))
      commit(items.map(item => item.id === state.id ? { ...item, w, h } : item), first)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toWorld])
  const onUp = () => {
    const state = drag.current
    drag.current = null; setMarquee(null); setDragMode(null)
    if (state?.mode === 'pan' && !state.moved) { setSelected(new Set()); setLink(null) }
  }
  // The surface keeps the pointer while dragging, so moves over items and outside the board still arrive.
  const begin = (state: Drag, event: ReactPointerEvent) => { drag.current = state; setDragMode(state.mode); host.current?.setPointerCapture(event.pointerId) }

  const surfaceDown = (event: ReactPointerEvent) => {
    if (event.button === 2) return
    host.current?.focus({ preventScroll: true })
    setEditing(null)
    const v = latest.current.view
    if (!readOnly && event.button === 0 && !space && (tool === 'note' || tool === 'text' || tool === 'frame')) { create(tool, toWorld(event.clientX, event.clientY)); return }
    if (!readOnly && event.button === 0 && event.shiftKey && !space) {
      const point = toWorld(event.clientX, event.clientY)
      begin({ mode: 'marquee', x0: point.x, y0: point.y, x1: point.x, y1: point.y, base: new Set(selected) }, event); return
    }
    begin({ mode: 'pan', sx: event.clientX, sy: event.clientY, vx: v.x, vy: v.y, moved: false }, event)
  }
  const itemDown = (event: ReactPointerEvent, item: BoardItem) => {
    if (event.button === 1 || space || readOnly) { surfaceDown(event); return }
    if (event.button !== 0) return
    event.stopPropagation()
    host.current?.focus({ preventScroll: true })
    if (editing === item.id) return
    setEditing(null); setLink(null)
    if (tool === 'link') {
      if (!linkFrom) { setLinkFrom(item.id); return }
      if (linkFrom !== item.id && !board.links.some(entry => (entry.from === linkFrom && entry.to === item.id) || (entry.from === item.id && entry.to === linkFrom))) commit(board.items, true, [...board.links, { id: newId(), from: linkFrom, to: item.id }])
      setLinkFrom(null); setTool('select'); return
    }
    if (tool !== 'select') { create(tool, toWorld(event.clientX, event.clientY)); return }
    let next = selected
    if (event.shiftKey) { next = new Set(selected); if (next.has(item.id)) next.delete(item.id); else next.add(item.id) }
    else if (!selected.has(item.id)) next = new Set([item.id])
    setSelected(next)
    // A frame carries what lies inside it.
    const moving = new Set(next)
    for (const id of next) { const frame = byId.get(id); if (frame?.type === 'frame') for (const other of board.items) if (inside(other, frame)) moving.add(other.id) }
    begin({ mode: 'move', sx: event.clientX, sy: event.clientY, starts: new Map(board.items.filter(entry => moving.has(entry.id)).map(entry => [entry.id, { x: entry.x, y: entry.y }])), moved: false }, event)
  }
  // The surface holds the pointer while an item is pressed, so a double click arrives here, not on the item.
  const surfaceDoubleClick = (event: ReactMouseEvent) => {
    const id = (document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)?.closest<HTMLElement>('.pb-item')?.dataset.id
    const item = id ? byId.get(id) : undefined
    if (!item || editing === item.id) return
    if (item.link && readOnly) onOpenCard(item.link)
    else if (item.type === 'image') setPreview(item.id)
    else if (!readOnly) setEditing(item.id)
  }
  const resizeDown = (event: ReactPointerEvent, item: BoardItem) => {
    event.stopPropagation()
    begin({ mode: 'resize', id: item.id, sx: event.clientX, sy: event.clientY, w: item.w, h: item.h, ratio: item.type === 'image' ? item.w / item.h : 0, moved: false }, event)
  }

  const single = selected.size === 1 ? byId.get([...selected][0]) ?? null : null
  const chosen = board.items.filter(item => selected.has(item.id))
  const box = chosen.length ? { x: Math.min(...chosen.map(item => item.x)), y: Math.min(...chosen.map(item => item.y)), r: Math.max(...chosen.map(item => item.x + item.w)) } : null
  const chosenLink = link ? board.links.find(item => item.id === link) ?? null : null
  const linkEnds = chosenLink ? [byId.get(chosenLink.from), byId.get(chosenLink.to)] : []
  const linkMid = linkEnds[0] && linkEnds[1] ? { x: (center(linkEnds[0]).x + center(linkEnds[1]).x) / 2, y: (center(linkEnds[0]).y + center(linkEnds[1]).y) / 2 } : null
  const surfaceStyle = { '--k': view.k, backgroundSize: board.background === 'plain' ? undefined : `${GRID * view.k}px ${GRID * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` } as CSSProperties

  return <div className={`pb-wrap${readOnly ? ' read' : ''}`}>
    <div ref={host} tabIndex={0} className={`pb-surface pb-${board.background}${space || dragMode === 'pan' ? ' panning' : ''}${tool !== 'select' ? ' placing' : ''}${dropping ? ' dropping' : ''}`} style={surfaceStyle}
      onPointerDown={surfaceDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onDoubleClick={surfaceDoubleClick} onAuxClick={event => event.preventDefault()}
      onDragOver={event => { if (!readOnly && event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDropping(true) } }}
      onDragLeave={event => { if (event.currentTarget === event.target) setDropping(false) }}
      onDrop={event => { event.preventDefault(); setDropping(false); void addImages([...event.dataTransfer.files], toWorld(event.clientX, event.clientY)) }}
      aria-label={t('Plan board')}>
      <div className="pb-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        <svg className="pb-links" aria-hidden="true">
          <defs><marker id={`pb-arrow-${viewKey}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path className="pb-arrowhead" d="M0 0L10 5L0 10z" /></marker></defs>
          {board.links.map(entry => {
            const from = byId.get(entry.from), to = byId.get(entry.to)
            if (!from || !to) return null
            const a = edge(from, center(to)), b = edge(to, center(from))
            const d = `M${a.x} ${a.y}L${b.x} ${b.y}`
            return <g key={entry.id} className={`pb-link${link === entry.id ? ' on' : ''}`}>
              <path d={d} className="pb-link-hit" onPointerDown={event => { if (readOnly) return; event.stopPropagation(); setSelected(new Set()); setLink(entry.id) }} />
              <path d={d} className="pb-link-line" markerEnd={`url(#pb-arrow-${viewKey})`} />
            </g>
          })}
        </svg>
        {ordered.map(item => <Item key={item.id} planId={planId} item={item} selected={selected.has(item.id)} linkFrom={linkFrom === item.id} editing={editing === item.id} readOnly={readOnly}
          cardLabel={item.link ? cardLabel.get(item.link) ?? null : null}
          onDown={event => itemDown(event, item)} onResize={event => resizeDown(event, item)} onLook={() => setPreview(item.id)}
          onText={text => { setEditing(null); if (text !== (item.text ?? '')) commit(latest.current.board.items.map(entry => entry.id === item.id ? { ...entry, text } : entry)) }}
          onOpenCard={() => item.link && onOpenCard(item.link)} />)}
        {marquee && <div className="pb-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
      </div>
      {!board.items.length && <div className="pb-empty">{readOnly ? t('This board is empty.') : <>
        <strong>{t('Start your plan board')}</strong>
        <span>{t('Drop pictures here, paste with Ctrl+V, or add notes with the tools on the left. Drag the empty surface to move, the wheel zooms, Shift+drag selects.')}</span>
      </>}</div>}
      {dropping && <div className="pb-drop">{t('Drop the pictures to add them to the board')}</div>}
    </div>

    {!readOnly && <div className="pb-tools" role="toolbar" aria-label={t('Board tools')}>
      {([['select', 'cursor', t('Select and move (V)')], ['note', 'note', t('Note (N)')], ['text', 'text', t('Text (T)')], ['frame', 'square', t('Frame (Shift+F)')], ['link', 'branch', t('Arrow between two items (L)')]] as const).map(([id, icon, label]) =>
        <button key={id} type="button" className={tool === id ? 'on' : ''} aria-pressed={tool === id} title={label} aria-label={label} onClick={() => { setTool(id); setLinkFrom(null) }}><Icon name={icon} size={16} /></button>)}
      <button type="button" title={t('Add pictures')} aria-label={t('Add pictures')} onClick={() => fileInput.current?.click()}><Icon name="camera" size={16} /></button>
      <i />
      <button type="button" title={t('Arrange in a grid (the chosen items, or every picture)')} aria-label={t('Arrange in a grid')} onClick={() => arrange(false)}><Icon name="columns" size={16} /></button>
      <button type="button" title={t('Arrange with the same height')} aria-label={t('Arrange with the same height')} onClick={() => arrange(true)}><Icon name="pixel" size={16} /></button>
      <button type="button" className={board.snap ? 'on' : ''} aria-pressed={board.snap} title={t('Snap to the grid')} aria-label={t('Snap to the grid')} onClick={() => onChange({ ...board, snap: !board.snap }, true)}><Icon name="lock" size={16} /></button>
      <button type="button" title={t('Background: dots, grid or plain')} aria-label={t('Background')} onClick={() => onChange({ ...board, background: board.background === 'dots' ? 'grid' : board.background === 'grid' ? 'plain' : 'dots' }, true)}><Icon name="workspace" size={16} /></button>
    </div>}
    <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={event => { const files = [...(event.target.files || [])]; event.target.value = ''; void addImages(files) }} />

    <div className="pb-zoom">
      <button type="button" onClick={() => zoomAt(1 / 1.2)} aria-label={t('Zoom out')}>−</button>
      <button type="button" className="pb-zoom-value" onClick={() => setView(current => ({ ...current, k: 1 }))} title={t('Actual size')}>{Math.round(view.k * 100)}%</button>
      <button type="button" onClick={() => zoomAt(1.2)} aria-label={t('Zoom in')}>+</button>
      <button type="button" onClick={() => fit()} title={t('Fit everything (F)')}><Icon name="focus" size={14} /></button>
    </div>

    {tool === 'link' && <div className="pb-hint">{linkFrom ? t('Now click the item the arrow goes to.') : t('Click the item the arrow starts from.')}</div>}
    {uploading > 0 && <div className="pb-hint">{t('Copying {count} pictures into the plan…', { count: uploading })}</div>}

    {!readOnly && box && !editing && dragMode !== 'move' && dragMode !== 'resize' && <div className="pb-bar" style={{ left: view.x + (box.x + box.r) / 2 * view.k, top: Math.max(8, view.y + box.y * view.k - 52) }} onPointerDown={event => event.stopPropagation()}>
      {chosen.some(item => item.type === 'note' || item.type === 'frame' || item.type === 'text') && <span className="pb-colors">{NOTE_COLORS.map(color => <button key={color} type="button" style={{ background: color }} className={single?.color === color ? 'on' : ''} onClick={() => patchSelected({ color })} aria-label={t('Colour')} />)}</span>}
      {single && (single.type === 'text' || single.type === 'note') && <>
        <button type="button" onClick={() => patchSelected({ size: Math.max(10, (single.size || (single.type === 'note' ? 18 : 24)) - 4) })} title={t('Smaller text')}>A−</button>
        <button type="button" onClick={() => patchSelected({ size: Math.min(120, (single.size || (single.type === 'note' ? 18 : 24)) + 4) })} title={t('Larger text')}>A+</button>
      </>}
      {single && cards.length > 0 && <select value={single.link || ''} onChange={event => patchSelected({ link: event.target.value || undefined })} title={t('Open a card\'s detail page from this item')}>
        <option value="">{t('No detail page')}</option>
        {cards.map(card => <option key={card.key} value={card.key}>{card.label}</option>)}
      </select>}
      {single?.type === 'image' && <button type="button" onClick={() => setPreview(single.id)} title={t('Look closer')}><Icon name="eye" size={14} /></button>}
      {single && (single.type === 'image' || single.type === 'frame') && <button type="button" onClick={() => setEditing(single.id)} title={single.type === 'image' ? t('Caption') : t('Rename')}><Icon name="edit" size={14} /></button>}
      <button type="button" onClick={() => restack(true)} title={t('Bring to front (])')}><Icon name="up" size={14} /></button>
      <button type="button" onClick={() => restack(false)} title={t('Send to back ([)')}><Icon name="down" size={14} /></button>
      <button type="button" onClick={() => { copySelection(); if (clipboard) paste(clipboard) }} title={t('Duplicate (Ctrl+D)')}><Icon name="files" size={14} /></button>
      <button type="button" className="danger" onClick={removeSelected} title={t('Delete (Del)')}><Icon name="trash" size={14} /></button>
    </div>}
    {!readOnly && chosenLink && linkMid && <div className="pb-bar" style={{ left: view.x + linkMid.x * view.k, top: view.y + linkMid.y * view.k - 48 }} onPointerDown={event => event.stopPropagation()}>
      <button type="button" onClick={() => commit(board.items, true, board.links.map(item => item.id === link ? { ...item, from: item.to, to: item.from } : item))} title={t('Reverse the arrow')}><Icon name="refresh" size={14} /></button>
      <button type="button" className="danger" onClick={removeSelected} title={t('Delete the arrow')}><Icon name="trash" size={14} /></button>
    </div>}
    {preview && pictures.some(item => item.id === preview) && <ImagePreview url={planImage(planId, byId.get(preview)!.src)} title={byId.get(preview)!.text || t('Image')} onClose={() => { setPreview(null); host.current?.focus({ preventScroll: true }) }}
      path={planFile(repo, planId, byId.get(preview)!.src)} images={pictures.map(item => ({ url: planImage(planId, item.src), title: item.text || t('Image'), path: planFile(repo, planId, item.src) }))} start={pictures.findIndex(item => item.id === preview)} />}
  </div>
}

function Item({ planId, item, selected, linkFrom, editing, readOnly, cardLabel, onDown, onResize, onLook, onText, onOpenCard }: {
  planId: string; item: BoardItem; selected: boolean; linkFrom: boolean; editing: boolean; readOnly: boolean; cardLabel: string | null
  onDown: (event: ReactPointerEvent) => void; onResize: (event: ReactPointerEvent) => void; onLook: () => void; onText: (text: string) => void; onOpenCard: () => void
}) {
  const fontSize = item.size || (item.type === 'note' ? 18 : 24)
  const style = { left: item.x, top: item.y, width: item.w, height: item.h, '--note': item.color || NOTE_COLORS[0], '--note-ink': ink(item.color), fontSize } as CSSProperties
  const editor = <Editor text={item.text ?? ''} onDone={onText} placeholder={item.type === 'image' ? t('Caption') : t('Write…')} />
  return <div className={`pb-item pb-${item.type}${selected ? ' selected' : ''}${linkFrom ? ' link-from' : ''}${item.link ? ' has-link' : ''}`} style={style} data-id={item.id} onPointerDown={onDown}>
    {item.type === 'image' && <><img src={planImage(planId, item.src)} alt={item.text || ''} draggable={false} />{(item.text || editing) && <div className="pb-caption">{editing ? editor : item.text}</div>}</>}
    {item.type === 'note' && (editing ? editor : <div className="pb-body">{item.text}</div>)}
    {item.type === 'text' && (editing ? editor : <div className="pb-body">{item.text || (readOnly ? '' : t('Text'))}</div>)}
    {item.type === 'frame' && <div className="pb-frame-title">{editing ? <input autoFocus defaultValue={item.text} onBlur={event => onText(event.target.value)} onPointerDown={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Enter' || event.key === 'Escape') (event.target as HTMLInputElement).blur() }} /> : item.text}</div>}
    {item.type === 'image' && <button type="button" className="pb-look" onPointerDown={event => event.stopPropagation()} onClick={onLook} title={t('Look closer')} aria-label={t('Look closer')}><Icon name="eye" size={14} /></button>}
    {item.link && <button type="button" className="pb-open" onPointerDown={event => event.stopPropagation()} onClick={onOpenCard} title={cardLabel ? t('Open: {name}', { name: cardLabel }) : t('Open the detail page')}>↗</button>}
    {selected && !readOnly && <span className="pb-handle" onPointerDown={onResize} aria-hidden="true" />}
  </div>
}

/** Writing on a note, a text or a caption; Esc or Ctrl+Enter (or clicking away) keeps it. */
function Editor({ text, onDone, placeholder }: { text: string; onDone: (text: string) => void; placeholder: string }) {
  const [draft, setDraft] = useState(text)
  return <textarea className="pb-editor" autoFocus value={draft} onChange={event => setDraft(event.target.value)} onBlur={() => onDone(draft)} onPointerDown={event => event.stopPropagation()}
    onKeyDown={event => { if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) { event.preventDefault(); (event.target as HTMLTextAreaElement).blur() } }} placeholder={placeholder} />
}
