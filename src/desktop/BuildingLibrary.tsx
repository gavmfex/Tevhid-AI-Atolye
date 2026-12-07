import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { lang, t } from '../i18n'
import { assetHash, assetParam, ASSETS_STEP, entityHash } from '../lib/route'
import type { WorkspaceEntity } from '../types'
import { Icon } from './Icons'
import { Trail, projectTrail } from './ProjectHome'
import AssetImagePreview, { recordPreview } from './AssetImagePreview'
import { buildingHash, buildingUnity, framedBuildingPicture, isKasabaMosque, leadVersion, localDate, versionLabel, versionOwner, versionRole } from './buildingRecords'
import { recordFile, type AssetRecord, type AssetRecords, type BuildingVersion, type BuildingView, type RecordPage } from './projectData'
import MosqueShowcase from './MosqueShowcase'
import './building-library.css'

const viewTypes: Record<string, string> = { oyun: 'Game appearance', yakin: 'Close-up shot', aci: 'Angle', karsilastirma: 'Comparison', konsept: 'Concept', referans: 'Reference' }
const approvals: Record<string, string> = { onayli: 'Signed off', olculuyor: 'An agent is measuring it', fikir: 'Idea', taslak: 'Draft' }
const transfers: Record<string, string> = { aktarildi: 'Transferred to Unity', eski: 'Older version in Unity', yok: 'Not in Unity' }
const nearestView = (version: BuildingVersion) => version.views.find(view => view.kind === 'yakin') ?? version.views[0]
const versionPicture = (version?: BuildingVersion) => version && (nearestView(version)?.src ?? version.cover)

function Photo({ src, alt = '', crop = false }: { src?: string | null; alt?: string; crop?: boolean }) {
  const [failed, setFailed] = useState('')
  return src && failed !== src
    ? <img className={crop ? 'bl-frame-right' : undefined} src={src} alt={alt} onError={() => setFailed(src)} />
    : <span className="bl-no-photo">{t('No image')}</span>
}

function Row({ href, name, line, src, crop, selected, onSelect }: {
  href: string; name: string; line?: string; src?: string | null; crop?: boolean
  selected?: boolean; onSelect?: () => void
}) {
  const body = <>
    <span className="bl-thumb" aria-hidden="true"><Photo src={src} crop={crop} /></span>
    <span className="bl-row-copy"><strong>{name}</strong>{line && <small>{line}</small>}</span>
    <Icon name="arrow" size={16} />
  </>
  return onSelect
    ? <button type="button" className="bl-card" data-destination={href} aria-pressed={selected} title={name} onClick={onSelect}>{body}</button>
    : <a className="bl-card" href={href} data-destination={href} aria-current={selected ? 'true' : undefined} title={name}>{body}</a>
}

function Preview({ name, text, src, alt, action, chips, footer, zoom, crop }: {
  name: string; text?: string; src?: string | null; alt?: string; action?: ReactNode
  chips?: ReactNode; footer?: ReactNode; zoom?: () => void; crop?: boolean
}) {
  const picture = <Photo src={src} alt={alt ?? name} crop={crop} />
  return <section className="bl-preview bl-pane" aria-label={t('Preview')}>
    <div className="bl-preview-head"><div><h2>{name}</h2>{text && <p>{text}</p>}{chips}</div>{action}</div>
    {zoom && src
      ? <button type="button" className="bl-stage" aria-label={t('Enlarge image')} onClick={zoom}>{picture}</button>
      : <div className="bl-stage">{picture}</div>}
    {footer && <p className="bl-caption">{footer}</p>}
  </section>
}

function OpenRecord({ href, label }: { href: string; label: string }) {
  return <a className="ph-btn ph-primary bl-open" href={href}>{label}<Icon name="arrow" size={14} /></a>
}

function RecordDetails({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <details className="bl-technical" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('Record details')}</summary>{open && children}
  </details>
}

function showView(view: BuildingView, views: BuildingView[]) {
  if (views.filter(item => item.kind === view.kind).length === 1) {
    if (view.kind === 'oyun') return t('Game camera')
    if (view.kind === 'yakin') return t('Close view')
  }
  return view.name
}

