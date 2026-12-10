import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { box, DEFAULT_SIZE, HEX, MAX_SIZE, MAX_STROKES, moveMark, paintLayer, paintStroke, PALETTE, svgShapes, tidyStroke, type Mark, type Stroke, type Tool } from './annotate'

export const TOOLS: Tool[] = ['arrow', 'circle', 'rect', 'pin', 'text']
export const TOOL_ICONS: Record<Tool, string> = { arrow: '↗', circle: '◯', rect: '▭', pin: '①', text: 'T' }
// Tools whose stroke takes the chosen colour and size; notes and text keep their own look.
const STYLED: Tool[] = ['arrow', 'circle', 'rect']
const STYLE_KEY = 'atolye.annotator.style'
type Style = { color: string; size: number }
function savedStyle(): Style {
  try {
    const value = JSON.parse(localStorage.getItem(STYLE_KEY) || '{}')
    return { color: typeof value.color === 'string' && HEX.test(value.color) ? value.color : PALETTE[0].hex, size: Number.isFinite(value.size) && value.size >= 1 && value.size <= MAX_SIZE ? value.size : DEFAULT_SIZE }
  } catch { return { color: PALETTE[0].hex, size: DEFAULT_SIZE } }
}
/** One undo step: the marks and the paint layer together. */
type Shot = { marks: Mark[]; strokes: Stroke[] }

type AnnotationOptions = {
  size: { w: number; h: number } | null
  initial?: { marks: Mark[]; strokes?: Stroke[] } | null
  visible: boolean
  report: (message: string) => void
  translate: (message: string) => string
  focusNote: (index: number) => void
}

