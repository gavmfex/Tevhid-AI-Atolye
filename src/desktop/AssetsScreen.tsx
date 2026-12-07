import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceEntity } from '../types'
import type { Preview } from './types'
import { api, reportError, setPreview } from './client'
import { onAssetsChanged } from './assetEvents'
import { Icon } from './Icons'
import AssetGallery, { ModelStage } from './AssetGallery'
import AssetImagePreview from './AssetImagePreview'
import AssetChain from './AssetsPanel'
import AssetHistory from './AssetHistory'
import BlenderBridge from './BlenderBridge'
import { PickBar, PickMark, PickToggle } from './AssetDelete'
import { deleteAssetFiles, useAssetPick } from './assetRemoval'
import type { AssetPick } from './assetRemoval'
import { dragFiles, openFileMenu, sendingOpen, sendToChat } from './sendToChat'
import { PageEditor, PageRemove, PageView, pageUrl, useAssetPages } from './AssetPages'
import type { AssetPage, AssetPageList, PageKind } from './AssetPages'
import { bytes, onTileSound, stopTileSound, toggleTileSound } from './galleryMedia'
import { t } from '../i18n'
import { assetPageFromHash, assetPageHash, entityHash, REWARDS_STEP } from '../lib/route'
import './assets-screen.css'

// A project's Assets screen (the "Assets" tab beside "Cards"), drawn in the same language as the
// Rozetlerim card: a lead, glowing lamp counts, a sticky filter bar, sections with the game's colour
// mark and cards whose edge glows by state. The catalogue sorts every file under an Expo app's
// assets/ folder by game and category; each category page has its own emoji, colour and grouping
// (avatars by unlock, character poses by character, music by bundled or downloaded…). Above them sit
// the project's asset pages (Avatarlar, İsimlikler, Rozetlerim…: AssetPages.tsx), HTML pages that open
// inside Assets and can be added, edited, reordered and removed. The service reads
// the code for usage (desktop/service/asset-catalog.mjs); nothing here costs AI tokens. Chosen files
// can be deleted for good (AssetDelete.tsx); the catalogue is read again afterwards.

type CatalogKind = 'image' | 'audio' | 'video' | 'model' | 'font' | 'data'
type Scope = 'game' | 'platform' | 'app'
interface Place { file: string; scope: Scope; game: string | null }
interface CatalogArea extends Place { screen: string; owner?: string }
interface CatalogUse extends Place { line: number; key: string | null }
interface CatalogMention extends Place { line: number; property: string | null; label: string | null; detail: string | null; defines: boolean }
export interface CatalogItem {
  path: string; name: string; kind: CatalogKind; ext: string; size: number; mtime: number; url: string; width?: number; height?: number
  title: string; detail?: string; unlock?: 'open' | number; uses: CatalogUse[]; mentions: CatalogMention[]; areas: CatalogArea[]
  used: boolean; bundled: boolean; group: string; category: string
  series?: { title: string; note: string | null; order: number }; gender?: string
  // Unity: the picture a ScriptableObject points at, its colour and its kind (a mini game's category).
  preview?: string; previewUrl?: string; color?: string; tag?: string | null; className?: string
  art?: 'none' | 'missing'; archived?: string
  /** Kontrol uyarıları: limits it crosses, files it misses (desktop/service/asset-findings.mjs). */
  findings?: string[]
}
interface CatalogCategory { id: string; count: number; unused: number }
interface CatalogGroup { id: string; title: string; kind: 'platform' | 'game'; color: string | null; short: string; count: number; unused: number; cover: string | null; categories: CatalogCategory[] }
interface Catalog { root: string; supported: boolean; engine?: 'unity'; assetsRoot?: string; groups: CatalogGroup[]; items: CatalogItem[]; truncated?: boolean; gameCount?: number; news?: News | null; limits?: Limits | null }
/** The project's mobile limits the findings use; the user may change them. */
interface Limits { imageSide: number; imageKb: number; audioKb: number; modelTriangles: number; textureSide: number }
/** Who last wrote a file: a chat (its checkpoints) and that chat's to-do item, if any. */
interface NewsBy { chat: string; name: string; agent: string; at: string; item: string }
/** Files new or changed since the user last said "seen" (desktop/service/asset-news.mjs). */
interface News { since: string; added: { path: string; by?: NewsBy }[]; changed: { path: string; by?: NewsBy }[]; removed: string[]; total: number }
type Fresh = { kind: 'added' | 'changed'; by?: NewsBy }

type Tab = 'catalog' | 'files' | 'chain' | 'blender'
type Shape = 'round' | 'portrait' | 'contain' | 'wide'
interface Theme { label: string; icon: string; color: string; lead: string; shape?: Shape; sub?: (item: CatalogItem) => [string, string] }

const capital = (value: string) => value.replace(/^\p{L}/u, letter => letter.toLocaleUpperCase('tr'))
/** The character a pose belongs to: its folder (emir/), else the name's first word (karakter-emir → Emir). */
function characterOf(item: CatalogItem): [string, string] {
  const parts = item.path.split('/')
  const folder = parts[parts.length - 2] || ''
  const name = /^(?:images?|assets|img)$/i.test(folder) || parts.length < 4 ? item.name.replace(/\.[^.]+$/, '').split('-').find(word => !/^(?:karakter|character)$/i.test(word)) || item.name : folder
  return [name.toLowerCase(), capital(name)]
}
function unlockBand(item: CatalogItem): [string, string] {
  if (item.unlock === 'open' || item.unlock === undefined) return ['0', t('Open to everyone')]
  if (item.unlock <= 20) return ['1', t('Unlocks early (⭐ 1–20)')]
  if (item.unlock <= 50) return ['2', t('Unlocks midway (⭐ 21–50)')]
  return ['3', t('Unlocks late (⭐ 51+)')]
}

const THEMES: Record<string, Theme> = {
  // Unity projects (Örnek Oyun): the game's own definitions first, then its art.
  buildings: { label: 'Buildings', icon: '\u{1F3E0}', color: '#FB923C', lead: 'The things a child buys for the town: houses, trees, swings and fountains, with their price and the stars that unlock them.' },
  minigames: { label: 'Mini games', icon: '\u{1F3AE}', color: '#34D399', lead: 'Every mini game the town opens, sorted by the region it sits in.', sub: item => item.tag ? [item.tag, item.tag] : ['~', t('Other')] },
  regions: { label: 'Regions', icon: '\u{1F5FA}\u{FE0F}', color: '#60A5FA', lead: 'Parts of the town that open with experience, and the games inside them.' },
  mascots: { label: 'Mascots', icon: '\u{1F98A}', color: '#F08A7E', shape: 'portrait', lead: 'The town’s characters who walk around and keep the child company.' },
  trees: { label: 'Trees', icon: '\u{1F333}', color: '#4ADE80', lead: 'The town’s trees: their 3D model, triangles, colours and style.' },
  'building-art': { label: 'Building art', icon: '\u{1F3DB}\u{FE0F}', color: '#F59E0B', lead: 'Drawn buildings of the new town.' },
  props: { label: 'Props', icon: '\u{1FA91}', color: '#A78BFA', lead: 'Small things placed around buildings: tables, chairs, lanterns, goals.' },
  fences: { label: 'Fences', icon: '\u{1F6A7}', color: '#94A3B8', shape: 'wide', lead: 'Fence pieces around gardens and sports fields, one per side.', sub: item => { const owner = item.name.replace(/\.[^.]+$/, '').replace(/-?fence-(?:front|back|left|right)$/, ''); return owner ? [owner, capital(owner)] : ['', t('Garden')] } },
  tiles: { label: 'Ground pieces', icon: '\u{1F9F1}', color: '#84CC16', shape: 'wide', lead: 'Grass, paths, roads, tracks and plots the town ground is laid out with.', sub: item => { const word = item.name.replace(/\.[^.]+$/, '').split(/[-_]/)[0]; const label = ({ path: 'Paths', road: 'Roads', track: 'Running track', garden: 'Garden plates' } as Record<string, string>)[word]; return label ? [word, t(label)] : ['~', t('Ground and plots')] } },
  badges: { label: 'Badges', icon: '\u{1F3C5}', color: '#F2C14E', lead: 'The badge images players win. The full album with tiers and tasks is on the Rozetlerim page.' },
  nameplates: { label: 'Nameplates', icon: '\u{1FAAA}', color: '#2F8FE6', lead: 'Decorated plates around the player’s name.' },
  frames: { label: 'Avatar frames', icon: '\u{1F5BC}\u{FE0F}', color: '#F5B400', lead: 'Rings around the player’s avatar.' },
  titles: { label: 'Titles', icon: '\u{1F396}\u{FE0F}', color: '#F2811D', lead: 'Title plates under the player’s name.' },
  'badges-files': { label: 'Collection images', icon: '\u{1F9F8}', color: '#F59E0B', lead: 'The 3D pictures from the old collection screen. Some badges draw one of them as their main object.' },
  'badge-textures': { label: 'Badge textures', icon: '\u{2728}', color: '#C9D3DE', lead: 'Surface textures of the Platinum and Obsidian badges.', sub: item => { const parts = item.path.split('/'); const folder = parts[parts.length - 2] || ''; return [folder, capital(folder)] } },
  avatars: { label: 'Avatars', icon: '\u{1F642}', color: '#FF9B51', shape: 'round', lead: 'The characters players pick for their profile, sorted by the cartoon series they come from. Some are open to everyone, the rest unlock with stars.', sub: unlockBand },
  characters: { label: 'Character poses', icon: '\u{1F9D2}', color: '#F08A7E', lead: 'Poses of the guide characters who talk to the child during a game.', sub: characterOf },
  backgrounds: { label: 'Backgrounds', icon: '\u{1F304}', color: '#60A5FA', shape: 'portrait', lead: 'The pictures behind each screen: home, game, results and settings.' },
  cards: { label: 'Game cards', icon: '\u{1F0CF}', color: '#A78BFA', shape: 'portrait', lead: 'The cards that introduce each game on the platform home.' },
  logos: { label: 'Logos', icon: '\u{1F524}', color: '#F472B6', shape: 'wide', lead: 'Game and platform logos.' },
  buttons: { label: 'Buttons', icon: '\u{1F518}', color: '#22D3EE', shape: 'wide', lead: 'Drawn buttons used in menus and during play.' },
  objects: { label: 'Objects and icons', icon: '\u{1F34E}', color: '#34D399', lead: 'Things that appear in play: food, power-ups, baskets and small icons.' },
  emoji: { label: 'Emoji', icon: '\u{1F600}', color: '#FACC15', lead: 'Emoji drawn as images so they look the same on every phone.' },
  icons: { label: 'App icon and splash', icon: '\u{1F4F1}', color: '#94A3B8', lead: 'The app icon and the splash screen shown while the app opens.' },
  sounds: { label: 'Sound effects', icon: '\u{1F50A}', color: '#2DD4BF', lead: 'Short sounds for right, wrong, pass, time up and winning.' },
  music: { label: 'Music', icon: '\u{1F3B5}', color: '#C084FC', lead: 'Background songs. A few ship inside the app; the rest are picked by name and downloaded.', sub: item => item.bundled ? ['0', t('Inside the app package')] : ['1', t('Picked by name, downloaded')] },
  videos: { label: 'Videos', icon: '\u{1F3AC}', color: '#FB923C', lead: 'Video files.' },
  models: { label: '3D models', icon: '\u{1F9CA}', color: '#93C5FD', lead: '3D model files.' },
  fonts: { label: 'Fonts', icon: '\u{1F520}', color: '#E879F9', shape: 'wide', lead: 'The typefaces the app writes with, shown in their own letters.' },
  data: { label: 'Data files', icon: '\u{1F4C4}', color: '#A3A3A3', shape: 'wide', lead: 'Question and word lists kept beside the art.' },
  settings: { label: 'Game settings', icon: '\u{2699}\u{FE0F}', color: '#A3A3A3', shape: 'wide', lead: 'Catalogues, difficulty and sound libraries the scenes load.' },
  sources: { label: 'Raw sources', icon: '\u{1F5C2}\u{FE0F}', color: '#78716C', lead: 'Original, larger images the app files were made from. They are not part of the app.' },
}
const themeOf = (id: string): Theme => THEMES[id] || { label: id, icon: '\u{1F4E6}', color: '#A3A3A3', lead: '' }
const categoryLabel = (id: string) => t(themeOf(id).label)
const categoryIcon = (id: string) => themeOf(id).icon

