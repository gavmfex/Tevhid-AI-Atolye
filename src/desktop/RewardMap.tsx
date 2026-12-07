import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import type { WorkspaceEntity } from '../types'
import { api, reportError } from './client'
import { useFileUrl } from './fileUrl'
import './assets-screen.css'
import './engine-room.css'
import './reward-map.css'

// The Reward Map (Ödül Haritası) of a project: what the player unlocks and how. Stars lead along a
// road (every threshold a stop, long stretches without a reward marked); tasks lead through badges
// (each badge in the catalog is a task, a finished series unlocks its frame and nameplate). All of
// it is read from the game's catalogs on every visit by desktop/service/reward-map.mjs; the page
// only says where those catalogs live (workspace/<card>/odul-haritasi/odul.json). No AI tokens.

interface Unlock { type: 'default' | 'stars' | 'series' | 'badge' | 'unknown'; stars: number | null; series: string | null; badge: string | null; label: string | null; raw: string | null }
interface Item { kind: string; id: string; label: string; unlock: Unlock; image: string | null; preview: string | null; group: string | null; groupLabel: string | null; groupEmoji: string | null }
interface Kind { id: string; label: string; emoji: string; file: string; count: number }
interface Series { id: string; name: string; short: string | null; color: string | null; reward: Record<string, string> | null }
interface Task { text: string | null; metric: string | null; target: number | null }
interface Badge { id: string; no: number | null; series: string | null; name: string; preview: string | null; cond: string | null; rarity: string | null; metric: string | null; target: number | null; season: string | null; avatar: string | null; tasks: Task[] | null }
interface Mission { id: string; title: string; desc: string | null; game: string | null; metric: string | null; target: number | null; reward: boolean }
interface Switch { title: string; note: string | null; file: string; name: string; value: string; want: string; ready: boolean }
interface Game { title: string; short: string; color: string; emoji: string }
interface RewardData {
  available: boolean; written?: string | null; head?: string | null; starsPerGame: number; addHint: string | null
  games: Record<string, Game>; kinds: Kind[]; items: Item[]; series: Series[]; badges: Badge[]; nextBadges: Badge[]; nextEnabled: boolean | null
  rarity: Record<string, { label: string; points: number | null; rank: number | null }>; missions: Mission[]; switches: Switch[]
  errors: { source: string; file: string; message: string }[]
}
interface Stop { stars: number; items: Item[]; gapBefore: number; long: boolean }

const GREEN = '#22c55e', RED = '#f43f5e', BLUE = '#3b82f6', GOLD = '#facc15', VIOLET = '#a78bfa'
const winPath = (root: string, rel: string) => `${root.replace(/[\\/]+$/, '')}\\${rel.replace(/\//g, '\\')}`

function Lamp({ color }: { color: string }) { return <i className="as-lamp" style={{ '--c': color } as CSSProperties} aria-hidden="true" /> }

/** Stops along the star road; a stretch is "long" when it is at least 15 stars and twice the usual step. */
function starStops(items: Item[]): Stop[] {
  const by = new Map<number, Item[]>()
  for (const item of items) {
    const at = item.unlock.type === 'stars' ? item.unlock.stars ?? 0 : item.unlock.type === 'default' ? 0 : null
    if (at === null) continue
    if (!by.has(at)) by.set(at, [])
    by.get(at)!.push(item)
  }
  const points = [...by.keys()].sort((a, b) => a - b)
  const gaps = points.map((value, index) => index ? value - points[index - 1] : value).filter((_, index) => index > 0 || points[0] > 0)
  const sorted = [...gaps].sort((a, b) => a - b)
  const median = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0
  return points.map((stars, index) => {
    const gapBefore = index ? stars - points[index - 1] : stars
    return { stars, items: by.get(stars)!, gapBefore, long: stars > 0 && gapBefore >= Math.max(15, median * 2) }
  })
}

