import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import './beyin-face.css'

// Beyin's face: half a human brain (left, rounded folds), half AI (right, the same rounded outline with a chip, circuit
// traces ending in nodes and, large, a faint grid), one thin neon line in a pink to plum gradient. The folds turn into
// traces at the middle line; while Beyin itself answers, light flows along them from the human side to the AI side.
// Look: workspace/maketler/atolye/beyin-yuzu-2.html. The detail follows the drawn size, measured, so CSS sizes it: the
// AI half is drawn anew for each size so that it still reads as a chip and a network at its real size.

export type BeyinFaceState = 'idle' | 'working' | 'waiting'

/** viewBox 0 0 24 24, the middle line at x = 12. */
const P = {
  L: 'M12 5.2C11.2 3.9 9.4 3.4 8 4.2C6.6 3.9 5.1 4.9 4.9 6.5C3.5 7.2 2.9 8.9 3.6 10.3C2.6 11.5 2.7 13.4 3.9 14.4C3.6 16.1 4.7 17.6 6.3 17.9C6.9 19.5 8.7 20.4 10.3 19.8C10.9 20.3 11.5 20.4 12 20.1',
  R: 'M12 5.2C12.8 3.9 14.6 3.4 16 4.2C17.4 3.9 18.9 4.9 19.1 6.5C20.5 7.2 21.1 8.9 20.4 10.3C21.4 11.5 21.3 13.4 20.1 14.4C20.4 16.1 19.3 17.6 17.7 17.9C17.1 19.5 15.3 20.4 13.7 19.8C13.1 20.3 12.5 20.4 12 20.1',
  mid: 'M12 5.2V20.1',
  b1: 'M3.6 10.3C4.8 11 6.5 10.8 7.3 9.6C8.2 8.4 10.2 8.2 12 8.6',
  b2: 'M6.9 15.9C6.5 14.6 7.6 13 9.2 12.5C10.2 12.2 11.2 12.3 12 12.3',
  b3: 'M6.3 17.9C7.1 16.9 8.6 16.6 9.7 16.9C10.7 17.2 11.4 16.3 12 16',
  f1: 'M8 4.2C8 5.7 9.1 6.7 10.5 6.7', f3: 'M3.9 14.4C5.2 14 6.3 14.5 6.9 15.9', f6: 'M4.9 6.5C5.6 7.3 6.8 7.5 7.7 7',
  // 16 px: two traces, each to a node (the lower one leaves the middle line).
  s1: 'M12 8.6H16.4', s2: 'M12 14.6H16.4',
  // 20 px up: into the chip and a bent trace above it to its node; from 24 px one more below, from 32 px one leaves
  // the chip on the right.
  t1: 'M12 8.6H13.4L15.2 6.8', t2: 'M12 12.3H14.4', t3: 'M12 16H13.4L15 17.6', t2o: 'M17.6 12.3H18.8',
  // 54 px up: two more from the chip's top and bottom.
  t4: 'M16.8 10.5V9.3L18.1 8', t5: 'M16.8 14.1V15.2L17.7 16.1',
} as const
type Part = keyof typeof P
const ENDS: Partial<Record<Part, [number, number]>> = { s1: [16.4, 8.6], s2: [16.4, 14.6], t1: [15.2, 6.8], t3: [15, 17.6], t2o: [18.8, 12.3], t4: [18.1, 8], t5: [17.7, 16.1] }
/** The chip: small at 20–53 px, larger with pins from 54 px. */
const CHIP = { small: { x: 14.4, y: 10.9, w: 2.8, h: 2.8 }, large: { x: 14.4, y: 10.5, w: 3.2, h: 3.6 } }
const GRID = (() => {
  let d = ''
  for (let x = 13.2; x < 20.4; x += 1.2) d += `M${x.toFixed(1)} 4V21`
  for (let y = 5.4; y < 21; y += 1.2) d += `M12 ${y.toFixed(1)}H21`
  return d
})()

const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.max(0, Math.min(1, t))
/** The line's width on screen (px), thin but crisp: 16 → 1, 24 → 1.15, 54 → 1.6, 240 → 3.2. */
const strokePx = (s: number) => s <= 24 ? lerp(1, 1.15, (s - 16) / 8) : s <= 54 ? lerp(1.15, 1.6, (s - 24) / 30) : lerp(1.6, 3.2, (s - 54) / 186)
/** How much detail: 1 two traces (16 px), 2 a small chip (20 px up), 3 the chip with pins (54 px up), 4 also the grid. */
const levelOf = (s: number) => s < 20 ? 1 : s < 54 ? 2 : s < 120 ? 3 : 4