type Light = 'green' | 'blue' | 'amber' | 'red'
const LIGHTS: Record<Light, { color: string; label: string; long: string }> = {
  green: { color: '#34D399', label: 'In use', long: 'Used on a screen of the app' },
  blue: { color: '#60A5FA', label: 'Named in code', long: 'Not in the app package; the code picks it by name' },
  amber: { color: '#FBBF24', label: 'No screen found', long: 'Loaded by the code, but no screen could be followed to it' },
  red: { color: '#F43F5E', label: 'Not used', long: 'No code refers to it' },
}
// In a Unity project a "screen" is a scene in the build and "loading" is a scene or asset pointing at the file.
const UNITY_LIGHTS: Record<Light, { label: string; long: string }> = {
  green: { label: 'In use', long: 'Used in a scene of the build' },
  blue: { label: 'Named in code', long: 'Only named in code or data files; no scene or asset points at it' },
  amber: { label: 'Not in the build', long: 'An asset or a test scene points at it, but no scene of the build' },
  red: { label: 'Not used', long: 'Nothing points at it' },
}
const lightLabel = (light: Light, engine?: string) => t(engine === 'unity' ? UNITY_LIGHTS[light].label : LIGHTS[light].label)
const lightLong = (light: Light, engine?: string) => t(engine === 'unity' ? UNITY_LIGHTS[light].long : LIGHTS[light].long)
const LIGHT_ORDER: Light[] = ['green', 'blue', 'amber', 'red']
const lightOf = (item: CatalogItem): Light => !item.used ? 'red' : !item.bundled ? 'blue' : item.areas.length ? 'green' : 'amber'
const lightCounts = (items: CatalogItem[]) => LIGHT_ORDER.map(light => [light, items.filter(item => lightOf(item) === light).length] as const).filter(([, count]) => count > 0)

const PLATFORM_COLOR = '#FF8A3D'
const NEWS_COLOR = '#38BDF8'
const groupColor = (group?: { color: string | null }) => group?.color || PLATFORM_COLOR
const PAGE = 160
// Right-click on a picked card sends every picked file; otherwise only the one clicked.
const menuPaths = (root: string, path: string, pick: AssetPick) => (pick.on && pick.picked.has(path) ? [...pick.picked] : [path]).map(rel => joinPath(root, rel))
const joinPath = (root: string, rel: string) => `${root.replace(/[\\/]+$/, '')}\\${rel.replace(/\//g, '\\')}`
const fontFamily = (item: CatalogItem) => `atolye-${item.path.replace(/[^\w]/g, '-')}`
const loadedFonts = new Set<string>()

/** Loads a font file once so cards can show text set in it. */
function useFont(item: CatalogItem | undefined) {
  const family = item ? fontFamily(item) : ''
  const [ready, setReady] = useState(() => loadedFonts.has(family))
  useEffect(() => {
    if (!item || item.kind !== 'font' || ready || typeof FontFace === 'undefined') return
    let live = true
    new FontFace(family, `url("${item.url}")`).load().then(face => { document.fonts.add(face); loadedFonts.add(family); if (live) setReady(true) }).catch(() => {})
    return () => { live = false }
  }, [item, family, ready])
  return ready || loadedFonts.has(family) ? family : undefined
}

function unlockText(unlock: CatalogItem['unlock']) {
  if (unlock === 'open') return t('Open to everyone')
  if (typeof unlock === 'number') return t('Unlocks at {count} ⭐', { count: unlock })
  return ''
}

/** Screens of the file's own game (or the platform, for shared files) first, then the platform, then other games. */
function byNearness(areas: CatalogArea[], group: string) {
  const rank = (area: CatalogArea) => (group === 'platform' ? area.scope === 'platform' : area.game === group) ? 0 : area.scope === 'platform' ? 1 : area.scope === 'app' ? 2 : 3
  return [...areas].sort((a, b) => rank(a) - rank(b))
}

/** "Harf Çemberi · Ana sayfa", or just the screen when it is in the group being looked at. */
function areaLabel(area: CatalogArea, games: Map<string, string>, here?: string) {
  if (area.owner) return area.screen
  const owner = area.scope === 'game' ? games.get(area.game || '') || area.game || '' : area.scope === 'platform' ? t('Platform') : ''
  return owner && area.game !== here && !(area.scope === 'platform' && here === 'platform') ? `${owner} · ${area.screen}` : area.screen
}

function Lamp({ color, size }: { color: string; size?: number }) {
  return <i className="as-lamp" style={{ '--c': color, ...(size ? { width: size, height: size } : {}) } as CSSProperties} aria-hidden="true" />
}
interface Mark { color: string | null; short: string }
interface Section { key: string; title: string; note: string | null; mark: Mark; group?: string; series: boolean; items: CatalogItem[] }
const SERIES_COLORS = ['#F5B400', '#2F8FE6', '#B26BFF', '#1DB954', '#F43F5E']
const initials = (title: string) => title.split(/\s+/).filter(word => /^\p{Lu}/u.test(word)).map(word => word[0]).join('').slice(0, 3) || title.slice(0, 2)
const byUnlock = (a: CatalogItem, b: CatalogItem) => (a.unlock === 'open' || a.unlock === undefined ? 0 : a.unlock) - (b.unlock === 'open' || b.unlock === undefined ? 0 : b.unlock)
function genderOf(item: CatalogItem): [string, string] {
  if (item.gender === 'erkek') return ['0', t('Boys')]
  if (item.gender === 'kiz') return ['1', t('Girls')]
  return ['2', t('For everyone')]
}
/** Sections of a category page: the series the code lists them under (avatars: Dostum Süheyl,
 * Bizim Çocuklar) when every file has one, otherwise the games. */
function sectionsOf(items: CatalogItem[], groups: CatalogGroup[]): Section[] {
  if (items.length && items.every(item => item.series)) {
    const titles = [...new Map(items.map(item => [item.series!.title, item.series!.order])).entries()].sort((a, b) => a[1] - b[1]).map(([title]) => title)
    return titles.map((title, index) => {
      const own = items.filter(item => item.series!.title === title)
      const open = own.filter(item => item.unlock === 'open' || item.unlock === undefined).length
      // Without unlocks (Unity mini games by region) the series' own note says it: "300 XP ile açılır".
      const note = !own.some(item => item.unlock !== undefined) ? own[0].series!.note || t('{count} files', { count: own.length }) : [open ? t('{count} open to everyone', { count: open }) : '', own.length - open ? t('{count} unlock with stars', { count: own.length - open }) : ''].filter(Boolean).join(' · ')
      return { key: title, title, note, mark: { color: SERIES_COLORS[index % SERIES_COLORS.length], short: initials(title) }, series: true, items: own }
    })
  }
  return groups.map(group => ({ key: group.id, title: group.title, note: null, mark: { color: groupColor(group), short: group.short }, group: group.id, series: false, items: items.filter(item => item.group === group.id) })).filter(section => section.items.length)
}

function Swatch({ group }: { group?: Mark }) {
  return <span className="as-sw" style={{ '--c': groupColor(group) } as CSSProperties} aria-hidden="true">{group?.short || '•'}</span>
}
function LampCounts({ items, engine }: { items: CatalogItem[]; engine?: string }) {
  return <small className="as-lamp-counts">{lightCounts(items).map(([light, count]) => <i key={light} title={lightLabel(light, engine)}><Lamp color={LIGHTS[light].color} />{count}</i>)}</small>
}
function LampStats({ items, engine }: { items: CatalogItem[]; engine?: string }) {
  return <div className="as-lamp-stats">{lightCounts(items).map(([light, count]) => <div key={light} className="as-lamp-stat"><Lamp color={LIGHTS[light].color} size={16} /><div><b>{count.toLocaleString('tr-TR')}</b><span>{lightLong(light, engine)}</span></div></div>)}</div>
}

/** Kinds a page can be (the catalogue's own categories, without the file-only ones). */
const PAGE_KIND_SKIP = new Set(['badges-files', 'badge-textures', 'sources', 'settings', 'data'])
const pageKinds = (): PageKind[] => Object.entries(THEMES).filter(([id]) => !PAGE_KIND_SKIP.has(id)).map(([id, theme]) => ({ id, label: t(theme.label), icon: theme.icon, color: theme.color }))

