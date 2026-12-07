import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Icon } from './Icons'
import ProjectMark from './ProjectMark'
import { jobIcon, placesKeeping, saveUltra, TEAM_PLACES, ultraState } from './ultra'
import { UltraNode } from './UltraNode'
import { UltraJobIcon } from './UltraJobIcon'
import { depthIn, openerIn, subChatsBelow } from './ultraSubChats'
import type { UltraControls, UltraGroup } from './UltraTakip'
import { ChatFolderMark, type ChatFolder } from './chatFolders'
import type { ChatSession, UltraSettings } from './types'
import { t } from '../i18n'

// Ultra Takip's free canvas: the user puts each coordinator where they like and its place is kept. The screen
// is moved and zoomed like a map. Work left off screen must not be missed: finished or waiting work shows as an
// arrow on the edge, a small map shows everything, and the status buttons bring it into view.

/** Beyin on the canvas (UltraBeyin.tsx): Beyin's node and its sub-agents, placed and moved like the coordinators.
 *  Their places, and those of chats Beyin opened that are not followed, are kept under "b:" keys. */
export interface UltraTeamItem { id: string; state: string; agent: string; node: (place: Place, dragging: boolean, dim: boolean) => ReactNode }

const NODE_W = 196, NODE_H = 212, ROOM = 84, SNAP = 12, MIN_S = .4, MAX_S = 1.6
const CAMERA = 'atolye.ultra.camera'
type Cam = { x: number; y: number; s: number }
export type Place = { x: number; y: number }
type Box = { x: number; y: number; w: number; h: number }
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
// A node's room includes most of the bubble over it, so a bubble does not cover the node above.
const roomOf = (place: Place, height = NODE_H): Box => ({ x: place.x, y: place.y - ROOM + 18, w: NODE_W, h: height + ROOM - 18 })

/** A new icon goes to the first free place beside its project's icons, or to a part of the canvas of its own. */
function freeSpot(peers: Place[], groupIndex: number, taken: Place[], blocks: Box[] = []) {
  const cx = peers.length ? peers.reduce((sum, place) => sum + place.x, 0) / peers.length : (groupIndex % 3) * 660 + 40
  const cy = peers.length ? peers.reduce((sum, place) => sum + place.y, 0) / peers.length : Math.floor(groupIndex / 3) * 420 + 110
  for (let ring = 0; ring < 80; ring++) {
    const steps = Math.max(1, ring * 8)
    for (let step = 0; step < steps; step++) {
      const angle = step / steps * Math.PI * 2
      const place = { x: Math.round((cx + Math.cos(angle) * ring * 44) / SNAP) * SNAP, y: Math.round((cy + Math.sin(angle) * ring * 44) / SNAP) * SNAP }
      if (!taken.some(other => overlaps(roomOf(place), roomOf(other))) && !blocks.some(block => overlaps(roomOf(place), block))) return place
    }
  }
  return { x: Math.round(cx), y: Math.round(cy) }
}

function Edges({ chats, icons, positions, cam, width, height, go }: { chats: ChatSession[]; icons: UltraSettings['icons']; positions: Record<string, Place>; cam: Cam; width: number; height: number; go: (chat: ChatSession) => void }) {
  const PAD = 42
  const items = chats.filter(chat => ['final', 'waiting'].includes(ultraState(chat)) && positions[chat.id]).flatMap(chat => {
    const place = positions[chat.id], sx = cam.x + (place.x + NODE_W / 2) * cam.s, sy = cam.y + (place.y + 46) * cam.s
    if (sx >= 0 && sx <= width && sy >= 0 && sy <= height) return []
    const dx = sx - width / 2, dy = sy - height / 2, k = Math.min((width / 2 - PAD) / Math.abs(dx || 1), (height / 2 - PAD) / Math.abs(dy || 1))
    return [{ chat, x: width / 2 + dx * k, y: height / 2 + dy * k, angle: Math.atan2(dy, dx) }]
  }).sort((a, b) => a.y - b.y || a.x - b.x)
  // Arrows on the same edge slide along it instead of covering each other.
  items.forEach((item, index) => {
    for (const other of items.slice(0, index)) {
      if (Math.hypot(item.x - other.x, item.y - other.y) >= 48) continue
      if (item.x <= PAD + 1 || item.x >= width - PAD - 1) item.y = clamp(other.y + 48, PAD, height - PAD)
      else item.x = clamp(other.x + 48, PAD, width - PAD)
    }
  })
  return <div className="ut-edges">{items.map(({ chat, x, y, angle }) => { const state = ultraState(chat)
    return <button key={chat.id} type="button" className={`ut-edge ${state}`} style={{ left: x, top: y, '--ang': `${angle}rad` } as CSSProperties} onClick={() => go(chat)} title={chat.name} aria-label={t('{name} is off screen, go there', { name: chat.name })}>
      <span className="ut-edge-arrow" /><UltraJobIcon name={jobIcon(chat, icons[chat.id])} size={18} />{state === 'final' ? <span className="ut-dot" /> : <span className="ut-edge-q">?</span>}
    </button> })}</div>
}

