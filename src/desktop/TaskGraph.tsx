import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { TaskState, WorkspaceEntity } from '../types'
import type { ChatSession, Preview } from './types'
import { entityHash } from '../lib/route'
import { api, onServiceEvent, reportError, setPreview, useDesktop } from './client'
import { AgentLogo, Icon } from './Icons'
import { ChangesView } from './ChangesView'
import { t } from '../i18n'
import './task-graph.css'

// The task graph ("İş grafiği"): one task on one canvas — what you asked, a node per linked chat and
// the latest build, with an eye at every input for the review state. The service lays it out
// (desktop/service/task-graph.mjs); this file draws it, pans and zooms it with a CSS transform and
// opens an inspector beside it. Adapted from Genex Desktop's Builds graph (MIT, THIRD_PARTY_NOTICES.md).

type Gate = 'passed' | 'pending' | 'changes'
type PartState = 'working' | 'waiting' | 'review' | 'done' | 'undone' | 'quiet' | 'idle' | 'missing'
type BuildState = 'noproject' | 'none' | 'running' | 'ready' | 'stale' | 'failed' | 'cancelled'
type Tone = 'green' | 'accent' | 'amber' | 'red' | 'muted'
interface Box { x: number; y: number; w: number; h: number }
interface AssetItem { name: string; path: string; kind: string; url: string | null; from: 'part' | 'task'; exists?: boolean; at?: string }
interface Turn { id: string; endedAt: string; total: number; undone: boolean }
type GraphNode =
  | Box & { id: 'request'; type: 'request'; goal: string; criteria: { done: number; total: number } }
  | Box & { id: 'assets'; type: 'assets'; count: number; delivered: number; thumbs: string[]; items: AssetItem[] }
  | Box & { id: string; type: 'part'; chatId: string; sessionId: string | null; open: boolean; title: string; roleName: string; agent: string; state: PartState; gate: Gate; tries: number; kept: number; review: { total: number; accepted: number; reverted: number } | null; picture: string | null; turns: Turn[]; label: Box }
  | Box & { id: 'slot'; type: 'slot'; state: 'empty'; gate: Gate; label: Box }
  | Box & { id: 'build'; type: 'build'; state: BuildState; project: { id: string; title: string } | null; picture: string | null; run: { id: string; state: string; stage: string; startedAt: string; endedAt: string | null; error: string | null; source: string | null; artifact: string | null } | null }
interface GraphEvent { kind: 'working' | 'turn' | 'undone' | 'state' | 'feedback' | 'evidence' | 'build'; at: string; part?: string; files?: number; to?: TaskState; text?: string; state?: string; stage?: string }
export interface TaskGraphData {
  id: string; title: string; state: TaskState; kind: 'game' | 'other'; projectId: string | null; approval: { at: string } | null; evidence: number
  status: { state: TaskState; since: string | null; build: BuildState }; events: GraphEvent[]
  nodes: GraphNode[]; edges: { id: string; d: string; kind: 'solid' | 'pending' | 'dotted' | 'live' }[]; gates: { target: string; state: Gate; x: number; y: number }[]; width: number; height: number
}

