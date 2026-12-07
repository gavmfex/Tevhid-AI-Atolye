import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { t } from '../i18n'
import type { ServiceEvent } from './types'
import { api, contentUrl, onServiceEvent } from './client'
import { Icon } from './Icons'
import './prototypes.css'

// Prototipler: small playable try-outs made before a game starts (desktop/service/prototypes.mjs).
// This file holds what the home page needs (the shelf, the new-prototype dialog, the hash helpers);
// the screen itself (Prototypes.tsx) loads lazily.

export interface PrototypeBuild { file: string; label: string; size: number; modifiedAt: string }
export interface Prototype {
  id: string; folder: string; title: string; emoji: string; created: string; updated: string
  builds: PrototypeBuild[]; cover: string | null; summary: string; plan?: string
  /** The project card this prototype belongs to (prototip.json "project"), or null. */
  project: string | null
}

export const PROTOTYPES_ID = 'prototipler'
/** #/prototipler[/<id>][?proje=<projectId>] — with a project, the screen shows only that project's prototypes. */
export const prototypeHash = (id?: string, project?: string | null) =>
  `#/${PROTOTYPES_ID}${id ? `/${encodeURIComponent(id)}` : ''}${project ? `?proje=${encodeURIComponent(project)}` : ''}`
/** null = not on the Prototypes screen, '' = the list, else the open prototype's id. */
export function prototypeFromHash(): string | null {
  const match = /^#\/?prototipler(?:\/([^/?#]+))?\/?(?:\?.*)?$/.exec(window.location.hash)
  return match ? (match[1] ? decodeURIComponent(match[1]) : '') : null
}
/** The project the Prototypes screen is narrowed to (?proje=<id>), or null for all prototypes. */
export function prototypeProjectFromHash(): string | null {
  const query = /^#\/?prototipler[^?]*\?(.*)$/.exec(window.location.hash)?.[1]
  return query ? new URLSearchParams(query).get('proje') || null : null
}
export const prototypeFileUrl = (id: string, file: string) =>
  contentUrl(`/workspace/prototipler/${encodeURIComponent(id)}/${file.split('/').map(encodeURIComponent).join('/')}`)

export const EMOJIS = ['🧪', '🎮', '🧒', '🏃', '🚀', '🧩', '⚔️', '🐟', '🌙', '⭐', '🏰', '🎯']
const ACCENT = '#f59e0b'

export function ago(value: string) {
  const seconds = (Date.now() - Date.parse(value)) / 1000
  const format = new Intl.RelativeTimeFormat('tr', { numeric: 'auto' })
  if (seconds < 45) return t('just now')
  if (seconds < 3600) return format.format(-Math.round(seconds / 60), 'minute')
  if (seconds < 86400) return format.format(-Math.round(seconds / 3600), 'hour')
  if (seconds < 86400 * 30) return format.format(-Math.round(seconds / 86400), 'day')
  return new Date(value).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })
}

/** The prototype list, refreshed when a prototype folder changes on disk. */
export function usePrototypes() {
  const [items, setItems] = useState<Prototype[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => api<{ items: Prototype[] }>('/prototypes').then(value => { setItems(value.items); setError(null) }, value => setError(value instanceof Error ? value.message : String(value))), [])
  useEffect(() => {
    void load()
    let timer = 0
    const off = onServiceEvent((event: ServiceEvent) => { if (event.type === 'prototypes') { clearTimeout(timer); timer = window.setTimeout(() => void load(), 400) } })
    return () => { off(); clearTimeout(timer) }
  }, [load])
  return { items, error, reload: load }
}

/** One prototype as a compact button: its cover (or emoji), name, one info line (with its project's
 * name when the list shows every project). `project` keeps a project's narrowed list on the way back. */
export function PrototypeTile({ item, projectTitle, project }: { item: Prototype; projectTitle?: string; project?: string | null }) {
  const [broken, setBroken] = useState(false)
  const cover = item.cover && !broken ? prototypeFileUrl(item.id, item.cover) : null
  const builds = item.builds.length
  return <a className="pt-tile" href={prototypeHash(item.id, project)} style={{ '--c': ACCENT } as CSSProperties} title={item.summary || undefined}>
    <span className="pt-tile-art" aria-hidden="true">{cover ? <img src={cover} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} /> : <span>{item.emoji}</span>}</span>
    <span className="pt-tile-body"><strong>{item.title}</strong><span>{projectTitle && `${projectTitle} · `}{builds ? t(builds === 1 ? '1 build' : '{count} builds', { count: builds }) : t('No build yet')} · {ago(item.updated)}</span></span>
    <span className="pt-tile-go" aria-hidden="true">›</span>
  </a>
}

/** With a project, the new prototype belongs to it from the start. */
export function NewPrototypeDialog({ close, project }: { close: () => void; project?: string | null }) {
  const [title, setTitle] = useState('')
  const [emoji, setEmoji] = useState(EMOJIS[0])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null)
    try {
      const item = await api<Prototype>('/prototypes', { title, emoji, ...(project ? { project } : {}) })
      close()
      window.location.hash = prototypeHash(item.id, project)
    } catch (value) { setError(value instanceof Error ? value.message : String(value)); setBusy(false) }
  }
  return <div className="desk-scrim" onClick={close}><form className="desk-dialog pt-dialog" onClick={event => event.stopPropagation()} onSubmit={save}>
    <div className="desk-dialog-heading"><div><h2>{t('New prototype')}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>
    <p className="pt-dialog-lead">{t('Try the idea as a small playable prototype before starting the game. You get a plan to fill in; the playable file comes next.')}</p>
    <label className="desk-field">{t('Name')}<input autoFocus value={title} onChange={event => setTitle(event.target.value)} maxLength={80} required placeholder={t('e.g. Müslimo runner')} /></label>
    <div className="desk-field">{t('Icon')}<div className="pt-emojis" role="radiogroup" aria-label={t('Icon')}>{EMOJIS.map(value => <button key={value} type="button" role="radio" aria-checked={value === emoji} className={value === emoji ? 'on' : ''} onClick={() => setEmoji(value)}>{value}</button>)}</div></div>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <button className="desk-primary" disabled={busy || !title.trim()}>{t('Create prototype')}<Icon name="arrow" size={16} /></button>
  </form></div>
}

/** The home page shelf: every prototype as a compact button, a link to the screen and a "new" button. */
export function PrototypeShelf() {
  const { items } = usePrototypes()
  const [creating, setCreating] = useState(false)
  if (!items) return null
  return <section className="home-section pt-shelf">
    <div className="section-head">
      <a className="section-title pt-shelf-title" href={prototypeHash()}>{'\u{1F9EA}'} {t('Prototypes')}</a>
      <span className="section-count">{items.length}</span>
      <button type="button" className="pt-shelf-new" onClick={() => setCreating(true)}><Icon name="plus" size={14} />{t('New prototype')}</button>
    </div>
    {items.length > 0
      ? <div className="pt-tiles">{items.slice(0, 6).map(item => <PrototypeTile key={item.id} item={item} />)}{items.length > 6 && <a className="pt-tile pt-tile-more" href={prototypeHash()}>{t('All {count} prototypes', { count: items.length })} ›</a>}</div>
      : <p className="pt-shelf-empty">{t('Before starting a game, try it here as a small playable prototype.')}</p>}
    {creating && <NewPrototypeDialog close={() => setCreating(false)} />}
  </section>
}