const NO_TEAM: UltraTeamItem[] = []

const savedCamera = (): Cam | null => {
  try {
    const value = JSON.parse(localStorage.getItem(CAMERA) || 'null') as Cam | null
    return value && Number.isFinite(value.x) && Number.isFinite(value.y) && Number.isFinite(value.s) ? { ...value, s: clamp(value.s, MIN_S, MAX_S) } : null
  } catch { return null }
}

/** A chat group's frame on the canvas, only with "Grupla" on (2026-11-12, the user: "normalde serbest ve tek gezebilmeli;
 *  Grupla seçeneği olur, tıklarsak kartlar içine gruplanmış halde girerler"): around its chats' nodes, its badge and
 *  name on top; dragging its head moves them all. Off, every node is free and only its group badge tells the group. */
const FRAME_PAD = 14, FRAME_HEAD = 34
/** The room a group's frame takes, from its chats' places: other chats are not put in it. */
const frameRoom = (list: Place[]): Box | null => {
  if (!list.length) return null
  const x = Math.min(...list.map(place => place.x)) - FRAME_PAD - 12, y = Math.min(...list.map(place => place.y)) - FRAME_PAD - FRAME_HEAD - 12
  return { x, y, w: Math.max(...list.map(place => place.x + NODE_W)) + FRAME_PAD + 12 - x, h: Math.max(...list.map(place => place.y + NODE_H)) + FRAME_PAD + 12 - y }
}

