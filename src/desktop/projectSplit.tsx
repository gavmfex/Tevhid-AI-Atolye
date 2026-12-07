import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { selectChat, selectionIsFallback, useDesktop } from './client'
import type { ChatSession } from './types'
import { placeOf, useChatProjects, type ChatPlace } from './chatProject'
import { dropPartAt, setProjectDrag, type DropPart } from './chatDrag'
import { listedChat } from './nets'
import { Icon } from './Icons'
import { t } from '../i18n'

// Two projects at once on the Chats screen: a project's heading dragged from the chat list onto the chat area
// splits the screen. The right side keeps to one project with its list and open chat; the left side lists and
// shows every other project, so no project is on both. The picked chat stays one across the app: a pick of the
// right project's chat opens on the right, any other on the left. The two sides can also stand one above the
// other; "left" is then the top side and "right" the bottom one.
export type SplitSide = 'left' | 'right'
interface SideState { path: string; id?: string }
type Saved = Record<SplitSide, SideState>
export type ProjectSplit = ReturnType<typeof useProjectSplit>

const savedKey = 'atolye.projectSplit'
const stackedKey = 'atolye.projectSplit.stacked'
const otherSide = (side: SplitSide): SplitSide => side === 'left' ? 'right' : 'left'
const readSaved = (): Saved | null => {
  try {
    const value = JSON.parse(localStorage.getItem(savedKey) || 'null') as Saved | null
    return value?.left?.path && value.right?.path ? value : null
  } catch { return null }
}
const newest = (a: ChatSession, b: ChatSession) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt))

export function useProjectSplit() {
  const state = useDesktop()
  const projects = useChatProjects()
  const [saved, setSaved] = useState<Saved | null>(readSaved)
  const [focused, setFocused] = useState<SplitSide>('left')
  const [stacked, setStackedState] = useState(() => { try { return localStorage.getItem(stackedKey) === '1' } catch { return false } })
  const setStacked = (value: boolean) => { setStackedState(value); try { localStorage.setItem(stackedKey, value ? '1' : '0') } catch { /* yalnızca bu oturum */ } }
  useEffect(() => { try { if (saved) localStorage.setItem(savedKey, JSON.stringify(saved)); else localStorage.removeItem(savedKey) } catch { /* yalnızca bu oturum */ } }, [saved])

  const placeAt = useCallback((cwd: string) => placeOf(cwd, projects, state.repo, state.scratch), [projects, state.repo, state.scratch])
  // What a side can show: every place with a listed chat, and every project.
  const places = useMemo(() => {
    const byKey = new Map<string, ChatPlace>()
    for (const item of state.sessions) if (listedChat(item)) { const place = placeAt(item.cwd); byKey.set(place.key, place) }
    for (const item of projects) if (item.project?.path) { const place = placeAt(item.project.path); byKey.set(place.key, place) }
    return [...byKey.values()].sort((a, b) => a.title.localeCompare(b.title, 'tr'))
  }, [state.sessions, projects, placeAt])

  const current = state.sessions.find(item => item.id === state.selectedId && item.open)
  const chatsOf = (key: string) => state.sessions.filter(item => item.open && item.agent !== 'shell' && placeAt(item.cwd).key === key).sort(newest)
  const sideFor = (place: ChatPlace): SideState => ({ path: place.path, id: current && placeAt(current.cwd).key === place.key ? current.id : chatsOf(place.key)[0]?.id })
  /** The project shown beside a dragged one: the chat in view's, else the one that worked last. */
  const partnerOf = (place: ChatPlace) => {
    const here = current && placeAt(current.cwd)
    if (here && here.key !== place.key) return here
    const elsewhere = state.sessions.filter(item => listedChat(item) && placeAt(item.cwd).key !== place.key).sort(newest)[0]
    return elsewhere ? placeAt(elsewhere.cwd) : places.find(item => item.key !== place.key) || null
  }

  // Which chat each side shows follows the picked chat; a chat the service falls back to after a close is no pick.
  const routed = useRef(state.selectedId)
  const route = (id: string) => {
    const chat = state.sessions.find(item => item.id === id)
    if (!saved || !chat) return
    routed.current = id
    const place = placeAt(chat.cwd)
    const side: SplitSide = placeAt(saved.right.path).key === place.key ? 'right' : 'left'
    setFocused(side)
    if (saved[side].id !== id || saved[side].path !== place.path) setSaved({ ...saved, [side]: { path: place.path, id } })
  }
  useLayoutEffect(() => {
    const id = state.selectedId
    if (!saved || !id || routed.current === id) return
    if (selectionIsFallback(id)) { routed.current = id; return }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    route(id)
  })

  return {
    active: !!saved,
    stacked,
    setStacked,
    focused,
    setFocused,
    places,
    placeAt,
    partnerOf,
    route,
    sideAt: (side: SplitSide) => saved ? { place: placeAt(saved[side].path), id: saved[side].id } : undefined,
    /** Splits the screen with this project on `side`. */
    open: (path: string, side: SplitSide) => {
      const place = placeAt(path), partner = partnerOf(place)
      if (!partner) return
      routed.current = state.selectedId
      setSaved({ [side]: sideFor(place), [otherSide(side)]: sideFor(partner) } as Saved)
      setFocused(side)
    },
    /** Puts a project on a side; the project already on the other side swaps places. */
    setPlace: (side: SplitSide, path: string) => {
      if (!saved) return
      const place = placeAt(path), other = otherSide(side)
      if (placeAt(saved[side].path).key === place.key) return
      setSaved(placeAt(saved[other].path).key === place.key ? { left: saved.right, right: saved.left } : { ...saved, [side]: sideFor(place) })
      setFocused(side)
    },
    /** Closes a side: the other project's chat goes on alone. */
    close: (side: SplitSide) => {
      if (!saved) return
      const kept = saved[otherSide(side)], key = placeAt(kept.path).key
      const chat = state.sessions.find(item => item.id === kept.id && item.open)?.id || chatsOf(key)[0]?.id
      setSaved(null)
      if (chat) selectChat(chat)
    },
  }
}

