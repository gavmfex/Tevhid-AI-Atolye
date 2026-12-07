import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { WorkspaceEntity } from '../types'
import { assetHash, ASSETS_STEP, entityHash } from '../lib/route'
import { t } from '../i18n'
import { Icon } from './Icons'
import { DeskChoice, DeskImage } from './AssetCategoryDesk'
import { initialPicture, pictureGroup, PICTURE_GROUPS } from './assetPictures'
import { Trail, projectTrail } from './ProjectHome'
import AssetImagePreview, { recordPreview } from './AssetImagePreview'
import { recordFile, type AssetPicture, type AssetRecord, type AssetRecords, type RecordPage } from './projectData'
import ModelStageView from './ModelStageView'
import './asset-navigator.css'

// Storyboard captions already name their chapter. Other assets retain their existing picture groups.
const chapter = (picture: AssetPicture) => picture.name.match(/^Kare\s+\d+[a-z]?\s*·\s*([^·]+)\s*·/iu)?.[1].trim()
const viewGroup = (picture: AssetPicture) => chapter(picture) || pictureGroup(picture)
const groupLabel = (id: string) => t(PICTURE_GROUPS.find(([key]) => key === id)?.[1] || id)
const shortName = (picture: AssetPicture) => chapter(picture) ? picture.name.split(' · ').slice(0, 2).join(' · ') : picture.name || t('Pictures')

