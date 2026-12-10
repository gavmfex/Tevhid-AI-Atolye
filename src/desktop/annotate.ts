// Marks on a screenshot, kept in the image's own pixels so they stay put at any display size. The
// same primitives draw the on-screen overlay (SVG) and the exported copy (canvas), so what the user
// previews is what the chat receives. Text marks are also printed onto the exported image.
// Under the marks lies one paint layer (Paint-like brush and pixel eraser). Its strokes are not marks:
// they get no number and no note, and the message only says that the image was drawn on.

export type Tool = 'arrow' | 'circle' | 'rect' | 'pin' | 'text'
/** color: '#rrggbb' (red when missing); size: brush size 1..MAX_SIZE, DEFAULT_SIZE is the classic stroke. */
export interface Mark { tool: Tool; x1: number; y1: number; x2: number; y2: number; note: string; color?: string; size?: number }
export interface Stroke { mode: 'paint' | 'erase'; color: string; size: number; points: [number, number][] }
type Prim =
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; width: number; color: string }
  | { kind: 'poly'; points: [number, number][]; color: string }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; width: number; color: string }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; width: number; color: string; fill: string }
  | { kind: 'badge'; x: number; y: number; r: number; label: string }
  | { kind: 'text'; x: number; y: number; w: number; h: number; size: number; lines: string[] }

const RED = '#ff3b30', HALO = 'rgba(255,255,255,.85)', DARK_HALO = 'rgba(0,0,0,.55)'
export const DEFAULT_SIZE = 3, MAX_SIZE = 40, MAX_POINTS = 4000, MAX_STROKES = 600, MAX_STROKE_POINTS = 150_000
export const HEX = /^#[0-9a-f]{6}$/i
/** Ready colours, Paint-style; any other colour comes from the colour picker. */
export const PALETTE: { hex: string; label: string }[] = [
  { hex: '#ff3b30', label: 'Red' }, { hex: '#ff9500', label: 'Orange' }, { hex: '#ffcc00', label: 'Yellow' }, { hex: '#34c759', label: 'Green' },
  { hex: '#0a84ff', label: 'Blue' }, { hex: '#af52de', label: 'Purple' }, { hex: '#8e5a2b', label: 'Brown' }, { hex: '#ffffff', label: 'White' },
  { hex: '#8e8e93', label: 'Grey' }, { hex: '#000000', label: 'Black' },
]
const colourOf = (mark: Mark) => mark.color && HEX.test(mark.color) ? mark.color : RED
const factorOf = (size?: number) => (size && size > 0 ? size : DEFAULT_SIZE) / DEFAULT_SIZE
// Light strokes get a dark outline, the others a light one, so every colour reads on any image.
const isLight = (hex: string) => { const value = parseInt(hex.slice(1), 16); return ((value >> 16) * 299 + ((value >> 8) & 255) * 587 + (value & 255) * 114) / 1000 > 170 }
const tint = (hex: string, alpha: number) => { const value = parseInt(hex.slice(1), 16); return `rgba(${value >> 16},${(value >> 8) & 255},${value & 255},${alpha})` }
export const TOOL_LABELS: Record<Tool, string> = { arrow: 'Arrow', circle: 'Circle', rect: 'Area', pin: 'Note', text: 'Text on image' }

/** Stroke and badge sizes follow the image, so a 4K capture and a phone shot read the same. */
export function scale(width: number, height: number) {
  const base = Math.max(320, Math.min(width, height * 1.6))
  return { stroke: Math.max(2, base * 0.0042), badge: Math.max(9, base * 0.014) }
}

export const box = (mark: Mark) => ({ x: Math.min(mark.x1, mark.x2), y: Math.min(mark.y1, mark.y2), w: Math.abs(mark.x2 - mark.x1), h: Math.abs(mark.y2 - mark.y1) })