/** Shared pointer input, drawing and history for the desktop and phone editors. */
export function useAnnotation({ size, initial, visible, report, translate, focusNote }: AnnotationOptions) {
  const svg = useRef<SVGSVGElement>(null)
  const [tool, setTool] = useState<Tool | 'select' | 'brush' | 'eraser'>('arrow')
  const [style, setStyle] = useState(savedStyle)
  const [marks, setMarks] = useState<Mark[]>(initial?.marks || [])
  const [strokes, setStrokes] = useState<Stroke[]>(initial?.strokes || [])
  const [draft, setDraft] = useState<Mark | null>(null)
  const [selected, setSelected] = useState(-1)
  const [past, setPast] = useState<Shot[]>([])
  const [future, setFuture] = useState<Shot[]>([])
  const dragging = useRef<{ index: number; at: { x: number; y: number }; mark: Mark; original: Mark[] } | null>(null)
  const layer = useRef<HTMLCanvasElement>(null)
  const live = useRef<Stroke | null>(null)
  const remember = (shot: Shot) => { setPast(current => [...current.slice(-99), shot]); setFuture([]) }
  const changeMarks = (next: Mark[]) => { remember({ marks, strokes }); setMarks(next) }
  const changeStrokes = (next: Stroke[]) => { remember({ marks, strokes }); setStrokes(next) }
  const undo = useCallback(() => {
    const last = past[past.length - 1]
    if (last) { setFuture(current => [...current, { marks, strokes }]); setMarks(last.marks); setStrokes(last.strokes); setPast(current => current.slice(0, -1)); setSelected(-1) }
  }, [past, marks, strokes])
  const redo = useCallback(() => {
    const next = future[future.length - 1]
    if (next) { setPast(current => [...current, { marks, strokes }]); setMarks(next.marks); setStrokes(next.strokes); setFuture(current => current.slice(0, -1)); setSelected(-1) }
  }, [future, marks, strokes])
  useEffect(() => { try { localStorage.setItem(STYLE_KEY, JSON.stringify(style)) } catch { /* private mode */ } }, [style])
  // The paint layer is redrawn from its strokes whenever they change; a stroke in progress is drawn piece by piece.
  useEffect(() => { const context = layer.current?.getContext('2d'); if (context && size) paintLayer(context, strokes, size.w, size.h) }, [strokes, size, visible])
  // A chosen colour or size is used next and also restyles the selected arrow, circle or area.
  const chooseStyle = (change: Partial<Style>) => {
    setStyle(current => ({ ...current, ...change }))
    const target = tool === 'select' ? marks[selected] : undefined
    if (target && STYLED.includes(target.tool)) changeMarks(marks.map((mark, index) => index === selected ? { ...mark, ...change } : mark))
  }
  const point = (event: { clientX: number; clientY: number }) => {
    const rect = svg.current!.getBoundingClientRect()
    return { x: Math.min(size!.w, Math.max(0, (event.clientX - rect.left) / rect.width * size!.w)), y: Math.min(size!.h, Math.max(0, (event.clientY - rect.top) / rect.height * size!.h)) }
  }
  const down = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!size || !event.isPrimary || event.button !== 0) return
    const at = point(event)
    if (tool === 'brush' || tool === 'eraser') {
      if (strokes.length >= MAX_STROKES) { report(translate('The drawing is full. Clear it or undo some strokes.')); return }
      event.currentTarget.setPointerCapture(event.pointerId)
      live.current = { mode: tool === 'brush' ? 'paint' : 'erase', color: style.color, size: style.size, points: [[at.x, at.y]] }
      const context = layer.current?.getContext('2d'); if (context) paintStroke(context, live.current, size.w, size.h)
      return
    }
    if (tool === 'select') {
      const target = (event.target as Element).closest('[data-mark]'), index = target ? Number(target.getAttribute('data-mark')) : -1
      setSelected(index)
      if (index >= 0 && marks[index]) { dragging.current = { index, at, mark: marks[index], original: marks }; event.currentTarget.setPointerCapture(event.pointerId) }
      return
    }
    if (marks.length >= 100) { report(translate('You can add up to 100 marks.')); return }
    if (tool === 'pin' || tool === 'text') {
      changeMarks([...marks, { tool, x1: at.x, y1: at.y, x2: at.x, y2: at.y, note: '' }]); setSelected(marks.length)
      if (tool === 'text') window.requestAnimationFrame(() => focusNote(marks.length))
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDraft({ tool, x1: at.x, y1: at.y, x2: at.x, y2: at.y, note: '', ...(STYLED.includes(tool) ? style : {}) })
  }
  const move = (event: React.PointerEvent<SVGSVGElement>) => {
    const moving = dragging.current, stroke = live.current
    if (stroke && size) {
      // Straight onto the canvas, no React render: a pen or a fast mouse reports several positions per frame.
      const from = stroke.points.length - 1, events = event.nativeEvent.getCoalescedEvents?.() || []
      for (const item of events.length ? events : [event]) { const at = point(item); stroke.points.push([at.x, at.y]) }
      const context = layer.current?.getContext('2d'); if (context) paintStroke(context, stroke, size.w, size.h, from)
    } else if (moving && size) { const at = point(event); setMarks(current => current.map((mark, index) => index === moving.index ? moveMark(moving.mark, at.x - moving.at.x, at.y - moving.at.y, size.w, size.h) : mark)) }
    else if (draft) { const at = point(event); setDraft({ ...draft, x2: at.x, y2: at.y }) }
  }
  const up = () => {
    const moving = dragging.current, stroke = live.current
    if (stroke && size) { live.current = null; changeStrokes([...strokes, tidyStroke(stroke, size.w, size.h)]); return }
    if (moving) { if (JSON.stringify(moving.original) !== JSON.stringify(marks)) remember({ marks: moving.original, strokes }); dragging.current = null; return }
    if (!draft || !size) return
    const { w, h } = box(draft)
    // A click without a drag is not a shape.
    if (Math.max(w, h) >= Math.max(6, Math.min(size.w, size.h) * 0.012)) changeMarks([...marks, draft])
    setDraft(null)
  }

  // React rewrites dangerouslySetInnerHTML whenever the object changes, which would rebuild every
  // shape (and detach the elements under the pointer) on each unrelated render; keep it stable.
  const shapes = useMemo(() => size ? { __html: svgShapes(draft ? [...marks, draft] : marks, size.w, size.h, tool === 'select', selected) } : undefined, [marks, draft, size, tool, selected])
  const cancel = () => {
    if (dragging.current) setMarks(dragging.current.original)
    dragging.current = null
    setDraft(null)
    if (live.current) {
      live.current = null
      const context = layer.current?.getContext('2d')
      if (context && size) paintLayer(context, strokes, size.w, size.h)
    }
  }
  const clear = () => { remember({ marks, strokes }); setMarks([]); setStrokes([]); setSelected(-1) }
  const clearDrawing = () => changeStrokes([])
  const removeSelected = () => { changeMarks(marks.filter((_, index) => index !== selected)); setSelected(-1) }
  return { marks, setMarks, strokes, tool, setTool, selected, setSelected, style, chooseStyle, past, future, undo, redo,
    clear, clearDrawing, removeSelected, svg, layer, shapes, down, move, up, cancel }
}