/** Beyin's face, sized by CSS (or `size` until measured). `state`: idle soft glow, working light flowing, waiting yellow breathing. */
export function BeyinFace({ state = 'idle', size = 24, className = '', title }: { state?: BeyinFaceState; size?: number; className?: string; title?: string }) {
  const ref = useRef<SVGSVGElement>(null)
  const [drawn, setDrawn] = useState(size)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => { const width = Math.round(element.getBoundingClientRect().width); if (width > 0) setDrawn(width) }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const id = `bf${useId().replace(/[^a-zA-Z0-9]/g, '')}`, paint = `url(#${id})`
  const level = levelOf(drawn), sw = strokePx(drawn) * 24 / drawn
  const glow = drawn <= 24 ? .5 : Math.min(7, drawn * .035)
  const r = sw * 1.05 + .2
  const bridges: Part[] = level === 1 ? ['b1'] : drawn < 24 ? ['b1', 'b2'] : ['b1', 'b2', 'b3']
  const folds: Part[] = level === 1 ? [] : level === 2 && drawn < 28 ? [] : level === 2 && drawn < 40 ? ['f1'] : ['f1', 'f3', 'f6']
  const chip = level === 1 ? null : level === 2 ? CHIP.small : CHIP.large
  const traces: Part[] = level === 1 ? ['s1', 's2'] : level === 2 ? (drawn < 24 ? ['t1', 't2'] : drawn < 32 ? ['t1', 't2', 't3'] : ['t1', 't2', 't3', 't2o']) : ['t1', 't2', 't3', 't2o', 't4', 't5']
  const routes: Record<string, Part> = level === 1 ? { b1: 's1' } : { b1: 't1', b2: 't2', b3: 't3' }
  const ends = traces.filter(key => ENDS[key])
  // The light's way: a bridge fold and the trace after it as one path, left to right; then on through the chip.
  const flows = bridges.map(key => P[key] + P[routes[key]].replace(/^M12 [\d.]+/, ''))
  if (level === 1) flows.push(P.s2)
  if (traces.includes('t2o')) flows.push('M14.4 12.3H18.8')
  if (level >= 3) flows.push(P.t4, P.t5)
  const line = (key: Part, ai = false) => <path key={key} className={ai ? 'bf-ln bf-ai' : 'bf-ln'} stroke={paint} d={P[key]} />
  const pins = chip && level >= 3 ? `M15.4 ${chip.y}v-.7M15.4 ${chip.y + chip.h}v.7` : ''
  return <svg ref={ref} className={`beyin-face s-${state}${className ? ` ${className}` : ''}`} data-state={state} data-level={level} viewBox="0 0 24 24" width={size} height={size}
    style={{ '--bf-sw': sw.toFixed(3), '--bf-gw': `${glow.toFixed(1)}px` } as CSSProperties} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
    {title && <title>{title}</title>}
    <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1="3" y1="4" x2="21" y2="20"><stop offset="0" className="bf-c1" /><stop offset="1" className="bf-c2" /></linearGradient>
      {level === 4 && <clipPath id={`${id}c`}><path d={`${P.R}V5.2Z`} /></clipPath>}</defs>
    <g className="bf-body">
      {level === 4 && <path className="bf-grid" stroke={paint} clipPath={`url(#${id}c)`} d={GRID} />}
      {line('L')}{line('R')}{line('mid')}
      {folds.map(key => line(key))}{bridges.map(key => line(key))}
      {traces.map(key => line(key, true))}
      {chip && <rect className="bf-ln bf-core" stroke={paint} fill={paint} x={chip.x} y={chip.y} width={chip.w} height={chip.h} rx={level >= 3 ? .45 : .35} />}
      {pins && <path className="bf-ln bf-ai" stroke={paint} d={pins} />}
      {ends.map((key, index) => <circle key={key} className="bf-dot" fill={paint} cx={ENDS[key]![0]} cy={ENDS[key]![1]} r={r.toFixed(2)} style={{ animationDelay: `${(-index * .4).toFixed(2)}s` }} />)}
      {state === 'working' && <g className="bf-flows">{flows.map((d, index) => <path key={index} className="bf-flow" pathLength={100} d={d} style={{ animationDelay: `${(-index * .45).toFixed(2)}s` }} />)}</g>}
    </g>
  </svg>
}