/** Where the mark's number sits: the arrow's tail, a shape's top-left corner, or the pin itself. */
export function anchor(mark: Mark) {
  if (mark.tool === 'arrow' || mark.tool === 'pin' || mark.tool === 'text') return { x: mark.x1, y: mark.y1 }
  const { x, y } = box(mark)
  return { x, y }
}

export function primitives(marks: Mark[], width: number, height: number): Prim[] {
  const { stroke: base, badge } = scale(width, height)
  const out: Prim[] = []
  marks.forEach((mark, index) => {
    const hex = colourOf(mark), factor = factorOf(mark.size), stroke = base * factor, outline = isLight(hex) ? DARK_HALO : HALO
    const halo = (prim: Prim): Prim[] => prim.kind === 'line' || prim.kind === 'ellipse' || prim.kind === 'rect' ? [{ ...prim, width: prim.width + base * 1.4 * Math.max(0.7, Math.min(1.2, factor)), color: outline, ...(prim.kind === 'rect' ? { fill: 'none' } : {}) } as Prim, prim] : [prim]
    if (mark.tool === 'arrow') {
      const angle = Math.atan2(mark.y2 - mark.y1, mark.x2 - mark.x1), head = base * 4.5 * Math.max(1, factor * 0.8)
      const back = { x: mark.x2 - Math.cos(angle) * head * 0.8, y: mark.y2 - Math.sin(angle) * head * 0.8 }
      out.push(...halo({ kind: 'line', x1: mark.x1, y1: mark.y1, x2: back.x, y2: back.y, width: stroke, color: hex }))
      const wing = (side: number): [number, number] => [mark.x2 - Math.cos(angle + side * 0.45) * head, mark.y2 - Math.sin(angle + side * 0.45) * head]
      out.push({ kind: 'poly', points: [[mark.x2, mark.y2], wing(1), wing(-1)], color: hex })
    } else if (mark.tool === 'circle') {
      const { x, y, w, h } = box(mark)
      out.push(...halo({ kind: 'ellipse', cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2, width: stroke, color: hex }))
    } else if (mark.tool === 'rect') {
      const { x, y, w, h } = box(mark)
      out.push(...halo({ kind: 'rect', x, y, w, h, width: stroke, color: hex, fill: tint(hex, 0.12) }))
    } else if (mark.tool === 'text' && mark.note.trim()) out.push(textLayout(mark, width, height))
    const at = anchor(mark)
    out.push({ kind: 'badge', x: Math.min(width - badge, Math.max(badge, at.x)), y: Math.min(height - badge, Math.max(badge, at.y)), r: badge, label: String(index + 1) })
  })
  return out
}

const n = (value: number) => Math.round(value * 10) / 10
const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)

function textLayout(mark: Mark, width: number, height: number): Extract<Prim, { kind: 'text' }> {
  const size = Math.min(width / 5, Math.max(16, scale(width, height).badge * 1.6))
  const columns = Math.max(1, Math.min(40, Math.floor((width - 12) / (size * .65))))
  const lines = (mark.note.trim() || 'Yazı').split('\n').flatMap(line => {
    const chars = Array.from(line), rows: string[] = []
    for (let i = 0; i < chars.length; i += columns) rows.push(chars.slice(i, i + columns).join(''))
    return rows.length ? rows : ['']
  })
  const w = Math.min(width, Math.max(...lines.map(line => Array.from(line).length), 1) * size * .65 + 12), h = Math.min(height, lines.length * size * 1.3 + 12)
  return { kind: 'text', x: Math.max(0, Math.min(mark.x1, width - w)), y: Math.max(0, Math.min(mark.y1, height - h)), w, h, size, lines }
}

export function markBounds(mark: Mark, width: number, height: number) {
  if (mark.tool === 'text') { const { x, y, w, h } = textLayout(mark, width, height); return { x, y, w, h } }
  const { badge } = scale(width, height), bounds = box(mark)
  return { x: Math.max(0, bounds.x - badge), y: Math.max(0, bounds.y - badge), w: Math.max(bounds.w + badge * 2, badge * 2), h: Math.max(bounds.h + badge * 2, badge * 2) }
}

