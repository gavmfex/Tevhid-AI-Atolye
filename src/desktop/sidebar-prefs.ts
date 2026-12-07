import { useSyncExternalStore } from 'react'
import { t } from '../i18n'

/** A page pinned to a heading of the left bar (a hash link inside the Workshop). */
export interface PinLink { id: string; label: string; href: string; emoji?: string }
/** A heading the user added to the left bar; it holds pinned pages. */
export interface PinGroup { id: string; title: string; links: PinLink[] }
/** How a project's badge looks: its icon (`glyph`, else one chosen by its name and kind), an emoji, its picture or its initials, and a colour. */
export interface ProjectStyle { emoji?: string; color?: string; image?: boolean; glyph?: string; initials?: boolean }

/**
 * The left bar's layout, chosen by the user in its edit mode. Kept in this browser only:
 * it is a personal view and never changes the projects (renaming does, through the API).
 * Block ids: 'nav', 'projects' and 'g:<group id>' for added headings (the project's sections are tabs
 * on the project page now, and chats live on the Work net: a saved 'sections' or 'chats' id is dropped on load).
 * `hidden` also holds 'app:<id>' for shortcuts.
 */
export interface SidebarPrefs {
  order: string[]
  hidden: string[]
  collapsed: string[]
  /** Chats grouped by project: which groups are open (unset = open for the project being worked on). */
  chatGroups: Record<string, boolean>
  projectOrder: string[]
  projectStyle: Record<string, ProjectStyle>
  groups: PinGroup[]
  narrow: boolean
}

export const BASE_BLOCKS = ['nav', 'projects'] as const
const KEY = 'atolye.sidebar.v1'
const DEFAULTS: SidebarPrefs = {
  order: ['nav', 'projects', 'g:fav'],
  hidden: [],
  collapsed: [],
  chatGroups: {},
  projectOrder: [],
  projectStyle: {},
  groups: [{ id: 'fav', title: '', links: [] }],
  narrow: false,
}

const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
function load(): SidebarPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null') as Partial<SidebarPrefs> | null
    if (!saved || typeof saved !== 'object') return DEFAULTS
    const groups = Array.isArray(saved.groups) ? saved.groups.filter(group => group && typeof group.id === 'string').map(group => ({ id: group.id, title: String(group.title || ''), links: Array.isArray(group.links) ? group.links.filter(link => link && typeof link.href === 'string') : [] })) : DEFAULTS.groups
    const known = new Set<string>([...BASE_BLOCKS, ...groups.map(group => `g:${group.id}`)])
    const order = strings(saved.order).filter(id => known.has(id))
    for (const id of known) if (!order.includes(id)) order.push(id)
    return {
      order,
      hidden: strings(saved.hidden),
      collapsed: strings(saved.collapsed),
      chatGroups: saved.chatGroups && typeof saved.chatGroups === 'object' ? saved.chatGroups : {},
      projectOrder: strings(saved.projectOrder),
      projectStyle: saved.projectStyle && typeof saved.projectStyle === 'object' ? saved.projectStyle : {},
      groups,
      narrow: saved.narrow === true,
    }
  } catch { return DEFAULTS }
}

let current = load()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
// Another window (the separate Chats window) changed the layout or a project's badge: show it here too.
window.addEventListener('storage', event => {
  if (event.key !== KEY) return
  current = load()
  listeners.forEach(listener => listener())
})

export const useSidebarPrefs = () => useSyncExternalStore(subscribe, () => current)
export function updateSidebarPrefs(change: (prefs: SidebarPrefs) => SidebarPrefs) {
  current = change(current)
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* yalnızca bu oturum */ }
  listeners.forEach(listener => listener())
}
export const resetSidebarPrefs = () => updateSidebarPrefs(() => DEFAULTS)

export const toggleIn = (list: string[], id: string, on: boolean) => on ? (list.includes(id) ? list : [...list, id]) : list.filter(item => item !== id)
export const setHidden = (id: string, hidden: boolean) => updateSidebarPrefs(prefs => ({ ...prefs, hidden: toggleIn(prefs.hidden, id, hidden) }))
export const setCollapsed = (id: string, collapsed: boolean) => updateSidebarPrefs(prefs => ({ ...prefs, collapsed: toggleIn(prefs.collapsed, id, collapsed) }))
export const setProjectStyle = (id: string, style: ProjectStyle) => updateSidebarPrefs(prefs => ({ ...prefs, projectStyle: { ...prefs.projectStyle, [id]: { ...prefs.projectStyle[id], ...style } } }))
export const updateGroup = (id: string, change: (group: PinGroup) => PinGroup) => updateSidebarPrefs(prefs => ({ ...prefs, groups: prefs.groups.map(group => group.id === id ? change(group) : group) }))
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

/** Projects in the user's order; new ones go to the end. */
export function sortProjects<T extends { id: string }>(items: T[], order: string[]) {
  const rank = (id: string) => { const index = order.indexOf(id); return index < 0 ? Number.MAX_SAFE_INTEGER : index }
  return [...items].sort((a, b) => rank(a.id) - rank(b.id))
}
export function move<T>(list: T[], from: number, to: number) {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}
/** An added heading's name; the first one is "Favorites" until the user names it. */
export const groupTitle = (group: PinGroup) => group.title || t('Favorites')