export default function UltraFree({ groups: allGroups, tick, dimOf, hide, ultra, setControls, onZoom, onMoved, onOpen, team = NO_TEAM, byBeyin, onTeamOpen, folderOf, legend, summary }: {
  groups: UltraGroup[]; tick: number; dimOf: (chat: ChatSession) => boolean; ultra: UltraSettings
  /** Chats the label strip hides ("Show only matches"): they keep their places and come back where they were. */
  hide?: (chat: ChatSession) => boolean
  setControls: (controls: UltraControls | null) => void
  onZoom: (percent: number) => void; onMoved: () => void; onOpen: (id: string) => void
  team?: UltraTeamItem[]; byBeyin?: (chat: ChatSession) => boolean; onTeamOpen?: (id: string) => void
  /** The chat's group in the chat list, for the badge beside its icon. */
  folderOf?: (chat: ChatSession, place: string) => ChatFolder | undefined
  /** The key to Beyin's lines, at the bottom right. */
  legend?: ReactNode
  summary?: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null), world = useRef<HTMLDivElement>(null), grid = useRef<HTMLDivElement>(null), map = useRef<HTMLDivElement>(null)
  const cam = useRef<Cam>({ x: 0, y: 0, s: 1 })
  const flight = useRef(0), frame = useRef(0), saveTimer = useRef(0)
  const press = useRef<{ id: string | null; chat: ChatSession | null; sx: number; sy: number; moved: boolean; cam: Cam; place: Place | null; group?: string[]; kids?: string[] } | null>(null)
  const [shown, setShown] = useState<Cam>({ x: 0, y: 0, s: 1 })
  const [size, setSize] = useState({ width: 1200, height: 700 })
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null)
  const [shift, setShift] = useState<{ ids: string[]; dx: number; dy: number } | null>(null)
  const [panning, setPanning] = useState(false)
  const [projectFilter, setProjectFilter] = useState<string | null>(null)
  // Archived chats never show on the canvas (2026-11-12).
  const groups = useMemo(() => allGroups.map(group => ({ ...group, chats: group.chats.filter(chat => !chat.archived) })).filter(group => group.chats.length), [allGroups])
  const chats = useMemo(() => groups.flatMap(group => group.chats), [groups])
  // Each chat's group in the chat list, and each group's chats on the canvas.
  const homes = useMemo(() => {
    const folders = new Map<string, { folder: ChatFolder; chats: ChatSession[] }>(), of = new Map<string, string>()
    for (const group of groups) for (const chat of group.chats) {
      const folder = folderOf?.(chat, group.key)
      if (!folder) continue
      const entry = folders.get(folder.id) || { folder, chats: [] }
      entry.chats.push(chat); folders.set(folder.id, entry); of.set(chat.id, folder.id)
    }
    return { folders, of }
  }, [groups, folderOf])
  const { places, icons } = ultra, grouped = !!ultra.framed
  // Where a node's place is kept: a followed chat's under its id, Beyin's team's under "b:" (desktop/service/ultra.mjs).
  const followed = ultra.chats
  const keyOf = useCallback((id: string) => id.startsWith('b:') || followed.includes(id) ? id : `b:${id}`, [followed])
  const ids = useMemo(() => [...team.map(item => item.id), ...chats.map(chat => chat.id)], [chats, team])

  // A chat followed for the first time gets a place beside its project's; once placed it stays where the user puts it.
  // Beyin stands near the chats it opened (above them), so its lines stay short; its sub-agents gather beside it.
  const positions = useMemo(() => {
    const out: Record<string, Place> = {}
    for (const id of ids) if (places[keyOf(id)]) out[id] = places[keyOf(id)]
    // A new chat goes beside its group's chats (when they are placed), else beside its project's; only the first time.
    // It stays out of other groups' frames; a group's chats are placed one after another, so they come together.
    const framesBut = (home?: string) => [...homes.folders.entries()].flatMap(([id, entry]) => id === home ? [] : frameRoom(entry.chats.flatMap(item => out[item.id] || [])) || [])
    // Openers are placed before their sub-chats (ultraSubChats.ts), each generation after the one above it, so a
    // sub-chat finds its opener's place even when the opener works in another project.
    const byId = new Map(chats.map(chat => [chat.id, chat])), shownIds = new Set(byId.keys())
    const depth = new Map(chats.map(chat => [chat.id, depthIn(chat, byId)])), deepest = Math.max(0, ...depth.values())
    for (let level = 0; level <= deepest; level++) groups.forEach((group, index) => {
      const ordered = [...group.chats].filter(chat => depth.get(chat.id) === level).sort((a, b) => (homes.of.has(a.id) ? 0 : 1) - (homes.of.has(b.id) ? 0 : 1) || String(homes.of.get(a.id) || '').localeCompare(String(homes.of.get(b.id) || '')))
      for (const chat of ordered) {
        if (out[chat.id]) continue
        const home = homes.of.get(chat.id), mates = home ? (homes.folders.get(home)?.chats || []).filter(item => out[item.id]) : []
        const peers = mates.length ? mates : group.chats.filter(item => out[item.id] && !homes.of.has(item.id))
        // A sub-chat another chat opened (not Beyin, whose chats keep their project's place) goes beside its opener;
        // with its opener gone it stands free among its project's chats, never by Beyin.
        const up = openerIn(chat, shownIds), opener = up ? out[up] : undefined
        out[chat.id] = freeSpot(opener ? [{ x: opener.x + NODE_W / 2, y: opener.y + 40 }] : peers.map(item => out[item.id]), index, Object.values(out), opener ? [] : framesBut(home))
      }
    })
    for (const item of team) {
      if (out[item.id]) continue
      const placed = team.filter(other => out[other.id]).map(other => out[other.id]), others = chats.flatMap(chat => out[chat.id] || [])
      if (!placed.length && others.length) {
        const near = chats.filter(chat => byBeyin?.(chat) && out[chat.id]).map(chat => out[chat.id]), around = near.length ? near : others
        const cx = around.reduce((sum, place) => sum + place.x, 0) / around.length, top = Math.min(...around.map(place => place.y))
        out[item.id] = freeSpot([{ x: cx, y: top - 280 }], groups.length, Object.values(out))
      } else out[item.id] = freeSpot(placed.length ? [{ x: placed[0].x + 300, y: placed[0].y }] : [], groups.length, Object.values(out))
    }
    return out
  }, [ids, chats, groups, team, places, keyOf, byBeyin, homes])
  // The places kept on the map's own nodes come last, so the service's limit on the team's places drops only those of
  // nodes gone from the map (ultra.ts placesKeeping). Past the limit the extra team nodes are placed here each time,
  // not stored, so no save goes round in a loop.
  const shownKeys = useMemo(() => new Set(ids.map(keyOf)), [ids, keyOf])
  const savePlaces = useCallback((extra: Record<string, Place>) => saveUltra({ places: placesKeeping(places, shownKeys, extra) }), [places, shownKeys])
  const tooMany = [...shownKeys].filter(key => key.startsWith('b:')).length > TEAM_PLACES
  const unplaced = ids.filter(id => !places[keyOf(id)] && !(tooMany && keyOf(id).startsWith('b:'))).join(',')
  useEffect(() => {
    if (unplaced) savePlaces(Object.fromEntries(unplaced.split(',').map(id => [keyOf(id), positions[id]])))
  }, [unplaced, savePlaces, positions, keyOf])
  const placeOf = useCallback((chat: ChatSession) => {
    if (drag?.id === chat.id) return drag
    const place = positions[chat.id]
    return place && shift?.ids.includes(chat.id) ? { x: place.x + shift.dx, y: place.y + shift.dy } : place
  }, [drag, positions, shift])
  const teamPlace = (id: string) => drag?.id === id ? drag : positions[id]

  const applyCam = useCallback(() => {
    const value = cam.current, element = world.current, area = root.current
    if (!element || !area) return
    element.style.transform = `translate(${value.x}px,${value.y}px) scale(${value.s})`
    // Bubbles and marks grow back as the screen zooms out, so they can still be read.
    element.style.setProperty('--ut-inv', String(clamp(1 / value.s, 1, 2)))
    element.style.setProperty('--ut-mk', String(clamp(.72 / value.s, 1, 1.8)))
    area.toggleAttribute('data-far', value.s < .62)
    const dots = 24 * value.s * (value.s < .6 ? 2 : 1)
    if (grid.current) { grid.current.style.backgroundSize = `${dots}px ${dots}px`; grid.current.style.backgroundPosition = `${value.x}px ${value.y}px` }
    onZoom(Math.round(value.s * 100))
    onMoved()
    if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; setShown({ ...cam.current }) })
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => { try { localStorage.setItem(CAMERA, JSON.stringify(cam.current)) } catch { /* yalnızca bu oturum */ } }, 400)
  }, [onMoved, onZoom])
  const fly = useCallback((to: Cam, ms = 420) => {
    cancelAnimationFrame(flight.current)
    if (!ms || matchMedia('(prefers-reduced-motion: reduce)').matches) { cam.current = { ...to }; applyCam(); return }
    const from = { ...cam.current }, start = performance.now()
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / ms), eased = 1 - Math.pow(1 - k, 3)
      cam.current = { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased, s: from.s + (to.s - from.s) * eased }
      applyCam()
      if (k < 1) flight.current = requestAnimationFrame(step)
    }
    flight.current = requestAnimationFrame(step)
  }, [applyCam])
  const zoomed = useCallback((scale: number, sx: number, sy: number): Cam => {
    const next = clamp(scale, MIN_S, MAX_S), k = next / cam.current.s
    return { x: sx - (sx - cam.current.x) * k, y: sy - (sy - cam.current.y) * k, s: next }
  }, [])
  const fit = useCallback((list: { id: string }[], maxScale = 1, ms?: number) => {
    const area = root.current
    if (!area || !list.length) return
    const boxes = list.map(({ id }) => { const place = positions[id] || { x: 0, y: 0 }, height = area.querySelector<HTMLElement>(`[data-chat-id="${id}"], [data-team-id="${id}"]`)?.offsetHeight || NODE_H; return { l: place.x, r: place.x + NODE_W, t: place.y - ROOM, b: place.y + height } })
    const x = Math.min(...boxes.map(box => box.l)), y = Math.min(...boxes.map(box => box.t)), w = Math.max(...boxes.map(box => box.r)) - x, h = Math.max(...boxes.map(box => box.b)) - y
    const W = area.clientWidth, H = area.clientHeight
    // Room is left for the project buttons and the small map at the bottom.
    const s = clamp(Math.min((W - 90) / w, (H - 110) / h), MIN_S, maxScale)
    fly({ x: (W - w * s) / 2 - x * s, y: (H - 44 - h * s) / 2 - y * s, s }, ms)
  }, [fly, positions])
  const goTo = useCallback((chat: ChatSession) => {
    const area = root.current, place = positions[chat.id]
    if (!area || !place) return
    const s = Math.max(cam.current.s, .9)
    fly({ x: area.clientWidth / 2 - (place.x + NODE_W / 2) * s, y: area.clientHeight / 2 - (place.y + 60) * s, s })
  }, [fly, positions])

  // First look: where the user left it, else everything in view.
  const framed = useRef(false)
  useLayoutEffect(() => {
    const area = root.current
    if (!area) return
    if (framed.current) return
    framed.current = true
    const saved = savedCamera()
    if (saved) { cam.current = saved; applyCam() }
    else fit([...team, ...chats], 1, 0)
  }, [applyCam, chats, team, fit])
  useEffect(() => {
    const area = root.current
    if (!area) return
    const watch = new ResizeObserver(() => setSize({ width: area.clientWidth, height: area.clientHeight }))
    watch.observe(area)
    const wheel = (event: WheelEvent) => {
      if ((event.target as Element).closest('.ut-summary')) return
      event.preventDefault()
      cancelAnimationFrame(flight.current)
      const rect = area.getBoundingClientRect()
      cam.current = zoomed(cam.current.s * Math.exp(-event.deltaY * .0015), event.clientX - rect.left, event.clientY - rect.top)
      applyCam()
    }
    area.addEventListener('wheel', wheel, { passive: false })
    return () => { watch.disconnect(); area.removeEventListener('wheel', wheel); cancelAnimationFrame(flight.current); cancelAnimationFrame(frame.current); window.clearTimeout(saveTimer.current) }
  }, [applyCam, zoomed])
  useEffect(() => {
    setControls({
      zoom: direction => { const area = root.current; if (area) fly(zoomed(cam.current.s * (direction > 0 ? 1.2 : 1 / 1.2), area.clientWidth / 2, area.clientHeight / 2), 220) },
      fit: () => fit([...team, ...chats]),
      show: shown => fit(chats.filter(chat => shown.includes(chat.id))),
    })
    return () => setControls(null)
  }, [chats, team, setControls, fit, fly, zoomed])
  // A chat just added may land off screen: go and show it.
  const known = useRef<Set<string> | null>(null)
  const chatIds = chats.map(chat => chat.id).join(',')
  useEffect(() => {
    const now = new Set(chatIds ? chatIds.split(',') : []), added = known.current ? [...now].filter(id => !known.current?.has(id)) : []
    known.current = now
    const chat = chats.find(item => item.id === added[0]), area = root.current, place = chat && positions[chat.id]
    if (!chat || !area || !place) return
    const sx = cam.current.x + (place.x + NODE_W / 2) * cam.current.s, sy = cam.current.y + (place.y + 46) * cam.current.s
    if (sx < 120 || sx > area.clientWidth - 120 || sy < 120 || sy > area.clientHeight - 160) goTo(chat)
  }, [chats, goTo, chatIds, positions])

  // ── Moving the screen and the icons ──
  function pointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 && event.button !== 1) return
    if ((event.target as HTMLElement).closest('.ut-bubble, .ut-edge, .ut-minimap, .ut-pills, .ut-summary, .ut-zoom, .ut-canvas-legend, .ut-tags, [data-helper]')) return
    cancelAnimationFrame(flight.current)
    const head = event.button === 0 && grouped ? (event.target as HTMLElement).closest<HTMLElement>('.ut-gframe-head') : null
    const members = head ? homes.folders.get(head.dataset.folder || '')?.chats.map(chat => chat.id).filter(id => positions[id]) : undefined
    if (members?.length) {
      press.current = { id: null, chat: null, sx: event.clientX, sy: event.clientY, moved: false, cam: { ...cam.current }, place: null, group: members }
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    const node = event.button === 0 ? (event.target as HTMLElement).closest<HTMLElement>('.ut-node') : null
    const chat = node ? chats.find(item => item.id === node.dataset.chatId) || null : null
    const id = chat?.id || (node?.dataset.teamId && positions[node.dataset.teamId] ? node.dataset.teamId : null)
    // A chat's sub-chats move with it, down the chain (ultraSubChats.ts).
    const kids = chat ? subChatsBelow(chat.id, chats).filter(kid => positions[kid]) : []
    press.current = { id, chat, sx: event.clientX, sy: event.clientY, moved: false, cam: { ...cam.current }, place: id ? positions[id] : null, ...(kids.length ? { kids } : {}) }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function pointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const held = press.current
    if (!held) return
    const dx = event.clientX - held.sx, dy = event.clientY - held.sy
    if (!held.moved && Math.hypot(dx, dy) < 4) return
    if (!held.moved) { held.moved = true; if (!held.id && !held.group) setPanning(true) }
    if (held.group) { setShift({ ids: held.group, dx: dx / cam.current.s, dy: dy / cam.current.s }); onMoved() }
    else if (held.id && held.place) { setDrag({ id: held.id, x: held.place.x + dx / cam.current.s, y: held.place.y + dy / cam.current.s }); if (held.kids) setShift({ ids: held.kids, dx: dx / cam.current.s, dy: dy / cam.current.s }); onMoved() }
    else { cam.current = { ...held.cam, x: held.cam.x + dx, y: held.cam.y + dy }; applyCam() }
  }
  function pointerUp() {
    const held = press.current
    press.current = null
    setPanning(false)
    if (!held) return
    if (held.group) {
      // A moved group keeps its chats where they are now, each on the grid.
      if (held.moved && shift) {
        // On top of another group or chat it slides to the nearest free side, as a dropped node does.
        const group = held.group, move = { x: shift.dx, y: shift.dy }, members = new Set(group)
        const others = [...homes.folders.values()].filter(entry => !entry.chats.some(chat => members.has(chat.id))).flatMap(entry => frameRoom(entry.chats.flatMap(chat => positions[chat.id] || [])) || [])
        const loose = [...team.map(item => item.id), ...chats.filter(chat => !homes.of.has(chat.id)).map(chat => chat.id)].flatMap(id => positions[id] ? [roomOf(positions[id])] : [])
        const hitAt = (dx: number, dy: number) => { const a = frameRoom(group.map(id => ({ x: positions[id].x + dx, y: positions[id].y + dy }))); return a && [...others, ...loose].find(box => overlaps(a, box)) }
        for (let round = 0; round < 24; round++) {
          const a = frameRoom(held.group.map(id => ({ x: positions[id].x + move.x, y: positions[id].y + move.y }))), b = hitAt(move.x, move.y)
          if (!a || !b) break
          const moveX = a.x + a.w / 2 < b.x + b.w / 2 ? b.x - a.w - a.x - 12 : b.x + b.w - a.x + 12
          const moveY = a.y + a.h / 2 < b.y + b.h / 2 ? b.y - a.h - a.y - 12 : b.y + b.h - a.y + 12
          if (Math.abs(moveX) < Math.abs(moveY)) move.x += moveX; else move.y += moveY
        }
        // Caught between two: the nearest free place around where it was dropped.
        if (hitAt(move.x, move.y)) search: for (let ring = 1; ring < 80; ring++) for (let step = 0; step < ring * 8; step++) {
          const angle = step / (ring * 8) * Math.PI * 2, dx = shift.dx + Math.cos(angle) * ring * 44, dy = shift.dy + Math.sin(angle) * ring * 44
          if (!hitAt(dx, dy)) { move.x = dx; move.y = dy; break search }
        }
        savePlaces(Object.fromEntries(held.group.map(id => [keyOf(id), { x: Math.round((positions[id].x + move.x) / SNAP) * SNAP, y: Math.round((positions[id].y + move.y) / SNAP) * SNAP }])))
        window.setTimeout(onMoved, 200)
      }
      setShift(null)
      return
    }
    if (held.chat && !held.moved) { onOpen(held.chat.id); return }
    if (held.id && !held.moved) { onTeamOpen?.(held.id); return }
    if (held.id && drag) {
      // A dropped icon sits on the grid; on top of another icon it slides to the nearest free side.
      const area = root.current, heightOf = (id: string) => Math.max(NODE_H, area?.querySelector<HTMLElement>(`[data-chat-id="${id}"], [data-team-id="${id}"]`)?.offsetHeight || 0)
      const place = { x: Math.round(drag.x / SNAP) * SNAP, y: Math.round(drag.y / SNAP) * SNAP }
      const kids = new Set(held.kids || []), others = ids.filter(id => id !== drag.id && !kids.has(id) && positions[id])
      const hitAt = (candidate: Place) => others.find(id => overlaps(roomOf(candidate, heightOf(drag.id)), roomOf(positions[id], heightOf(id))))
      for (let round = 0; round < 24; round++) {
        const a = roomOf(place, heightOf(drag.id)), hit = hitAt(place)
        if (!hit) break
        const b = roomOf(positions[hit], heightOf(hit))
        const moveX = a.x + a.w / 2 < b.x + b.w / 2 ? b.x - a.w - a.x - 12 : b.x + b.w - a.x + 12
        const moveY = a.y + a.h / 2 < b.y + b.h / 2 ? b.y - a.h - a.y - 12 : b.y + b.h - a.y + 12
        if (Math.abs(moveX) < Math.abs(moveY)) place.x += moveX; else place.y += moveY
      }
      // Large hubs can bounce between two occupied neighbours. As with a group,
      // find the nearest free snapped position instead of leaving them overlapped.
      if (hitAt(place)) search: for (let ring = 1; ring < 80; ring++) for (let step = 0; step < ring * 8; step++) {
        const angle = step / (ring * 8) * Math.PI * 2
        const candidate = { x: Math.round((drag.x + Math.cos(angle) * ring * 44) / SNAP) * SNAP, y: Math.round((drag.y + Math.sin(angle) * ring * 44) / SNAP) * SNAP }
        if (!hitAt(candidate)) { place.x = candidate.x; place.y = candidate.y; break search }
      }
      const to = { x: Math.round(place.x / SNAP) * SNAP, y: Math.round(place.y / SNAP) * SNAP }, from = positions[drag.id] || to
      // Its sub-chats keep their places beside it: they move by as much as it did.
      const moved = [...kids].flatMap(kid => positions[kid] ? [[keyOf(kid), { x: positions[kid].x + to.x - from.x, y: positions[kid].y + to.y - from.y }] as const] : [])
      savePlaces({ ...Object.fromEntries(moved), [keyOf(drag.id)]: to })
      setDrag(null); setShift(null)
      window.setTimeout(onMoved, 200)
    }
  }

  // ── The small map ──
  const [frozen, setFrozen] = useState<Box | null>(null)
  const view: Box = { x: -shown.x / shown.s, y: -shown.y / shown.s, w: size.width / shown.s, h: size.height / shown.s }
  const bounds = useMemo<Box>(() => {
    const list = Object.values(positions)
    const x = Math.min(view.x, ...list.map(place => place.x)), y = Math.min(view.y, ...list.map(place => place.y - ROOM))
    const right = Math.max(view.x + view.w, ...list.map(place => place.x + NODE_W)), bottom = Math.max(view.y + view.h, ...list.map(place => place.y + NODE_H))
    return { x, y, w: right - x, h: bottom - y }
  }, [positions, view.x, view.y, view.w, view.h])
  const used = frozen || bounds, MAP_W = 190, MAP_H = 124, MAP_PAD = 9
  const k = Math.min((MAP_W - MAP_PAD * 2) / used.w, (MAP_H - MAP_PAD * 2) / used.h)
  const ox = MAP_PAD + (MAP_W - MAP_PAD * 2 - used.w * k) / 2 - used.x * k, oy = MAP_PAD + (MAP_H - MAP_PAD * 2 - used.h * k) / 2 - used.y * k
  const centerFromMap = (event: React.PointerEvent) => {
    const rect = map.current?.getBoundingClientRect(), area = root.current
    if (!rect || !area) return
    cam.current = { ...cam.current, x: area.clientWidth / 2 - (event.clientX - rect.left - ox) / k * cam.current.s, y: area.clientHeight / 2 - (event.clientY - rect.top - oy) / k * cam.current.s }
    applyCam()
  }
  const seen = (chat: ChatSession) => !hide?.(chat)
  const dimmed = (chat: ChatSession) => dimOf(chat) || (!!projectFilter && !groups.find(group => group.key === projectFilter)?.chats.some(item => item.id === chat.id))

  return <div ref={root} className={`ut-free${panning ? ' panning' : ''}`} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}>
    <div ref={grid} className="ut-grid" />
    <div ref={world} className="ut-world">
      {grouped && [...homes.folders.values()].map(({ folder, chats: members }) => {
        const shownPlaces = members.filter(seen).flatMap(chat => placeOf(chat) || [])
        if (!shownPlaces.length) return null
        const left = Math.min(...shownPlaces.map(place => place.x)) - FRAME_PAD, top = Math.min(...shownPlaces.map(place => place.y)) - FRAME_PAD - FRAME_HEAD
        const right = Math.max(...shownPlaces.map(place => place.x + NODE_W)) + FRAME_PAD, bottom = Math.max(...shownPlaces.map(place => place.y + NODE_H)) + FRAME_PAD
        const moving = !!shift && members.some(chat => shift.ids.includes(chat.id))
        return <section key={folder.id} className={`ut-gframe${members.filter(seen).every(dimmed) ? ' dim' : ''}${moving ? ' moving' : ''}`} data-folder={folder.id} style={{ left, top, width: right - left, height: bottom - top }} aria-label={t('Group: {name}', { name: folder.title })}>
          <div className="ut-gframe-head" data-folder={folder.id} title={t('Drag to move the group')}><ChatFolderMark named folder={folder} size={20} /><b>{folder.title}</b><small>{members.length}</small></div>
        </section>
      })}
      {team.map(item => { const place = teamPlace(item.id)
        return place && <Fragment key={item.id}>{item.node(place, drag?.id === item.id, !!projectFilter)}</Fragment> })}
      {groups.map(group => group.chats.filter(seen).map(chat => { const place = placeOf(chat)
        return place && <UltraNode key={chat.id} chat={chat} icon={jobIcon(chat, icons[chat.id])} placeTitle={group.title} folder={folderOf?.(chat, group.key)} dim={dimmed(chat)} byBeyin={byBeyin?.(chat)} left={place.x} top={place.y} dragging={drag?.id === chat.id} tick={tick} /> }))}
    </div>
    <Edges chats={hide ? chats.filter(seen) : chats} icons={icons} positions={positions} cam={shown} width={size.width} height={size.height} go={goTo} />
    <div className="ut-summary-dock"><div className="ut-pills">{groups.map(group => <button key={group.key} type="button" className={`ut-pill${projectFilter === group.key ? ' on' : ''}`} aria-pressed={projectFilter === group.key} onClick={() => { const next = projectFilter === group.key ? null : group.key; setProjectFilter(next); if (next) fit(group.chats) }}>
      {group.project ? <ProjectMark entity={group.project} small /> : <Icon name="chats" size={13} />}<span>{group.title}</span><small>{group.chats.length}</small>
    </button>)}</div>{summary}</div>
    <p className="ut-canvas-caption">{t('Drag the nodes · move the canvas from an empty place')}</p>
    <div className="ut-zoom" aria-label={t('Zoom')}>
      <button type="button" onClick={() => { const area = root.current; if (area) fly(zoomed(cam.current.s / 1.2, area.clientWidth / 2, area.clientHeight / 2), 220) }} title={t('Zoom out')} aria-label={t('Zoom out')}>−</button>
      <span>{Math.round(shown.s * 100)}%</span>
      <button type="button" onClick={() => { const area = root.current; if (area) fly(zoomed(cam.current.s * 1.2, area.clientWidth / 2, area.clientHeight / 2), 220) }} title={t('Zoom in')} aria-label={t('Zoom in')}>+</button>
      <button type="button" className="ut-group-toggle" aria-pressed={grouped} onClick={() => saveUltra({ framed: !grouped })} title={t("Show each group's chats in a frame")}><Icon name="folder" size={14} /><b>{t('Group')}</b></button>
      <button type="button" onClick={() => fit([...team, ...chats])} title={t('Fit everything on screen')} aria-label={t('Fit everything on screen')}><Icon name="focus" size={15} /></button>
    </div>
    {legend && <div className="ut-canvas-legend">{legend}</div>}
    <div ref={map} className="ut-minimap" aria-label={t('Small map')} onPointerDown={event => { event.stopPropagation(); setFrozen(used); event.currentTarget.setPointerCapture(event.pointerId); centerFromMap(event) }} onPointerMove={event => { if (frozen) centerFromMap(event) }} onPointerUp={() => setFrozen(null)} onPointerCancel={() => setFrozen(null)}>
      <span className="ut-mm-view" style={{ left: ox + view.x * k, top: oy + view.y * k, width: view.w * k, height: view.h * k }} />
      {team.map(item => { const place = teamPlace(item.id)
        return place && <span key={item.id} data-agent={item.agent} className={`ut-mm-dot ${item.state}${item.id === 'b:beyin' ? ' beyin' : ''}`} style={{ left: ox + (place.x + NODE_W / 2) * k, top: oy + (place.y + 46) * k }} /> })}
      {chats.filter(seen).map(chat => { const place = placeOf(chat), state = ultraState(chat)
        return place && <span key={chat.id} data-agent={chat.agent} className={`ut-mm-dot ${state}${dimmed(chat) ? ' dim' : ''}`} style={{ left: ox + (place.x + NODE_W / 2) * k, top: oy + (place.y + 46) * k }} /> })}
    </div>
  </div>
}