export function moveMark(mark: Mark, dx: number, dy: number, width: number, height: number): Mark {
  const x = Math.max(-Math.min(mark.x1, mark.x2), Math.min(dx, width - Math.max(mark.x1, mark.x2)))
  const y = Math.max(-Math.min(mark.y1, mark.y2), Math.min(dy, height - Math.max(mark.y1, mark.y2)))
  return { ...mark, x1: mark.x1 + x, x2: mark.x2 + x, y1: mark.y1 + y, y2: mark.y2 + y }
}

export function svgShapes(marks: Mark[], width: number, height: number, selectable = false, selected = -1) {
  return marks.map((mark, index) => {
    const bounds = markBounds(mark, width, height)
    const hit = selectable ? `<rect x="${n(bounds.x)}" y="${n(bounds.y)}" width="${n(bounds.w)}" height="${n(bounds.h)}" fill="transparent" pointer-events="all"/>` : ''
    const selection = selected === index ? `<rect x="${n(bounds.x)}" y="${n(bounds.y)}" width="${n(bounds.w)}" height="${n(bounds.h)}" fill="none" stroke="#3878ff" stroke-width="${n(scale(width, height).stroke)}" stroke-dasharray="6 4" pointer-events="none"/>` : ''
    const shapes = primitives([mark], width, height).map(prim => {
    if (prim.kind === 'badge') prim = { ...prim, label: String(index + 1) }
    if (prim.kind === 'text') return `<g><rect x="${n(prim.x)}" y="${n(prim.y)}" width="${n(prim.w)}" height="${n(prim.h)}" fill="rgba(255,255,255,.94)"/><text fill="#b42318" font-family="Segoe UI, Arial, sans-serif" font-weight="600" font-size="${n(prim.size)}">${prim.lines.map((line, row) => `<tspan x="${n(prim.x + 6)}" y="${n(prim.y + 6 + prim.size + row * prim.size * 1.3)}">${escape(line)}</tspan>`).join('')}</text></g>`
    if (prim.kind === 'line') return `<line x1="${n(prim.x1)}" y1="${n(prim.y1)}" x2="${n(prim.x2)}" y2="${n(prim.y2)}" stroke="${prim.color}" stroke-width="${n(prim.width)}" stroke-linecap="round"/>`
    if (prim.kind === 'poly') return `<polygon points="${prim.points.map(([x, y]) => `${n(x)},${n(y)}`).join(' ')}" fill="${prim.color}"/>`
    if (prim.kind === 'ellipse') return `<ellipse cx="${n(prim.cx)}" cy="${n(prim.cy)}" rx="${n(prim.rx)}" ry="${n(prim.ry)}" fill="none" stroke="${prim.color}" stroke-width="${n(prim.width)}"/>`
    if (prim.kind === 'rect') return `<rect x="${n(prim.x)}" y="${n(prim.y)}" width="${n(prim.w)}" height="${n(prim.h)}" fill="${prim.fill}" stroke="${prim.color}" stroke-width="${n(prim.width)}"/>`
    return `<g data-badge="${prim.label}"><circle cx="${n(prim.x)}" cy="${n(prim.y)}" r="${n(prim.r)}" fill="${RED}" stroke="#fff" stroke-width="${n(prim.r * 0.16)}"/><text x="${n(prim.x)}" y="${n(prim.y)}" fill="#fff" font-family="Segoe UI, Arial, sans-serif" font-weight="700" font-size="${n(prim.r * 1.15)}" text-anchor="middle" dominant-baseline="central">${prim.label}</text></g>`
    }).join('')
    return `<g data-mark="${index}"${selectable ? ' style="cursor:move"' : ''}>${hit}${shapes}${selection}</g>`
  }).join('')
}

