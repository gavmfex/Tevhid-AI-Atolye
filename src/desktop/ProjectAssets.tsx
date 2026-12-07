import { lazy, Suspense, useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react'
import type { WorkspaceEntity } from '../types'
import { assetHash, assetParam, entityHash, ASSETS_STEP } from '../lib/route'
import { api, authHeaders, reportError } from './client'
import { Icon } from './Icons'
import AssetTabs from './AssetTabs'
import { ProjectShelf, ProjectBar, hasProjectCards } from './ProjectCard'
import { prototypeHash } from './PrototypeShelf'
import { projectMockupsHash } from './MockupShelf'
import { SCREENSHOTS_ID } from './screenshotRoute'
import { requestNewChat } from './dock'
import { planHash } from './planRoute'
import { Dialog, DropZone, Lamp, PhaseBars, ProjectPage, Trail, projectTrail } from './ProjectHome'
import { boardSteps, projectFile, recordFile, roadmapOf, useAssetRecords, useProjectPlan, useProjectTone, type AssetRecord, type AssetRecords, type RecordPage } from './projectData'
import { planImage, type PlanDoc, type Section } from './planData'
import { t } from '../i18n'
import BuildingLibrary from './BuildingLibrary'
import ModelStageView from './ModelStageView'
import { framedBuildingPicture, leadVersion, topLevelAssets, topLevelHref, versionOwner } from './buildingRecords'
import './project-home.css'
import { conceptCover, matchCoverBackground } from './assetPictures'
import AssetNavigator from './AssetNavigator'

import { AssetDesk, DeskChoice, DeskImage, DeskPreview, RecordedHeights } from './AssetCategoryDesk'

const AssetsScreen = lazy(() => import('./AssetsScreen'))
const VIEW_KEY = 'atolye.asset-desk-view'
const UNITY: Record<string, [string, string]> = { aktarildi: ['Up to date in Unity', 'var(--ph-ok)'], eski: ['Older version in Unity', 'var(--ph-waiting)'], yok: ['Not in Unity', 'var(--line-strong)'] }
const recordPicture = (asset: AssetRecord) => asset.cover || asset.pictures[0]?.src
const NOTE_ICON: Record<string, string> = { tamam: 'check', dikkat: 'help', sonra: 'clock' }

const subscribeHash = (listener: () => void) => { window.addEventListener('hashchange', listener); return () => window.removeEventListener('hashchange', listener) }
const useHash = () => useSyncExternalStore(subscribeHash, () => window.location.hash)

/** #/<project>/varliklar: the kinds of the project's assets; ?sayfa= one kind, &varlik= one asset. A page without
 * records opens as its own HTML, inside the older files screen, which also stays at ?dosyalar=1. */
export default function ProjectAssets({ entity, entities, engine }: { entity: WorkspaceEntity; entities: WorkspaceEntity[]; engine: boolean | null }) {
  useHash()
  const { records, error, reload } = useAssetRecords(entity.id)
  const pageId = assetParam('sayfa'), assetId = assetParam('varlik'), unity = assetParam('unity'), files = !!assetParam('dosyalar'), asPage = !!assetParam('html')
  const page = records?.pages.find(item => item.id === pageId)
  const [addingBuilding, setAddingBuilding] = useState(false)
  const [category, selectCategory] = useState<string | null>(null)
  const [choices, setChoices] = useState<Record<string, string>>({})
  if (files) return <div className="ph-legacy"><div className="ph-frame-bar"><Trail items={[...projectTrail(entity), { label: t('Assets'), href: entityHash(entity.id, ASSETS_STEP) }, { label: t('Game files') }]} escape={false} /></div><ProjectBar entity={entity} categories={[...new Set(entities.map(item => item.category || 'other'))]} section="assets" engine={engine} /><AssetTabs project={entity} active="files" /><Suspense fallback={null}>{hasProjectCards(entity, entities)
    ? <div className="project-scroll"><ProjectShelf entity={entity} entities={entities} /><AssetsScreen key={entity.id} entity={entity} entities={entities} /></div>
    : <AssetsScreen key={entity.id} entity={entity} entities={entities} />}</Suspense></div>
  if (pageId && records && page && (!page.native || asPage)) return <div className="ph-legacy ph-own"><div className="ph-frame-bar" style={{ padding: '10px 26px 6px' }}><Trail items={[...projectTrail(entity), { label: t('Assets'), href: entityHash(entity.id, ASSETS_STEP) }, { label: page.title }]} escape={false} /></div><Suspense fallback={null}><AssetsScreen key={entity.id} entity={entity} entities={entities} /></Suspense></div>
  if (!records) return <ProjectPage entity={entity}><Trail items={[...projectTrail(entity), { label: t('Assets') }]} />{error ? <p className="ph-note bad" role="alert">{error}</p> : <p className="ph-note">{t('Loading…')}</p>}</ProjectPage>
  const asset = page?.assets.find(item => item.id === assetId)
  return <ProjectPage entity={entity}>
    {page?.buildings && (!asset || versionOwner(page, asset.id) || assetParam('bina')) ? <><BuildingLibrary entity={entity} records={records} page={page} add={() => setAddingBuilding(true)} details={(source, showModel) => <AssetView key={source.id} entity={entity} records={records} page={page} asset={source} technical showModel={showModel} />} />{addingBuilding && <AddAsset entity={entity} records={records} initial={page.id} onClose={() => setAddingBuilding(false)} onAdded={reload} />}</>
      : page && asset ? <AssetView key={`${page.id}-${asset.id}`} entity={entity} records={records} page={page} asset={asset} />
      : page ? <PageView key={page.id} entity={entity} records={records} page={page} unity={unity} reload={reload} selection={choices[page.id]} onSelect={id => setChoices(previous => ({ ...previous, [page.id]: id }))} />
        : <AssetsHome entity={entity} records={records} unity={unity} reload={reload} selection={category} onSelect={selectCategory} />}
  </ProjectPage>
}

function AssetTile({ entity, records, page, asset, showPage, building }: { entity: WorkspaceEntity; records: AssetRecords; page: RecordPage; asset: AssetRecord; showPage?: boolean; building?: boolean }) {
  const tone = useProjectTone(entity), state = UNITY[asset.unity] || UNITY.yok
  const cover = building ? conceptCover(asset, page.assets) : asset.cover
  if (building) return <a className="ph-building" style={{ '--c': page.color || tone } as CSSProperties} href={assetHash(entity.id, page.id, asset.id)}>
    <span className="ph-building-pic">{cover ? <img src={recordFile(records, page, cover)} alt="" loading="lazy" onLoad={event => matchCoverBackground(event.currentTarget)} /> : asset.emoji || page.icon}</span>
    <span className="ph-building-text"><b>{asset.name}</b><span className="ph-building-status">
      <span className="ph-badge" style={{ '--m': asset.status === 'onayli' ? 'var(--ph-ok)' : 'var(--ph-waiting)' } as CSSProperties}>{t(asset.status === 'onayli' ? 'Signed off' : asset.status === 'olculuyor' ? 'An agent is measuring it' : asset.status === 'fikir' ? 'Idea' : 'Draft')}</span>
      <span className="ph-badge" style={{ '--m': state[1] } as CSSProperties}><i />{t(asset.unity === 'aktarildi' ? 'In Unity' : asset.unity === 'eski' ? 'Older version' : 'Not moved over')}</span>
    </span></span>
  </a>
  return <a className="ph-tile" style={{ '--c': page.color || tone } as CSSProperties} href={topLevelHref(entity.id, page, asset.id)} title={asset.summary || undefined}>
    <span className="ph-pic">{asset.cover ? <img src={recordFile(records, page, asset.cover)} alt="" loading="lazy" /> : asset.emoji || page.icon}</span>
    <span className="tx"><b>{asset.name}</b><span className="line"><span>{showPage ? page.title : asset.type}</span>{asset.status === 'olculuyor' && <Lamp color="var(--ph-working)" label={t('An agent is measuring it')} />}<Lamp color={state[1]} label={t(state[0])} /></span></span>
    <span className="ph-go"><Icon name="arrow" size={13} /></span>
  </a>
}

function AssetsHome({ entity, records, unity, reload, selection, onSelect }: { entity: WorkspaceEntity; records: AssetRecords; unity: string | null; reload: () => Promise<void>; selection: string | null; onSelect: (id: string) => void }) {
  const tone = useProjectTone(entity)
  const [query, setQuery] = useState(''), [adding, setAdding] = useState(false)
  const all = useMemo(() => records.pages.flatMap(page => topLevelAssets(page).map(asset => ({ page, asset }))), [records])
  const needle = query.trim().toLocaleLowerCase('tr'), state = unity || 'all'
  const hits = all.filter(({ page, asset }) => (state === 'all' || asset.unity === state) && (!needle || `${asset.name} ${asset.type} ${page.title}`.toLocaleLowerCase('tr').includes(needle)))
  const count = (id: string) => id === 'all' ? all.length : all.filter(item => item.asset.unity === id).length
  const recent = [...all].filter(item => item.asset.updated).sort((a, b) => (b.asset.updated || '').localeCompare(a.asset.updated || '')).slice(0, 3)
  const pill = (id: string, label: string, color?: string) => <a className="ph-f" href={assetHash(entity.id, null, null, id === 'all' ? null : id)} aria-current={state === id ? 'true' : undefined}>{color && <Lamp color={color} label={label} />}{label} <b>{count(id)}</b></a>
  const work = <div><div className="ph-sec-title">{t('Working files')}</div><div className="ph-tiles">{[
    { href: assetHash(entity.id) + '?dosyalar=1', icon: 'folder', title: t('Game files'), line: t('Every picture, model and sound in the project') },
    { href: projectMockupsHash(entity.id), icon: 'mockup', title: t('Mockups'), line: t('This project’s screen mockups') },
    { href: prototypeHash(undefined, entity.id), icon: 'flask', title: t('Prototypes'), line: t('Playable trials') },
    { href: `#/${SCREENSHOTS_ID}`, icon: 'camera', title: t('Screenshots'), line: t('Pictures taken from the game') },
  ].map(item => <a key={item.title} className="ph-tile" style={{ '--c': tone } as CSSProperties} href={item.href}><span className="ph-pic"><Icon name={item.icon} size={20} /></span><span className="tx"><b>{item.title}</b><span className="line"><span>{item.line}</span></span></span><span className="ph-go"><Icon name="arrow" size={13} /></span></a>)}</div></div>
  const head = <><Trail items={[...projectTrail(entity), { label: t('Assets') }]} />
    <div className="ph-head acd-heading"><div className="tx"><h1>{t('Assets')}</h1>{all.length > 0 && <p>{t('{count} assets', { count: all.length })}</p>}</div><button type="button" className="ph-btn ph-primary" onClick={() => setAdding(true)}><Icon name="plus" size={14} />{t('Add an asset')}</button></div></>
  const dialog = adding && <AddAsset entity={entity} records={records} onClose={() => setAdding(false)} onAdded={reload} />
  if (!records.pages.length) return <>{head}<section className="ph-card"><div className="ph-empty"><div className="big"><Icon name="box" size={40} /></div><h2>{t('{project} has no assets yet', { project: entity.title })}</h2><p>{t('Drop a picture or a 3D model. The Workshop makes its page by itself, no HTML needed.')}</p><ul><li>{t('A webp or png: a picture asset')}</li><li>{t('A glb: a 3D model that turns')}</li><li>{t('An agent measures it and fills in triangles, size and colours')}</li></ul><button type="button" className="ph-btn ph-primary" onClick={() => setAdding(true)}><Icon name="plus" size={14} />{t('Add the first asset')}</button></div></section>{work}{dialog}</>
  const filtered = !!needle || state !== 'all'
  return <>{head}
    <div className="ph-tools"><label className="ph-search"><Icon name="search" size={14} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder={all[0] ? t('Search {example}…', { example: all[0].asset.name }) : t('Search…')} aria-label={t('Search the assets')} /></label>
      {all.length > 0 && <div className="ph-summary">{pill('all', t('All'))}{pill('aktarildi', t('In Unity'), 'var(--ph-ok)')}{pill('eski', t('Older version'), 'var(--ph-waiting)')}{pill('yok', t('Not moved over'))}</div>}</div>
    {filtered ? <div className="acd-results"><div className="ph-sec-title">{t('{count} results', { count: hits.length })}</div>{hits.length ? <div className="ph-tiles">{hits.map(({ page, asset }) => <AssetTile key={`${page.id}-${asset.id}`} entity={entity} records={records} page={page} asset={asset} showPage />)}</div> : <div className="ph-stub">{t('No asset matches this.')}<a style={{ color: 'var(--accent)' }} href={entityHash(entity.id, ASSETS_STEP)} onClick={() => setQuery('')}>{t('Clear the filters')}</a></div>}</div>
      : <><CategoryDesk projectId={entity.id} records={records} selection={selection} onSelect={onSelect} />
        {recent.length > 0 && <div><div className="ph-sec-title">{t('Recently added')}</div><div className="ph-tiles">{recent.map(({ page, asset }) => <AssetTile key={`${page.id}-${asset.id}`} entity={entity} records={records} page={page} asset={asset} showPage />)}</div></div>}</>}
    {work}{dialog}
  </>
}

function CategoryDesk({ projectId, records, selection, onSelect }: { projectId: string; records: AssetRecords; selection: string | null; onSelect: (id: string) => void }) {
  const selected = records.pages.find(page => page.id === selection) ?? records.pages[0]
  const subtitle = (page: RecordPage) => {
    if (page.id === 'boy-cetveli') return t('Comparison tool')
    if (!page.native) return t('Own page')
    return t(page.buildings ? '{count} buildings' : '{count} assets', { count: topLevelAssets(page).length })
  }
  const buildingPictures = (page: RecordPage) => (page.buildings ?? []).flatMap(building => {
    const { image, focus } = framedBuildingPicture(page, leadVersion(building), building, projectId)
    return image ? [{ id: building.id, name: building.name, src: recordFile(records, page, image), focus }] : []
  }).slice(0, 2)
  const covers = records.pages.map(page => {
    const buildings = buildingPictures(page)
    const example = page.assets.map(recordPicture).find(Boolean)
    const image = buildings[0]?.src || (page.cover ? projectFile(records.base, page.cover) : example && recordFile(records, page, example))
    return { page, buildings, image }
  })
  const preview = covers.find(item => item.page.id === selected.id) ?? covers[0]
  const label = selected.id === 'boy-cetveli' ? t('Open the height chart') : selected.buildings ? t('Open buildings') : t('Open category')
  return <AssetDesk label={t('Asset categories')} choices={<>
    <h2>{t('Asset categories')}</h2>
    <div className="acd-stack acd-categories">{covers.map(({ page, image }) =>
      <DeskChoice key={page.id} title={page.title} subtitle={subtitle(page)} image={image} icon={page.icon} selected={selected.id === page.id} onSelect={() => onSelect(page.id)} />
    )}</div>
  </>} preview={<DeskPreview title={selected.title} description={selected.buildings ? subtitle(selected) : selected.description} action={{ href: assetHash(projectId, selected.id), label }}>
    {selected.id === 'boy-cetveli' ? <RecordedHeights records={records} />
      : preview.buildings.length === 2 ? <figure className="acd-stage acd-combined">
        {preview.buildings.map(example => <span key={example.id} className="acd-combined-cell" data-focus={example.focus}><DeskImage src={example.src} alt={example.name} fallback={selected.icon} /></span>)}
      </figure> : <figure className="acd-stage"><DeskImage src={preview.image} alt={preview.buildings[0]?.name || selected.title} fallback={selected.icon} /></figure>}
  </DeskPreview>} />
}

function CategoryAssetsDesk({ entity, records, page, assets, selection, onSelect }: { entity: WorkspaceEntity; records: AssetRecords; page: RecordPage; assets: AssetRecord[]; selection?: string; onSelect: (id: string) => void }) {
  const selected = assets.find(asset => asset.id === selection) ?? assets[0]
  const subtitle = (asset: AssetRecord) => page.category === 'buildings' ? t((UNITY[asset.unity] ?? UNITY.yok)[0]) : asset.type
  const cover = (asset: AssetRecord) => {
    const image = page.category === 'buildings' ? conceptCover(asset, page.assets) : recordPicture(asset)
    return image ? recordFile(records, page, image) : null
  }
  return <AssetDesk label={page.title} long={assets.length > 8} choices={<>
    <h2>{t(page.category === 'buildings' ? '{count} buildings' : '{count} assets', { count: assets.length })}</h2>
    <div className="acd-stack">{assets.map(asset => <DeskChoice key={asset.id} title={asset.name} subtitle={subtitle(asset)} image={cover(asset)} icon={asset.emoji || page.icon} selected={selected.id === asset.id} onSelect={() => onSelect(asset.id)} />)}</div>
  </>} preview={<DeskPreview title={selected.name} description={selected.summary || subtitle(selected)} action={{ href: topLevelHref(entity.id, page, selected.id), label: t('Open asset') }}>
    <figure className="acd-stage"><DeskImage src={cover(selected)} alt={selected.name} fallback={selected.emoji || page.icon} /></figure>
  </DeskPreview>} />
}

function PageView({ entity, records, page, unity, reload, selection, onSelect }: { entity: WorkspaceEntity; records: AssetRecords; page: RecordPage; unity: string | null; reload: () => Promise<void>; selection?: string; onSelect: (id: string) => void }) {
  const tone = useProjectTone(entity)
  const [view, setView] = useState(() => {
    try {
      // The old screen automatically saved the compact default. Only its gallery value records a distinct choice.
      return localStorage.getItem(VIEW_KEY) || (localStorage.getItem('atolye.asset-view') === 'gallery' ? 'gallery' : 'desk')
    } catch {
      return 'desk'
    }
  })
  const gallery = view === 'gallery', compact = view === 'compact'
  const [adding, setAdding] = useState(false)
  useEffect(() => { try { localStorage.setItem(VIEW_KEY, view) } catch { /* only this session */ } }, [view])
  const state = unity || 'all', list = page.assets, hits = list.filter(asset => state === 'all' || asset.unity === state)
  const buildings = page.category === 'buildings' || page.id === 'binalar'
  const chip = (id: string, label: string, color?: string) => { const n = id === 'all' ? list.length : list.filter(asset => asset.unity === id).length; return n || id === 'all' ? <a className="ph-f" href={assetHash(entity.id, page.id, null, id === 'all' ? null : id)} aria-current={state === id ? 'true' : undefined}>{color && <Lamp color={color} label={label} />}{label} <b>{n}</b></a> : null }
  return <>
    <Trail items={[...projectTrail(entity), { label: t('Assets'), href: entityHash(entity.id, ASSETS_STEP) }, { label: page.title }]} />
    <div className="ph-head acd-heading"><div className="tx"><h1>{page.title}</h1>{page.description && <p className="acd-description">{page.description}</p>}</div>
      {!page.missing && <a className="ph-ghost" href={`${assetHash(entity.id, page.id)}&html=1`}><Icon name="eye" size={14} />{t('Open its own page')}</a>}
      <button type="button" className="ph-btn ph-primary" onClick={() => setAdding(true)}><Icon name="plus" size={14} />{t('Add an asset')}</button></div>
    <div className="ph-tools"><div className="ph-summary">{chip('all', t('All'))}{chip('aktarildi', t('In Unity'), 'var(--ph-ok)')}{chip('eski', t('Older version'), 'var(--ph-waiting)')}{chip('yok', t('Not moved over'))}</div>
      <div className="ph-view"><div className="seg" role="group" aria-label={t('View')}><button type="button" aria-pressed={!gallery && !compact} onClick={() => setView('desk')}>{t('Asset desk')}</button><button type="button" aria-pressed={compact} onClick={() => setView('compact')}>{t('Compact view')}</button><button type="button" aria-pressed={gallery} onClick={() => setView('gallery')}>{t('Showcase')}</button></div></div></div>
    {!list.length ? <section className="ph-card"><div className="ph-empty"><div className="big">{page.icon}</div><h2>{t('{kind} is empty for now', { kind: page.title })}</h2><p>{t('Drop a picture or a 3D model; its page makes itself.')}</p><button type="button" className="ph-btn ph-primary" onClick={() => setAdding(true)}><Icon name="plus" size={14} />{t('Add the first asset')}</button></div></section>
      : !hits.length ? <p className="ph-stub">{t('No asset matches this.')}</p>
      : !gallery && !compact ? <CategoryAssetsDesk entity={entity} records={records} page={page} assets={hits} selection={selection} onSelect={onSelect} />
      : buildings ? <div className={`ph-buildings${gallery ? ' showcase' : ''}`}>{hits.map(asset => <AssetTile key={asset.id} entity={entity} records={records} page={page} asset={asset} building />)}</div>
      : gallery ? <div className="ph-gallery">{hits.map(asset => <a key={asset.id} className="ph-gal" style={{ '--c': page.color || tone } as CSSProperties} href={assetHash(entity.id, page.id, asset.id)}><span className="pic">{asset.cover ? <img src={recordFile(records, page, asset.cover)} alt="" loading="lazy" /> : asset.emoji || page.icon}</span><span className="tx"><b>{asset.name}</b><small>{asset.type}</small></span></a>)}</div>
        : <div className="ph-tiles">{hits.map(asset => <AssetTile key={asset.id} entity={entity} records={records} page={page} asset={asset} />)}</div>}
    {adding && <AddAsset entity={entity} records={records} initial={page.id} onClose={() => setAdding(false)} onAdded={reload} />}
  </>
}

function AssetView({ entity, records, page, asset, technical = false, showModel = true }: { entity: WorkspaceEntity; records: AssetRecords; page: RecordPage; asset: AssetRecord; technical?: boolean; showModel?: boolean }) {
  const ext = asset.model?.split('.').pop()?.toLowerCase() ?? ''
  const canTurn = !!asset.model && ['glb', 'gltf', 'fbx', 'obj'].includes(ext)
  const state = UNITY[asset.unity] || UNITY.yok
  const plan = asset.plan?.split('/')
  const measuring = asset.status === 'olculuyor'
  const blend = asset.files.find(file => /\.blend$/i.test(file[1]) && /^[a-z]:[\\/]/i.test(file[1]))
  const chat = () => requestNewChat(entity.project?.path, undefined, { text: t('About the asset “{name}” ({kind}): ', { name: asset.name, kind: page.title }) })
  const facts = <>
    <div className="ph-badges">{measuring ? <span className="ph-badge" style={{ '--m': 'var(--ph-working)' } as CSSProperties}><i />{t('An agent is measuring it')}</span> : asset.status === 'onayli' ? <span className="ph-badge" style={{ '--m': 'var(--ph-ok)' } as CSSProperties}><i />{t('Signed off')}</span> : <span className="ph-badge" style={{ '--m': 'var(--ph-waiting)' } as CSSProperties}><i />{t(asset.status === 'fikir' ? 'Idea' : 'Draft')}</span>}{!technical && <span className="ph-badge" style={{ '--m': state[1] } as CSSProperties}><i />{t(state[0])}</span>}</div>
    {measuring ? <><div className="ph-measure"><span className="ph-lamp-run" /><span>{t('An agent measures triangles, size, parts, colours and angle pictures. These fields fill in when it is done.')}</span></div><div className="ph-stats">{[0, 1, 2, 3].map(item => <div key={item}><div className="ph-skel" /></div>)}</div></>
      : <>{asset.summary && <p className="ph-prose" style={{ fontSize: 13.5 }}>{asset.summary}</p>}{asset.stats.length > 0 && <div className="ph-stats">{asset.stats.map(stat => <div key={stat[1]}><strong>{stat[0]}</strong><span>{stat[1]}</span></div>)}</div>}</>}
    <div className="ph-side-actions" style={{ marginTop: 12 }}>
      <button type="button" className="ph-btn ph-primary" onClick={chat}><Icon name="chats" size={14} />{t('Start a chat about this asset')}</button>
      <div className="ph-two">
        {plan && plan.length >= 3 ? <a className="ph-ghost" href={planHash(plan[0], plan[1], plan[2])}><Icon name="tree" size={14} />{t('Plan card')}</a> : <button type="button" className="ph-ghost" disabled title={t('No plan card is linked')}><Icon name="tree" size={14} />{t('No plan card')}</button>}
        {!technical && <button type="button" className="ph-ghost" disabled={!blend} title={blend ? blend[1] : t('No Blender file is recorded')} onClick={() => { if (blend) api('/reveal', { path: blend[1] }).catch(reportError) }}><Icon name="folder" size={14} />{t('Show the Blender file')}</button>}
      </div>
    </div>
  </>

  const details = <div className="ph-detail">
      <div className="ph-col">
        {technical && showModel && canTurn && <section className="ph-viewer ph-card"><div className="ph-card-head"><h2>3D</h2></div><ModelStageView url={recordFile(records, page, asset.model!)} ext={ext} /></section>}
        {asset.colors.length > 0 && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('Colours')}</h2></div><div className="ph-swatches">{asset.colors.map(color => <div className="ph-swatch" key={`${color.hex}-${color.name}`} title={color.where}><i style={{ '--s': color.hex } as CSSProperties} /><span>{color.name}<small>{color.hex}</small></span></div>)}</div></section>}
        {asset.parts.length > 0 && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('Parts')}</h2></div><table className="ph-table"><tbody>{asset.parts.map(part => <tr key={part.name}><td>{part.name}{part.count > 1 && <small style={{ color: 'var(--ink-3)' }}> × {part.count}</small>}</td><td>{part.triangles != null ? t('{count} triangles', { count: Number(part.triangles).toLocaleString('tr-TR') }) : ''}</td></tr>)}</tbody></table></section>}
      </div>
      <div className="ph-col">
        {technical && <section className="ph-card ph-box">{facts}</section>}
        {asset.budget.length > 0 && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('Triangle budget')}</h2></div><div className="ph-budget">{asset.budget.map(item => <div key={item.name}><div className="top"><span>{item.name}</span><span>{item.triangles.toLocaleString('tr-TR')} / {item.limit.toLocaleString('tr-TR')}</span></div><div className="ph-bar"><i style={{ width: `${Math.min(100, item.triangles / item.limit * 100)}%`, background: item.triangles > item.limit ? 'var(--ph-waiting)' : 'var(--ph-ok)' }} /></div></div>)}</div></section>}
        {asset.notes.length > 0 && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('Notes')}</h2></div><ul className="ph-notes">{asset.notes.map(note => <li key={note[1]}><i data-kind={note[0]}><Icon name={NOTE_ICON[note[0]] || 'note'} size={14} /></i><span>{note[1]}</span></li>)}</ul></section>}
        {asset.files.length > 0 && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('Files')}</h2>{asset.measured && <small>{asset.measured}</small>}</div>{asset.files.map(file => <div className="ph-mini-row" key={file[0]}><span title={file[1]}>{file[0]}</span></div>)}</section>}
      </div>
    </div>
  return technical ? details : <AssetNavigator entity={entity} records={records} page={page} asset={asset} facts={facts} details={details} />
}

