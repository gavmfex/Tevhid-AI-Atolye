import { useState, type ReactNode } from 'react'
import { t } from '../i18n'
import { Icon } from './Icons'
import { leadVersion } from './buildingRecords'
import type { AssetRecord, AssetRecords } from './projectData'
import './asset-category-desk.css'

export function DeskImage({ src, alt = '', fallback }: { src?: string | null; alt?: string; fallback?: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null)
  return src && failed !== src
    ? <img src={src} alt={alt} draggable={false} onError={() => setFailed(src)} />
    : <span className="acd-symbol">{fallback ?? <Icon name="box" size={32} />}</span>
}

export function DeskChoice({ title, subtitle, image, icon, selected, onSelect, ariaLabel }: { title: string; subtitle?: string; image?: string | null; icon?: string; selected: boolean; onSelect: () => void; ariaLabel?: string }) {
  return <button type="button" className="acd-choice" aria-label={ariaLabel} aria-pressed={selected} onClick={onSelect} title={title}>
    <span className="acd-thumb" aria-hidden="true"><DeskImage src={image} fallback={icon} /></span>
    <span className="acd-choice-copy"><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</span>
    <span className="acd-arrow" aria-hidden="true">›</span>
  </button>
}

export function AssetDesk({ label, choices, preview, long = false }: { label: string; choices: ReactNode; preview: ReactNode; long?: boolean }) {
  return <div className="acd-desk">
    <section className={'acd-pane acd-selection' + (long ? ' acd-long' : '')} aria-label={label}>{choices}</section>
    {preview}
  </div>
}

export function DeskPreview({ title, description, action, children }: { title: string; description?: string; action?: { href: string; label: string }; children: ReactNode }) {
  return <section className="acd-pane acd-preview" aria-label={title}>
    <header className="acd-preview-head">
      <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
      {action && <a className="ph-btn ph-primary acd-action" href={action.href}>{action.label}<Icon name="arrow" size={14} /></a>}
    </header>
    {children}
  </section>
}

function heightOf(asset: AssetRecord | undefined) {
  if (!asset) return null
  const value = asset.stats.find(([, label]) => /\b(?:yükseklik|boy|height)\b/iu.test(label))?.[0]
    // Older records describe the footprint in the label of the height measurement.
    ?? asset.stats.find(([, label]) => /\d[,.]?\d*\s*×\s*\d[,.]?\d*\s*m\s+taban\b/iu.test(label))?.[0]
  const meters = Number(value?.match(/^(\d+(?:[,.]\d+)?)\s*m$/i)?.[1].replace(',', '.'))
  return value && meters > 0 ? { id: asset.id, name: asset.name, meters, value } : null
}

export function RecordedHeights({ records }: { records: AssetRecords }) {
  const entries = records.pages.filter(page => page.category === 'buildings' || page.category === 'trees').flatMap(page => {
    const measured = page.buildings
      ? page.buildings.map(building => {
        const lead = leadVersion(building)
        const versions = [lead, ...building.versions.filter(version => version !== lead)]
        return versions.map(version => heightOf(page.assets.find(asset => asset.id === version?.assetId))).find(Boolean)
      })
      : page.assets.map(heightOf)
    return measured.flatMap(entry => entry ? [{ ...entry, id: page.id + '/' + entry.id }] : [])
  }).sort((a, b) => b.meters - a.meters).slice(0, 6)

  if (!entries.length) return <p className="acd-record-note">{t('No heights recorded yet')}</p>
  return <div className="acd-ruler">
    <h3>{t('Recorded heights')}</h3>
    <ul>{entries.map(entry => <li key={entry.id}>
      <div><strong>{entry.name}</strong><span>{entry.value}</span></div>
      <span className="acd-ruler-track" aria-hidden="true"><i style={{ width: (entry.meters / entries[0].meters * 100) + '%' }} /></span>
    </li>)}</ul>
  </div>
}