export default function RewardMap({ entity }: { entity: WorkspaceEntity }) {
  const [data, setData] = useState<RewardData | null>(null)
  const [error, setError] = useState('')
  const [kind, setKind] = useState<string>('all')
  const [page, setPage] = useState<Page | null>(null)
  const [zoom, setZoom] = useState<Item | null>(null)
  useEffect(() => {
    let live = true
    api<RewardData>(`/projects/${encodeURIComponent(entity.id)}/rewards`).then(value => { if (live) setData(value) }).catch(value => { if (live) setError(value instanceof Error ? value.message : String(value)) })
    return () => { live = false }
  }, [entity.id])

  const shown = useMemo(() => (data?.items || []).filter(item => kind === 'all' || item.kind === kind), [data, kind])
  const stops = useMemo(() => starStops(shown), [shown])

  if (error) return <div className="assets-screen engine-room reward-map"><p className="as-note bad" role="alert">{error}</p></div>
  if (!data) return <div className="assets-screen engine-room reward-map"><p className="as-note">{t('Reading the reward catalogs from the game code…')}</p></div>
  if (!data.available) return <div className="assets-screen engine-room reward-map"><div className="as-catalog"><Hero /><p className="as-note">{t('This project has no Reward Map yet. Ask an agent to write workspace/{folder}/odul-haritasi/odul.json naming the game\'s cosmetic, badge and mission catalogs; the page reads the values from the code by itself.', { folder: entity.folder })}</p></div></div>

  const root = entity.project?.path || ''
  const reveal = (rel: string) => root && api('/reveal', { path: winPath(root, rel) }).catch(reportError)
  const kindOf = (id: string) => data.kinds.find(item => item.id === id) || { id, label: id, emoji: '🎁', file: '', count: 0 }
  const count = (type: Unlock['type']) => data.items.filter(item => item.unlock.type === type).length
  const byTask = data.items.filter(item => item.unlock.type === 'series' || item.unlock.type === 'badge').length
  const unknown = count('unknown')
  const maxStars = Math.max(0, ...data.items.map(item => item.unlock.stars ?? 0))
  const openSwitches = data.switches.filter(item => !item.ready)
  const ctx: Ctx = { data, kind, kindOf, open: setZoom }
  const zoomed = zoom && <ItemZoom item={zoom} ctx={ctx} onClose={() => setZoom(null)} />

  const foot = <p className="as-foot">{t('Read from the game code just now (commit {head}). 1 finished game = {per} ⭐. This page changes nothing in the game; change unlocks in its catalogs.', { head: data.head || '—', per: data.starsPerGame })}</p>

  if (page) {
    const info = PAGES[page]
    return <div className="assets-screen engine-room reward-map" aria-label={t('Reward Map')}>
      <div className="as-page" style={{ '--c': info.color } as CSSProperties}>
        <nav className="as-crumbs" aria-label={t('Where you are')}>
          <button type="button" className="as-back" onClick={() => setPage(null)} aria-label={t('Back')} title={t('Back')}>←</button>
          <button type="button" className="as-crumb" onClick={() => setPage(null)}>🗺️ {t('Reward Map')}</button><span aria-hidden="true">›</span>
          <span className="as-crumb" aria-current="page">{info.emoji} {t(info.title)}</span>
        </nav>
        <header className="as-hero">
          <h1 className="as-h1"><span className="as-h1-icon" style={{ '--c': info.color } as CSSProperties} aria-hidden="true">{info.emoji}</span>{t(info.title)}</h1>
          <p className="as-lead">{t(info.lead)}</p>
        </header>
        <div className="as-bar">
          <div className="as-seg" role="group" aria-label={t('Kind')}>
            <button type="button" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>{t('All')} <em className="rm-n">{data.items.length}</em></button>
            {data.kinds.map(item => <button key={item.id} type="button" aria-pressed={kind === item.id} onClick={() => setKind(item.id)}><span aria-hidden="true">{item.emoji}</span>{item.label} <em className="rm-n">{item.count}</em></button>)}
          </div>
        </div>
        {page === 'stars' ? <StarRoad stops={stops} ctx={ctx} /> : <TaskMap ctx={ctx} />}
        {foot}
      </div>
      {zoomed}
    </div>
  }

  const allStops = starStops(data.items)
  const starItems = allStops.reduce((sum, stop) => sum + (stop.stars > 0 ? stop.items.length : 0), 0)
  const longCount = allStops.filter(stop => stop.long).length
  const taskCount = data.badges.reduce((sum, badge) => sum + (badge.tasks?.length || 1), 0)
  return <div className="assets-screen engine-room reward-map" aria-label={t('Reward Map')}>
    <div className="as-catalog">
      <Hero />
      <div className="as-lamp-stats">
        <div className="as-lamp-stat"><Lamp color={BLUE} /><div><b>{data.items.length}</b><span>{t('cosmetics in {count} kinds', { count: data.kinds.length })}</span></div></div>
        <div className="as-lamp-stat"><Lamp color={GOLD} /><div><b>{count('stars')}</b><span>{t('unlock with stars · up to {max} ⭐', { max: maxStars })}</span></div></div>
        <div className="as-lamp-stat"><Lamp color={VIOLET} /><div><b>{byTask}</b><span>{t('unlock through tasks (series or badge)')}</span></div></div>
        <div className="as-lamp-stat"><Lamp color={GREEN} /><div><b>{count('default')}</b><span>{t('open to everyone from the start')}</span></div></div>
        <div className="as-lamp-stat"><Lamp color={openSwitches.length ? RED : GREEN} /><div><b>{openSwitches.length}</b><span>{openSwitches.length ? t('test switches still on (before release)') : t('test switches off')}</span></div></div>
        {unknown > 0 && <div className="as-lamp-stat"><Lamp color={RED} /><div><b>{unknown}</b><span>{t('unknown lock types (the game counts them as locked)')}</span></div></div>}
      </div>
      {openSwitches.map(item => <div key={item.name} className="er-alert rm-alert" role="status">
        <Lamp color={RED} /><span><b>{t('Before release')}:</b> <code>{item.name} = {item.value}</code> — {item.title}. {item.note} {t('Must be {want} before release.', { want: item.want })}</span>
        <button type="button" className="er-file" title={t('Show in Explorer')} onClick={() => reveal(item.file)}>{item.file.split('/').pop()}</button>
      </div>)}
      {data.errors.length > 0 && <div className="as-note bad" role="alert">{data.errors.map((item, index) => <div key={index}><code>{item.file}</code>: {item.message}</div>)}</div>}

      <div className="as-tiles groups rm-tiles">
        <PageTile page="stars" onOpen={setPage} meta={<>{t('{count} stops', { count: allStops.filter(stop => stop.stars > 0).length })} · {t('{count} items', { count: starItems })} · {t('up to {max} ⭐', { max: maxStars })}{longCount > 0 && <em className="rm-tile-warn">⚠️ {t('{count} long gaps', { count: longCount })}</em>}</>} />
        <PageTile page="tasks" onOpen={setPage} meta={<>{t('{count} series', { count: data.series.length })} · {t('{count} tasks', { count: taskCount })} · {t('{count} missions', { count: data.missions.length })}</>} />
      </div>
      {foot}

    </div>
  </div>
}

