import { assetHash } from '../lib/route'
import { t } from '../i18n'
import type { Building, BuildingVersion, RecordPage } from './projectData'

export const leadVersion = (building: Building) => building.versions.find(v => v.id === building.mainVersionId) ?? building.versions[0]

export const isKasabaMosque = (projectId: string, page: RecordPage, buildingId?: string) =>
  projectId === 'proje-ornek-deneme-2' && page.id === 'binalar' && buildingId === 'mescit'

// Use a tighter recorded game frame for the building preview when the full-scene cover is off centre.
export function framedBuildingPicture(page: RecordPage, version?: BuildingVersion, building?: Building, projectId?: string) {
  if (projectId && isKasabaMosque(projectId, page, building?.id)) {
    const game = version?.views.find(view => view.kind === 'oyun')
    if (game) return { image: game.src, focus: version?.coverFocus }
  }
  const source = page.assets.find(asset => asset.id === version?.assetId)
  const focus = version?.coverFocus ?? building?.coverFocus
  const framed = focus === 'right'
    ? source?.pictures.find(picture => picture.kind === 'oyun' && picture.src !== version?.cover)?.src
      || version?.views.find(view => view.kind === 'yakin')?.src
    : undefined
  const image = framed || version?.cover || building?.cover || version?.views.find(view => view.kind === 'oyun')?.src
    || source?.cover || source?.pictures[0]?.src
  return { image, focus: framed ? undefined : focus }
}

const versionRoles = { asil: 'Main version', secenek: 'Option', arsiv: 'Older version', konsept: 'Concept', referans: 'Reference' }
export const versionRole = (version: BuildingVersion) => t(versionRoles[version.role])

export function versionLabel(v: BuildingVersion) {
  return [versionRole(v), v.active === true ? t('In Unity') : v.active === false ? t('Disabled in Unity') : '', v.date ? localDate(v.date) : t('Date not specified')].filter(Boolean).join(' · ')
}

export function localDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date
  return new Date(date + 'T12:00:00Z').toLocaleDateString(document.documentElement.lang || 'tr', { year: 'numeric', month: 'long', day: 'numeric' })
}

export function buildingUnity(b: Building) {
  const lead = leadVersion(b)
  return lead?.active === true ? 'aktarildi' : lead?.role === 'arsiv' ? 'eski' : 'yok'
}

export function versionOwner(page: RecordPage, assetId: string) {
  for (const building of page.buildings ?? []) {
    const version = building.versions.find(v => v.assetId === assetId)
    if (version) return { building, version, part: undefined }
  }
  for (const building of page.buildings ?? []) for (const part of building.parts) {
    const version = part.versions.find(v => v.assetId === assetId)
    if (version) return { building, version, part }
  }
}

export function buildingHash(project: string, page: string, bina?: string, parca?: string, surum?: string, gorunum?: string) {
  const q = new URLSearchParams()
  for (const [key, value] of Object.entries({ bina, parca, surum, gorunum })) if (value) q.set(key, value)
  return assetHash(project, page) + (q.size ? '&' + q : '')
}

// Category totals and the project's Unity filters count buildings, while pending records remain available on the page.
export function topLevelAssets(page: RecordPage) {
  if (!page.buildings) return page.assets
  return page.buildings.flatMap(b => {
    const version = leadVersion(b)
    const source = page.assets.find(a => a.id === version?.assetId)
    return source ? [{ ...source, name: b.name, cover: b.cover, unity: buildingUnity(b) }] : []
  })
}

export function topLevelHref(project: string, page: RecordPage, recordId: string) {
  const owner = page.buildings?.find(b => leadVersion(b)?.assetId === recordId)
  return owner ? buildingHash(project, page.id, owner.id) : assetHash(project, page.id, recordId)
}