const GOAL_CHARS = 64
/** The inspector's width plus its margin (task-graph.css). */
const INSPECTOR_W = 336
const MIN_ZOOM = 0.25, MAX_ZOOM = 2.5, READABLE = 0.75, GRID = 22, FIT_PAD = 28, DEAD_ZONE = 3
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const cut = (text: string, limit: number) => text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text
const agentName = (agent: string) => agent === 'claude' ? 'Claude' : agent === 'codex' ? 'Codex' : agent
const STATE_WORDS: Record<TaskState, string> = { ready: 'Ready', working: 'Working', review: 'Awaiting review', verified: 'Verified', approved: 'Approved' }
const PART_WORDS: Record<PartState, [string, Tone]> = { working: ['working', 'accent'], waiting: ['needs you', 'amber'], review: ['in review', 'amber'], done: ['✓ Added', 'green'], undone: ['undone', 'red'], quiet: ['no changes yet', 'muted'], idle: ['not started', 'muted'], missing: ['chat not found', 'muted'] }
const STAGE_WORDS: Record<string, string> = { checking: 'Checking it starts…', building: 'Building…', installing: 'Installing…', launching: 'Launching…', capturing: 'Taking a screenshot…' }
const BUILD_WORDS: Record<BuildState, [string, Tone]> = { running: ['', 'accent'], ready: ['✓ Ready', 'green'], stale: ['Out of date — rebuild', 'amber'], failed: ['Build failed', 'red'], cancelled: ['Build stopped', 'muted'], none: ['Not yet', 'muted'], noproject: ['No project', 'muted'] }
const GATE_WORDS: Record<Gate, string> = { passed: 'Review passed', pending: 'Waiting for review', changes: 'Changes requested' }
const buildWord = (node: Extract<GraphNode, { type: 'build' }>) => node.state === 'running' ? t(STAGE_WORDS[node.run?.stage || 'checking'] || 'Building…') : t(BUILD_WORDS[node.state][0])
const when = (value: string) => new Date(value).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** "5 dk", "2 sa", "3 gün" since a moment. */
function elapsed(since: string | null, now: number) {
  if (!since) return ''
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / 60000))
  if (minutes < 1) return t('just now')
  if (minutes < 60) return t('{n} min', { n: minutes })
  if (minutes < 60 * 24) return t('{n} h', { n: Math.floor(minutes / 60) })
  return t('{n} days', { n: Math.floor(minutes / 1440) })
}

/** The latest event as one sentence for the status strip. */
function eventSentence(event: GraphEvent | undefined) {
  if (!event) return t('Nothing has happened yet')
  const part = event.part || ''
  switch (event.kind) {
    case 'working': return t('{part} is working', { part })
    case 'turn': return t('{part} finished a turn · {n} files', { part, n: event.files ?? 0 })
    case 'undone': return t('A try of {part} was undone', { part })
    case 'feedback': return part ? t('Changes requested from {part}', { part }) : t('Changes requested')
    case 'evidence': return t('Evidence added: {text}', { text: cut(event.text || '', 60) })
    case 'build': return event.state === 'running' ? t(STAGE_WORDS[event.stage || 'checking'] || 'Building…') : event.state === 'succeeded' ? t('The build finished') : event.state === 'failed' ? t('Build failed') : t('Build stopped')
    case 'state': return event.to === 'review' ? t('The task is waiting for review') : event.to === 'working' ? t('Work started') : event.to === 'verified' ? t('The task was verified') : event.to === 'approved' ? t('You approved the task') : t('The task is ready')
  }
}

type View = { k: number; tx: number; ty: number }
/**
 * The whole graph in view, never blown up past its own size. `readable` (how a canvas opens) keeps a
 * graph that would shrink below READABLE at that zoom instead, centred on the parts, as Genex's
 * "show now" keeps the work readable; Fit (or a double-click) still shows everything.
 */
function fitView(width: number, height: number, viewportW: number, viewportH: number, readable = false): View {
  let k = clamp(Math.min((viewportW - FIT_PAD * 2) / width, (viewportH - FIT_PAD * 2) / height), MIN_ZOOM, 1)
  if (readable && k < READABLE) k = READABLE
  const ty = height * k <= viewportH - FIT_PAD * 2 ? (viewportH - height * k) / 2 : FIT_PAD
  return { k, tx: (viewportW - width * k) / 2, ty }
}
function zoomAt(view: View, factor: number, px: number, py: number): View {
  const k = clamp(view.k * factor, MIN_ZOOM, MAX_ZOOM)
  return k === view.k ? view : { k, tx: px - (px - view.tx) * (k / view.k), ty: py - (py - view.ty) * (k / view.k) }
}

/**
 * The canvas camera (after Genex canvas-view.ts): the view lives in a ref and is painted straight onto
 * the layer's transform and the grid's background, so a pan never re-renders React. Untouched, the
 * canvas refits on resize; dragging or zooming takes it over until the next fit.
 */
