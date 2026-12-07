import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceEntity, WorkspaceState } from '../types'
import type { ChatSession } from './types'
import { api, authHeaders, pickFiles, useDesktop } from './client'
import { Icon } from './Icons'
import { useFileUrl } from './fileUrl'
import { box, brushWidth, DEFAULT_SIZE, DRAWN, drawn, feedbackMessage, HEX, MAX_SIZE, MAX_STROKES, moveMark, paintLayer, paintStroke, PALETTE, renderMarked, svgShapes, tidyStroke, TOOL_LABELS, type Mark, type Stroke, type Tool } from './annotate'
import { loadRevision, saveRevision, type RevisionDraft } from './revisionDraft'
import { revisionBlock, visibleNotes } from './revisionText'
import { t } from '../i18n'
import { lastChat } from './snapTarget'
import { chatsByUse } from './chatActivity'
import { placeOf, useChatProjects } from './chatProject'
import './annotator.css'

const TOOLS: Tool[] = ['arrow', 'circle', 'rect', 'pin', 'text']
const TOOL_ICONS: Record<Tool, string> = { arrow: '↗', circle: '◯', rect: '▭', pin: '①', text: 'T' }
const MESSAGE_KINDS: Record<Tool, string> = { arrow: 'Ok', circle: 'Daire', rect: 'Alan', pin: 'Not', text: 'Yazı' }
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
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

/** Before and after on top of each other; the handle reveals the before image from the left. */
export function CompareImages({ before, after, beforeLabel, afterLabel }: { before: string; after: string; beforeLabel: string; afterLabel: string }) {
  const [split, setSplit] = useState(50)
  return <div className="compare-images">
    <div className="compare-stage">
      <img src={after} alt={afterLabel} draggable={false} />
      <img src={before} alt={beforeLabel} draggable={false} className="compare-before" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
      <span className="compare-line" style={{ left: `${split}%` }} />
      <span className="compare-tag before">{beforeLabel}</span><span className="compare-tag after">{afterLabel}</span>
    </div>
    <input type="range" min={0} max={100} value={split} onChange={event => setSplit(Number(event.target.value))} aria-label={t('Before / after split')} />
  </div>
}

type Sent = { chat: string | null; task: string | null; submitted: boolean }

/**
 * Mark up a saved screenshot and send it to a chat the user picks. Nothing reaches a chat or an AI
 * until the user presses a send button on the preview; the source image is never changed.
 */
type AnnotatorProps = {
  source: string; label: string; close: () => void; done: (result: Sent) => void
  heading?: string; markedLabel?: string
  draftScope?: string; draftIdentity?: string
  /** Mark-up only: the marked copy and the notes go back to the message box that opened it. */
  marked?: (result: { path: string; notes: string; source: string }) => void | Promise<void>
  /** The chat to suggest; else the one whose message box the user last used, else the selected one. */
  initialChat?: string
  /** The request already written for the screenshot; it becomes the general note. */
  initialNote?: string
}

export default function Annotator(props: AnnotatorProps) {
  const { close } = props
  const scope = props.draftScope || '', identity = props.draftIdentity || props.source
  const key = JSON.stringify([scope, identity]), [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ key: string; draft: RevisionDraft | null; error?: string } | null>(null)
  useEffect(() => {
    let live = true
    loadRevision(scope, identity).then(({ draft }) => { if (live) setLoaded({ key, draft }) }, reason => { if (live) setLoaded({ key, draft: null, error: message(reason) }) })
    return () => { live = false }
  }, [key, scope, identity, attempt])
  useEffect(() => {
    if (loaded?.key === key && !loaded.error) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } }
    window.addEventListener('keydown', escape, true); return () => window.removeEventListener('keydown', escape, true)
  }, [loaded, key, close])
  if (loaded?.key !== key || loaded.error) return createPortal(<div className="desk-scrim annotator-scrim"><div className="desk-dialog" role="dialog" aria-label={props.heading || t('Mark up the screenshot')} aria-modal="true">
    <p role={loaded?.error ? 'alert' : 'status'}>{loaded?.error || t('Loading…')}</p>
    {loaded?.error && <button onClick={() => setAttempt(value => value + 1)}>{t('Retry')}</button>}<button onClick={props.close}>{t('Close')}</button>
  </div></div>, document.body)
  return <AnnotationEditor key={key} {...props} saved={loaded.draft} />
}