/** Over the chat area during a project's drag: four parts (left, right, top, bottom), or the whole side once the screen is split. */
export function ProjectDropZone({ split, side, path }: { split: ProjectSplit; side?: SplitSide; path: string }) {
  const [over, setOver] = useState<DropPart | null>(null)
  const place = split.placeAt(path)
  if (side ? split.sideAt(side)?.place.key === place.key : !split.partnerOf(place)) return null
  const partAt = (event: React.DragEvent) => dropPartAt(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY)
  return <div className={`chat-drop-zone project${side ? '' : ' quad'}`} data-side={side ? 'left' : over || undefined}
    onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOver(partAt(event)) }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null) }}
    onDrop={event => { event.preventDefault(); const part = partAt(event); setProjectDrag(null); if (side) { split.setPlace(side, path); return } split.setStacked(part === 'top' || part === 'bottom'); split.open(path, part === 'left' || part === 'top' ? 'left' : 'right') }}>
    {side
      ? <div className="chat-drop-half left"><span><Icon name="columns" size={18} />{t('Show {name} on this side', { name: place.title })}</span></div>
      : <><div className="chat-drop-half top"><span><Icon name="rows" size={18} />{t('{name} on top', { name: place.title })}</span></div><div className="chat-drop-half left"><span><Icon name="columns" size={18} />{t('{name} on the left', { name: place.title })}</span></div><div className="chat-drop-half right"><span><Icon name="columns" size={18} />{t('{name} on the right', { name: place.title })}</span></div><div className="chat-drop-half bottom"><span><Icon name="rows" size={18} />{t('{name} below', { name: place.title })}</span></div></>}
  </div>
}
