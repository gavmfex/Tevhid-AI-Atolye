// The original short, soft S curve between the two circle edges.
export type WireCircle = { x: number; y: number; r: number }

export function ultraWirePath(from: WireCircle, to: WireCircle, gap = 2) {
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy)
  if (length < from.r + to.r + gap * 2 + 2) return null
  const ux = dx / length, uy = dy / length
  const sx = from.x + ux * (from.r + gap), sy = from.y + uy * (from.r + gap)
  const ex = to.x - ux * (to.r + gap), ey = to.y - uy * (to.r + gap)
  const bend = Math.min(36, length * .1), px = -uy * bend, py = ux * bend
  return `M${sx.toFixed(1)} ${sy.toFixed(1)}C${(sx + (ex - sx) * .4 + px).toFixed(1)} ${(sy + (ey - sy) * .4 + py).toFixed(1)} ${(sx + (ex - sx) * .6 - px).toFixed(1)} ${(sy + (ey - sy) * .6 - py).toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`
}