function useCamera(size: { w: number; h: number } | null) {
  const viewport = useRef<HTMLDivElement>(null), layer = useRef<HTMLDivElement>(null)
  const view = useRef<View>({ k: 0.86, tx: 0, ty: 0 })
  const touched = useRef(false), moved = useRef(false), settle = useRef(0)
  const [zoom, setZoom] = useState(0.86)
  const paint = useCallback(() => {
    const element = viewport.current, content = layer.current, { k, tx, ty } = view.current
    if (!element || !content) return
    content.style.transform = `translate(${tx}px, ${ty}px) scale(${k})`
    element.style.backgroundSize = `${GRID * k}px ${GRID * k}px`
    element.style.backgroundPosition = `${tx}px ${ty}px`
    element.dataset.zoom = k < 0.6 ? 'far' : k >= 1.35 ? 'near' : 'mid'
  }, [])
  const apply = useCallback((next: View) => { view.current = next; paint(); window.clearTimeout(settle.current); settle.current = window.setTimeout(() => setZoom(next.k), 120) }, [paint])
  const fitTo = useCallback((readable: boolean) => { const element = viewport.current; if (!element || !size || !element.clientWidth) return; touched.current = false; apply(fitView(size.w, size.h, element.clientWidth, element.clientHeight, readable)) }, [apply, size])
  const fit = useCallback(() => fitTo(false), [fitTo])
  const open = useCallback(() => fitTo(true), [fitTo])
  useLayoutEffect(() => { if (!touched.current) open(); else paint() }, [open, paint])
  useEffect(() => () => window.clearTimeout(settle.current), [])
  useEffect(() => {
    const element = viewport.current
    if (!element) return
    // Non-passive: the page must never scroll under a wheel or a pinch over the canvas.
    const wheel = (event: WheelEvent) => { event.preventDefault(); touched.current = true; const box = element.getBoundingClientRect(); apply(zoomAt(view.current, Math.exp(-event.deltaY * (event.ctrlKey || event.metaKey ? 0.012 : 0.0025)), event.clientX - box.left, event.clientY - box.top)) }
    const observer = new ResizeObserver(() => { if (!touched.current) open() })
    element.addEventListener('wheel', wheel, { passive: false }); observer.observe(element)
    return () => { element.removeEventListener('wheel', wheel); observer.disconnect() }
  }, [apply, open])
  const onPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('.tg-zoom')) return
    const start = { x: event.clientX, y: event.clientY, tx: view.current.tx, ty: view.current.ty }
    let dragging = false
    moved.current = false
    const move = (pointer: PointerEvent) => {
      const dx = pointer.clientX - start.x, dy = pointer.clientY - start.y
      if (!dragging && Math.hypot(dx, dy) < DEAD_ZONE) return
      if (!dragging) { dragging = true; touched.current = true; viewport.current?.classList.add('panning') }
      moved.current = true
      apply({ ...view.current, tx: start.tx + dx, ty: start.ty + dy })
    }
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up)
      viewport.current?.classList.remove('panning')
      // The click that ends a drag selects nothing.
      window.setTimeout(() => { moved.current = false }, 0)
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
  }, [apply])
  const zoomBy = (factor: number) => { const element = viewport.current; if (!element) return; touched.current = true; apply(zoomAt(view.current, factor, element.clientWidth / 2, element.clientHeight / 2)) }
  /** Slides a node out from under the inspector (`right` pixels wide) when it would be hidden. */
  const reveal = useCallback((box: Box, right: number) => {
    const element = viewport.current, { k, tx, ty } = view.current
    if (!element) return
    const over = tx + (box.x + box.w) * k - (element.clientWidth - right - 24)
    if (over > 0) { touched.current = true; apply({ k, tx: tx - over, ty }) }
  }, [apply])
  return { viewport, layer, zoom, fit, zoomBy, onPointerDown, moved, reveal }
}