export default function AssetsScreen({ entity }: { entity: WorkspaceEntity; entities?: WorkspaceEntity[] }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [chosenTab, setTab] = useState<Tab | null>(null)
  const fetchCatalog = useCallback(() => api<Catalog>(`/projects/${encodeURIComponent(entity.id)}/catalog`), [entity.id])
  const load = useCallback(() => {
    setLoading(true); setError('')
    return fetchCatalog().then(setCatalog).catch(value => setError(value instanceof Error ? value.message : String(value))).finally(() => setLoading(false))
  }, [fetchCatalog])
  useEffect(() => {
    let live = true
    fetchCatalog().then(value => { if (live) setCatalog(value) }).catch(value => { if (live) setError(value instanceof Error ? value.message : String(value)) }).finally(() => { if (live) setLoading(false) })
    return () => { live = false; stopTileSound() }
  }, [fetchCatalog])
  const pages = useAssetPages(entity.id)
  // A file an agent (or anyone) adds, changes or removes shows up without pressing Scan again.
  const reloadPages = pages.reload
  useEffect(() => onAssetsChanged(entity.id, () => { void fetchCatalog().then(setCatalog).catch(() => {}); void reloadPages() }), [entity.id, fetchCatalog, reloadPages])
  const kinds = useMemo(() => pageKinds(), [])
  const [pageId, setPageId] = useState<string | null>(assetPageFromHash)
  const selectPage = useCallback((id: string | null) => { setPageId(id); window.location.hash = assetPageHash(entity.id, id) }, [entity.id])
  useEffect(() => {
    const changed = () => { const id = assetPageFromHash(); setPageId(id); if (id) setTab('catalog') }
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])
  const [editing, setEditing] = useState<AssetPage | 'new' | null>(null)
  const [removing, setRemoving] = useState<AssetPage | null>(null)
  const openPage = pageId ? pages.list?.pages.find(page => page.id === pageId) : undefined
  useEffect(() => {
    if (!openPage || editing || removing) return
    const key = (event: KeyboardEvent) => { const target = event.target as HTMLElement | null; if (event.key === 'Escape' && !(target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) selectPage(null) }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [openPage, editing, removing, selectPage])
  // A project the catalogue cannot sort (the Workshop itself) opens on All files, as before, unless it has asset pages.
  const tab: Tab = chosenTab ?? (catalog && !catalog.supported && pages.list && !pages.list.pages.length ? 'files' : 'catalog')
  const tabs: { id: Tab; label: string }[] = [{ id: 'catalog', label: t(catalog && !catalog.supported ? 'Asset pages' : 'By game and category') }, { id: 'files', label: t('All files') }, { id: 'chain', label: t('Version chain') }, ...(entity.project?.kind === 'unity' ? [{ id: 'blender' as const, label: t('Blender → Unity') }] : [])]
  // The app's own rounded typeface (Baloo) for headings, when the project ships it.
  const pagesBlock = <PagesBlock list={pages.list} error={pages.error} kinds={kinds} onOpen={selectPage} onAdd={() => setEditing('new')} onOrder={pages.order} />
  const display = catalog?.items.find(item => item.kind === 'font' && /baloo.*(?:extra)?bold/i.test(item.name))
  const displayFamily = useFont(display)
  return <div className="assets-screen" aria-label={t('Assets')} style={displayFamily ? { '--as-fun': `"${displayFamily}"` } as CSSProperties : undefined}>
    <div className="as-tabs-row">
      <div className="as-tabs" role="tablist" aria-label={t('View')}>
        {tabs.map(item => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => { setTab(item.id); if (item.id !== 'catalog' && pageId) selectPage(null) }}>{item.label}</button>)}
      </div>
    </div>
    {tab === 'catalog' && (openPage && pages.list ? <PageView projectId={entity.id} list={pages.list} page={openPage} kind={kinds.find(kind => kind.id === openPage.category)} onHome={() => selectPage(null)} onEdit={() => setEditing(openPage)} onRemove={() => setRemoving(openPage)} />
      : catalog?.supported ? <CatalogView project={entity} catalog={catalog} loading={loading} reload={load} pagesBlock={pagesBlock} />
        : <div className="as-catalog">
          <header className="as-hero">
            <h1 className="as-h1">{'\u{1F3A8}'} {t('Assets')}</h1>
            <p className="as-lead">{t("{project}'s asset pages and files.", { project: entity.title })}</p>
          </header>
          {pagesBlock}
          {error ? <p className="as-note bad" role="alert">{error}</p>
            : !catalog ? <p className="as-note">{t('Reading the assets folder and the code…')}</p>
              : <section className="ap-block" aria-label={t('Files')}>
                <h2 className="ap-block-head">{'\u{1F5C2}\u{FE0F}'} {t('Files')}</h2>
                <div className="as-tiles">
                  <Tile color="#94A3B8" icon={'\u{1F5C3}\u{FE0F}'} title={t('All files')} meta={t('Every picture, model and sound in the project folder')} onOpen={() => setTab('files')} />
                  {entity.project?.kind === 'unity' && <Tile color="#93C5FD" icon={'\u{1F9CA}'} title={t('Blender → Unity')} meta={t('Models waiting to go into Unity')} onOpen={() => setTab('blender')} />}
                </div>
              </section>}
        </div>)}
    {tab === 'files' && <div className="as-plain"><h1 className="as-h1">{'\u{1F5C3}\u{FE0F}'} {t('All files')}</h1><AssetGallery entity={entity} /></div>}
    {tab === 'chain' && <div className="as-plain"><h1 className="as-h1">{'\u{1F517}'} {t('Version chain')}</h1><AssetChain entity={entity} /></div>}
    {tab === 'blender' && <div className="as-plain"><h1 className="as-h1">{'\u{1F9CA}'} {t('Blender → Unity')}</h1><BlenderBridge projectId={entity.id} /></div>}
    {editing && pages.list && <PageEditor projectId={entity.id} list={pages.list} page={editing === 'new' ? undefined : editing} kinds={kinds} onSave={pages.save} onClose={() => setEditing(null)} />}
    {removing && <PageRemove page={removing} onRemove={files => pages.remove(removing.id, files).then(() => { if (pageId === removing.id) selectPage(null) })} onClose={() => setRemoving(null)} />}
  </div>
}

// ── The catalogue ──

type View = 'game' | 'type'

/** Whether a file counts as unused: in a Unity project no scene of the build reaches it (only a test
 * scene, only a name in code or nothing at all); in an Expo app no code refers to it. */
const isUnused = (item: CatalogItem, engine?: string) => engine === 'unity' ? item.areas.length === 0 : !item.used

/** The catalogue without its unused files: they live only on the Unused page, not in their categories. */
function withoutUnused(full: Catalog): Catalog {
  const items = full.items.filter(item => !isUnused(item, full.engine))
  const groups = full.groups.map(group => {
    const own = items.filter(item => item.group === group.id)
    const categories = group.categories.map(category => ({ ...category, count: own.filter(item => item.category === category.id).length, unused: 0 })).filter(category => category.count > 0)
    return { ...group, count: own.length, unused: 0, categories }
  }).filter(group => group.count > 0)
  return { ...full, items, groups }
}

function CatalogView({ project, catalog: raw, loading, reload, pagesBlock }: { project: WorkspaceEntity; catalog: Catalog; loading: boolean; reload: () => Promise<unknown>; pagesBlock: ReactNode }) {
  const full = raw
  const catalog = useMemo(() => withoutUnused(full), [full])
  const unused = useMemo(() => full.items.filter(item => isUnused(item, full.engine)), [full])
  // One group only (a Unity town without per-game art): its kinds are the first level.
  const [view, setView] = useState<View>(() => raw.groups.length > 1 ? 'game' : 'type')
  // Assets › a game (or the shared files) › one category: each level a page of its own.
  const [shelf, setShelf] = useState<string | null>(null)
  const [page, setPage] = useState<{ category: string; game: string | null } | null>(null)
  // The red-lamp files on one page of their own.
  const [unusedOpen, setUnusedOpen] = useState(false)
  // Yeni eklenenler: files new or changed since the last look, on a page of their own.
  const [newsOpen, setNewsOpen] = useState(false)
  // Kontrol uyarıları: the files with findings, on a page of their own with the limits.
  const [checksOpen, setChecksOpen] = useState(false)
  const fresh = useMemo(() => new Map<string, Fresh>([...(raw.news?.added || []).map(entry => [entry.path, { kind: 'added', by: entry.by }] as const), ...(raw.news?.changed || []).map(entry => [entry.path, { kind: 'changed', by: entry.by }] as const)]), [raw.news])
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<{ path: string; list: CatalogItem[] } | null>(null)
  const games = useMemo(() => new Map(full.groups.map(item => [item.id, item.title])), [full.groups])
  const byPath = useMemo(() => new Map(full.items.map(item => [item.path, item])), [full.items])
  const groups = useMemo(() => new Map(full.groups.map(item => [item.id, item])), [full.groups])
  const needle = query.trim().toLocaleLowerCase('tr')
  const found = useMemo(() => needle ? full.items.filter(item => `${item.title} ${item.path} ${item.detail || ''} ${item.areas.map(area => area.screen).join(' ')}`.toLocaleLowerCase('tr').includes(needle)) : [], [full.items, needle])
  const pick = useAssetPick()
  const [deleting, setDeleting] = useState(false)
  // The cards the page on screen shows, for "select all shown"; the home page lists them only when searching.
  const [pageShown, setShown] = useState<string[]>([])
  const shownPaths = page || unusedOpen || newsOpen || checksOpen ? pageShown : shelf || !needle ? [] : found.map(item => item.path)
  const remove = async (paths: string[]) => {
    setDeleting(true)
    const gone = new Set(await deleteAssetFiles(project.id, paths).finally(() => setDeleting(false)))
    if (gone.size) { stopTileSound(); pick.clear(); await reload() }
    return gone
  }
  const removeOpened = async (item: CatalogItem, list: CatalogItem[]) => {
    const index = list.findIndex(other => other.path === item.path)
    const next = list.length > 1 ? list[(index + 1) % list.length].path : null
    if (!(await remove([item.path])).size) return
    setOpen(value => value && next ? { path: next, list: value.list.filter(other => other.path !== item.path) } : null)
  }
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.closest('.assets-screen')?.scrollTo({ top: 0 }) }, [page, shelf, unusedOpen, newsOpen, checksOpen])
  useEffect(() => {
    if (open || (!page && !shelf && !unusedOpen && !newsOpen && !checksOpen)) return
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.key === 'Escape' && !(target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) { if (page) setPage(null); else if (unusedOpen) setUnusedOpen(false); else if (newsOpen) setNewsOpen(false); else if (checksOpen) setChecksOpen(false); else setShelf(null) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [open, page, shelf, unusedOpen, newsOpen, checksOpen])
  const show = (path: string, list: CatalogItem[]) => setOpen({ path, list })
  const opened = open ? byPath.get(open.path) : undefined
  const openList = useMemo(() => open ? open.list.filter(other => byPath.has(other.path)) : [], [open, byPath])
  // Review states (Taslak, İnceleniyor, Onaylı) are kept in the game folder (.atolye/varlik-durumu.json).
  const { states, setState } = useAssetStates(project.id)
  const edit = async (item: CatalogItem, to: string) => {
    const { path: next } = await api<{ path: string }>(`/projects/${project.id}/files/rename`, { from: item.path, to })
    await reload()
    setOpen(value => value && { path: next, list: value.list.map(other => other.path === item.path ? { ...other, path: next } : other) })
  }
  const ctx = { states, catalog, games, groups, byPath, show, engine: catalog.engine, pick, setShown, fresh }
  const home = () => { setPage(null); setShelf(null); setUnusedOpen(false); setNewsOpen(false); setChecksOpen(false) }
  const unusedTile = unused.length > 0 && <UnusedTile count={unused.length} onOpen={() => setUnusedOpen(true)} />
  const newsTile = !!raw.news?.total && <NewsTile count={raw.news.total} onOpen={() => setNewsOpen(true)} />
  const flagged = useMemo(() => full.items.filter(item => item.findings?.length), [full])
  const checksTile = flagged.length > 0 && <ChecksTile count={flagged.length} onOpen={() => setChecksOpen(true)} />
  const markSeen = () => api(`/projects/${project.id}/asset-news/seen`, {}).then(() => reload()).then(home).catch(reportError)
  const shelfGroup = shelf ? groups.get(shelf) : undefined
  const tilesOf = (group: CatalogGroup) => <div className="as-tiles">
    {group.categories.map(category => <CategoryTile key={category.id} category={category.id} items={catalog.items.filter(item => item.group === group.id && item.category === category.id)} color={groupColor(group)} engine={catalog.engine} onOpen={() => setPage({ category: category.id, game: group.id })} />)}
  </div>

  return <div className={`as-catalog${pick.on ? ' picking' : ''}`} ref={box}>
    {checksOpen ? <ChecksPage ctx={ctx} items={flagged} limits={raw.limits || null} projectId={project.id} home={home} reload={reload} />
      : newsOpen && raw.news ? <NewsPage ctx={ctx} news={raw.news} home={home} onSeen={markSeen} />
      : unusedOpen ? <UnusedPage ctx={ctx} project={project} items={unused} home={home} />
      : page ? <CategoryPage key={page.category} ctx={ctx} project={project} category={page.category} initialGame={page.game} shelf={shelfGroup} home={home} back={() => setPage(null)} />
      : shelfGroup ? <div className="as-page" style={{ '--c': groupColor(shelfGroup) } as CSSProperties}>
        <nav className="as-crumbs" aria-label={t('Where you are')}>
          <button type="button" className="as-back" onClick={home} aria-label={t('Back')} title={t('Back')}><Icon name="back" size={15} /></button>
          <button type="button" className="as-crumb" onClick={home}>{'\u{1F3A8}'} {t('Assets')}</button><span aria-hidden="true">›</span><span className="as-crumb" aria-current="page">{shelfGroup.title}</span>
        </nav>
        <header className="as-shelf-head">
          <GroupMark ctx={ctx} group={shelfGroup} />
          <div><h1 className="as-h1">{shelfGroup.title}</h1><p className="as-muted">{t(shelfGroup.kind === 'game' ? 'Game' : 'Shared assets')} · {t('{count} files', { count: shelfGroup.count })}<LampCounts items={catalog.items.filter(item => item.group === shelfGroup.id)} engine={catalog.engine} /></p></div>
        </header>
        {tilesOf(shelfGroup)}
      </div>
      : <>
        <header className="as-hero">
          <h1 className="as-h1">{'\u{1F3A8}'} {t('Assets')}</h1>
          <p className="as-lead">{t("{project}'s asset pages, then its pictures, sounds and fonts sorted by game and by kind.", { project: project.title })}</p>
        </header>
        {pagesBlock}
        <h2 className="ap-block-head">{'\u{1F5C2}\u{FE0F}'} {t('Files')}<em>{t('{count} files', { count: full.items.length.toLocaleString('tr-TR') })}</em></h2>
        <div className="as-summary">
          <span><b>{full.items.length.toLocaleString('tr-TR')}</b>{t('Assets')}</span>
          <span><b>{catalog.gameCount ?? catalog.groups.filter(group => group.kind === 'game').length}</b>{t('Games')}</span>
          {lightCounts(full.items).map(([light, count]) => <span key={light} title={lightLong(light, catalog.engine)}><Lamp color={LIGHTS[light].color} /><b>{count.toLocaleString('tr-TR')}</b>{lightLabel(light, catalog.engine)}</span>)}
        </div>
        <div className="as-bar">
          <div className="as-seg" role="group" aria-label={t('View')}>
            <button type="button" aria-pressed={view === 'game'} onClick={() => setView('game')}>{'\u{1F3AE}'} {t('By game')}</button>
            <button type="button" aria-pressed={view === 'type'} onClick={() => setView('type')}>{'\u{1F5C2}\u{FE0F}'} {t('By kind')}</button>
          </div>
          <span className="as-sp" />
          <label className="as-search"><Icon name="search" size={14} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Search name, file or screen')} aria-label={t('Search name, file or screen')} /></label>
          <button type="button" className="as-icon-button" onClick={() => void reload()} disabled={loading} title={t('Scan again')} aria-label={t('Scan again')}><Icon name="refresh" size={15} /></button>
          {(needle || pick.on) && <PickToggle pick={pick} className="asset-pick-toggle" />}
        </div>
        {full.truncated && <p className="as-note">{t('This project has more files than the catalogue lists. Search to narrow it down.')}</p>}
        {needle ? <CardGrid ctx={ctx} items={found} showGame empty={t('Nothing matches this search.')} />
          : view === 'game' ? <div className="as-tiles groups">{newsTile}{catalog.groups.map(group => <GroupTile key={group.id} ctx={ctx} group={group} onOpen={() => setShelf(group.id)} />)}<RewardTile project={project} />{checksTile}{unusedTile}</div>
            : <div className="as-tiles">{newsTile}<RewardTile project={project} />{[...new Set(catalog.groups.flatMap(group => group.categories.map(category => category.id)))].sort((a, b) => Object.keys(THEMES).indexOf(a) - Object.keys(THEMES).indexOf(b)).map(id => <CategoryTile key={id} category={id} items={catalog.items.filter(item => item.category === id)} color={themeOf(id).color} engine={catalog.engine} onOpen={() => setPage({ category: id, game: null })} />)}{checksTile}{unusedTile}</div>}
      </>}
    <PickBar pick={pick} shown={shownPaths} busy={deleting} onDelete={() => void remove([...pick.picked])} onSend={() => sendToChat([...pick.picked].map(path => joinPath(catalog.root, path)))} />
    {open && opened && <AssetDetail projectId={project.id} by={fresh.get(opened.path)?.by} item={opened} root={full.root} games={games} engine={catalog.engine} list={openList} review={states[opened.path]?.state} onReview={state => void setState(opened.path, state)} onRename={to => edit(opened, to)} onDelete={() => void removeOpened(opened, openList)} onStep={path => setOpen(value => value && { ...value, path })} onClose={() => setOpen(null)} />}
  </div>
}

interface Ctx { states: AssetStates; catalog: Catalog; games: Map<string, string>; groups: Map<string, CatalogGroup>; byPath: Map<string, CatalogItem>; show: (path: string, list: CatalogItem[]) => void; engine?: string; pick: AssetPick; setShown: (paths: string[]) => void; fresh: Map<string, Fresh> }

/** Tells the catalogue which cards this page shows, for "select all shown". */
function useShown(ctx: Ctx, items: CatalogItem[]) {
  const key = items.map(item => item.path).join('\n')
  const { setShown } = ctx
  useEffect(() => setShown(key ? key.split('\n') : []), [key, setShown])
}

/** The small button every level is made of: one picture (or the emoji), a name, one line under it. */
function Tile({ color, icon, art, cover, round, title, meta, hint, category, className, onOpen }: { color: string; icon: ReactNode; art?: string; cover?: boolean; round?: boolean; title: string; meta: ReactNode; hint?: string; category?: string; className?: string; onOpen: () => void }) {
  const [broken, setBroken] = useState<string | null>(null)
  return <button type="button" className={`as-tile${className ? ` ${className}` : ''}`} data-category={category} style={{ '--c': color } as CSSProperties} onClick={onOpen} title={hint}>
    <span className={`as-tile-art${cover ? ' cover' : ''}${round ? ' round' : ''}`} aria-hidden="true">
      {art && broken !== art ? <img src={art} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(art)} /> : <span className="as-tile-glyph">{icon}</span>}
    </span>
    <span className="as-tile-body"><strong>{title}</strong><span className="as-tile-meta">{meta}</span></span>
    <span className="as-tile-go" aria-hidden="true">›</span>
  </button>
}