/** Drop a file, name it, choose its kind: it is copied beside the kind's other files and an agent can measure it. */
function AddAsset({ entity, records, initial, onClose, onAdded }: { entity: WorkspaceEntity; records: AssetRecords; initial?: string; onClose: () => void; onAdded: () => Promise<void> }) {
  const kinds = records.pages.filter(page => page.native)
  const NEW = '__new'
  const [file, setFile] = useState<File | null>(null), [name, setName] = useState(''), [kind, setKind] = useState(initial || kinds[0]?.id || NEW), [guessed, setGuessed] = useState(''), [fresh, setFresh] = useState(''), [agent, setAgent] = useState(true)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [preview, setPreview] = useState('')
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  const take = (value: File) => {
    setFile(value); setError('')
    setPreview(value.type.startsWith('image/') ? URL.createObjectURL(value) : '')
    const stem = value.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
    if (!name) setName(stem)
    const low = stem.toLocaleLowerCase('tr'), hit = !initial && kinds.find(page => low.includes(page.title.toLocaleLowerCase('tr').slice(0, 4)))
    if (hit) { setKind(hit.id); setGuessed(hit.id) }
  }
  const ready = !!file && !!name.trim() && (kind !== NEW || !!fresh.trim())
  const save = async () => {
    if (!file) return
    setBusy(true); setError('')
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(entity.id)}/asset-records`, { method: 'POST', body: file, headers: { ...authHeaders(), 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name), 'X-Asset-Name': encodeURIComponent(name.trim()), 'X-Asset-Page': encodeURIComponent(kind === NEW ? '' : kind), 'X-Asset-Type': encodeURIComponent(kind === NEW ? fresh.trim() : ''), 'X-Asset-Measuring': agent ? '1' : '0' } })
      const value = await response.json()
      if (!response.ok) throw new Error(value.error || t('Request failed ({status})', { status: response.status }))
      await onAdded()
      onClose()
      window.location.hash = assetHash(entity.id, value.page, value.asset)
      if (agent) requestNewChat(entity.project?.path, undefined, { text: t('Measure and record the new asset “{name}”: {file} (in the project card’s folder). Follow _ortak/KAYIT.md if the project has it: measure, fill in every field, move its record from yeni-varliklar.json into veri.js and make no paid generation.', { name: name.trim(), file: value.file }) })
    } catch (value) { setError(value instanceof Error ? value.message : String(value)); setBusy(false) }
  }
  return <Dialog title={t('Add an asset')} onClose={onClose}>
    <div className="ph-form">
      <DropZone file={file?.name ?? ''} preview={preview} hint={t('glb, gltf, fbx, obj, blend, webp, png or jpg.')} onFile={take} />
      <label>{t('Name')}<input type="text" value={name} onChange={event => setName(event.target.value)} placeholder={t('For example: Sports hall')} /></label>
      <div className="fld">{t('Kind')}<div className="ph-pick" role="group">
        {kinds.map(page => <button type="button" key={page.id} aria-pressed={kind === page.id} onClick={() => setKind(page.id)}>{page.title}{guessed === page.id && <small>{t('guess')}</small>}</button>)}
        <button type="button" aria-pressed={kind === NEW} onClick={() => setKind(NEW)}>+ {t('New kind')}</button>
      </div></div>
      {kind === NEW && <label>{t('Name of the new kind')}<input type="text" value={fresh} onChange={event => setFresh(event.target.value)} placeholder={t('For example: Characters')} /></label>}
      <label className="ph-check"><input type="checkbox" checked={agent} onChange={event => setAgent(event.target.checked)} /><span><b>{t('Have an agent measure it and fill in the page')}</b><small>{t('A chat opens with the task written; it runs when you send it. No paid generation.')}</small></span></label>
      {error && <p className="ph-note bad" role="alert">{error}</p>}
    </div>
    <footer><small>{t('The file is copied into the project card; Unity stays untouched.')}</small><button type="button" className="ph-ghost" onClick={onClose}>{t('Cancel')}</button><button type="button" className="ph-btn ph-primary" disabled={!ready || busy} onClick={() => void save()}>{busy ? t('Adding…') : t('Add the asset')}</button></footer>
  </Dialog>
}

/** #/<project>/plan: the plan at a glance: roadmap, diagram and sections, each opening in Plan Net. */
export function ProjectPlan({ entity }: { entity: WorkspaceEntity }) {
  const { doc, known } = useProjectPlan(entity.id)
  return <ProjectPage entity={entity}><Trail items={[...projectTrail(entity), { label: t('Plan Net') }]} />
    {doc ? <PlanOverview entity={entity} doc={doc} /> : known ? <NoPlan entity={entity} /> : <p className="ph-note">{t('Loading…')}</p>}
  </ProjectPage>
}

function NoPlan({ entity }: { entity: WorkspaceEntity }) {
  const [busy, setBusy] = useState(false)
  const create = () => { setBusy(true); api<PlanDoc>('/plans', { title: entity.title, emoji: '\u{1F5FA}\u{FE0F}', project: entity.id }).then(value => { window.location.hash = planHash(value.id) }).catch(error => { reportError(error); setBusy(false) }) }
  return <section className="ph-card"><div className="ph-empty"><div className="big"><Icon name="tree" size={40} /></div><h2>{t('{project} has no plan yet', { project: entity.title })}</h2><p>{t('Plan Net keeps decisions, pictures and the roadmap in one place. An agent can look at the files and draft it.')}</p><ul><li>{t('The game idea and who it is for')}</li><li>{t('Screens, characters and rules')}</li><li>{t('The roadmap and decisions')}</li></ul><button type="button" className="ph-btn ph-primary" disabled={busy} onClick={create}><Icon name="plus" size={14} />{t('Start a plan')}</button></div></section>
}

function PlanOverview({ entity, doc }: { entity: WorkspaceEntity; doc: PlanDoc }) {
  const tone = useProjectTone(entity)
  const sections = doc.plan.sections.filter(section => !section.hidden)
  const board = sections.find(section => section.kind === 'board'), steps = boardSteps(board), road = roadmapOf(sections)
  const [chosen, setChosen] = useState(steps.length - 1)
  const step = steps[chosen]
  const next = road?.phases.find(phase => phase.next)?.next
  const groups: [string, Section[]][] = [[t('Cards'), sections.filter(section => section.kind === 'cards')], [t('Documents'), sections.filter(section => section.kind === 'doc')], [t('Lists and tables'), sections.filter(section => section.kind === 'list' || section.kind === 'table')]]
  const line = (section: Section) => section.kind === 'cards' ? t('{count} cards', { count: section.cards?.length ?? 0 }) : section.kind === 'doc' ? t('Text document') : section.kind === 'table' ? t('Table') : t('List')
  return <>
    <div className="ph-head"><div className="tx"><h1>{doc.plan.title}</h1>{doc.plan.summary && <p>{doc.plan.summary}</p>}</div><a className="ph-ghost" href={planHash(doc.id, board?.id)}><Icon name="screens" size={14} />{t('Open the full plan')}</a></div>
    {road && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{t('Roadmap')}</h2>{next && <small>{t('Next: {step}', { step: next })}</small>}<a className="ph-more" href={planHash(doc.id, road.section.id)}>{t('Read more')}<Icon name="arrow" size={11} /></a></div><PhaseBars phases={road.phases} /></section>}
    {steps.length > 0 && <section className="ph-card ph-box"><div className="ph-card-head"><h2>{board?.title}</h2>{board?.note && <small>{board.note}</small>}</div>
      <div className="ph-flow" role="group" aria-label={t('Plan diagram')}>{steps.map((item, index) => <span key={item.id} style={{ display: 'contents' }}>{index > 0 && <span className="ph-link" />}<button type="button" className="ph-node" aria-pressed={chosen === index} title={item.title} onClick={() => setChosen(index)}>{item.image ? <img src={planImage(doc.id, item.image)} alt="" loading="lazy" /> : <span className="ph-node-empty">{index + 1}</span>}<b>{item.title}</b><small>{t('{count} pictures', { count: item.count })}</small></button></span>)}</div>
      {step?.note && <p className="ph-node-note"><b>{step.title}.</b> {step.note}</p>}
    </section>}
    {groups.filter(group => group[1].length).map(([title, list]) => <div key={title}><div className="ph-sec-title">{title}</div><div className="ph-tiles">{list.map(section => { const first = section.cards?.find(card => card.image); return <a key={section.id} className="ph-tile" style={{ '--c': section.color || tone } as CSSProperties} href={planHash(doc.id, section.id)} title={section.note}><span className="ph-pic">{first ? <img src={planImage(doc.id, first.image)} alt="" loading="lazy" /> : section.emoji}</span><span className="tx"><b>{section.title}</b><span className="line"><span>{line(section)}</span></span></span><span className="ph-go"><Icon name="arrow" size={13} /></span></a> })}</div></div>)}
  </>
}