/** The graph of one task, kept fresh by the service's events (no polling). */
function useTaskGraph(cardId: string, chats: string[], projectId: string | undefined) {
  const [graph, setGraph] = useState<TaskGraphData | null>(null)
  const [error, setError] = useState('')
  const timer = useRef(0)
  const seen = useRef(new Map<string, string>())
  const load = useCallback(() => api<TaskGraphData>(`/workspace/cards/${encodeURIComponent(cardId)}/task/graph`).then(value => { setGraph(value); setError('') }).catch(reason => setError(reason instanceof Error ? reason.message : String(reason))), [cardId])
  const soon = useCallback(() => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void load(), 350) }, [load])
  useEffect(() => { void Promise.resolve().then(load); return () => window.clearTimeout(timer.current) }, [load])
  useEffect(() => { window.addEventListener('atolye-workspace-changed', soon); return () => window.removeEventListener('atolye-workspace-changed', soon) }, [soon])
  const key = chats.join(' ')
  useEffect(() => onServiceEvent(event => {
    const ids = key.split(' ')
    if (event.type === 'turns-changed' && event.sessionId && ids.includes(event.sessionId)) soon()
    if (event.type === 'build' && event.run && event.run.projectId === projectId) soon()
    // Session events are frequent; only a linked chat's activity, attention or name changes the graph.
    if (event.type === 'session' && event.session && ids.includes(event.session.id)) {
      const { id, activity, attention, name, open } = event.session, mark = `${activity}|${attention}|${name}|${open}`
      if (seen.current.get(id) !== mark) { const known = seen.current.has(id); seen.current.set(id, mark); if (known) soon() }
    }
  }), [key, projectId, soon])
  return { graph, error, reload: load }
}

function Picture({ src }: { src: string | null }) {
  const [failed, setFailed] = useState('')
  return src && failed !== src ? <img className="tg-picture" src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(src)} /> : <span className="tg-hatch" aria-hidden="true" />
}

function EyeIcon() {
  return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
}

type Select = (id: string) => void
interface FrameProps { node: GraphNode; selected: boolean; working?: boolean; ghost?: boolean; label: string; onSelect: Select; moved: React.RefObject<boolean>; children: React.ReactNode }
function NodeFrame({ node, selected, working, ghost, label, onSelect, moved, children }: FrameProps) {
  return <button type="button" className={`tg-node tg-${node.type}${selected ? ' selected' : ''}${working ? ' working' : ''}${ghost ? ' ghost' : ''}`} style={{ left: node.x, top: node.y, width: node.w, height: node.h }} aria-pressed={selected} aria-label={label} onClick={event => { event.stopPropagation(); if (!moved.current) onSelect(node.id) }}>{children}</button>
}

function Caption({ name, word, tone, pictured }: { name: string; word: React.ReactNode; tone: Tone; pictured: boolean }) {
  return <span className={`tg-caption${pictured ? ' on-picture' : ''}`}><b>{name}</b><span className={`tg-word ${tone}`}>{tone === 'accent' && <i className="tg-pulse" />}{word}</span></span>
}

function GraphNodes({ graph, selected, onSelect, moved }: { graph: TaskGraphData; selected: string | null; onSelect: Select; moved: React.RefObject<boolean> }) {
  return <>{graph.nodes.map(node => {
    const common = { node, selected: selected === node.id, onSelect, moved }
    if (node.type === 'request') {
      const goal = node.goal ? cut(node.goal, GOAL_CHARS) : t('No goal written yet.')
      return <NodeFrame key={node.id} {...common} label={`${t('You asked')}: ${goal}`}><span className="tg-quote">“{goal}”</span><Caption name={t('You asked')} word={node.criteria.total ? `☑ ${node.criteria.done}/${node.criteria.total}` : ''} tone="muted" pictured={false} /></NodeFrame>
    }
    if (node.type === 'assets') {
      const name = node.count ? `${t('Assets')} · ${node.count}` : t('Assets')
      const word = node.delivered ? t('{n} delivered', { n: node.delivered }) : node.count ? t('{n} files', { n: node.count }) : t('None yet')
      return <NodeFrame key={node.id} {...common} label={`${name}: ${word}`}><span className="tg-thumbs">{node.thumbs.length ? node.thumbs.map(url => <span key={url} className="tg-thumb"><Picture src={url} /></span>) : <span className="tg-thumb"><span className="tg-hatch" /></span>}</span><span className="tg-tile-text"><b>{name}</b><span className="tg-word muted">{word}</span></span></NodeFrame>
    }
    if (node.type === 'slot') return <NodeFrame key={node.id} {...common} ghost label={t('Assign to an agent')}><span className="tg-slot-plus" aria-hidden="true"><Icon name="plus" size={18} /></span><Caption name={t('Assign to an agent')} word={t('No chat linked yet')} tone="muted" pictured={false} /></NodeFrame>
    if (node.type === 'build') {
      const [, tone] = BUILD_WORDS[node.state]
      return <NodeFrame key={node.id} {...common} working={node.state === 'running'} label={`${t('Latest build')}: ${buildWord(node)}`}><span className={`tg-face${node.state === 'stale' ? ' stale' : ''}`}><Picture src={node.picture} />{!node.picture && <span className="tg-empty">{t('Not yet')}</span>}</span><Caption name={t('Latest build')} word={buildWord(node)} tone={tone} pictured={!!node.picture} /></NodeFrame>
    }
    const [word, tone] = PART_WORDS[node.state]
    return <NodeFrame key={node.id} {...common} working={node.state === 'working'} ghost={node.state === 'missing'} label={`${node.title}: ${t(word)}`}><span className={`tg-face${node.state === 'undone' || node.state === 'missing' ? ' dim' : ''}`}><Picture src={node.picture} /></span>{node.tries > 1 && <span className="tg-chip">{t('{n} tries', { n: node.tries })}</span>}<Caption name={node.title} word={t(word)} tone={tone} pictured={!!node.picture} /></NodeFrame>
  })}</>
}