/** The shared files or a game, as one button on the Assets home: its logo or card, name and size. */
function GroupTile({ ctx, group, onOpen }: { ctx: Ctx; group: CatalogGroup; onOpen: () => void }) {
  const cover = group.cover ? ctx.byPath.get(group.cover)?.url : undefined
  return <Tile color={groupColor(group)} icon={<Swatch group={group} />} art={cover} cover={group.kind === 'game'} title={group.title} onOpen={onOpen}
    meta={<>{t(group.kind === 'game' ? 'Game' : 'Shared assets')} · {t('{count} files', { count: group.count.toLocaleString('tr-TR') })}</>} />
}

/** The group's picture on its own page, larger. */
function GroupMark({ ctx, group }: { ctx: Ctx; group: CatalogGroup }) {
  const cover = group.cover ? ctx.byPath.get(group.cover)?.url : undefined
  return <span className={`as-shelf-mark${group.kind === 'game' ? ' cover' : ''}`} aria-hidden="true">{cover ? <img src={cover} alt="" draggable={false} /> : <Swatch group={group} />}</span>
}

/** The Reward Map lives inside Assets (layout B has no tab for it): one button, shown only when
 * the project has a reward map. */
function RewardTile({ project }: { project: WorkspaceEntity }) {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    let live = true
    api<{ available: boolean }>(`/projects/${encodeURIComponent(project.id)}/rewards`).then(value => { if (live) setAvailable(!!value.available) }, () => {})
    return () => { live = false }
  }, [project.id])
  if (!available) return null
  return <Tile color="#f2a03d" icon={'\u{1F5FA}\u{FE0F}'} title={t('Reward Map')} meta={t('What stars and tasks unlock')} onOpen={() => { location.hash = entityHash(project.id, REWARDS_STEP) }} />
}

/** Files nothing refers to, gathered on one page so they can be checked; the page only lists them. */
function UnusedTile({ count, onOpen }: { count: number; onOpen: () => void }) {
  return <Tile color={LIGHTS.red.color} icon={<Lamp color={LIGHTS.red.color} size={18} />} title={t('Unused files')} meta={t('{count} files', { count })} onOpen={onOpen} />
}