/** A fixed working area: only the view list and the optional record panel scroll. */
export default function AssetNavigator({ entity, records, page, asset, facts, details }: {
  entity: WorkspaceEntity; records: AssetRecords; page: RecordPage; asset: AssetRecord; facts: ReactNode; details: ReactNode
}) {
  const shots = asset.pictures, first = initialPicture(asset)
  const ext = asset.model?.split('.').pop()?.toLowerCase() ?? ''
  const canTurn = !!asset.model && ['glb', 'gltf', 'fbx', 'obj'].includes(ext)
  const [shot, setShot] = useState(first), [turning, setTurning] = useState(!shots.length && canTurn)
  const [filter, setFilter] = useState(() => shots[first] && !chapter(shots[first]) ? viewGroup(shots[first]) : '')
  const [query, setQuery] = useState(''), [info, setInfo] = useState(false), [nav, setNav] = useState(false), [enlarged, setEnlarged] = useState(false)
  const workspace = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null)
  const navButton = useRef<HTMLButtonElement>(null), infoButton = useRef<HTMLButtonElement>(null), search = useRef<HTMLInputElement>(null)
  const selected = Math.min(shot, shots.length - 1), picture = shots[selected], media = picture?.src || asset.cover
  const groups = [...new Set(shots.map(viewGroup))]
  const needle = query.trim().toLocaleLowerCase('tr')
  const visible = shots.map((item, index) => ({ item, index })).filter(({ item }) => (!filter || viewGroup(item) === filter) && (!needle || item.name.toLocaleLowerCase('tr').includes(needle)))
  const position = visible.findIndex(({ index }) => index === selected)
  const choose = (index: number) => { setShot(index); setTurning(false); setNav(false) }
  const move = useCallback((step: number) => {
    if (turning) return
    const position = visible.findIndex(({ index }) => index === selected)
    const target = position >= 0 ? visible[position + step] : undefined
    if (target) setShot(target.index)
  }, [visible, selected, turning])
  const narrowList = (value: string, text: string) => {
    setFilter(value); setQuery(text)
    const matches = shots.map((item, index) => ({ item, index })).filter(({ item }) => (!value || viewGroup(item) === value) && item.name.toLocaleLowerCase('tr').includes(text.trim().toLocaleLowerCase('tr')))
    if (matches.length && !matches.some(({ index }) => index === selected)) setShot(matches[0].index)
    setTurning(false)
  }
  useEffect(() => {
    const element = list.current?.querySelector<HTMLElement>('[aria-pressed=true]'), container = list.current
    if (!element || !container) return
    const rect = element.getBoundingClientRect(), bounds = container.getBoundingClientRect()
    const bottom = bounds.bottom - (parseFloat(getComputedStyle(container).scrollPaddingBottom) || 0)
    if (rect.top < bounds.top) container.scrollTop -= bounds.top - rect.top
    else if (rect.bottom > bottom) container.scrollTop += rect.bottom - bottom
  }, [selected, filter, query, turning])
  useEffect(() => {
    if (nav) search.current?.focus()
  }, [nav])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || document.querySelector('.ph-overlay,.desk-scrim') || target?.closest('input,textarea,select,[contenteditable=true]')) return
      // A chat or another pane keeps its own arrow keys.
      if (target && target !== document.body && !workspace.current?.contains(target)) return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); move(event.key === 'ArrowLeft' ? -1 : 1) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [move])
  const closeInfo = () => { setInfo(false); infoButton.current?.focus() }
  const closeNav = () => { setNav(false); navButton.current?.focus() }
  return <div className="avn-workspace" ref={workspace} onKeyDown={event => {
    if (event.key !== 'Escape' || enlarged) return
    if (nav || info) { event.preventDefault(); event.stopPropagation(); if (nav) closeNav(); else closeInfo() }
  }}>
    <Trail items={[...projectTrail(entity), { label: t('Assets'), href: entityHash(entity.id, ASSETS_STEP) }, { label: page.title, href: assetHash(entity.id, page.id) }, { label: asset.name }]} />
    <header className="ph-head avn-heading">
      <div className="tx"><h1 title={asset.name}>{asset.emoji} {asset.name}</h1><p>{asset.type}</p></div>
      {page.assets.length > 1 && <nav className="avn-records" aria-label={t('Choose asset record')}>
        {page.assets.length <= 5 ? page.assets.map(record => <a key={record.id} href={assetHash(entity.id, page.id, record.id)} aria-current={record.id === asset.id ? 'page' : undefined} title={record.name}>{record.name}</a>)
          : <select value={asset.id} aria-label={t('Choose asset record')} onChange={event => { window.location.hash = assetHash(entity.id, page.id, event.target.value) }}>{page.assets.map(record => <option key={record.id} value={record.id}>{record.name}</option>)}</select>}
      </nav>}
    </header>
    <div className={'avn-desk' + (nav ? ' avn-nav-open' : '')}>
      <aside className="avn-nav acd-views" aria-label={t('Asset views')}>
        <header className="avn-nav-heading"><h2>{t('Asset views')}</h2><small aria-label={t('{shown} / {total} views', { shown: visible.length, total: shots.length })}>{visible.length === shots.length ? shots.length : `${visible.length} / ${shots.length}`}</small><button type="button" className="avn-close-nav" onClick={closeNav} aria-label={t('Close view list')}><Icon name="close" size={17} /></button></header>
        <label className="ph-search avn-search"><Icon name="search" size={15} /><input ref={search} type="search" value={query} onChange={event => narrowList(filter, event.target.value)} placeholder={t('Search views…')} aria-label={t('Search asset views')} disabled={!shots.length} /></label>
        <div className="avn-nav-options">
          <div className="ph-stage-tabs acd-view-modes" role="group" aria-label={t('View')}>
            <button type="button" aria-pressed={!turning} disabled={!media} onClick={() => setTurning(false)}>{t('Pictures')}{shots.length ? ' · ' + shots.length : ''}</button>
            <button type="button" aria-pressed={turning} disabled={!canTurn} title={canTurn ? undefined : t('This asset has no 3D model to turn')} onClick={() => setTurning(true)}><Icon name="box" size={13} />3D</button>
          </div>
          {groups.length > 1 && <div className="ph-picture-tabs acd-picture-groups" role="group" aria-label={t('Picture categories')}>
            <button type="button" aria-pressed={!turning && !filter} onClick={() => narrowList('', query)}>{t('All')} <small>{shots.length}</small></button>
            {groups.map(id => <button type="button" key={id} aria-pressed={!turning && filter === id} onClick={() => narrowList(id, query)}>{groupLabel(id)} <small>{shots.filter(item => viewGroup(item) === id).length}</small></button>)}
          </div>}
        </div>
        <div className="avn-list acd-stack" ref={list}>
          {visible.map(({ item, index }) => <DeskChoice key={index + '-' + item.src} title={shortName(item)} ariaLabel={shortName(item)} subtitle={groups.length > 1 ? groupLabel(viewGroup(item)) : undefined} image={recordFile(records, page, item.src)} selected={!turning && index === selected} onSelect={() => choose(index)} />)}
          {!visible.length && <div className="avn-empty"><b>{t(shots.length ? 'No view matches this search' : 'No picture recorded yet')}</b>{shots.length > 0 && <button type="button" className="ph-ghost" onClick={() => narrowList('', '')}>{t('Clear the filters')}</button>}</div>}
        </div>
      </aside>
      <section className="avn-main acd-preview" aria-label={t('Asset preview')}>
        <header className="avn-toolbar acd-preview-head"><div><h2 title={picture?.name || asset.name}>{turning ? '3D' : picture ? shortName(picture) : t('Asset preview')}</h2>{picture && !turning && <p>{groupLabel(viewGroup(picture))}</p>}</div>
          <button type="button" className="ph-ghost avn-open-nav" ref={navButton} aria-expanded={nav} aria-label={t('Open view list')} onClick={() => setNav(value => !value)}><Icon name="list" size={15} />{t('Asset views')}</button>
          <nav className="avn-paging" aria-label={t('Navigate asset views')}><button type="button" className="ph-ghost avn-previous" disabled={turning || position <= 0} onClick={() => move(-1)} aria-label={t('Previous view')}><Icon name="arrow" size={14} /><span>{t('Previous')}</span></button><span className="avn-position" aria-live="polite">{turning || position < 0 ? '—' : position + 1} / {visible.length}</span><button type="button" className="ph-ghost avn-next" disabled={turning || position < 0 || position === visible.length - 1} onClick={() => move(1)} aria-label={t('Next view')}><span>{t('Next')}</span><Icon name="arrow" size={14} /></button></nav>
        </header>
        <div className="avn-content">
          <div className="avn-viewer">
            {turning && canTurn ? <div className="ph-stage avn-stage"><ModelStageView url={recordFile(records, page, asset.model!)} ext={ext} /></div>
              : media ? <div className="acd-stage avn-stage"><button type="button" className="acd-enlarge" onClick={() => setEnlarged(true)} aria-label={t('Enlarge asset picture')}><DeskImage src={recordFile(records, page, media)} alt={picture?.name || asset.name} fallback={asset.emoji || page.icon} /></button></div>
                : <div className="avn-empty">{t('No picture recorded yet')}</div>}
            <p className="avn-caption">{turning ? t('Drag to turn · Wheel to zoom') : picture?.name}</p>
            {!turning && media && <div className="avn-image-tools"><button type="button" className="ph-ghost" onClick={() => setEnlarged(true)}><Icon name="expand" size={14} />{t('Enlarge')}</button><a className="ph-ghost" href={recordFile(records, page, media)} download><Icon name="download" size={14} />{t('Download picture')}</a></div>}
          </div>
          {info && <aside className="avn-info" aria-label={t('Asset record details')}><header><h2>{t('Asset record details')}</h2><button type="button" className="ph-ghost" onClick={closeInfo} aria-label={t('Close record details')}><Icon name="close" size={16} /></button></header>{facts}{details}</aside>}
        </div>
        <footer className="avn-footer"><span title={asset.name}>{asset.name}</span><button type="button" className="ph-ghost" ref={infoButton} aria-expanded={info} onClick={() => setInfo(value => !value)}><Icon name="help" size={15} />{t('Asset record details')}</button></footer>
      </section>
    </div>
    {enlarged && media && <AssetImagePreview images={shots.length ? shots.map(item => recordPreview(records, page, item.src, item.name || asset.name)) : [recordPreview(records, page, media, asset.name)]} start={Math.max(0, selected)} onClose={() => setEnlarged(false)} />}
  </div>
}
