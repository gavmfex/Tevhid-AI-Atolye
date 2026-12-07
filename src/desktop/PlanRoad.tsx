import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { t } from '../i18n'
import { Icon } from './Icons'
import { newId, type Plan, type PlanRoad as Road, type RoadStop, type RoadStreet } from './planData'
import type { Mark } from './PlanSections'
import './plan-road.css'

// The Yol tab: the game's road, one thick line winding top to bottom. Stops behind are ticked, the current
// one wears the "Buradayız" sign, those ahead are empty; a stop can have small side streets. The geometry is
// worked out here for the current width and appearance; plan-road.css draws the three appearances. Clicking
// a circle ticks, clicking a name makes it current; every change is one undo step (plan.road in plan.json).

const CHECK = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.6 4.6L19 7.5" /></svg>
// Alternating sides with uneven swing, so the road winds instead of zigzagging evenly.
const SWAY = [.18, -.5, .3, -.72, .6, -.38, .78, -.3, .14, -.55]
const NAME_MAX = 60

const watchAppearance = (listener: () => void) => { const observer = new MutationObserver(listener); observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-appearance'] }); return () => observer.disconnect() }
const useTerminal = () => useSyncExternalStore(watchAppearance, () => document.documentElement.dataset.appearance === 'terminal')

interface LanePoint { street: RoadStreet; x: number; y: number; d: string }
interface RoadNode { i: number; x: number; y: number; side: 'R' | 'L'; stop?: RoadStop; naming?: boolean; lane?: LanePoint[] }
interface Point { x: number; y: number }

/** Where everything sits for this width; the road is always one line. */
function layout(W: number, H: number, stops: RoadStop[], namingAt: number | null, term: boolean) {
  const mode = W >= 980 ? 'wide' : W >= 560 ? 'mid' : 'narrow'
  const slots: { stop?: RoadStop; naming?: boolean }[] = stops.map(stop => ({ stop }))
  slots.splice(namingAt ?? slots.length, 0, { naming: namingAt !== null })
  const rw = mode === 'wide' ? 30 : mode === 'mid' ? 26 : 20
  const amp = mode === 'wide' ? Math.min(W * .3, 430) : mode === 'mid' ? W * .2 : 0
  const cx = mode === 'narrow' ? 58 : W / 2, wobble = term ? 0 : 18, chW = term ? 8.4 : 7.6
  const top = 48, bottom = 46, gaps = Math.max(slots.length - 1, 1)
  const dy = Math.max(mode === 'narrow' ? 72 : 80, Math.min(112, (H - top - bottom) / gaps))
  const xAt = (index: number) => mode === 'narrow' ? cx + SWAY[index % 10] * wobble : cx + SWAY[index % 10] * amp
  let y = top
  const nodes: RoadNode[] = slots.map((slot, i) => {
    const node: RoadNode = { i, y, x: xAt(i), side: mode === 'narrow' || SWAY[i % 10] > 0 ? 'R' : 'L', ...slot }
    let step = dy
    const streets = slot.stop?.branch
    if (streets?.length) {
      const s = node.side === 'R' ? 1 : -1, widths = streets.map(item => 42 + item.title.length * chW + 16)
      const rowW = 74 + widths.slice(0, -1).reduce((a, b) => a + b, 0) + 32 + streets[streets.length - 1].title.length * chW + 16
      const fits = mode !== 'narrow' && (s > 0 ? node.x + rowW < W - 16 : node.x - rowW > 16)
      const points: Point[] = []
      if (fits) { let lx = node.x + s * 74; streets.forEach((_, k) => { points.push({ x: lx, y: node.y + 56 }); lx += s * widths[k] }) }
      else { streets.forEach((_, k) => points.push({ x: node.x + s * 58, y: node.y + 64 + k * 40 })); step = Math.max(dy, 64 + (streets.length - 1) * 40 + 46) }
      node.lane = streets.map((street, k) => {
        const p = points[k], q = points[k - 1]
        const d = q ? fits ? `M${q.x} ${q.y}H${p.x}` : `M${q.x} ${q.y}V${p.y}`
          : fits ? term ? `M${node.x} ${node.y}V${p.y}H${p.x}` : `M${node.x} ${node.y}C${node.x} ${node.y + 34} ${node.x + s * 18} ${p.y} ${node.x + s * 50} ${p.y}H${p.x}`
          : term ? `M${node.x} ${node.y}V${node.y + 44}H${p.x}V${p.y}` : `M${node.x} ${node.y}C${node.x} ${node.y + 44} ${p.x} ${node.y + 22} ${p.x} ${p.y}`
        return { street, x: p.x, y: p.y, d }
      })
    }
    y += step
    return node
  })
  // While the road is shorter than the screen, it runs on unbuilt past the last stop.
  const last = nodes[nodes.length - 1], ghosts: Point[] = []
  for (let gy = last.y + dy, k = nodes.length; last.y + bottom < H && gy < H + dy * 2; gy += dy, k++) ghosts.push({ x: xAt(k), y: gy })
  const points: Point[] = [...nodes, ...ghosts]
  const seg = (a: Point, b: Point) => { const d = b.y - a.y, k = d * (Math.abs(b.x - a.x) < 90 ? .5 : .84); return term ? `V${a.y + d / 2}H${b.x}V${b.y}` : `C${a.x} ${a.y + k} ${b.x} ${b.y - k} ${b.x} ${b.y}` }
  const start = `M${points[0].x} 0L${points[0].x} ${points[0].y}`
  const upTo = (index: number) => { let d = start; for (let i = 0; i < index; i++) d += seg(points[i], points[i + 1]); return d }
  const d = upTo(points.length - 1) + (ghosts.length ? '' : `V${last.y + bottom}`)
  return { rw, nodes, upTo, d, height: Math.max(last.y + bottom, H), ghosts: ghosts.length }
}

/** Contour lines for the game-map look, with a fixed wobble so they do not shift between redraws. */
function contours(W: number, H: number) {
  const out: string[] = []
  ;[[.09, .2, 150], [.92, .3, 190], [.1, .82, 180], [.88, .86, 140]].forEach(([fx, fy, R], b) => {
    for (let r = 0; r < 5; r++) {
      const rad = R * (.34 + r * .2)
      let p = ''
      for (let a = 0; a <= 96; a++) { const angle = a / 96 * Math.PI * 2, w = 1 + .13 * Math.sin(angle * 3 + b * 1.7 + r * .3) + .07 * Math.sin(angle * 5 + b); p += `${a ? 'L' : 'M'}${(fx * W + Math.cos(angle) * rad * w * 1.25).toFixed(1)} ${(fy * H + Math.sin(angle) * rad * w).toFixed(1)}` }
      out.push(`${p}Z`)
    }
  })
  return out
}

const isEsc = (event: ReactKeyboardEvent) => event.key === 'Escape'

/** A name being typed: Enter or leaving keeps it, Esc does not. Plans.tsx leaves Esc here (data-own-esc). */
function NameInput({ value, label, placeholder, onDone, onCancel, width, className }: { value: string; label: string; placeholder?: string; onDone: (title: string, enter: boolean) => void; onCancel: () => void; width?: number; className: string }) {
  const [draft, setDraft] = useState(value)
  const ref = useRef<HTMLInputElement>(null)
  const closed = useRef(false)
  useEffect(() => { ref.current?.focus(); ref.current?.select() }, [])
  return <input ref={ref} data-own-esc className={className} value={draft} maxLength={NAME_MAX} aria-label={label} placeholder={placeholder} autoComplete="off" style={width ? { width } : undefined} onChange={event => { closed.current = false; setDraft(event.target.value) }}
    onKeyDown={event => { if (isEsc(event)) { event.preventDefault(); closed.current = true; onCancel() } else if (event.key === 'Enter') { event.preventDefault(); closed.current = true; onDone(draft.trim(), true) } }}
    onBlur={() => { if (!closed.current) onDone(draft.trim(), false) }} />
}

/** The small control beside a name: shows on hover or focus, opens a little menu. */
function StopMenu({ label, items, side, onOpen }: { label: string; items: { key: string; text: string; danger?: boolean; run: () => void }[]; side: 'R' | 'L'; onOpen?: boolean }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null), button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); button.current?.focus() } }
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    window.addEventListener('keydown', key); window.addEventListener('pointerdown', away, true)
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('pointerdown', away, true) }
  }, [open])
  return <span ref={root} className={`plr-tools${open || onOpen ? ' open' : ''}`}>
    <button ref={button} type="button" className="plr-more" onClick={() => setOpen(value => !value)} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label}><Icon name="more" size={14} /></button>
    {open && <span className={`plr-pop ${side}`} role="menu">{items.map(item => <button key={item.key} type="button" role="menuitem" data-action={item.key} className={item.danger ? 'danger' : ''} onClick={() => { setOpen(false); item.run() }}>{item.text}</button>)}</span>}
  </span>
}