type Page = 'stars' | 'tasks'
const PAGES: Record<Page, { emoji: string; title: string; lead: string; color: string }> = {
  stars: { emoji: '⭐', title: 'Star road', color: '#facc15', lead: 'Every finished game gives a star; at each stop the items below unlock. Long stretches without a reward are marked on the road.' },
  tasks: { emoji: '🎯', title: 'Task road', color: '#a78bfa', lead: "Every badge is a task: doing it earns the badge. When every badge of a series is earned, that series' reward unlocks; some badges unlock a reward by themselves." },
}

function PageTile({ page, meta, onOpen }: { page: Page; meta: ReactNode; onOpen: (page: Page) => void }) {
  const info = PAGES[page]
  return <button type="button" className="as-tile" data-page={page} style={{ '--c': info.color } as CSSProperties} onClick={() => onOpen(page)}>
    <span className="as-tile-art" aria-hidden="true"><span className="as-tile-glyph">{info.emoji}</span></span>
    <span className="as-tile-body"><strong>{t(info.title)}</strong><span className="as-tile-meta">{meta}</span></span>
    <span className="as-tile-go" aria-hidden="true">›</span>
  </button>
}

interface Ctx { data: RewardData; kind: string; kindOf: (id: string) => Kind; open: (item: Item) => void }