/** The part's name and state over its card; pressing it opens the part like the card does. */
function RowLabels({ graph, onSelect }: { graph: TaskGraphData; onSelect: Select }) {
  return <>{graph.nodes.map(node => {
    if (node.type !== 'part' && node.type !== 'slot') return null
    const name = node.type === 'part' ? node.roleName || agentName(node.agent) : t('Empty part')
    const word = node.type === 'part' ? t(PART_WORDS[node.state][0]) : t('waiting for an agent')
    return <button key={`label:${node.id}`} type="button" className="tg-label" style={{ left: node.label.x, top: node.label.y, maxWidth: node.label.w }} title={`${name} ${word}`} onClick={event => { event.stopPropagation(); onSelect(node.id) }}><b>{name}</b><span>{word}</span></button>
  })}</>
}

function Edges({ graph }: { graph: TaskGraphData }) {
  return <svg className="tg-edges" width={graph.width} height={graph.height} aria-hidden="true">{graph.edges.map(edge => <path key={edge.id} d={edge.d} className={`tg-edge ${edge.kind}`} />)}</svg>
}

function Gates({ graph, onSelect }: { graph: TaskGraphData; onSelect: Select }) {
  return <>{graph.gates.map(gate => <button key={`gate:${gate.target}`} type="button" className={`tg-gate ${gate.state}`} style={{ left: gate.x - 10, top: gate.y - 10 }} title={t(GATE_WORDS[gate.state])} aria-label={t(GATE_WORDS[gate.state])} onClick={event => { event.stopPropagation(); onSelect(gate.target) }}><EyeIcon /></button>)}</>
}