export function drawMarks(context: CanvasRenderingContext2D, marks: Mark[], width: number, height: number) {
  for (const prim of primitives(marks, width, height)) {
    context.save()
    if (prim.kind === 'line') { context.strokeStyle = prim.color; context.lineWidth = prim.width; context.lineCap = 'round'; context.beginPath(); context.moveTo(prim.x1, prim.y1); context.lineTo(prim.x2, prim.y2); context.stroke() }
    else if (prim.kind === 'poly') { context.fillStyle = prim.color; context.beginPath(); prim.points.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y)); context.closePath(); context.fill() }
    else if (prim.kind === 'ellipse') { context.strokeStyle = prim.color; context.lineWidth = prim.width; context.beginPath(); context.ellipse(prim.cx, prim.cy, Math.max(0.5, prim.rx), Math.max(0.5, prim.ry), 0, 0, Math.PI * 2); context.stroke() }
    else if (prim.kind === 'rect') { if (prim.fill !== 'none') { context.fillStyle = prim.fill; context.fillRect(prim.x, prim.y, prim.w, prim.h) } context.strokeStyle = prim.color; context.lineWidth = prim.width; context.strokeRect(prim.x, prim.y, prim.w, prim.h) }
    else if (prim.kind === 'text') {
      context.fillStyle = 'rgba(255,255,255,.94)'; context.fillRect(prim.x, prim.y, prim.w, prim.h)
      context.fillStyle = '#b42318'; context.font = `600 ${prim.size}px "Segoe UI", Arial, sans-serif`; context.textBaseline = 'alphabetic'
      prim.lines.forEach((line, row) => context.fillText(line, prim.x + 6, prim.y + 6 + prim.size + row * prim.size * 1.3))
    } else {
      context.fillStyle = RED; context.strokeStyle = '#fff'; context.lineWidth = prim.r * 0.16
      context.beginPath(); context.arc(prim.x, prim.y, prim.r, 0, Math.PI * 2); context.fill(); context.stroke()
      context.fillStyle = '#fff'; context.font = `700 ${prim.r * 1.15}px "Segoe UI", Arial, sans-serif`; context.textAlign = 'center'; context.textBaseline = 'middle'
      context.fillText(prim.label, prim.x, prim.y + prim.r * 0.05)
    }
    context.restore()
  }
}

/** The brush width in image pixels for a size on the slider. */
export const brushWidth = (size: number, width: number, height: number) => scale(width, height).stroke * factorOf(size)

/** One stroke segment, Paint-style: a smooth curve through the midpoints, round ends. Erasing cuts pixels out. */
export function paintStroke(context: CanvasRenderingContext2D, stroke: Stroke, width: number, height: number, from = 0) {
  const points = stroke.points
  if (!points.length) return
  context.save()
  context.globalCompositeOperation = stroke.mode === 'erase' ? 'destination-out' : 'source-over'
  context.strokeStyle = stroke.mode === 'erase' ? '#000' : stroke.color; context.fillStyle = context.strokeStyle
  context.lineWidth = brushWidth(stroke.size, width, height); context.lineCap = 'round'; context.lineJoin = 'round'
  if (points.length === 1) { context.beginPath(); context.arc(points[0][0], points[0][1], context.lineWidth / 2, 0, Math.PI * 2); context.fill(); context.restore(); return }
  const mid = (i: number): [number, number] => [(points[i][0] + points[i + 1][0]) / 2, (points[i][1] + points[i + 1][1]) / 2]
  // Each piece runs from one midpoint to the next, bending through the captured point between them.
  const start = Math.max(1, from)
  context.beginPath()
  const first = start === 1 ? points[0] : mid(start - 1)
  context.moveTo(first[0], first[1])
  for (let i = start; i < points.length - 1; i++) { const [mx, my] = mid(i); context.quadraticCurveTo(points[i][0], points[i][1], mx, my) }
  const last = points[points.length - 1]; context.lineTo(last[0], last[1])
  context.stroke(); context.restore()
}

