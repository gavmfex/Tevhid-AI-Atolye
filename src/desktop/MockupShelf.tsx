import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { t } from '../i18n'
import type { MadeMockup, ServiceEvent } from './types'
import { api, onServiceEvent, reportError } from './client'
import { ago } from './PrototypeShelf'
import './prototypes.css'
import './mockups.css'

// Maketler: the apps' HTML screen mockups (desktop/service/mockups.mjs), in groups under
// workspace/maketler; a group may also show an app's own mockup folder in place.
// This file holds what the home page and the left bar need; the screen (Mockups.tsx) loads lazily.

export interface Mockup {
  /** The file for the group's own mockups, "@<file>" for one in the linked app folder. */
  key: string; file: string; where: 'local' | 'source'
  title: string; name: string; category: string; size: number; modifiedAt: string; path: string; url: string
}
export interface MockupGroup {
  id: string; folder: string; title: string; emoji: string; project: string | null
  source: string | null; sourceFolder: string | null; sourceMissing: boolean
  categories: Record<string, string>; cover: string | null; count: number; updated: string
  items?: Mockup[]
}

export const MOCKUPS_ID = 'maketler'
/** #/maketler[/<group>[/<mockup>]][?k=<category>] — the category is the level the user came from. */
export const mockupHash = (group?: string, key?: string, category?: string | null) =>
  `#/${MOCKUPS_ID}${group ? `/${encodeURIComponent(group)}` : ''}${group && key ? `/${encodeURIComponent(key)}` : ''}${group && category ? `?k=${encodeURIComponent(category)}` : ''}`
/** Opens what a chat made (TOA-22): one mockup itself, several of one group that group's list. Here when the
 *  chats share the Workshop's window, else in the Workshop window. */
export const openMockups = (list: MadeMockup[], here = true) => {
  if (!list.length) return
  const route = list.length > 1 && list.every(item => item.group === list[0].group) ? mockupHash(list[0].group) : mockupHash(list[0].group, list[0].key)
  if (here) window.location.hash = route
  else api('/workspace/show', { route }).catch(reportError)
}
/** The hover text of an "open the mockup" button: what it opens. */
export const madeMockupsText = (list: MadeMockup[]) => `${list.length > 1 ? t('Open the mockups') : t('Open the mockup')}\n${list.map(item => `🖼️ ${item.title} · ${item.groupTitle}`).join('\n')}`
/** #/maketler?proje=<id> — the group list narrowed to one project's groups (that project's Mockups tab). */
export const projectMockupsHash = (project: string) => `#/${MOCKUPS_ID}?proje=${encodeURIComponent(project)}`
/** null = not on the Mockups screen; otherwise the open group and mockup ('' when none). */
export function mockupFromHash(): { group: string; key: string; category: string | null; project: string | null } | null {
  const match = /^#\/?maketler(?:\/([^/?#]+))?(?:\/([^/?#]+))?\/?(?:\?(.*))?$/.exec(window.location.hash)
  if (!match) return null
  const query = new URLSearchParams(match[3] || '')
  return { group: match[1] ? decodeURIComponent(match[1]) : '', key: match[2] ? decodeURIComponent(match[2]) : '', category: query.get('k') || null, project: query.get('proje') || null }
}

/** A mockup changed in the last day: marked as new, so one an AI just saved stands out. */
export const isFresh = (value: string) => Date.now() - Date.parse(value) < 86400000
export const ACCENT = '#38bdf8'
/** A steady colour per category, for its tile. */
export function categoryColor(name: string) {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return `hsl(${hash % 360} 70% 62%)`
}

/** The group list, refreshed when a mockup is saved in a group (or its app folder). */
export function useMockupGroups(enabled = true) {
  const [groups, setGroups] = useState<MockupGroup[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => api<{ groups: MockupGroup[] }>('/mockups').then(value => { setGroups(value.groups); setError(null) }, value => setError(value instanceof Error ? value.message : String(value))), [])
  useEffect(() => {
    if (!enabled) return
    void load()
    let timer = 0
    const off = onServiceEvent((event: ServiceEvent) => { if (event.type === 'mockups') { clearTimeout(timer); timer = window.setTimeout(() => void load(), 500) } })
    return () => { off(); clearTimeout(timer) }
  }, [load, enabled])
  return { groups, error, reload: load }
}

/** One group as a compact button: its cover (or emoji), name and one info line. */
export function MockupGroupTile({ group, projectTitle }: { group: MockupGroup; projectTitle?: string }) {
  return <a className="pt-tile" href={mockupHash(group.id)} style={{ '--c': ACCENT } as CSSProperties} title={group.sourceFolder ?? group.folder}>
    <span className="pt-tile-art" aria-hidden="true">{group.cover ? <img src={group.cover} alt="" loading="lazy" draggable={false} /> : <span>{group.emoji}</span>}</span>
    <span className="pt-tile-body"><strong>{group.title}</strong><span>{projectTitle && `${projectTitle} · `}{t('{count} mockups', { count: group.count })} · {ago(group.updated)}</span></span>
    <span className="pt-tile-go" aria-hidden="true">›</span>
  </a>
}

/** The home page shelf: every mockup group and a link to the screen. */
export function MockupShelf() {
  const { groups } = useMockupGroups()
  if (!groups?.length) return null
  return <section className="home-section pt-shelf">
    <div className="section-head">
      <a className="section-title pt-shelf-title" href={mockupHash()}>{'\u{1F5BC}️'} {t('Mockups')}</a>
      <span className="section-count">{groups.reduce((sum, group) => sum + group.count, 0)}</span>
    </div>
    <div className="pt-tiles">{groups.map(group => <MockupGroupTile key={group.id} group={group} />)}</div>
  </section>
}