function VersionFacts({ version, source, scene }: { version: BuildingVersion; source?: AssetRecord; scene: boolean }) {
  const facts: [string, string | undefined][] = [
    ['Status', versionRole(version)],
    ['Design approval', source && approvals[source.status] && t(approvals[source.status])],
    ['Unity transfer', source && transfers[source.unity] && t(transfers[source.unity])],
  ]
  if (scene || version.active !== null) {
    facts.push(['Scene activation', version.active === null ? undefined : t(version.active ? 'Scene on' : 'Scene off')])
  }
  if (version.date) facts.push(['Record date', localDate(version.date)])
  const measures = (source?.stats ?? []).filter(([value, label]) => label.trim() && value.trim() && !/^[-—–?]+$/.test(value.trim()))
  if (typeof version.triangles === 'number' && !measures.some(([, label]) => /üçgen|triangle/i.test(label))) {
    measures.unshift([version.triangles.toLocaleString(lang), t('Triangles')])
  }
  return <>
    <dl className="bl-facts">{facts.map(([key, value]) => <div key={key}><dt>{t(key)}</dt><dd>{value ?? t('Not recorded')}</dd></div>)}</dl>
    {measures.length > 0
      ? <details className="bl-measures"><summary>{t('Measurements')}</summary><dl className="bl-facts">{measures.map(([value, label], i) => <div key={i}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></details>
      : <p className="bl-caption bl-missing-measures">{t('Measurements')} · {t('Not measured yet')}</p>}
  </>
}

interface Props {
  entity: WorkspaceEntity; records: AssetRecords; page: RecordPage; add: () => void
  details: (source: AssetRecord, showModel: boolean) => ReactNode
}

export default function BuildingLibrary({ entity, records, page, add, details }: Props) {
  const buildings = page.buildings ?? []
  const legacy = assetParam('varlik')
  const old = legacy ? versionOwner(page, legacy) : undefined
  const bid = assetParam('bina') ?? old?.building.id, pid = assetParam('parca') ?? old?.part?.id
  const vid = assetParam('surum') ?? old?.version.id, gid = assetParam('gorunum')
  const building = buildings.find(b => b.id === bid), part = building?.parts.find(p => p.id === pid)
  const versions = (part ? part.versions : building?.versions) ?? []
  const version = versions.find(v => v.id === vid)
  const mosque = isKasabaMosque(entity.id, page, building?.id) && !part
  const modelRequested = mosque && assetParam('medya') === 'model'
  const chosen = !modelRequested ? version?.views.find(v => v.id === gid) : undefined
  const shot = chosen ?? (version && nearestView(version))
  const [query, setQuery] = useState('')
  const [selections, setSelections] = useState<Record<string, string>>({})
  const [openArchives, setOpenArchives] = useState<Record<string, boolean>>({})
  const [zoomed, setZoomed] = useState<string | null>(null)
  const region = useRef<HTMLDivElement>(null), heading = useRef<HTMLHeadingElement>(null), previous = useRef('')
  const unity = assetParam('unity') || 'all'
  const link = (b?: string, p?: string, v?: string, g?: string) => buildingHash(entity.id, page.id, b, p, v, g) + (unity === 'all' ? '' : '&unity=' + encodeURIComponent(unity))
  const path = modelRequested ? link(bid, pid, vid) + '&medya=model' : link(bid, pid, vid, gid ?? undefined)
  const versionPath = version && link(bid, pid, vid)
  const choice = selections[path]
  const select = (id: string) => setSelections(current => ({ ...current, [path]: id }))

  useLayoutEffect(() => {
    const last = previous.current
    previous.current = path
    if (!last || last === path) return
    const target = Array.from(region.current?.querySelectorAll<HTMLElement>('[data-destination]') ?? []).find(row => row.dataset.destination === last)
    const disclosure = target?.closest('details')
    if (disclosure) disclosure.open = true
    if (target) {
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'nearest' })
    } else {
      const selectedView = region.current?.querySelector<HTMLElement>('.bl-view-list [aria-current="true"], .mosque-tabs [aria-pressed="true"]')
      if (selectedView && versionPath && (last === versionPath || last.startsWith(versionPath.split('&unity=')[0] + '&gorunum=') || last === versionPath + '&medya=model')) {
        selectedView.focus({ preventScroll: true })
      } else {
        region.current?.closest('.ph-root')?.scrollTo(0, 0)
        heading.current?.focus({ preventScroll: true })
      }
    }
  }, [path, versionPath])

  const file = (value?: string | null) => value ? recordFile(records, page, value) : null
  const trail: {label: string; href?: string}[] = [...projectTrail(entity), { label: t('Assets'), href: entityHash(entity.id, ASSETS_STEP) }, { label: page.title, href: link() }]
  if (building) trail.push({ label: building.name, href: link(building.id) })
  if (part && building) trail.push({ label: part.name, href: link(building.id, part.id) })
  if (version && building) trail.push({ label: version.name, href: link(building.id, part?.id, version.id) })
  const modelAvailable = !!version && page.assets.some(asset => asset.id === version.assetId && /\.(?:glb|gltf|fbx|obj)$/i.test(asset.model ?? ''))
  if (modelRequested && modelAvailable) trail.push({ label: t('3D model') })
  if (chosen) trail.push({ label: chosen.name })
  const unavailable = (bid && !building) || (pid && !part) || (vid && !version) || (gid && !modelRequested && !chosen) || (modelRequested && !modelAvailable) || (legacy && !old)
  if (unavailable) trail.push({ label: t('Record not found') })
  const pending = !building && !unavailable ? page.assets.filter(a => !versionOwner(page, a.id)) : []
  const findSource = (v: BuildingVersion) => page.assets.find(a => a.id === v.assetId)

  let menu: ReactNode, preview: ReactNode, extra: ReactNode
  if (unavailable) {
    extra = <p className="ph-note">{t('This building record could not be found.')} <a className="ph-more" href={building ? link(building.id) : link()}>{building?.name ?? page.title}</a></p>
  } else if (version && building) {
    const source = findSource(version)
    const ownsSource = !part || version.id === source?.id || version.role === 'referans'
    const parentVersion = building.versions.find(v => v.id === version.buildingVersionId)
    const shotTitle = shot ? showView(shot, version.views) : t('Preview')
    const caption = shot && [shot.name === shotTitle ? '' : shot.name, viewTypes[shot.kind] ? t(viewTypes[shot.kind]) : '', shot.date ? localDate(shot.date) : ''].filter(Boolean).join(' · ')
    const image = file(shot?.src ?? version.cover)
    menu = <>
      <section><h2>{t('Record information')}</h2><VersionFacts version={version} source={ownsSource ? source : undefined} scene={!part} />
        {parentVersion && <a className="ph-more" href={link(building.id, undefined, parentVersion.id)}>{parentVersion.name}</a>}
      </section>
      {!mosque && version.views.length > 0 && <section><h2>{t('Views')}</h2><div className="bl-stack bl-view-list">{version.views.map(v =>
        <Row key={v.id} selected={v === shot} name={showView(v, version.views)} src={file(v.src)} href={link(building.id, part?.id, version.id, v.id)} />
      )}</div></section>}
    </>
    preview = mosque ? <MosqueShowcase key={path} version={version} model={source?.model} file={file} filePath={source => recordPreview(records, page, source, '').path!} chosen={chosen} modelSelected={modelRequested} modelLink={link(bid, pid, vid) + '&medya=model'}
      viewLink={id => link(building.id, undefined, version.id, id)} /> : <Preview name={shotTitle} src={image} alt={shot?.name ?? version.name} footer={caption} zoom={() => setZoomed(path)} />
    extra = <>
      {source && ownsSource && <RecordDetails key={version.id}>{details(source, !mosque)}</RecordDetails>}
      {zoomed === path && image && <AssetImagePreview images={version.views.length ? version.views.map(view => recordPreview(records, page, view.src, view.name)) : [recordPreview(records, page, version.cover!, version.name)]} start={Math.max(0, version.views.findIndex(view => view === shot))} onClose={() => setZoomed(null)} />}
    </>
  } else if (building) {
    const primary = part ? versions[0] : leadVersion(building)
    const selected = versions.find(v => v.id === choice) ?? primary
    const prominent = versions.filter(v => part || v === primary || v.role === 'secenek')
    const archive = versions.filter(v => !prominent.includes(v))
    const revisionLink = (v: BuildingVersion) => link(building.id, part?.id, v.id)
    const versionRow = (v: BuildingVersion) => <Row key={v.id} href={revisionLink(v)} name={v.name} line={versionLabel(v)} src={file(versionPicture(v))} selected={v === selected} onSelect={() => select(v.id)} />
    menu = <>
      <section><h2>{t(part ? 'Part versions' : 'Versions')}</h2>
        {prominent.length ? <div className="bl-stack">{prominent.map(versionRow)}</div> : <p className="ph-note">{t('No versions recorded yet.')}</p>}
        {archive.length > 0 && <details key={building.id} className="bl-archive" open={openArchives[path] ?? archive.some(v => v === selected)} onToggle={event => {
          const open = event.currentTarget.open
          setOpenArchives(current => current[path] === open ? current : { ...current, [path]: open })
        }}>
          <summary className="bl-card"><span className="bl-row-copy"><strong>{t('Previous versions')}</strong><small>{t('{count} versions', { count: archive.length })}</small></span><Icon name="arrow" size={16} /></summary>
          <div className="bl-stack">{archive.map(versionRow)}</div>
        </details>}
      </section>
      {!part && building.parts.length > 0 && <section><h2>{t('Building parts')}</h2><div className="bl-stack">{building.parts.map(p =>
        <Row key={p.id} name={p.name} href={link(building.id, p.id)} src={file(versionPicture(p.versions[0]))} line={t('{count} versions', { count: p.versions.length })} />
      )}</div></section>}
    </>
    if (selected) {
      const source = findSource(selected)
      const transferred = (!part || selected.id === source?.id) && source?.unity === 'aktarildi'
      const framed = !part && selected.coverFocus === 'right' ? framedBuildingPicture(page, selected) : undefined
      preview = mosque ? <MosqueShowcase key={selected.id} version={selected} model={source?.model} file={file} filePath={source => recordPreview(records, page, source, '').path!} modelLink={revisionLink(selected) + '&medya=model'} viewLink={id => link(building.id, undefined, selected.id, id)} versionLink={revisionLink(selected)} /> : <Preview name={selected.name} src={file(framed?.image ?? versionPicture(selected))} crop={framed?.focus === 'right'}
        action={<OpenRecord href={revisionLink(selected)} label={t('Open version')} />}
        chips={<div className="bl-chips"><span>{versionRole(selected)}</span>
          {transferred && <span data-state="positive">{t('Transferred to Unity')}</span>}
          {selected.active !== null && <span data-state={selected.active ? 'positive' : undefined}>{t(selected.active ? 'Active in scene' : 'Disabled in Unity')}</span>}
        </div>} />
    } else {
      preview = <Preview name={part?.name ?? building.name} text={part ? undefined : building.status} src={file(part ? undefined : building.cover)} />
    }
  } else {
    const hits = buildings.filter(b => (unity === 'all' || buildingUnity(b) === unity) && b.name.toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr')))
    const selected = hits.find(b => b.id === choice) ?? hits[0]
    menu = <>
      <h2>{t('{count} buildings', { count: hits.length })}</h2>
      <label className="ph-search"><Icon name="search" size={14} /><input aria-label={t('Search buildings')} placeholder={t('Search buildings')} value={query} onChange={e => setQuery(e.target.value)} /></label>
      <div className="ph-summary">{[['all','All'],['aktarildi','In Unity'],['eski','Older version'],['yok','Not moved over']].map(([id,label]) => <a className="ph-f" key={id} href={assetHash(entity.id,page.id,null,id === 'all' ? null : id)} aria-current={unity === id ? 'true' : undefined}>{t(label)} <b>{id === 'all' ? buildings.length : buildings.filter(b => buildingUnity(b) === id).length}</b></a>)}</div>
      {hits.length > 0 ? <div className="bl-stack bl-building-list" role="group" aria-label={page.title}>{hits.map(b =>
        <Row key={b.id} name={b.name} href={link(b.id)} src={file(b.cover)} crop={b.coverFocus === 'right'} line={b.status} selected={b === selected} onSelect={() => select(b.id)} />
      )}</div> : <p className="ph-note">{t(buildings.length ? 'No asset matches this.' : 'No buildings recorded yet.')}</p>}
      {pending.length > 0 && <section><h2>{t('Unassigned records')}</h2><div className="bl-stack">{pending.map(a =>
        <Row key={a.id} name={a.name} href={assetHash(entity.id,page.id,a.id)} src={file(a.cover)} line={a.type} />
      )}</div></section>}
    </>
    if (selected) {
      const lead = leadVersion(selected)
      const { image, focus } = framedBuildingPicture(page, lead, selected, entity.id)
      preview = <Preview name={selected.name} text={selected.status} src={file(image)} crop={focus === 'right'} action={<OpenRecord href={link(selected.id)} label={t('Open building')} />} />
    }
  }

  const title = unavailable ? t('Record not found') : version?.name ?? part?.name ?? building?.name ?? page.title
  return <div className="bl-library" ref={region}>
    <Trail items={trail} />
    <div className="ph-head"><div className="tx"><h1 ref={heading} tabIndex={-1}>{title}</h1></div>
      {!building && !unavailable && <>{!page.missing && <a className="ph-ghost" href={link() + '&html=1'}>{t('Open its own page')}</a>}
        <button type="button" className="ph-btn ph-primary" onClick={add}><Icon name="plus" size={14} />{t('Add an asset')}</button></>}
    </div>
    {menu && <div className={'bl-desk' + (preview ? '' : ' bl-desk-empty') + (mosque ? ' mosque-desk' : '')}><aside className="bl-pane bl-selection">{menu}</aside>{preview}</div>}
    {extra}
  </div>
}