function AnnotationEditor({ source: requestedSource, label, close, done, marked, initialChat, initialNote = '', heading, markedLabel, draftScope = '', draftIdentity, saved }: AnnotatorProps & { saved: RevisionDraft | null }) {
  const source = saved?.source || requestedSource, identity = saved?.identity || draftIdentity || requestedSource
  const { sessions, selectedId, repo, scratch } = useDesktop()
  const projects = useChatProjects()
  const url = useFileUrl(source)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [tool, setTool] = useState<Tool | 'select' | 'brush' | 'eraser'>('arrow')
  const [style, setStyle] = useState(savedStyle)
  const [marks, setMarks] = useState<Mark[]>(saved?.marks || [])
  const [strokes, setStrokes] = useState<Stroke[]>(saved?.strokes || [])
  const [draft, setDraft] = useState<Mark | null>(null)
  const [note, setNote] = useState(saved?.note ?? initialNote)
  const [selected, setSelected] = useState(-1)
  const [zoom, setZoom] = useState(1)
  const [area, setArea] = useState({ w: 0, h: 0 })
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [savedVersion, setSavedVersion] = useState('')
  const [comparison, setComparison] = useState<string | null>(null)
  const [reference, setReference] = useState<string | null>(null)
  const [past, setPast] = useState<Shot[]>([])
  const [future, setFuture] = useState<Shot[]>([])
  const chats = chatsByUse(sessions.filter(item => item.open !== false && item.agent !== 'shell'), initialChat || lastChat())
  const [chatId, setChatId] = useState(() => [initialChat, lastChat(), selectedId].find(id => id && chats.some(item => item.id === id)) || '')
  const [tasks, setTasks] = useState<WorkspaceEntity[]>([])
  const [taskId, setTaskId] = useState('')
  const [compare, setCompare] = useState(false)
  // text: the whole feedback (a terminal chat, the task); block: the revision a visual chat gets (revisionText.ts).
  const [preview, setPreview] = useState<{ image: string; path: string; text: string; block: string } | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const svg = useRef<SVGSVGElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const active = useRef(true)
  const viewport = useRef<HTMLDivElement>(null)
  const dragging = useRef<{ index: number; at: { x: number; y: number }; mark: Mark; original: Mark[] } | null>(null)
  const layer = useRef<HTMLCanvasElement>(null)
  const live = useRef<Stroke | null>(null)
  const kinds = useMemo(() => Object.fromEntries(TOOLS.map(item => [item, MESSAGE_KINDS[item]])) as Record<Tool, string>, [])
  const snapshot = useMemo<RevisionDraft | null>(() => size ? { identity, source, width: size.w, height: size.h, marks, note, ...(strokes.length ? { strokes } : {}) } : null, [identity, source, size, marks, note, strokes])
  const latest = useRef(snapshot)
  useEffect(() => { latest.current = snapshot }, [snapshot])
  useEffect(() => {
    if (!snapshot) return
    const timer = window.setTimeout(() => {
      setSaving(true); setSaveError('')
      saveRevision(draftScope, snapshot).then(() => { if (active.current) { setSaving(false); setSavedVersion(JSON.stringify(snapshot)) } }, reason => { if (active.current) { setSaving(false); setSaveError(message(reason)) } })
    }, 450)
    return () => window.clearTimeout(timer)
  }, [draftScope, snapshot])
  useEffect(() => () => { if (latest.current) void saveRevision(draftScope, latest.current).catch(() => {}) }, [draftScope])
  useEffect(() => {
    const flush = () => {
      if (latest.current) void fetch('/api/image-revisions', { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ scope: draftScope, ...latest.current }), keepalive: true }).catch(() => {})
    }
    window.addEventListener('pagehide', flush); return () => window.removeEventListener('pagehide', flush)
  }, [draftScope])
  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setArea({ w: entry.contentRect.width, h: entry.contentRect.height }))
    observer.observe(element); return () => observer.disconnect()
  }, [preview, compare])
  useEffect(() => () => { if (comparison) URL.revokeObjectURL(comparison) }, [comparison])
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
  useEffect(() => { const context = layer.current?.getContext('2d'); if (context && size) paintLayer(context, strokes, size.w, size.h) }, [strokes, size, compare, preview])
  // A chosen colour or size is used next and also restyles the selected arrow, circle or area.
  const chooseStyle = (change: Partial<Style>) => {
    setStyle(current => ({ ...current, ...change }))
    const target = tool === 'select' ? marks[selected] : undefined
    if (target && STYLED.includes(target.tool)) changeMarks(marks.map((mark, index) => index === selected ? { ...mark, ...change } : mark))
  }
  const closeEditor = useCallback(async () => {
    if (snapshot) {
      setSaving(true)
      try { await saveRevision(draftScope, snapshot) } catch (reason) { setSaving(false); setSaveError(message(reason)); return }
    }
    close()
  }, [snapshot, draftScope, close])

  useEffect(() => { if (!marked) api<WorkspaceState>('/workspace').then(value => setTasks(value.entities.filter(item => item.task && item.status !== 'archived'))).catch(() => {}) }, [marked])
  useEffect(() => {
    active.current = true
    const previous = document.activeElement, element = panel.current
    element?.focus()
    return () => {
      active.current = false
      if ((document.activeElement === document.body || element?.contains(document.activeElement)) && previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (preview) setPreview(null); else if (compare) setCompare(false); else void closeEditor() }
      else if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase()) && !preview && !(event.target instanceof HTMLTextAreaElement || (event.target instanceof HTMLInputElement && event.target.type === 'text'))) {
        event.preventDefault(); event.stopPropagation()
        if (event.key.toLowerCase() === 'y' || event.shiftKey) redo(); else undo()
      }
      else if (event.key === 'Tab') {
        const items = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled)')
        const first = items?.[0], last = items?.[items.length - 1]
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }
    window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true)
  }, [closeEditor, undo, redo, preview, compare])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.image) }, [preview])
  // A chat that already belongs to a task suggests that task.
  const chooseChat = (id: string) => { setChatId(id); if (!taskId) { const owner = tasks.find(item => item.task!.chats.some(chat => chat.id === id)); if (owner) setTaskId(owner.id) } }
  const task = tasks.find(item => item.id === taskId)
  const feedback = task?.task?.feedback || []
  const previous = feedback[feedback.length - 1]
  const beforeUrl = useFileUrl(compare ? reference || previous?.source : null)

  const point = (event: { clientX: number; clientY: number }) => {
    const rect = svg.current!.getBoundingClientRect()
    return { x: Math.min(size!.w, Math.max(0, (event.clientX - rect.left) / rect.width * size!.w)), y: Math.min(size!.h, Math.max(0, (event.clientY - rect.top) / rect.height * size!.h)) }
  }
  const down = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!size || event.button !== 0) return
    const at = point(event)
    if (tool === 'brush' || tool === 'eraser') {
      if (strokes.length >= MAX_STROKES) { setError(t('The drawing is full. Clear it or undo some strokes.')); return }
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
    if (marks.length >= 100) { setError(t('You can add up to 100 marks.')); return }
    if (tool === 'pin' || tool === 'text') {
      changeMarks([...marks, { tool, x1: at.x, y1: at.y, x2: at.x, y2: at.y, note: '' }]); setSelected(marks.length)
      if (tool === 'text') window.requestAnimationFrame(() => panel.current?.querySelectorAll<HTMLInputElement>('.annotator-notes input')[marks.length]?.focus())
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

  const chat = chats.find(item => item.id === chatId)
  async function showComparison() {
    if (compare) { setCompare(false); return }
    if (!marked) { setCompare(true); return }
    if (!url || !size) return
    setBusy('compare'); setError('')
    try { const blob = await renderMarked(url, marks, size.w, size.h, strokes); setComparison(URL.createObjectURL(blob)); setCompare(true) }
    catch (reason) { setError(message(reason)) } finally { setBusy('') }
  }
  async function exportImage() {
    const blob = await renderMarked(url!, marks, size!.w, size!.h, strokes)
    const response = await fetch('/api/attachments', { method: 'POST', headers: { ...authHeaders(), 'x-file-name': encodeURIComponent(`${label} isaretli`) }, body: blob })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || t('Request failed ({status})', { status: response.status }))
    if (snapshot) await saveRevision(draftScope, snapshot, result.path)
    return { blob, path: result.path as string }
  }
  async function makePreview() {
    if (!url || !size) return
    setBusy('preview'); setError('')
    try {
      const saved = await exportImage()
      const text = feedbackMessage({ label, marked: saved.path, source, task: task?.title, marks, note, kinds, strokes })
      const block = revisionBlock({ name: source.split(/[\\/]/).pop() || label, marked: saved.path, source, notes: noteLines() })
      if (active.current) setPreview({ image: URL.createObjectURL(saved.blob), path: saved.path, text, block })
    } catch (error) { setError(message(error)) } finally { setBusy('') }
  }
  // Plain lines; they go under the revision's heading (revisionText.ts).
  function noteLines() {
    const lines = marks.map((mark, index) => mark.note.trim() ? `${index + 1}. ${kinds[mark.tool]} — ${mark.note.trim()}` : '').filter(Boolean)
    if (drawn(strokes)) lines.push(DRAWN)
    if (note.trim()) lines.push(note.trim().replace(/\n\s*\n+/g, '\n'))
    return lines.join('\n')
  }
  async function finishMarking() {
    if (!url || !size || !marked) return
    setBusy('preview'); setError('')
    try {
      const saved = await exportImage()
      if (active.current) await marked({ path: saved.path, notes: noteLines(), source })
    } catch (error) { setError(message(error)); setBusy('') }
  }
  async function send(submit: boolean) {
    if (!preview) return
    setBusy(submit ? 'send' : 'add'); setError('')
    try {
      if (task) await api(`/workspace/cards/${encodeURIComponent(task.id)}/task/feedback`, { image: preview.path, source, note: preview.text, chat: chat ? { id: chat.id, name: chat.name, agent: chat.agent } : undefined })
      // Only the chosen chat receives anything; without submit it waits in the message box.
      // A visual chat gets a revision: its box shows the picture and the notes, the sent message one card, and the
      // agent still reads the marked and the source path. A terminal chat gets the whole feedback typed in.
      if (chat?.view === 'gui') await (submit ? api(`/sessions/${chat.id}/input`, { text: preview.block, paste: true, submit, manual: true }) : api(`/sessions/${chat.id}/attach`, { paths: [preview.path], notes: preview.block }))
      else if (chat) await api(`/sessions/${chat.id}/input`, { text: `${preview.text} `, paste: true, submit, manual: true })
      done({ chat: chat?.name || null, task: task?.title || null, submitted: !!chat && submit })
    } catch (error) { setError(message(error)); setBusy('') }
  }

  // React rewrites dangerouslySetInnerHTML whenever the object changes, which would rebuild every
  // shape (and detach the elements under the pointer) on each unrelated render; keep it stable.
  const shapes = useMemo(() => size ? { __html: svgShapes(draft ? [...marks, draft] : marks, size.w, size.h, tool === 'select', selected) } : undefined, [marks, draft, size, tool, selected])
  const fit = size && area.w && area.h ? Math.min(1, (area.w - 16) / size.w, (area.h - 16) / size.h) : 1
  const frameStyle = size ? { width: size.w * fit * zoom, height: size.h * fit * zoom } : undefined
  const compareBefore = marked ? reference ? beforeUrl : url : beforeUrl
  const compareAfter = marked ? comparison : url
  return createPortal(<div className="desk-scrim annotator-scrim" onClick={() => void closeEditor()}><div ref={panel} tabIndex={-1} className="desk-dialog annotator" role="dialog" aria-modal="true" aria-label={heading || t('Mark up the screenshot')} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <div className="annotator-head">
      <div><span className="desk-eyebrow">{label}</span><h2>{preview ? t('Check before sending') : heading || t('Mark up the screenshot')}</h2></div>
      <button type="button" className="desk-icon" onClick={() => void closeEditor()} aria-label={t('Close')}><Icon name="close" /></button>
    </div>
    {!preview ? <div className="annotator-body">
      <div ref={viewport} className={`annotator-canvas${!compare ? ' editable' : ''}`}>
        {compare && (marked || previous) ? (compareBefore === null ? <p role="alert">{t('This image could not be loaded.')}</p> : compareBefore && compareAfter ? <CompareImages before={compareBefore} after={compareAfter} beforeLabel={t('Before')} afterLabel={t('Now')} /> : <p className="desk-muted">{t('Loading…')}</p>)
          : url === null ? <p className="desk-error-inline">{t('The screenshot could not be opened.')}</p>
          : <div className="annotator-frame" style={frameStyle}>
            {url && <img src={url} alt={label} draggable={false} onLoad={event => setSize({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })} onError={() => { setSize(null); setError(t('This image could not be loaded.')) }} />}
            {size && <canvas ref={layer} width={size.w} height={size.h} className="annotator-paint" aria-hidden="true" />}
            {size && <svg ref={svg} viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none" className={`tool-${tool}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { if (dragging.current) setMarks(dragging.current.original); dragging.current = null; setDraft(null); if (live.current) { live.current = null; const context = layer.current?.getContext('2d'); if (context && size) paintLayer(context, strokes, size.w, size.h) } }} dangerouslySetInnerHTML={shapes} />}
          </div>}
      </div>
      <aside className="annotator-side">
        <div className="annotator-tools" role="toolbar" aria-label={t('Marking tools')}>
          <button type="button" aria-pressed={tool === 'select'} onClick={() => { setTool('select'); setCompare(false) }}>{t('Select and move')}</button>
          {TOOLS.map(item => <button key={item} type="button" aria-pressed={tool === item} onClick={() => { setTool(item); setCompare(false) }} title={t(TOOL_LABELS[item])}><span aria-hidden="true">{TOOL_ICONS[item]}</span>{t(TOOL_LABELS[item])}</button>)}
        </div>
        <div className="annotator-tools annotator-paint-tools" role="toolbar" aria-label={t('Drawing on the image')}>
          <button type="button" aria-pressed={tool === 'brush'} onClick={() => { setTool('brush'); setSelected(-1); setCompare(false) }} title={t('Pen · draw freely on the image')}><Icon name="pencil" size={13} />{t('Pen')}</button>
          <button type="button" aria-pressed={tool === 'eraser'} onClick={() => { setTool('eraser'); setSelected(-1); setCompare(false) }} title={t('Eraser · wipes the drawing, not the marks')}><Icon name="eraser" size={13} />{t('Eraser')}</button>
          <button type="button" disabled={!strokes.length} onClick={() => changeStrokes([])}>{t('Clear the drawing')}</button>
        </div>
        <div className="annotator-tools annotator-style" role="toolbar" aria-label={t('Colour and size')}>
          {PALETTE.map(item => <button key={item.hex} type="button" className="annotator-swatch" aria-pressed={style.color.toLowerCase() === item.hex} onClick={() => chooseStyle({ color: item.hex })} aria-label={t(item.label)} title={t(item.label)}><span style={{ background: item.hex }} /></button>)}
          <label className={`annotator-picker${PALETTE.some(item => item.hex === style.color.toLowerCase()) ? '' : ' chosen'}`} title={t('Another colour')}><span style={{ background: style.color }} /><input type="color" value={style.color} onChange={event => chooseStyle({ color: event.target.value })} aria-label={t('Another colour')} /></label>
          <label className="annotator-size"><span>{t('Brush size')}</span><input type="range" min={1} max={MAX_SIZE} step={1} value={style.size} onChange={event => chooseStyle({ size: Number(event.target.value) })} aria-label={t('Brush size')} />
            <i aria-hidden="true" style={{ width: Math.min(24, Math.max(3, size ? brushWidth(style.size, size.w, size.h) * fit * zoom : style.size)), height: Math.min(24, Math.max(3, size ? brushWidth(style.size, size.w, size.h) * fit * zoom : style.size)), background: style.color }} /></label>
        </div>
        <div className="annotator-tools">
          <button type="button" disabled={!past.length} onClick={undo} title="Ctrl+Z"><Icon name="undo" size={13} />{t('Undo')}</button>
          <button type="button" disabled={!future.length} onClick={redo} title="Ctrl+Y"><Icon name="undo" size={13} className="annotator-redo" />{t('Redo the step')}</button>
          <button type="button" disabled={!marks.length && !strokes.length} onClick={() => { remember({ marks, strokes }); setMarks([]); setStrokes([]); setSelected(-1) }}>{t('Clear')}</button>
          <button type="button" disabled={selected < 0 || !marks[selected]} onClick={() => { changeMarks(marks.filter((_, index) => index !== selected)); setSelected(-1) }}>{t('Delete selected mark')}</button>
          {(marked || previous) && <button type="button" disabled={!size || !!busy} aria-pressed={compare} onClick={() => void showComparison()}>{t('Before / after')}</button>}
          {marked && compare && <button type="button" onClick={() => void pickFiles().then(paths => {
            if (paths[0] && /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(paths[0])) setReference(paths[0])
            else if (paths[0]) setError(t('Choose an image file.'))
          }).catch(reason => setError(message(reason)))}>{t('Choose the before image')}</button>}
        </div>
        {!compare && <div className="annotator-tools annotator-zoom" role="toolbar" aria-label={t('Image zoom')}>
          <button type="button" disabled={zoom <= 1} aria-label={t('Zoom out')} onClick={() => setZoom(value => Math.max(1, value / 1.5))}>−</button><output>{Math.round(zoom * 100)}%</output>
          <button type="button" disabled={zoom >= 6} aria-label={t('Zoom in')} onClick={() => setZoom(value => Math.min(6, value * 1.5))}>+</button>
          <button type="button" onClick={() => setZoom(1)}>{t('Fit')}</button>
        </div>}
        <ol className="annotator-notes">{marks.map((mark, index) => <li key={index} className={selected === index ? 'selected' : ''}>
          <button type="button" className="annotator-number" aria-label={t('Select mark {number}', { number: index + 1 })} onClick={() => { setSelected(index); setTool('select'); setCompare(false) }}>{index + 1}</button>
          <input value={mark.note} onFocus={() => setSelected(index)} onChange={event => { setCompare(false); setMarks(current => current.map((item, position) => position === index ? { ...item, note: event.target.value } : item)) }} placeholder={mark.tool === 'text' ? t('Write on the image…') : t('{tool} · what should change?', { tool: t(TOOL_LABELS[mark.tool]) })} aria-label={t('Note {number}', { number: index + 1 })} maxLength={400} />
        </li>)}{!marks.length && <li className="desk-muted">{t('Drag on the image to draw. Notes get numbers that appear on the image.')}</li>}</ol>
        <label className="desk-field">{t('General note')}<textarea value={note} onChange={event => setNote(event.target.value)} rows={2} maxLength={2000} /></label>
        <small className="annotator-save" role="status">{saveError || (saving || snapshot && JSON.stringify(snapshot) !== savedVersion ? t('Saving draft…') : t('Draft saved'))}</small>
        {saveError && <button type="button" onClick={() => { if (snapshot) { setSaveError(''); setSaving(true); void saveRevision(draftScope, snapshot).then(() => { setSaving(false); setSavedVersion(JSON.stringify(snapshot)) }, reason => { setSaving(false); setSaveError(message(reason)) }) } }}>{t('Retry')}</button>}
        {marked ? <>
          {error && <p className="desk-error-inline" role="alert">{error}</p>}
          <small className="desk-muted">{t('The marked image and your notes go into the message box. You send them from there.')}</small>
          <button type="button" className="desk-primary" disabled={!size || !!busy} onClick={() => void finishMarking()}>{busy ? t('Preparing…') : markedLabel || t('Done · back to the message')}<Icon name="arrow" size={16} /></button>
        </> : <>
        <label className="desk-field">{t('Send to chat')}<select value={chatId} onChange={event => chooseChat(event.target.value)}>
          <option value="">{t('No chat (save only)')}</option>
          {chats.map((item: ChatSession) => <option key={item.id} value={item.id}>{item.name} · {placeOf(item.cwd, projects, repo, scratch).title}</option>)}
        </select></label>
        <label className="desk-field">{t('Link to task')}<select value={taskId} onChange={event => { setTaskId(event.target.value); setCompare(false) }}>
          <option value="">{t('No task')}</option>
          {tasks.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>
        {error && <p className="desk-error-inline" role="alert">{error}</p>}
        <button type="button" className="desk-primary" disabled={!size || !!busy || (!chat && !task)} onClick={() => void makePreview()}>{busy === 'preview' ? t('Preparing…') : t('Preview')}<Icon name="arrow" size={16} /></button>
        {!chat && !task && <small className="desk-muted">{t('Choose a chat or a task first.')}</small>}
        </>}
      </aside>
    </div> : <div className="annotator-body">
      <div className="annotator-canvas"><div className="annotator-frame"><img src={preview.image} alt={t('Marked screenshot')} /></div></div>
      <aside className="annotator-side">
        <dl className="annotator-targets">
          <dt>{t('Chat')}</dt><dd>{chat?.name || t('No chat (save only)')}</dd>
          <dt>{t('Task')}</dt><dd>{task?.title || t('No task')}</dd>
        </dl>
        <h4>{t('Message')}</h4>
        <pre className="annotator-message">{chat?.view === 'gui' ? visibleNotes(preview.block) || t('Only the marked image') : preview.text}</pre>
        {error && <p className="desk-error-inline" role="alert">{error}</p>}
        <div className="annotator-send">
          <button type="button" onClick={() => setPreview(null)} disabled={!!busy}>{t('Back to editing')}</button>
          {chat ? <>
            <button type="button" disabled={!!busy} onClick={() => void send(false)} title={t('Put it in the message box; you send it from the chat.')}>{busy === 'add' ? t('Adding…') : t('Add to chat')}</button>
            <button type="button" className="desk-primary" disabled={!!busy} onClick={() => void send(true)}>{busy === 'send' ? t('Sending…') : t('Add and send')}</button>
          </> : <button type="button" className="desk-primary" disabled={!!busy} onClick={() => void send(false)}>{t('Save to the task')}</button>}
        </div>
      </aside>
    </div>}
  </div></div>, document.body)
}