/** The whole paint layer, stroke by stroke, onto a transparent canvas of the image's size. */
export function paintLayer(context: CanvasRenderingContext2D, strokes: Stroke[], width: number, height: number) {
  context.clearRect(0, 0, width, height)
  for (const stroke of strokes) paintStroke(context, stroke, width, height)
}

/** Points closer than a fraction of the brush are dropped and coordinates rounded, so drafts stay small. */
export function tidyStroke(stroke: Stroke, width: number, height: number): Stroke {
  const step = Math.max(0.75, brushWidth(stroke.size, width, height) * 0.15), kept: [number, number][] = []
  stroke.points.forEach(([x, y], index) => {
    const point: [number, number] = [n(Math.min(width, Math.max(0, x))), n(Math.min(height, Math.max(0, y)))], last = kept[kept.length - 1]
    if (!last || index === stroke.points.length - 1 || Math.hypot(point[0] - last[0], point[1] - last[1]) >= step) kept.push(point)
  })
  const every = Math.ceil(kept.length / MAX_POINTS)
  return { ...stroke, points: every > 1 ? kept.filter((_, index) => index % every === 0 || index === kept.length - 1) : kept }
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('image'))
    image.src = url
  })
}

/** A new PNG at the source's full resolution; the source file itself is never written. */
export async function renderMarked(url: string, marks: Mark[], width: number, height: number, strokes: Stroke[] = []) {
  const image = await loadImage(url)
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  const context = canvas.getContext('2d')!
  context.drawImage(image, 0, 0, width, height)
  if (strokes.length) {
    // The eraser only cuts the paint layer, so the layer is drawn apart and laid on the image.
    const layer = document.createElement('canvas'); layer.width = width; layer.height = height
    paintLayer(layer.getContext('2d')!, strokes, width, height)
    context.drawImage(layer, 0, 0)
  }
  drawMarks(context, marks, width, height)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('export')), 'image/png'))
}

/** The exact text the chat receives with the marked image. */
export const DRAWN = 'Üzerine çizim yapıldı.'
export const drawn = (strokes: Stroke[]) => strokes.some(stroke => stroke.mode === 'paint')
export const MARK_KINDS: Record<Tool, string> = { arrow: 'Ok', circle: 'Daire', rect: 'Alan', pin: 'Not', text: 'Yazı' }

export function annotationNoteLines(marks: Mark[], strokes: Stroke[], note: string) {
  const lines = marks.map((mark, index) => mark.note.trim() ? `${index + 1}. ${MARK_KINDS[mark.tool]} — ${mark.note.trim()}` : '').filter(Boolean)
  if (drawn(strokes)) lines.push(DRAWN)
  if (note.trim()) lines.push(note.trim().replace(/\n\s*\n+/g, '\n'))
  return lines.join('\n')
}

export function feedbackMessage({ label, marked, source, task, marks, note, kinds, strokes = [] }: { label: string; marked: string; source: string; task?: string; marks: Mark[]; note: string; kinds: Record<Tool, string>; strokes?: Stroke[] }) {
  const lines = [`Ekran görüntüsü üzerinde geri bildirim: ${label}`, `İşaretli görüntü: ${marked}`, `Kaynak görüntü (değiştirilmedi): ${source}`]
  if (task) lines.push(`Görev: ${task}`)
  if (marks.length) lines.push('', 'İşaretler:', ...marks.map((mark, index) => `${index + 1}. ${kinds[mark.tool]}${mark.note.trim() ? ` — ${mark.note.trim()}` : ''}`))
  if (drawn(strokes)) lines.push('', DRAWN)
  if (note.trim()) lines.push('', `Not: ${note.trim()}`)
  return lines.join('\n')
}