function UnusedPage({ ctx, project, items, home }: { ctx: Ctx; project: WorkspaceEntity; items: CatalogItem[]; home: () => void }) {
  const categories = [...new Set(items.map(item => item.category))].sort((a, b) => Object.keys(THEMES).indexOf(a) - Object.keys(THEMES).indexOf(b))
  useShown(ctx, items)
  return <div className="as-page" style={{ '--c': LIGHTS.red.color } as CSSProperties}>
    <nav className="as-crumbs" aria-label={t('Where you are')}>
      <button type="button" className="as-back" onClick={home} aria-label={t('Back')} title={t('Back')}><Icon name="back" size={15} /></button>
      <button type="button" className="as-crumb" onClick={home}>{'\u{1F3A8}'} {t('Assets')}</button><span aria-hidden="true">›</span><span className="as-crumb" aria-current="page">{t('Unused files')}</span>
    </nav>
    <header className="as-hero">
      <h1 className="as-h1"><span className="as-h1-icon" aria-hidden="true"><Lamp color={LIGHTS.red.color} size={20} /></span>{t('Unused files')}</h1>
      <p className="as-lead">{t(ctx.engine === 'unity' ? 'No scene in the build of {project} uses these {count} files: only a test scene, only a name in code, or nothing at all. They are only listed here; nothing has been deleted or moved on disk.' : 'No code of {project} refers to these {count} files. They are only listed here; nothing has been deleted.', { project: project.title, count: items.length })}</p>
    </header>
    <div className="as-bar"><span className="as-sp" /><PickToggle pick={ctx.pick} className="asset-pick-toggle" /></div>
    {categories.map(category => {
      const own = items.filter(item => item.category === category)
      const theme = themeOf(category)
      return <section key={category} className="as-sec" style={{ '--c': theme.color } as CSSProperties}>
        <h2><span className="as-sw" style={{ '--c': theme.color } as CSSProperties} aria-hidden="true">{theme.icon}</span>{t(theme.label)}<em>{t('{count} files', { count: own.length })}</em></h2>
        {LIGHT_ORDER.filter(light => own.some(item => lightOf(item) === light)).map(light => <div key={light} className="as-sub">
          <h3><Lamp color={LIGHTS[light].color} />{lightLong(light, ctx.engine)}<em>· {own.filter(item => lightOf(item) === light).length}</em></h3>
          <CardGrid ctx={ctx} items={own.filter(item => lightOf(item) === light)} shape={theme.shape} showGame={ctx.groups.size > 1} list={items} />
        </div>)}
      </section>
    })}
    <p className="as-foot">{t('A file can still be picked at run time by a name the code builds; check before deleting anything.')}</p>
  </div>
}

function ChecksTile({ count, onOpen }: { count: number; onOpen: () => void }) {
  return <Tile color={LIGHTS.amber.color} icon={'\u{26A0}\u{FE0F}'} title={t('Check warnings')} meta={t('{count} files', { count })} onOpen={onOpen} />
}

const LIMIT_FIELDS: { key: keyof Limits; label: string; unit: string }[] = [
  { key: 'imageSide', label: 'Picture side', unit: 'px' }, { key: 'imageKb', label: 'Picture file', unit: 'KB' }, { key: 'audioKb', label: 'Sound file', unit: 'KB' },
  { key: 'modelTriangles', label: 'Model triangles', unit: '' }, { key: 'textureSide', label: 'Model texture side', unit: 'px' },
]

/** Files over the project's limits or missing a file, by kind, and the limits themselves to change. */
function ChecksPage({ ctx, items, limits, projectId, home, reload }: { ctx: Ctx; items: CatalogItem[]; limits: Limits | null; projectId: string; home: () => void; reload: () => Promise<unknown> }) {
  useShown(ctx, items)
  const [draft, setDraft] = useState<Limits | null>(limits)
  const [saving, setSaving] = useState(false)
  const categories = [...new Set(items.map(item => item.category))].sort((a, b) => Object.keys(THEMES).indexOf(a) - Object.keys(THEMES).indexOf(b))
  const save = () => { if (!draft) return; setSaving(true); api(`/projects/${projectId}/asset-limits`, draft).then(() => reload()).catch(reportError).finally(() => setSaving(false)) }
  return <div className="as-page" style={{ '--c': LIGHTS.amber.color } as CSSProperties}>
    <nav className="as-crumbs" aria-label={t('Where you are')}>
      <button type="button" className="as-back" onClick={home} aria-label={t('Back')} title={t('Back')}><Icon name="back" size={15} /></button>
      <button type="button" className="as-crumb" onClick={home}>{'\u{1F3A8}'} {t('Assets')}</button><span aria-hidden="true">›</span><span className="as-crumb" aria-current="page">{t('Check warnings')}</span>
    </nav>
    <header className="as-hero">
      <h1 className="as-h1">{'\u{26A0}\u{FE0F}'} {t('Check warnings')}</h1>
      <p className="as-lead">{t('Files larger than the limits below, and models missing a texture. Nothing is changed on disk; the limits are yours to set.')}</p>
    </header>
    {draft && <form className="as-limits" onSubmit={event => { event.preventDefault(); save() }}>
      {LIMIT_FIELDS.map(field => <label key={field.key}><span>{t(field.label)}</span><input type="number" min={1} value={draft[field.key]} onChange={event => setDraft({ ...draft, [field.key]: Number(event.target.value) })} /><em>{field.unit || ' '}</em></label>)}
      <button type="submit" className="as-text-button" disabled={saving}>{t('Save limits')}</button>
    </form>}
    {categories.map(category => {
      const own = items.filter(item => item.category === category)
      const theme = themeOf(category)
      return <section key={category} className="as-sec" style={{ '--c': theme.color } as CSSProperties}>
        <h2><span className="as-sw" style={{ '--c': theme.color } as CSSProperties} aria-hidden="true">{theme.icon}</span>{t(theme.label)}<em>{t('{count} files', { count: own.length })}</em></h2>
        <CardGrid ctx={ctx} items={own} shape={theme.shape} showGame={ctx.groups.size > 1} list={items} />
      </section>
    })}
    {!items.length && <p className="as-muted">{t('No file crosses the limits now.')}</p>}
  </div>
}

function NewsTile({ count, onOpen }: { count: number; onOpen: () => void }) {
  return <Tile color={NEWS_COLOR} icon={'\u{1F195}'} title={t('New since your last look')} meta={t('{count} files', { count })} onOpen={onOpen} />
}