function Hero() {
  return <div className="as-hero">
    <h1 className="as-h1"><span className="as-h1-icon" style={{ '--c': '#FF8A3D' } as CSSProperties} aria-hidden="true">🗺️</span>{t('Reward Map')}</h1>
    <p className="as-lead">{t('What the player unlocks and how: stars lead along a road, tasks lead through badges. Every visit reads the game\'s own catalogs, so a new avatar, threshold or task shows up here by itself.')}</p>
  </div>
}

function ItemChip({ item, ctx }: { item: Item; ctx: Ctx }) {
  const url = useFileUrl(item.image)
  const art = useFileUrl(item.preview)
  const info = ctx.kindOf(item.kind)
  // A code-drawn item (frame, nameplate, title plate) shows its picture; a click opens it large.
  if (item.preview) return <button type="button" className={`rm-item rm-art-item k-${item.kind}`} title={t('Look closer')} onClick={() => ctx.open(item)}>
    <span className="rm-art">{art ? <img src={art} alt="" /> : <span className="rm-ph" aria-hidden="true">{info.emoji}</span>}</span>
    <span className="rm-item-text"><b>{item.label}</b><small>{info.label}{item.groupLabel ? ` · ${item.groupLabel}` : ''}</small></span>
  </button>
  return <span className={`rm-item k-${item.kind}`} title={`${info.label}${item.groupLabel ? ` · ${item.groupLabel}` : ''}`}>
    {item.image ? (url ? <img src={url} alt="" /> : <span className="rm-ph" aria-hidden="true">{info.emoji}</span>) : <span className="rm-ic" aria-hidden="true">{item.groupEmoji || info.emoji}</span>}
    <span className="rm-item-text"><b>{item.label}</b><small>{info.label}{item.groupLabel ? ` · ${item.groupLabel}` : ''}</small></span>
  </span>
}

/** How an item unlocks, in one line. */
function unlockText(item: Item, data: RewardData) {
  const { unlock } = item
  if (unlock.type === 'default') return t('Open from the start')
  if (unlock.type === 'stars') return t('Unlocks at {count} ⭐', { count: unlock.stars ?? 0 })
  if (unlock.type === 'series') return t('Unlocks when the {series} series is complete', { series: data.series.find(series => series.id === unlock.series)?.name || unlock.series || '' })
  if (unlock.type === 'badge') return t('Unlocks with the {badge} badge', { badge: data.badges.find(badge => badge.id === unlock.badge)?.name || unlock.badge || '' })
  return t('Unknown lock ({type})', { type: unlock.raw || '?' })
}

function ItemZoom({ item, ctx, onClose }: { item: Item; ctx: Ctx; onClose: () => void }) {
  const art = useFileUrl(item.preview)
  const info = ctx.kindOf(item.kind)
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return createPortal(<div className="desk-scrim" onClick={onClose}><div className={`desk-dialog rm-zoom k-${item.kind}`} role="dialog" aria-label={item.label} onClick={event => event.stopPropagation()}>
    <div className="rm-zoom-art">{art ? <img src={art} alt={item.label} /> : <span aria-hidden="true">{info.emoji}</span>}</div>
    <h3>{item.label}</h3>
    <p className="as-muted">{info.emoji} {info.label}{item.groupLabel ? ` · ${item.groupLabel}` : ''} · <code>{item.id}</code></p>
    <p className="rm-zoom-unlock">{unlockText(item, ctx.data)}</p>
    <button type="button" className="as-text-button" onClick={onClose}>{t('Close')}</button>
  </div></div>, document.body)
}

// ── Star road ──