export interface PlanRoadProps { plan: Plan; onChange: (plan: Plan, mark?: Mark) => void }

export default function PlanRoad({ plan, onChange }: PlanRoadProps) {
  const road: Road = plan.road ?? { current: '', stops: [] }
  const stops = road.stops
  const term = useTerminal()
  const box = useRef<HTMLDivElement>(null), paved = useRef<SVGPathElement>(null), host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ W: 0, H: 0 })
  const [naming, setNaming] = useState<number | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [renaming, setRenaming] = useState<{ id: string; fresh?: boolean } | null>(null)
  const [flash, setFlash] = useState('')
  const reveal = useRef<string | null>(road.current || null)
  const shape = useRef('')
  // An empty road opens with the first stop's name field, unless the user has just closed it.
  const namingAt = naming !== null ? Math.min(naming, stops.length) : !stops.length && !dismissed ? 0 : null

  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => setSize(old => old.W === element.clientWidth && old.H === element.clientHeight ? old : { W: element.clientWidth, H: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { if (!flash) return; const timer = window.setTimeout(() => setFlash(''), 2800); return () => window.clearTimeout(timer) }, [flash])

  const geo = useMemo(() => size.W ? layout(size.W, size.H, stops, namingAt, term) : null, [size, stops, namingAt, term])
  const lines = useMemo(() => size.W && geo ? contours(size.W, geo.height) : [], [size.W, geo])

  // The paved part of the road runs from its start down to the current stop; it animates when that moves.
  useLayoutEffect(() => {
    if (!geo || !paved.current) return
    const at = geo.nodes.findIndex(node => node.stop?.id === road.current)
    let length = 0
    if (at >= 0) { const probe = document.createElementNS('http://www.w3.org/2000/svg', 'path'); probe.setAttribute('d', geo.upTo(at)); length = probe.getTotalLength() }
    const key = `${size.W}|${size.H}|${term}|${namingAt}|${stops.map(stop => `${stop.id}:${stop.branch?.length ?? 0}`).join()}`
    const instant = shape.current !== key
    shape.current = key
    const path = paved.current, canvas = host.current
    if (instant) { canvas?.classList.add('instant'); path.style.transition = 'none'; path.getBoundingClientRect() }
    path.style.strokeDasharray = `${length} 200000`
    if (instant) { path.getBoundingClientRect(); path.style.transition = ''; requestAnimationFrame(() => requestAnimationFrame(() => canvas?.classList.remove('instant'))) }
    // Bring the current stop into view when asked to.
    if (reveal.current && box.current) {
      const dot = box.current.querySelector(`[data-stop="${CSS.escape(reveal.current)}"] .plr-dot`)
      reveal.current = null
      if (dot) { const r = dot.getBoundingClientRect(), view = box.current.getBoundingClientRect(); if (r.top < view.top + 70 || r.bottom > view.bottom - 70) box.current.scrollTop += r.top - view.top - view.height / 2 }
    }
  })

  const save = (next: Road, mark: Mark = true) => onChange({ ...plan, road: next }, mark)
  const patchStop = (id: string, value: Partial<RoadStop>, mark: Mark = true) => save({ ...road, stops: stops.map(stop => stop.id === id ? { ...stop, ...value } : stop) }, mark)

  /** A circle: tick or untick. Finishing the place we stand on moves us along the road. */
  const tick = (id: string) => {
    const index = stops.findIndex(stop => stop.id === id), done = !stops[index].done
    const next = done && road.current === id ? stops.slice(index + 1).find(stop => !stop.done) : undefined
    if (next) { setFlash(t('Here we are: {name}', { name: next.title })); reveal.current = next.id }
    save({ current: next?.id ?? road.current, stops: stops.map(stop => stop.id === id ? { ...stop, done } : stop) })
  }
  /** A name: stand here. Moving forward leaves stops behind, and those get ticked; moving back unticks nothing. */
  const go = (id: string) => {
    if (road.current === id) return
    const from = stops.findIndex(stop => stop.id === road.current), to = stops.findIndex(stop => stop.id === id)
    setFlash(t('Here we are: {name}', { name: stops[to].title })); reveal.current = id
    save({ current: id, stops: stops.map((stop, index) => from >= 0 && index >= from && index < to ? { ...stop, done: true } : stop) })
  }
  const add = (title: string, enter: boolean) => {
    if (!title) { if (stops.length) setNaming(null); return }
    const at = namingAt ?? stops.length, tail = at === stops.length, stop: RoadStop = { id: newId(), title, done: false }
    save({ current: road.current || stop.id, stops: [...stops.slice(0, at), stop, ...stops.slice(at)] })
    // At the road's end you can keep naming stops one after another with Enter; Esc stops.
    setNaming(tail && enter ? stops.length + 1 : null); setDismissed(!enter)
  }
  const cancelNaming = () => { setNaming(null); if (!stops.length) setDismissed(true) }
  const removeStop = (stop: RoadStop) => {
    const index = stops.indexOf(stop), rest = stops.filter(item => item !== stop)
    const current = road.current !== stop.id ? road.current : (stops.slice(index + 1).find(item => !item.done) ?? stops[index + 1] ?? stops[index - 1])?.id ?? ''
    save({ current, stops: rest }); setDismissed(true)
    setFlash(t('Removed: {name}. Ctrl+Z brings it back.', { name: stop.title }))
  }
  const streetsOf = (stop: RoadStop, streets: RoadStreet[]): RoadStop => { const rest = { ...stop }; delete rest.branch; return streets.length ? { ...rest, branch: streets } : rest }
  const addStreet = (stop: RoadStop) => {
    const street: RoadStreet = { id: newId(), title: t('Side street'), done: false }
    save({ ...road, stops: stops.map(item => item === stop ? streetsOf(stop, [...(stop.branch || []), street]) : item) })
    setRenaming({ id: street.id, fresh: true })
  }
  const finishRename = (title: string, stop: RoadStop, street?: RoadStreet) => {
    setRenaming(null)
    if (!title || title === (street ?? stop).title) return
    if (street) save({ ...road, stops: stops.map(item => item === stop ? streetsOf(stop, (stop.branch || []).map(entry => entry === street ? { ...entry, title } : entry)) : item) }, renaming?.fresh ? false : true)
    else patchStop(stop.id, { title })
  }
  const dropStreet = (stop: RoadStop, street: RoadStreet) => save({ ...road, stops: stops.map(item => item === stop ? streetsOf(stop, (stop.branch || []).filter(entry => entry !== street)) : item) })
  const cancelRename = (stop: RoadStop, street?: RoadStreet) => { const fresh = renaming?.fresh; setRenaming(null); if (fresh && street) save({ ...road, stops: stops.map(item => item === stop ? streetsOf(stop, (stop.branch || []).filter(entry => entry !== street)) : item) }, false) }

  const hereOf = (stop: RoadStop) => road.current === stop.id
  return <div className="plr-scroll" ref={box}>
    {geo && <div ref={host} className="plr-road" style={{ height: geo.height, '--rw': `${geo.rw}px`, '--fade': geo.ghosts > 2 ? '240px' : '44px' } as CSSProperties}>
      <svg width={size.W} height={geo.height} viewBox={`0 0 ${size.W} ${geo.height}`} aria-hidden="true">
        <defs><mask id="plr-paved" maskUnits="userSpaceOnUse" x="0" y="0" width={size.W} height={geo.height}><path ref={paved} className="plr-pm" d={geo.d} /></mask></defs>
        <g className="plr-terrain">{lines.map((line, index) => <path key={index} d={line} />)}</g>
        {geo.nodes.flatMap(node => (node.lane || []).map(point => <path key={point.street.id} className={`plr-lane${point.street.done ? ' done' : ''}`} d={point.d} />))}
        <path className="plr-bed" d={geo.d} /><path className="plr-rail-out" d={geo.d} /><path className="plr-cl" d={geo.d} />
        <g className="plr-glow"><g mask="url(#plr-paved)"><path className="plr-bed-done" d={geo.d} /><path className="plr-rail-in" d={geo.d} /><path className="plr-cl-done" d={geo.d} /></g></g>
      </svg>
      <ol className="plr-stops" aria-label={t('The road, top to bottom')}>
        {geo.nodes.map((node, index) => {
          const after = geo.nodes[index + 1]
          const position = { left: node.x, top: node.y }
          const room = (node.side === 'R' ? size.W - node.x : node.x) - 60
          if (!node.stop) return node.naming
            ? <li key="naming" className={`plr-stop plr-slot ${node.side}`} style={position}><span className="plr-ring" />
              <NameInput key={`${namingAt}`} className="plr-new" value="" label={stops.length ? t('Name of the new stop') : t('Name of the first stop')} placeholder={stops.length ? t('Name of the stop') : t('Name of the first stop, e.g. Arazi')} width={Math.min(270, room - 4)} onDone={add} onCancel={cancelNaming} />
            </li>
            : <li key="add" className="plr-stop" style={position}><button type="button" className="plr-add" onClick={() => { setNaming(stops.length); setDismissed(false) }}><Icon name="plus" size={13} />{t('Road stop')}</button></li>
          const stop = node.stop, here = hereOf(stop)
          return [<li key={stop.id} data-stop={stop.id} className={`plr-stop ${node.side}${stop.done ? ' done' : ''}${here ? ' now' : ''}`} style={position}>
            <button type="button" className="plr-dot" role="checkbox" aria-checked={stop.done} aria-label={t('{name} is done', { name: stop.title })} title={stop.done ? t('Untick') : t('Mark as done')} onClick={() => tick(stop.id)}>{CHECK}</button>
            <div className="plr-label" style={{ maxWidth: room }}>
              {renaming?.id === stop.id ? <NameInput key={stop.id} className="plr-rename" value={stop.title} label={t('Rename the stop')} width={Math.min(270, room - 8)} onDone={title => finishRename(title, stop)} onCancel={() => setRenaming(null)} />
                : <button type="button" className="plr-name" onClick={() => go(stop.id)} title={stop.title} aria-current={here ? 'location' : undefined} aria-label={here ? t('{name}, here we are', { name: stop.title }) : t('{name}, go here', { name: stop.title })}>
                  {here && <small className="plr-here">{t('Here we are')}</small>}<span className="plr-t">{stop.title}</span>
                </button>}
              {renaming?.id !== stop.id && <StopMenu side={node.side} label={t('Options for {name}', { name: stop.title })} items={[
                { key: 'rename', text: t('Rename the stop'), run: () => setRenaming({ id: stop.id }) },
                { key: 'street', text: t('Add a side street'), run: () => addStreet(stop) },
                { key: 'remove', text: t('Remove the stop'), danger: true, run: () => removeStop(stop) },
              ]} />}
              {renaming?.id !== stop.id && !here && <small className="plr-go">{t('Go here')}</small>}
            </div>
            {node.lane && <ul>{node.lane.map(point => {
              const street = point.street
              return <li key={street.id} className={`plr-sub ${node.side}`} data-street={street.id} style={{ left: point.x - node.x, top: point.y - node.y }}>
                {renaming?.id === street.id ? <NameInput key={street.id} className="plr-rename small" value={street.title} label={t('Rename the side street')} width={Math.min(180, room - 40)} onDone={title => finishRename(title, stop, street)} onCancel={() => cancelRename(stop, street)} />
                  : <><button type="button" className="plr-subbtn" style={{ maxWidth: node.side === 'R' ? size.W - point.x + 8 : point.x + 8 }} role="checkbox" aria-checked={street.done} aria-label={t('{name}, side street of {stop}', { name: street.title, stop: stop.title })} onClick={() => save({ ...road, stops: stops.map(item => item === stop ? streetsOf(stop, (stop.branch || []).map(entry => entry === street ? { ...entry, done: !entry.done } : entry)) : item) })}>
                    <i><b>{street.done ? '(x)' : '( )'}</b>{CHECK}</i><span className="plr-l">{street.title}</span>
                  </button>
                  <StopMenu side={node.side} label={t('Options for {name}', { name: street.title })} items={[
                    { key: 'rename', text: t('Rename the side street'), run: () => setRenaming({ id: street.id }) },
                    { key: 'remove', text: t('Remove the side street'), danger: true, run: () => dropStreet(stop, street) },
                  ]} /></>}
              </li>
            })}</ul>}
          </li>,
          namingAt === null && after?.stop ? <li key={`${stop.id}+`}><button type="button" className="plr-ins" style={{ left: (node.x + after.x) / 2, top: (node.y + after.y) / 2 }} title={t('Add a stop between')} aria-label={t('Add a stop between {a} and {b}', { a: stop.title, b: after.stop.title })} onClick={() => setNaming(index + 1)}><Icon name="plus" size={14} /></button></li> : null]
        })}
      </ol>
    </div>}
    {flash && <div className="pt-flash" role="status">{flash}</div>}
  </div>
}