/** New and changed files since the last "seen", newest first, each with the chat and to-do item that wrote it. */
function NewsPage({ ctx, news, home, onSeen }: { ctx: Ctx; news: News; home: () => void; onSeen: () => void }) {
  const added = news.added.map(entry => ctx.byPath.get(entry.path)).filter((item): item is CatalogItem => !!item)
  const changed = news.changed.map(entry => ctx.byPath.get(entry.path)).filter((item): item is CatalogItem => !!item)
  const all = [...added, ...changed]
  useShown(ctx, all)
  const since = new Date(news.since).toLocaleString('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
  return <div className="as-page" style={{ '--c': NEWS_COLOR } as CSSProperties}>
    <nav className="as-crumbs" aria-label={t('Where you are')}>
      <button type="button" className="as-back" onClick={home} aria-label={t('Back')} title={t('Back')}><Icon name="back" size={15} /></button>
      <button type="button" className="as-crumb" onClick={home}>{'\u{1F3A8}'} {t('Assets')}</button><span aria-hidden="true">›</span><span className="as-crumb" aria-current="page">{t('New since your last look')}</span>
    </nav>
    <header className="as-hero">
      <h1 className="as-h1">{'\u{1F195}'} {t('New since your last look')}</h1>
      <p className="as-lead">{t('Files added or changed since {since}. A file a chat wrote names that chat and its to-do item.', { since })}</p>
    </header>
    <div className="as-bar"><span className="as-sp" /><button type="button" className="as-text-button" onClick={onSeen}>{'\u{2705}'} {t('Mark all as seen')}</button></div>
    {added.length > 0 && <section className="as-sec"><h2>{t('Added')}<em>{t('{count} files', { count: added.length })}</em></h2><CardGrid ctx={ctx} items={added} showGame={ctx.groups.size > 1} list={all} /></section>}
    {changed.length > 0 && <section className="as-sec"><h2>{t('Changed')}<em>{t('{count} files', { count: changed.length })}</em></h2><CardGrid ctx={ctx} items={changed} showGame={ctx.groups.size > 1} list={all} /></section>}
    {news.removed.length > 0 && <section className="as-sec"><h2>{t('Deleted')}<em>{t('{count} files', { count: news.removed.length })}</em></h2><ul className="as-removed-list">{news.removed.map(file => <li key={file} title={file}><code>{file}</code></li>)}</ul></section>}
  </div>
}

/** The project's asset pages as buttons, dragged to reorder, and one more to add a page. */
function PagesBlock({ list, error, kinds, onOpen, onAdd, onOrder }: { list: AssetPageList | null; error: string; kinds: PageKind[]; onOpen: (id: string) => void; onAdd: () => void; onOrder: (ids: string[]) => void }) {
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  if (!list) return error ? <p className="as-note bad" role="alert">{error}</p> : null
  const drop = (target: string) => {
    if (drag && drag !== target) { const ids = list.pages.map(page => page.id); const from = ids.indexOf(drag), to = ids.indexOf(target); ids.splice(from, 1); ids.splice(to, 0, drag); onOrder(ids) }
    setDrag(null); setOver(null)
  }
  return <section className="ap-block" aria-label={t('Asset pages')}>
    <h2 className="ap-block-head">{'\u{1F4D1}'} {t('Asset pages')}<em>{t('{count} pages', { count: list.pages.length })}</em></h2>
    <div className="as-tiles">
      {list.pages.map(page => {
        const kind = kinds.find(item => item.id === page.category)
        return <div key={page.id} className={`ap-tile-wrap${drag === page.id ? ' dragging' : ''}${over === page.id && drag !== page.id ? ' over' : ''}`} style={{ '--c': kind?.color || PLATFORM_COLOR } as CSSProperties} draggable={list.pages.length > 1}
          onDragStart={event => { setDrag(page.id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', page.id) }}
          onDragOver={event => { if (drag) { event.preventDefault(); setOver(page.id) } }} onDragLeave={() => setOver(value => value === page.id ? null : value)}
          onDrop={event => { event.preventDefault(); drop(page.id) }} onDragEnd={() => { setDrag(null); setOver(null) }}>
          <Tile color={kind?.color || PLATFORM_COLOR} icon={page.icon} art={page.cover ? pageUrl(list, page.cover) : undefined} round={page.category === 'avatars'} title={page.title} hint={page.description || undefined} category={page.category || undefined} onOpen={() => onOpen(page.id)}
            meta={<>{page.summary ? <PageSummary summary={page.summary} /> : <span className="ap-meta-text">{page.description || (kind ? t('{name} page', { name: kind.label }) : t('Asset page'))}</span>}{page.missing ? <span className="ap-flag bad">{t('File missing')}</span> : page.found ? <span className="ap-flag" title={t('Found in the project folder; edit it to keep it on the list.')}>{t('Newly found')}</span> : null}</>} />
        </div>
      })}
      <Tile className="ap-add" color={PLATFORM_COLOR} icon={<Icon name="plus" size={20} />} title={t('Add page')} meta={t('A new page, or one already in the folder')} onOpen={onAdd} />
    </div>
    {!list.pages.length && <p className="ap-empty">{t('This project has no asset page yet. An asset page shows one kind of the game’s assets (avatars, nameplates, badges…) as cards, each opening its details. Add one, or put a folder with an index.html in workspace/{folder}/ and it is found on its own.', { folder: list.base })}</p>}
  </section>
}

/** One line on a page's card: its assets, how many are approved, warnings and those not in Unity yet. */
function PageSummary({ summary }: { summary: NonNullable<AssetPage['summary']> }) {
  return <span className="ap-summary">
    <span className={`ap-flag${summary.approved ? ' ok' : ''}`} title={t('{approved} of {count} assets approved', { approved: summary.approved, count: summary.total })}>{t('{approved}/{count} approved', { approved: summary.approved, count: summary.total })}</span>
    {summary.warnings > 0 && <span className="ap-flag warn">{t('{count} warnings', { count: summary.warnings })}</span>}
    {summary.notInUnity > 0 && <span className="ap-flag unity" title={t('Latest look not in Unity yet')}>{t('{count} not in Unity', { count: summary.notInUnity })}</span>}
  </span>
}

/** A category as a button: one of its pictures, its name, count and state lamps. */
function CategoryTile({ category, items, color, engine, onOpen }: { category: string; items: CatalogItem[]; color: string; engine?: string; onOpen: () => void }) {
  const theme = themeOf(category)
  const picture = items.find(item => item.kind === 'image')?.url || items.find(item => item.previewUrl)?.previewUrl
  return <Tile color={color} icon={theme.icon} art={picture} cover={theme.shape === 'portrait'} round={theme.shape === 'round'} title={t(theme.label)} category={category} onOpen={onOpen}
    meta={<>{t('{count} files', { count: items.length })}<LampCounts items={items} engine={engine} /></>} />
}

function CategoryPage({ ctx, project, category, initialGame, shelf, home, back }: { ctx: Ctx; project: WorkspaceEntity; category: string; initialGame: string | null; shelf?: CatalogGroup; home: () => void; back: () => void }) {
  const theme = themeOf(category)
  const all = useMemo(() => ctx.catalog.items.filter(item => item.category === category), [ctx.catalog.items, category])
  const present = ctx.catalog.groups.filter(group => all.some(item => item.group === group.id))
  const [game, setGame] = useState<string | null>(initialGame && present.some(group => group.id === initialGame) ? initialGame : null)
  const [light, setLight] = useState<Light | null>(null)
  const [query, setQuery] = useState('')
  const needle = query.trim().toLocaleLowerCase('tr')
  const shown = all.filter(item => (!game || item.group === game) && (!light || lightOf(item) === light) && (!needle || `${item.title} ${item.path} ${item.detail || ''}`.toLocaleLowerCase('tr').includes(needle)))
  const scope = game ? all.filter(item => item.group === game) : all
  useShown(ctx, shown)
  const style = { '--c': theme.color } as CSSProperties
  const crumbs = <nav className="as-crumbs" aria-label={t('Where you are')}>
    <button type="button" className="as-back" onClick={back} aria-label={t('Back')} title={t('Back')}><Icon name="back" size={15} /></button>
    <button type="button" className="as-crumb" onClick={home}>{'\u{1F3A8}'} {t('Assets')}</button><span aria-hidden="true">›</span>
    {shelf && <><button type="button" className="as-crumb" onClick={back}>{shelf.title}</button><span aria-hidden="true">›</span></>}
    <span className="as-crumb" aria-current="page">{theme.icon} {t(theme.label)}</span>
  </nav>
  const sectioned = game ? present.filter(group => group.id === game) : present
  return <div className="as-page" style={style}>
    {crumbs}
    <header className="as-hero">
      <h1 className="as-h1"><span className="as-h1-icon" aria-hidden="true">{theme.icon}</span>{t(theme.label)}</h1>
      <p className="as-lead">{t(theme.lead)} {t('{count} files in {games}.', { count: all.length, games: present.map(group => group.title).join(', ') })}</p>
    </header>
    <LampStats items={scope} engine={ctx.engine} />
    <div className="as-bar">
      {present.length > 1 && <div className="as-seg" role="group" aria-label={t('Game')}>
        <button type="button" aria-pressed={!game} onClick={() => setGame(null)}>{t('All')}</button>
        {present.map(group => <button key={group.id} type="button" aria-pressed={game === group.id} onClick={() => setGame(group.id)} title={group.title}><Lamp color={groupColor(group)} />{group.kind === 'game' ? group.title : t('Platform')}</button>)}
      </div>}
      {lightCounts(scope).length > 1 && <div className="as-seg" role="group" aria-label={t('State')}>
        <button type="button" aria-pressed={!light} onClick={() => setLight(null)}>{t('All')}</button>
        {lightCounts(scope).map(([value]) => <button key={value} type="button" aria-pressed={light === value} onClick={() => setLight(value)}><Lamp color={LIGHTS[value].color} />{lightLabel(value, ctx.engine)}</button>)}
      </div>}
      <span className="as-sp" />
      <label className="as-search"><Icon name="search" size={14} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Search in {name}', { name: t(theme.label) })} aria-label={t('Search in {name}', { name: t(theme.label) })} /></label>
      <PickToggle pick={ctx.pick} className="asset-pick-toggle" />
    </div>
    {!shown.length ? <p className="as-note">{t('Nothing matches this filter.')}</p>
      : sectionsOf(shown, sectioned).map(section => {
        // Inside a series (avatars) the cards are split by who they are; elsewhere by the theme's grouping.
        const split = section.series && section.items.some(item => item.gender) ? genderOf : theme.sub
        const subs = new Map<string, { label: string; items: CatalogItem[] }>()
        for (const item of section.items) { const [key, label] = split ? split(item) : ['', '']; subs.set(key, { label, items: [...(subs.get(key)?.items || []), item] }) }
        const ordered = [...subs.entries()].sort(([a], [b]) => a.localeCompare(b, 'tr'))
        return <section key={section.key} className="as-sec" style={{ '--c': section.mark.color } as CSSProperties}>
          <h2><Swatch group={section.mark} />{section.title}<em>{section.note || t('{count} files', { count: section.items.length })}</em><LampCounts items={section.items} engine={ctx.engine} /></h2>
          {ordered.map(([key, sub]) => <div key={key} className="as-sub">
            {sub.label && <h3><span className="as-dot" style={{ '--c': section.series ? section.mark.color : theme.color } as CSSProperties} />{sub.label}<em>· {sub.items.length}</em></h3>}
            <CardGrid ctx={ctx} items={section.series ? [...sub.items].sort(byUnlock) : sub.items} shape={theme.shape} here={section.group} list={shown} tint={section.series ? section.mark.color || undefined : undefined} />
          </div>)}
        </section>
      })}
    <p className="as-foot">{ctx.engine === 'unity' ? t('Usage is read from the scenes, assets and code of {project} without AI; a scene counts when it, or something it holds, points at the file.', { project: project.title }) : t('Usage is read from the code of {project} without AI; a file picked at run time may show more screens than it really appears on.', { project: project.title })}</p>
  </div>
}

// ── Cards ──

function CardGrid({ ctx, items, shape, here, showGame, list, empty, tint }: { ctx: Ctx; items: CatalogItem[]; shape?: Shape; here?: string; showGame?: boolean; list?: CatalogItem[]; empty?: string; tint?: string }) {
  const [limit, setLimit] = useState(PAGE)
  if (!items.length) return <p className="as-note">{empty}</p>
  return <>
    <div className={`as-cards${shape ? ` ${shape}` : ''}`}>{items.slice(0, limit).map(item => <GlowCard key={item.path} ctx={ctx} item={item} shape={shape || (item.kind === 'image' ? 'contain' : 'wide')} here={here} showGame={showGame} tint={tint} onOpen={() => ctx.pick.on ? ctx.pick.toggle(item.path) : ctx.show(item.path, list || items)} />)}</div>
    {items.length > limit && <div className="as-more"><button type="button" className="as-chip" onClick={() => setLimit(value => value + PAGE)}>{t('Show more ({count} left)', { count: items.length - limit })}</button></div>}
  </>
}

/** One file as a card, its edge glowing by state: lamp, art, name, facts and the screens that show it. */
function GlowCard({ ctx, item, shape, here, showGame, tint, onOpen }: { ctx: Ctx; item: CatalogItem; shape: Shape; here?: string; showGame?: boolean; tint?: string; onOpen: () => void }) {
  const state = LIGHTS[lightOf(item)]
  const group = ctx.groups.get(item.group)
  const theme = themeOf(item.category)
  const areas = byNearness(item.areas, item.group)
  const chips: ReactNode[] = []
  if (item.art === 'missing') chips.push(<span key="a" className="as-pill warn" title={item.archived || ''}>{item.archived ? `\u{1F4E6} ${t('Picture archived')}` : `\u{26A0}\u{FE0F} ${t('Picture missing')}`}</span>)
  if (item.art === 'none') chips.push(<span key="a" className="as-pill">{`\u{1F3A8} ${t('No picture yet')}`}</span>)
  if (item.unlock) chips.push(<span key="u" className="as-pill gold">{item.unlock === 'open' ? `\u{1F513} ${t('Open')}` : `\u{2B50} ${item.unlock}`}</span>)
  if (item.width) chips.push(<span key="d" className="as-pill">{item.width}×{item.height}</span>)
  chips.push(<span key="s" className="as-pill">{bytes(item.size)}</span>)
  const review = ctx.states[item.path]?.state
  if (review) chips.unshift(<span key="r" className={`as-pill review-${review}`}>{t(REVIEW.find(([id]) => id === review)?.[1] || '')}</span>)
  const fresh = ctx.fresh.get(item.path)
  if (item.findings?.length) chips.unshift(<span key="f" className="as-pill warn" title={item.findings.join('\n')}>{`\u{26A0}\u{FE0F} ${t('{n} warnings', { n: item.findings.length })}`}</span>)
  if (fresh) chips.unshift(<span key="n" className={`as-pill fresh-${fresh.kind}`}>{fresh.kind === 'added' ? `\u{1F195} ${t('New')}` : `\u{270F}\u{FE0F} ${t('Changed')}`}</span>)
  const picked = ctx.pick.on && ctx.pick.picked.has(item.path)
  return <div className={`as-glow${picked ? ' picked' : ''}`} data-kind={item.kind} data-shape={shape} style={{ '--c': state.color, '--g': tint || groupColor(group) } as CSSProperties} draggable onDragStart={event => dragFiles(event, menuPaths(ctx.catalog.root, item.path, ctx.pick))} onContextMenu={event => openFileMenu(event, menuPaths(ctx.catalog.root, item.path, ctx.pick))}>
    {ctx.pick.on && <PickMark on={picked} />}
    <button type="button" className="as-glow-open" onClick={onOpen} title={item.path} aria-label={ctx.pick.on ? item.title : t('Open {name}', { name: item.title })} aria-pressed={ctx.pick.on ? picked : undefined}>
      <span className="as-glow-top"><Lamp color={state.color} /><b>{lightLabel(lightOf(item), ctx.engine)}</b>{showGame && group && <span className="as-glow-game"><Swatch group={group} /></span>}</span>
      <span className="as-art"><Art item={item} icon={theme.icon} /></span>
      <span className="as-name">{item.title}</span>
      <span className="as-pills">{chips}</span>
      {item.detail && <span className="as-cond">{item.detail}</span>}
      {fresh?.by && <span className="as-cond as-by" title={fresh.by.item || fresh.by.name}>{'\u{1F916}'} {fresh.by.item || fresh.by.name}</span>}
      {areas.length > 0 && <span className="as-areas">{areas.slice(0, 2).map(area => <em key={area.file} className="as-tag" title={area.file}>{areaLabel(area, ctx.games, here)}</em>)}{areas.length > 2 && <em className="as-tag more">+{areas.length - 2}</em>}</span>}
    </button>
    {item.kind === 'audio' && <PlayButton item={item} />}
  </div>
}

function Art({ item, icon }: { item: CatalogItem; icon: string }) {
  const [broken, setBroken] = useState(false)
  if (item.kind === 'image' && !broken) return <img src={item.url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} />
  if (item.previewUrl && !broken) return <img src={item.previewUrl} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} />
  // A Unity definition without a picture: its emoji on its own colour (a building's Color).
  if (item.color) return <span className="as-art-glyph tinted" style={{ '--tint': item.color } as CSSProperties}><span>{icon}</span></span>
  if (item.kind === 'font') return <FontSample item={item} text="Aa Çç Ğğ" />
  if (item.kind === 'audio') return <span className="as-art-glyph audio"><span>{icon}</span><WaveGlyph /></span>
  if (item.kind === 'data') return <span className="as-art-glyph"><span>{icon}</span><small>.{item.ext}</small></span>
  return <span className="as-art-glyph"><span>{icon}</span></span>
}

function WaveGlyph() {
  return <svg viewBox="0 0 64 32" width="64" height="32" aria-hidden="true">{[6, 14, 22, 10, 26, 18, 8, 20, 28, 12, 16, 6].map((height, index) => <rect key={index} x={2 + index * 5} y={16 - height / 2} width="3" height={height} rx="1.5" fill="currentColor" />)}</svg>
}

function FontSample({ item, text, style }: { item: CatalogItem; text: string; style?: CSSProperties }) {
  const family = useFont(item)
  return <span className="as-font-sample" style={{ ...style, fontFamily: family ? `"${family}", var(--font-body)` : undefined }}>{text}</span>
}

function PlayButton({ item }: { item: CatalogItem }) {
  const [playing, setPlaying] = useState<string | null>(null)
  useEffect(() => onTileSound(setPlaying), [])
  const on = playing === item.url
  return <button type="button" className="as-play" onClick={event => { event.stopPropagation(); toggleTileSound(item.url) }} aria-label={on ? t('Pause {name}', { name: item.title }) : t('Play {name}', { name: item.title })} title={on ? t('Pause') : t('Play')}>
    <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path d={on ? 'M7 5h3v14H7zM14 5h3v14h-3z' : 'M8 5v14l11-7z'} fill="currentColor" /></svg>
  </button>
}

// ── Review states ──

const REVIEW: [string, string][] = [['draft', 'Draft'], ['review', 'In review'], ['approved', 'Approved asset']]
type AssetStates = Record<string, { state: string; by?: string; at?: string }>

function useAssetStates(projectId: string) {
  const [states, setStates] = useState<AssetStates>({})
  useEffect(() => {
    let live = true
    api<AssetStates>(`/projects/${projectId}/asset-states`).then(value => { if (live) setStates(value) }).catch(() => {})
    return () => { live = false }
  }, [projectId])
  const setState = (path: string, state: string | null) => api<AssetStates>(`/projects/${projectId}/asset-states`, { path, state }).then(setStates).catch(reportError)
  return { states, setState }
}

/** The file's name and folder, relative to the project; saving renames or moves it (its .meta goes along). */
function RenameForm({ path, onRename }: { path: string; onRename: (to: string) => Promise<void> }) {
  const [value, setValue] = useState(path)
  const [busy, setBusy] = useState(false)
  const changed = value.trim() && value.trim() !== path
  return <form className="as-rename" onSubmit={event => { event.preventDefault(); if (!changed) return; setBusy(true); onRename(value.trim()).catch(reportError).finally(() => setBusy(false)) }}>
    <label>{t('Name and folder')}<input value={value} onChange={event => setValue(event.target.value)} spellCheck={false} /></label>
    {changed && <button type="submit" className="as-text-button" disabled={busy}>{busy ? t('Saving…') : t('Rename / move')}</button>}
  </form>
}

// ── One file, opened ──

function AssetDetail({ projectId, by, item, root, games, engine, list, review, onReview, onRename, onDelete, onStep, onClose }: { projectId: string; by?: NewsBy; item: CatalogItem; root: string; games: Map<string, string>; engine?: string; list: CatalogItem[]; review?: string; onReview: (state: string | null) => void; onRename: (to: string) => Promise<void>; onDelete: () => void; onStep: (path: string) => void; onClose: () => void }) {
  const unity = engine === 'unity'
  const index = list.findIndex(other => other.path === item.path)
  const step = useCallback((by: number) => { if (index >= 0 && list.length > 1) onStep(list[(index + by + list.length) % list.length].path) }, [index, list, onStep])
  const closeRef = useRef(onClose), stepRef = useRef(step)
  useEffect(() => { closeRef.current = onClose; stepRef.current = step })
  useEffect(() => {
    stopTileSound()
    const key = (event: KeyboardEvent) => {
      if (sendingOpen() || document.querySelector('dialog.image-viewer[open]')) return
      if (event.key === 'Escape') { event.stopPropagation(); closeRef.current(); return }
      const target = event.target as HTMLElement | null
      if (target && /^(INPUT|TEXTAREA|SELECT|AUDIO|VIDEO)$/.test(target.tagName)) return
      if (event.key === 'ArrowRight') stepRef.current(1)
      if (event.key === 'ArrowLeft') stepRef.current(-1)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])
  const [copied, setCopied] = useState(false), [enlarged, setEnlarged] = useState(false)
  const full = joinPath(root, item.path)
  const state = LIGHTS[lightOf(item)]
  const previewImages = item.previewUrl ? [{ url: item.previewUrl, title: item.title }] : list.filter(file => file.kind === 'image').map(file => ({ url: file.url, title: file.title, path: joinPath(root, file.path) }))
  const showCode = (file: string) => api<Preview>(`/preview?path=${encodeURIComponent(joinPath(root, file))}`).then(setPreview).catch(reportError)
  const byOwner = new Map<string, CatalogArea[]>()
  for (const area of byNearness(item.areas, item.group)) { const owner = area.owner ? area.owner : area.scope === 'game' ? games.get(area.game || '') || area.game || '' : area.scope === 'platform' ? t('Platform') : t('App'); byOwner.set(owner, [...(byOwner.get(owner) || []), area]) }
  const facts: [string, string][] = [
    [t('File'), item.name],
    [t('Size'), bytes(item.size)],
    ...(item.width ? [[t('Dimensions'), `${item.width} × ${item.height} px`] as [string, string]] : []),
    ...(item.unlock ? [[t('Unlock'), unlockText(item.unlock)] as [string, string]] : []),
    ...(item.art === 'none' ? [[t('Picture'), t('None set; the game paints a coloured placeholder')] as [string, string]] : []),
    ...(item.art === 'missing' ? [[t('Picture'), item.archived ? t('Missing in the game; the file is in the archive: {path}', { path: item.archived }) : t('Missing; the file it points at is gone')] as [string, string]] : []),
    unity ? [t('Scene or asset'), item.bundled ? t('Yes, a scene or asset points at it') : item.used ? t('No, only named in code') : t('No')] : [t('In the app package'), item.bundled ? t('Yes, the code requires it') : item.used ? t('No, only named in code') : t('No')],
  ]
  return <>{createPortal(<div className="as-detail-scrim" role="dialog" aria-modal="true" aria-label={item.title} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="as-detail" style={{ '--c': state.color } as CSSProperties}>
      <header className="as-detail-head">
        <div className="as-detail-title"><span className="as-eyebrow">{games.get(item.group) || item.group} · {categoryIcon(item.category)} {categoryLabel(item.category)}</span><h2>{item.title}</h2></div>
        <div className="as-detail-actions">
          {(item.kind === 'image' || item.previewUrl) && <button type="button" className="as-text-button" onClick={() => setEnlarged(true)}><Icon name="expand" size={15} />{t('Enlarge')}</button>}
          <span className="as-state"><Lamp color={state.color} />{lightLabel(lightOf(item), engine)}</span>
          {list.length > 1 && index >= 0 && <><span className="as-position">{index + 1} / {list.length}</span><button type="button" className="as-icon-button" onClick={() => step(-1)} aria-label={t('Previous file')} title={t('Previous file')}><Icon name="back" size={15} /></button><button type="button" className="as-icon-button" onClick={() => step(1)} aria-label={t('Next file')} title={t('Next file')}><Icon name="arrow" size={15} /></button></>}
          <button type="button" className="as-icon-button" onClick={onClose} aria-label={t('Close')} title={t('Close')}><Icon name="close" size={16} /></button>
        </div>
      </header>
      <div className="as-detail-main">
        <div className="as-stage" data-kind={item.kind} onContextMenu={event => openFileMenu(event, [full])}>{item.previewUrl ? <ZoomImage key={item.previewUrl} item={{ ...item, url: item.previewUrl, width: undefined, height: undefined }} /> : <Stage item={item} />}</div>
        <aside className="as-facts">
          {item.detail && <p className="as-detail-text">{item.detail}</p>}
          {item.findings?.length ? <><h3>{'\u{26A0}\u{FE0F}'} {t('Checks')}</h3><ul className="as-findings">{item.findings.map(text => <li key={text}>{text}</li>)}</ul></> : null}
          {!item.used && <p className="as-warning">{unity ? t('No scene, asset or code refers to this file. It may be unused; check before deleting it.') : t('No code refers to this file. It may be unused; check before deleting it.')}</p>}
          <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>

          <h3>{'\u{1F4CD}'} {t('Used on these screens')}</h3>
          {item.areas.length ? <ul className="as-area-list">{[...byOwner].map(([owner, areas]) => <li key={owner}><span className="as-owner">{owner}</span><span className="as-owner-screens">{areas.map(area => <button key={area.file} type="button" className="as-tag link" onClick={() => void showCode(area.file)} title={area.file}>{area.screen}</button>)}</span></li>)}</ul>
            : <p className="as-muted">{item.used ? t('The code reaches it, but no screen could be followed to it.') : t('None found.')}</p>}

          {(item.uses.length > 0 || item.mentions.length > 0) && <>
            <h3>{'\u{1F9E9}'} {t('Where the code names it')}</h3>
            <ul className="as-code-list">
              {item.uses.map(use => <li key={`u${use.file}:${use.line}`}><button type="button" className="as-code" onClick={() => void showCode(use.file)} title={t('Show the code')}><code>{use.file}:{use.line}</code></button><small>{unity ? t('points at it') : t('loads the file')}{use.key ? ` · ${use.key}` : ''}</small></li>)}
              {item.mentions.filter(mention => !item.uses.some(use => use.file === mention.file && use.line === mention.line)).map(mention => <li key={`m${mention.file}:${mention.line}`}><button type="button" className="as-code" onClick={() => void showCode(mention.file)} title={t('Show the code')}><code>{mention.file}:{mention.line}</code></button><small>{mention.defines ? t('defines it') : mention.property ? t('refers to it as {property}', { property: mention.property }) : t('names it')}{mention.label ? ` · ${mention.label}` : ''}{mention.detail && mention.detail !== item.detail ? ` · ${mention.detail}` : ''}</small></li>)}
            </ul>
          </>}

          <h3>{'\u{1F3F7}\u{FE0F}'} {t('Review state')}</h3>
          <div className="as-review" role="group" aria-label={t('Review state')}>{REVIEW.map(([id, label]) => <button key={id} type="button" aria-pressed={review === id} onClick={() => onReview(review === id ? null : id)}>{t(label)}</button>)}</div>
          <AssetHistory key={`h${item.path}`} projectId={projectId} path={item.path} title={item.title} by={by} />
          <RenameForm key={item.path} path={item.path} onRename={onRename} />
          <p className="as-path" title={full}><code>{item.path}</code></p>
          <div className="as-detail-buttons">
            <button type="button" className="as-text-button" onClick={() => sendToChat([full])}><Icon name="chats" size={13} />{t('Send to a chat…')}</button>
            <button type="button" className="as-text-button" onClick={() => api('/reveal', { path: full }).catch(reportError)}><Icon name="folder" size={13} />{t('Show in Explorer')}</button>
            <button type="button" className="as-text-button" onClick={() => { void navigator.clipboard?.writeText(full).then(() => setCopied(true)).catch(reportError) }}>{copied ? t('Copied') : t('Copy path')}</button>
            <button type="button" className="as-text-button danger" onClick={onDelete}><Icon name="trash" size={13} />{t('Delete for good')}</button>
          </div>
        </aside>
      </div>
    </div>
  </div>, document.body)}{enlarged && <AssetImagePreview images={previewImages} start={item.previewUrl ? 0 : Math.max(0, list.filter(file => file.kind === 'image').findIndex(file => file.path === item.path))} onClose={() => setEnlarged(false)} />}</>
}

function Stage({ item }: { item: CatalogItem }) {
  if (item.kind === 'image') return <ZoomImage key={item.url} item={item} />
  if (item.kind === 'audio') return <div className="as-audio"><WaveGlyph /><audio src={item.url} controls preload="metadata" autoPlay={false} /></div>
  if (item.kind === 'video') return <video src={item.url} controls playsInline preload="metadata" />
  if (item.kind === 'font') return <div className="as-font-stage">
    <FontSample item={item} text="Örnek Oyun" style={{ fontSize: 44 }} />
    <FontSample item={item} text="ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ" style={{ fontSize: 22 }} />
    <FontSample item={item} text="abcçdefgğhıijklmnoöprsştuüvyz 0123456789" style={{ fontSize: 18 }} />
  </div>
  if (item.kind === 'data') return <DataStage item={item} />
  // Models turn in the same orbit viewer as the All files tab, with their budget facts (2026-10-24).
  if (item.kind === 'model') return <ModelStage key={item.url} file={{ path: item.path, name: item.name, kind: 'model', ext: item.ext, size: item.size, mtime: item.mtime, url: item.url }} onLearn={() => {}} />
  return <p className="as-muted">{t('No preview for this kind of file.')}</p>
}

type Backdrop = 'dark' | 'light' | 'checker'
const BACKDROPS: { id: Backdrop; label: string }[] = [{ id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }, { id: 'checker', label: 'Checkered' }]
const BACKDROP_KEY = 'atolye.asset-backdrop'
const TOOLBAR_SPACE = 72
const clampZoom = (value: number) => Math.min(16, Math.max(0.05, value))

/** An image up close: fitted to the stage, then the wheel or buttons zoom, dragging moves it, a double
 * click looks closer, and a dark, light or checkered backdrop shows its edges. */
function ZoomImage({ item }: { item: CatalogItem }) {
  const stage = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0, ready: false })
  const manual = useRef(false)
  const drag = useRef<{ x: number; y: number; from: { x: number; y: number }; moved: boolean } | null>(null)
  const [backdrop, setBackdropState] = useState<Backdrop>(() => { try { const saved = localStorage.getItem(BACKDROP_KEY); return BACKDROPS.some(option => option.id === saved) ? saved as Backdrop : 'dark' } catch { return 'dark' } })
  const setBackdrop = (value: Backdrop) => { setBackdropState(value); try { localStorage.setItem(BACKDROP_KEY, value) } catch { /* this session only */ } }
  const box = () => ({ width: stage.current?.clientWidth || 0, height: (stage.current?.clientHeight || 0) - TOOLBAR_SPACE })
  const size = useCallback(() => ({ width: image.current?.naturalWidth || item.width || 300, height: image.current?.naturalHeight || item.height || 300 }), [item.width, item.height])
  const fitZoom = useCallback(() => { const { width, height } = size(), area = box(); return Math.min(8, Math.max(0.05, Math.min((area.width - 48) / width, (area.height - 40) / height))) }, [size])
  const centred = useCallback((zoom: number) => { const { width, height } = size(), area = box(); return { zoom, x: (area.width - width * zoom) / 2, y: (area.height - height * zoom) / 2 + 8, ready: true } }, [size])
  const fit = useCallback(() => { manual.current = false; setView(centred(fitZoom())) }, [centred, fitZoom])
  const actual = useCallback(() => { manual.current = true; setView(centred(1)) }, [centred])
  const zoomAt = useCallback((x: number, y: number, by: (zoom: number) => number) => {
    manual.current = true
    setView(value => { const zoom = clampZoom(by(value.zoom)); return { zoom, x: x - (x - value.x) * (zoom / value.zoom), y: y - (y - value.y) * (zoom / value.zoom), ready: true } })
  }, [])
  const zoomMiddle = useCallback((factor: number) => { const area = box(); zoomAt(area.width / 2, area.height / 2, zoom => zoom * factor) }, [zoomAt])
  useEffect(() => {
    const element = stage.current
    if (!element) return
    const observer = new ResizeObserver(() => { if (!manual.current) fit() })
    observer.observe(element)
    const wheel = (event: WheelEvent) => { event.preventDefault(); const rect = element.getBoundingClientRect(); zoomAt(event.clientX - rect.left, event.clientY - rect.top, zoom => zoom * Math.exp(-event.deltaY * 0.0015)) }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => { observer.disconnect(); element.removeEventListener('wheel', wheel) }
  }, [fit, zoomAt])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.ctrlKey || event.metaKey || event.altKey || (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
      const act = ({ '+': () => zoomMiddle(1.25), '=': () => zoomMiddle(1.25), '-': () => zoomMiddle(1 / 1.25), '0': fit, '1': actual } as Record<string, () => void>)[event.key]
      if (act) { event.preventDefault(); act() }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [zoomMiddle, fit, actual])
  const isTool = (target: EventTarget | null) => !!(target as HTMLElement | null)?.closest?.('.as-zoom-tools')
  return <div ref={stage} className="as-zoom" data-backdrop={backdrop}
    onPointerDown={event => { if (event.button !== 0 || isTool(event.target)) return; drag.current = { x: event.clientX, y: event.clientY, from: { x: view.x, y: view.y }, moved: false }; event.currentTarget.setPointerCapture(event.pointerId) }}
    onPointerMove={event => {
      const start = drag.current
      if (!start) return
      const dx = event.clientX - start.x, dy = event.clientY - start.y
      if (!start.moved && Math.hypot(dx, dy) < 3) return
      start.moved = true; manual.current = true
      setView(value => ({ ...value, x: start.from.x + dx, y: start.from.y + dy }))
    }}
    onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}
    onDoubleClick={event => { if (isTool(event.target)) return; const rect = event.currentTarget.getBoundingClientRect(), base = fitZoom(); if (view.zoom < base * 1.9) zoomAt(event.clientX - rect.left, event.clientY - rect.top, () => base * 2.5); else fit() }}>
    <img ref={image} src={item.url} alt={item.title} draggable={false} onLoad={() => { if (!manual.current) fit() }}
      style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`, visibility: view.ready ? 'visible' : 'hidden', imageRendering: view.zoom >= 4 ? 'pixelated' : undefined }} />
    <p className="as-zoom-hint">{t('Scroll to zoom · drag to move · double-click to look closer')}</p>
    <div className="as-zoom-tools">
      <button type="button" className="as-icon-button" onClick={() => zoomMiddle(1 / 1.25)} aria-label={t('Zoom out')} title={`${t('Zoom out')} (−)`}>−</button>
      <span className="as-zoom-ratio" aria-live="polite">{Math.round(view.zoom * 100)}%</span>
      <button type="button" className="as-icon-button" onClick={() => zoomMiddle(1.25)} aria-label={t('Zoom in')} title={`${t('Zoom in')} (+)`}>+</button>
      <button type="button" className="as-text-button" onClick={fit} title={`${t('Fit to window')} (0)`}>{t('Fit')}</button>
      <button type="button" className="as-text-button" onClick={actual} title={`${t('Actual size')} (1)`}>1:1</button>
      <span className="as-zoom-split" aria-hidden="true" />
      {BACKDROPS.map(option => <button key={option.id} type="button" className="as-zoom-backdrop" data-backdrop={option.id} aria-pressed={backdrop === option.id} onClick={() => setBackdrop(option.id)} aria-label={t('Background: {name}', { name: t(option.label) })} title={t('Background: {name}', { name: t(option.label) })} />)}
    </div>
  </div>
}

function DataStage({ item }: { item: CatalogItem }) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    fetch(item.url, { signal: controller.signal }).then(response => response.text()).then(value => setText(value.length > 6000 ? `${value.slice(0, 6000)}\n…` : value)).catch(() => { if (!controller.signal.aborted) setText('') })
    return () => controller.abort()
  }, [item.url])
  return <pre className="as-data">{text === null ? t('Reading…') : text || t('The file could not be read.')}</pre>
}