function StarRoad({ stops, ctx }: { stops: Stop[]; ctx: Ctx }) {
  return <section className="as-sec rm-road-sec">
    <ol className="rm-road">{stops.map(stop => <li key={stop.stars} id={`rm-stop-${stop.stars}`} className={`rm-stop${stop.stars === 0 ? ' start' : ''}`}>
      {stop.long && <div className="rm-gap-row">⚠️ {t('{count} stars with nothing new ({from} → {to})', { count: stop.gapBefore, from: stop.stars - stop.gapBefore, to: stop.stars })}</div>}
      <div className="rm-stop-node" aria-hidden="true">{stop.stars ? <><b>{stop.stars}</b><span>⭐</span></> : <span>🚩</span>}</div>
      <div className="rm-stop-body">
        <div className="rm-stop-head">
          <b>{stop.stars ? t('{count} stars', { count: stop.stars }) : t('Open from the start')}</b>
          <span className="as-muted">{t('{count} items', { count: stop.items.length })}</span>
        </div>
        <div className="rm-items">{stop.items.map(item => <ItemChip key={`${item.kind}-${item.id}`} item={item} ctx={ctx} />)}</div>
      </div>
    </li>)}</ol>
    {!stops.length && <p className="as-note">{t('Nothing of this kind unlocks with stars.')}</p>}
  </section>
}

// ── Tasks → badges → unlocks ──

function TaskMap({ ctx }: { ctx: Ctx }) {
  const { data, kind } = ctx
  const pass = (item: Item) => kind === 'all' || item.kind === kind
  const bySeries = (id: string) => data.items.filter(item => item.unlock.type === 'series' && item.unlock.series === id && pass(item))
  const byBadge = (id: string) => data.items.filter(item => item.unlock.type === 'badge' && item.unlock.badge === id && pass(item))
  const nextById = new Map(data.nextBadges.map(badge => [badge.id, badge]))
  const total = data.badges.reduce((sum, badge) => sum + (badge.tasks?.length || 1), 0)
  const rewardsMissing = data.items.filter(item => item.unlock.type === 'badge' && !data.badges.some(badge => badge.id === item.unlock.badge))
  return <section className="as-sec">
    <p className="as-muted">{t('{count} tasks in {badges} badges', { count: total, badges: data.badges.length })}</p>
    {data.addHint && <p className="as-note rm-hint">💡 {data.addHint}</p>}
    {rewardsMissing.length > 0 && <p className="as-note bad">{t('These items wait for a badge that is not in the catalog: {list}', { list: rewardsMissing.map(item => `${item.label} (${item.unlock.badge})`).join(', ') })}</p>}
    <div className="rm-series">{data.series.map(series => {
      const own = data.badges.filter(badge => badge.series === series.id).sort((a, b) => (a.no ?? 0) - (b.no ?? 0))
      const rewards = bySeries(series.id)
      return <article key={series.id} className="rm-series-card" style={{ '--c': series.color || '#FF8A3D' } as CSSProperties}>
        <header className="rm-series-head">
          <span className="as-sw" style={{ '--c': series.color || '#FF8A3D' } as CSSProperties}>{series.short || series.name.slice(0, 2)}</span>
          <span className="rm-series-title"><h3>{series.name}</h3><small>{t('{count} tasks', { count: own.length })}</small></span>
        </header>
        <div className={`rm-series-reward${rewards.length ? '' : ' none'}`}>
          <span className="rm-arrow-label">🏁 {t('Series complete')} →</span>
          {rewards.length ? <span className="rm-items">{rewards.map(item => <ItemChip key={`${item.kind}-${item.id}`} item={item} ctx={ctx} />)}</span>
            : <span className="as-muted">{series.reward ? t('Rewards hidden by the kind filter.') : t('No series reward.')}</span>}
        </div>
        <ol className="rm-tasks">{own.map(badge => <TaskRow key={badge.id} badge={badge} next={data.nextEnabled === false ? nextById.get(badge.id) || null : null} unlocks={byBadge(badge.id)} ctx={ctx} />)}</ol>
      </article>
    })}</div>
    {data.nextBadges.length > 0 && data.nextEnabled === false && <p className="as-muted">🔜 {t('{count} badges get several tasks in the next update (NEXT_UPDATE_BADGES is off); they are marked “next update” above.', { count: data.nextBadges.length })}</p>}
    <Missions ctx={ctx} />
  </section>
}

function Rarity({ id, ctx }: { id: string | null; ctx: Ctx }) {
  const info = id ? ctx.data.rarity[id] : null
  return <span className={`rm-rarity r-${id || 'normal'}`}>{info?.label || id || '—'}{info?.points ? ` · ${info.points}` : ''}</span>
}