/** The selected node's details and what can be done from here: open the chat, see its changes, verify or approve, build. */
function Inspector({ graph, node, entity, entities, close, showChanges }: { graph: TaskGraphData; node: GraphNode; entity: WorkspaceEntity; entities: WorkspaceEntity[]; close: () => void; showChanges: (session: ChatSession) => void }) {
  const { sessions, settings, repo, connected } = useDesktop()
  const [busy, setBusy] = useState('')
  const task = entity.task!
  const base = (task.projectId && entities.find(item => item.id === task.projectId)?.project?.path) || repo
  const run = (key: string, action: () => Promise<unknown>) => { setBusy(key); return action().catch(reportError).finally(() => setBusy('')) }
  const cardUrl = `/workspace/cards/${encodeURIComponent(entity.id)}/task`
  const roles = settings.roles || []
  const start = (roleId: string) => run('start', async () => {
    const made = await api<ChatSession>('/sessions', roleId ? { role: roleId, cwd: base, name: entity.title } : { agent: settings.defaultAgent, cwd: base, name: entity.title })
    await api(cardUrl, { chats: [...task.chats, { id: made.id, name: made.name, agent: made.agent }] }, 'PATCH')
  })
  const preview = (file: string) => api<Preview>(`/preview?path=${encodeURIComponent(file)}`).then(setPreview).catch(reportError)
  let title: string, body: React.ReactNode
  if (node.type === 'request') {
    title = t('You asked')
    body = <>
      <p className="tg-goal">{task.goal || <i>{t('No goal written yet.')}</i>}</p>
      {task.criteria.length > 0 && <ul className="tg-criteria">{task.criteria.map((item, index) => <li key={index} className={item.done ? 'done' : ''}>{item.done ? '☑' : '☐'} {item.text}</li>)}</ul>}
      <h4>{t('Latest events')}</h4>
      <ul className="tg-events">{graph.events.map((event, index) => <li key={index}><span>{eventSentence(event)}</span>{event.at && <small>{when(event.at)}</small>}</li>)}{!graph.events.length && <li><span>{t('Nothing has happened yet')}</span></li>}</ul>
      <a className="desk-secondary" href={entityHash(entity.id)}>{t('Open the task card')}</a>
    </>
  } else if (node.type === 'assets') {
    title = t('Assets')
    body = node.items.length ? <ul className="tg-assets">{node.items.map(item => <li key={item.path}><button type="button" disabled={item.exists === false} onClick={() => void preview(item.path)} title={item.path}>{item.url ? <span className="tg-asset-thumb"><Picture src={item.url} /></span> : <span className="tg-asset-kind">{item.kind}</span>}<span><b>{item.name}</b><small>{item.from === 'part' ? t('Delivered by a part') : item.exists === false ? t('File not found') : t('Task file')}</small></span></button></li>)}</ul> : <p className="tg-muted">{t('No files yet. Related files of the task and pictures, sounds and models the parts make appear here.')}</p>
  } else if (node.type === 'slot') {
    title = t('Assign to an agent')
    const linkable = sessions.filter(item => item.open !== false && item.agent !== 'shell' && !task.chats.some(chat => chat.id === item.id))
    body = <>
      <p className="tg-muted">{t('Start a chat for this task with a role; it becomes a part of this graph.')}</p>
      <div className="tg-actions">{task.owner && roles.some(role => role.id === task.owner) && <button type="button" className="desk-primary" disabled={!connected || !!busy} onClick={() => void start(task.owner)}>{roles.find(role => role.id === task.owner)!.name}</button>}
        <select disabled={!connected || !!busy} value="" onChange={event => { if (event.target.value) void start(event.target.value === '*' ? '' : event.target.value) }} aria-label={t('Start a chat for this task')}><option value="" disabled>{busy === 'start' ? t('Opening…') : t('Start a chat…')}</option>{roles.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}<option value="*">{t('Default agent')}</option></select>
        {linkable.length > 0 && <select disabled={!!busy} value="" onChange={event => { const chosen = linkable.find(item => item.id === event.target.value); if (chosen) void run('link', () => api(cardUrl, { chats: [...task.chats, { id: chosen.id, name: chosen.name, agent: chosen.agent }] }, 'PATCH')) }} aria-label={t('Link an open chat')}><option value="" disabled>{t('Link an open chat')}</option>{linkable.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}</div>
    </>
  } else if (node.type === 'build') {
    title = t('Latest build')
    const project = node.project
    body = <>
      {node.picture && <span className="tg-shot"><Picture src={node.picture} /></span>}
      <p className={`tg-word ${BUILD_WORDS[node.state][1]}`}>{buildWord(node)}</p>
      {node.run && <dl className="tg-facts"><dt>{t('Started')}</dt><dd>{when(node.run.startedAt)}</dd>{node.run.source && <><dt>{t('Source')}</dt><dd>{node.run.source}</dd></>}{node.run.error && <><dt>{t('Error')}</dt><dd>{node.run.error}</dd></>}</dl>}
      {node.state === 'stale' && <p className="tg-muted">{t('Parts changed after this build started. Build again to try them in the game.')}</p>}
      {node.state === 'noproject' && <p className="tg-muted">{t('This task works in the Workshop, not in a project, so it has no build.')}</p>}
      {project && <div className="tg-actions">{node.state !== 'running' && <button type="button" className={node.state === 'stale' || node.state === 'none' ? 'desk-primary' : 'desk-secondary'} disabled={!connected || !!busy} onClick={() => void run('build', () => api(`/projects/${encodeURIComponent(project.id)}/builds`, {}))}>{node.state === 'none' ? t('Build now') : t('Rebuild')}</button>}<a className="desk-secondary" href={entityHash(project.id)}>{t('Open the build panel')}</a></div>}
    </>
  } else {
    const session = sessions.find(item => item.id === node.sessionId)
    title = node.title
    body = <>
      <p className="tg-who">{node.agent && <AgentLogo agent={node.agent as ChatSession['agent']} size={13} />}{node.roleName || agentName(node.agent)} · <span className={`tg-word ${PART_WORDS[node.state][1]}`}>{t(PART_WORDS[node.state][0])}</span></p>
      <p className={`tg-gate-line ${node.gate}`}><EyeIcon />{t(GATE_WORDS[node.gate])}{node.review?.total ? <small> · {t('{n} of {total} files reviewed', { n: node.review.accepted, total: node.review.total })}</small> : null}</p>
      {node.turns.length > 0 ? <><h4>{t('Tries')}</h4><ul className="tg-turns">{node.turns.map(turn => <li key={turn.id} className={turn.undone ? 'undone' : ''}><span>{when(turn.endedAt)}</span><span>{t('{n} files', { n: turn.total })}{turn.undone ? ` · ${t('undone')}` : ''}</span></li>)}</ul></> : <p className="tg-muted">{node.state === 'missing' ? t('This chat no longer exists. Unlink it from the task card.') : t('No turn has changed project files yet.')}</p>}
      <div className="tg-actions">
        {session && session.open !== false && <button type="button" className="desk-primary" onClick={() => api(`/sessions/${session.id}/focus`, {}).catch(reportError)}>{t('Open the chat')}</button>}
        {session && session.open === false && <button type="button" className="desk-secondary" disabled={!!busy} onClick={() => void run('resume', () => api(`/sessions/${session.id}/resume`, {}))}>{t('Reopen the chat')}</button>}
        {session && node.turns.length > 0 && <button type="button" className="desk-secondary" onClick={() => showChanges(session)}>{t('See the changes')}</button>}
      </div>
    </>
  }
  const verified = graph.kind === 'other' ? t('Verified') : t('Verified in game')
  return <aside className="tg-inspector" aria-label={title} onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <header><h3 title={title}>{title}</h3><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')} title={`${t('Close')} · Esc`}><Icon name="close" size={14} /></button></header>
    <div className="tg-inspector-body">{body}</div>
    <footer>
      <span>{t('Task')}: <b>{graph.state === 'verified' ? verified : t(STATE_WORDS[graph.state])}</b></span>
      {graph.state === 'verified' ? <button type="button" className="desk-primary" disabled={!!busy} onClick={() => void run('approve', () => api(`${cardUrl}/approve`, { approved: true }))}>{t('Approve')}</button>
        : graph.state === 'approved' ? <button type="button" className="desk-secondary" disabled={!!busy} onClick={() => void run('approve', () => api(`${cardUrl}/approve`, { approved: false }))}>{t('Withdraw approval')}</button>
          : <button type="button" className="desk-secondary" disabled={!!busy || !graph.evidence} title={graph.evidence ? undefined : t('Add evidence first.')} onClick={() => void run('verify', () => api(cardUrl, { state: 'verified' }, 'PATCH'))}>{t('Mark as {state}', { state: verified })}</button>}
    </footer>
  </aside>
}

/** One task's graph: status strip, canvas, zoom pill and the inspector of the selected node. */
export default function TaskGraph({ entity, entities, actions }: { entity: WorkspaceEntity; entities: WorkspaceEntity[]; actions?: React.ReactNode }) {
  const task = entity.task!
  const { sessions, settings } = useDesktop()
  const { graph, error } = useTaskGraph(entity.id, task.chats.map(chat => chat.id), task.projectId || undefined)
  const width = graph?.width || 0, height = graph?.height || 0
  const size = useMemo(() => width ? { w: width, h: height } : null, [width, height])
  const { viewport, layer, zoom, fit, zoomBy, onPointerDown, moved, reveal } = useCamera(size)
  const [selected, setSelected] = useState<string | null>(null)
  const [changes, setChanges] = useState<ChatSession | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30000); return () => window.clearInterval(timer) }, [])
  useEffect(() => {
    // Escape closes the innermost thing first: the changes, then the inspector, then (in a dialog) the graph.
    const key = (event: KeyboardEvent) => { if (event.key !== 'Escape' || (!changes && !selected)) return; event.preventDefault(); event.stopPropagation(); if (changes) setChanges(null); else setSelected(null) }
    window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true)
  }, [changes, selected])
  const node = graph?.nodes.find(item => item.id === selected) || null
  useEffect(() => { if (node) reveal(node, INSPECTOR_W) }, [node, reveal])
  const live = graph?.status.state === 'working' || graph?.status.build === 'running'
  const changesSession = changes && (sessions.find(item => item.id === changes.id) || changes)
  const strong = graph ? (graph.status.state === 'verified' && graph.kind !== 'other' ? t('Verified in game') : t(STATE_WORDS[graph.status.state])) : ''
  const since = graph ? elapsed(graph.status.since, now) : ''
  return <section className={`tg${settings.lightMode ? ' light' : ''}`} aria-label={t('Task graph')}>
    <div className="tg-status" role="status">
      <i className={`tg-dot ${graph?.status.state || 'ready'}${live ? ' live' : ''}`} aria-hidden="true" />
      <p title={graph ? `${strong} · ${eventSentence(graph.events[0])}` : ''}>{graph ? <><strong>{strong}</strong>{since && <span> · {since}</span>}<span> · {eventSentence(graph.events[0])}</span></> : error || t('Loading…')}</p>
      {actions}
    </div>
    <div ref={viewport} className="tg-canvas" onPointerDown={onPointerDown} onClick={() => { if (!moved.current) setSelected(null) }} onDoubleClick={event => { if (!(event.target as HTMLElement).closest('.tg-node, .tg-gate, .tg-label, .tg-zoom')) fit() }}>
      <div ref={layer} className={`tg-layer${node ? ' quiet' : ''}`} style={graph ? { width: graph.width, height: graph.height } : undefined}>
        {graph && <><Edges graph={graph} /><RowLabels graph={graph} onSelect={setSelected} /><GraphNodes graph={graph} selected={selected} onSelect={setSelected} moved={moved} /><Gates graph={graph} onSelect={setSelected} /></>}
      </div>
      {error && graph && <p className="tg-error" role="alert">{error}</p>}
      <div className="tg-zoom" onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
        <button type="button" onClick={() => zoomBy(1 / 1.2)} aria-label={t('Zoom out')} title={t('Zoom out')}>−</button>
        <span>{Math.round(zoom * 100)}%</span>
        <button type="button" onClick={() => zoomBy(1.2)} aria-label={t('Zoom in')} title={t('Zoom in')}>+</button>
        <i aria-hidden="true" />
        <button type="button" className="tg-fit" onClick={fit} title={t('Fit everything (double-click the canvas)')}>{t('Fit')}</button>
      </div>
    </div>
    {graph && node && <Inspector key={node.id} graph={graph} node={node} entity={entity} entities={entities} close={() => setSelected(null)} showChanges={setChanges} />}
    {changesSession && <div className="tg-changes"><ChangesView key={changesSession.id} session={changesSession} close={() => setChanges(null)} /></div>}
  </section>
}

/** The graph over the whole window, opened from a task card. */
export function TaskGraphDialog({ entity, entities, close }: { entity: WorkspaceEntity; entities: WorkspaceEntity[]; close: () => void }) {
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) close() }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) }, [close])
  return createPortal(<div className="tg-overlay" role="dialog" aria-label={`${t('Task graph')}: ${entity.title}`}>
    <TaskGraph entity={entity} entities={entities} actions={<><span className="tg-title" title={entity.title}>{entity.title}</span><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')} title={`${t('Close')} · Esc`}><Icon name="close" size={15} /></button></>} />
  </div>, document.body)
}