function TaskList({ badge }: { badge: Badge }) {
  if (badge.tasks?.length) return <ul className="rm-subtasks">{badge.tasks.map((task, index) => <li key={index}>{task.text}{task.target && task.target > 1 ? <em> · {t('goal {count}', { count: task.target })}</em> : null}</li>)}</ul>
  return <span className="rm-cond">{badge.cond || badge.name}</span>
}

function BadgeArt({ badge }: { badge: Badge }) {
  const art = useFileUrl(badge.preview)
  const [zoom, setZoom] = useState(false)
  if (!badge.preview) return null
  return <>
    <button type="button" className="rm-badge-art" title={t('Look closer')} onClick={() => setZoom(true)}>{art ? <img src={art} alt={badge.name} /> : <span aria-hidden="true">🏅</span>}</button>
    {zoom && createPortal(<div className="desk-scrim" onClick={() => setZoom(false)}><div className="desk-dialog rm-zoom" role="dialog" aria-label={badge.name} onClick={event => event.stopPropagation()}>
      <div className="rm-zoom-art">{art && <img src={art} alt={badge.name} />}</div>
      <h3>{badge.no ? `#${badge.no} · ` : ''}{badge.name}</h3>
      <p className="rm-zoom-unlock">{badge.cond || ''}</p>
      <button type="button" className="as-text-button" onClick={() => setZoom(false)}>{t('Close')}</button>
    </div></div>, document.body)}
  </>
}

function TaskRow({ badge, next, unlocks, ctx }: { badge: Badge; next: Badge | null; unlocks: Item[]; ctx: Ctx }) {
  return <li className="rm-task">
    <span className="rm-no">{badge.no ?? '·'}</span>
    <div className="rm-task-main">
      <TaskList badge={badge} />
      {badge.season && <span className="er-where rm-season">🌙 {t('only in {season}', { season: badge.season === 'ramazan' ? 'Ramazan' : badge.season })}</span>}
      {next && <div className="rm-next"><b>🔜 {t('Next update')}:</b> <Rarity id={next.rarity} ctx={ctx} /><TaskList badge={next} /></div>}
    </div>
    <span className="rm-arrow" aria-hidden="true">→</span>
    <span className="rm-badge-cell"><BadgeArt badge={badge} /><span className="rm-badge"><b>{badge.preview ? '' : '🏅 '}{badge.name}</b><Rarity id={badge.rarity} ctx={ctx} /></span></span>
    {unlocks.length > 0 && <span className="rm-badge-unlocks"><span className="rm-arrow" aria-hidden="true">→</span>{unlocks.map(item => <ItemChip key={`${item.kind}-${item.id}`} item={item} ctx={ctx} />)}</span>}
  </li>
}

function Missions({ ctx }: { ctx: Ctx }) {
  const { missions, games } = ctx.data
  if (!missions.length) return null
  const fallback: Game = { title: '', short: '··', color: '#FF8A3D', emoji: '🎮' }
  return <article className="rm-series-card rm-missions" style={{ '--c': '#94a3b8' } as CSSProperties}>
    <header className="rm-series-head">
      <span className="rm-series-icon" aria-hidden="true">📋</span>
      <span className="rm-series-title"><h3>{t('Missions screen')}</h3><small>{t('{count} missions · celebration only, they unlock nothing (game rule)', { count: missions.length })}</small></span>
    </header>
    <ol className="rm-tasks">{missions.map(mission => {
      const game = (mission.game && games[mission.game]) || { ...fallback, title: mission.game || '' }
      return <li key={mission.id} className="rm-task">
        <span className="as-sw rm-game" style={{ '--c': game.color } as CSSProperties} title={game.title}>{game.short}</span>
        <div className="rm-task-main"><span className="rm-cond"><b>{mission.title}</b> — {mission.desc}</span></div>
        <span className="rm-arrow" aria-hidden="true">→</span>
        <span className={`rm-badge ${mission.reward ? 'bad' : 'muted'}`}>{mission.reward ? `⚠️ ${t('has a reward field (against the game rule)')}` : `🎉 ${t('celebration')}`}</span>
      </li>
    })}</ol>
  </article>
}
