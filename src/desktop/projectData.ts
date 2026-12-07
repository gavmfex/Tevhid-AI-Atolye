import { useCallback, useEffect, useState } from 'react'
import { useSidebarPrefs } from './sidebar-prefs'
import { autoGlyph } from './projectGlyphs'
import { api, contentUrl, onServiceEvent } from './client'
import { onAssetsChanged } from './assetEvents'
import type { WorkspaceEntity } from '../types'
import type { PlanDoc, PlanSummary, Section } from './planData'
import { t } from '../i18n'

// What a project's own screens read: its introduction (proje.json), its asset records (veri.js of each
// page, desktop/service/project-showcase.mjs) and its plan (plan.json).

export interface Showcase { tagline: string; about: string; cover: string | null; coverFit: 'cover' | 'contain'; facts: string[]; shelf: { page: string; asset: string }[]; concepts: string | null }
export interface AssetPicture { kind: string; src: string; name: string }
export interface AssetRecord {
  coverMode?: 'konsept' | 'model'
  id: string; name: string; emoji: string; type: string; status: string; unity: string; plan: string | null; cover: string | null; model: string | null; summary: string
  stats: [string, string][]; budget: { name: string; triangles: number; limit: number }[]; pictures: AssetPicture[]; colors: { hex: string; name: string; where: string }[]
  parts: { name: string; triangles: number | null; count: number }[]; notes: [string, string][]; files: [string, string][]; measured: string | null; updated: string | null
}
export interface BuildingView { id: string; name: string; src: string; kind: string; date: string | null }
export interface BuildingVersion {
  id: string; name: string; assetId: string; role: 'asil' | 'secenek' | 'arsiv' | 'konsept' | 'referans'
  triangles?: number; buildingVersionId?: string; coverFocus?: 'right'
  active: boolean | null; date: string | null; cover: string | null; views: BuildingView[]
}
export interface BuildingPart { id: string; name: string; versions: BuildingVersion[] }
export interface Building {
  id: string; name: string; mainVersionId: string | null; cover: string | null; coverFocus?: 'right'; status: string
  versions: BuildingVersion[]; parts: BuildingPart[]
}
export interface RecordPage { buildings?: Building[]; id: string; title: string; description: string; icon: string; category: string; page: string; dir: string; cover: string | null; missing: boolean; native: boolean; color: string | null; assets: AssetRecord[] }
export interface AssetRecords { base: string; folder: string; pages: RecordPage[] }

const encodePath = (value: string) => value.split('/').map(encodeURIComponent).join('/')
/** A file of the project card's folder as a URL. */
export const projectFile = (base: string, file: string) => contentUrl(`/workspace/${encodePath(base)}/${encodePath(file)}`)
/** A file named by an asset record, which is relative to its page's folder. */
export const recordFile = (records: AssetRecords, page: RecordPage, file: string) => projectFile(records.base, `${page.dir}/${file}`)

const recordCache = new Map<string, AssetRecords>()
export function useAssetRecords(projectId: string | null) {
  const [records, setRecords] = useState<AssetRecords | null>(() => projectId ? recordCache.get(projectId) ?? null : null)
  const [error, setError] = useState('')
  // Written with then/catch rather than await so the lint sees every state change happens once the answer arrives.
  const reload = useCallback(async () => {
    if (!projectId) return
    await api<AssetRecords>(`/projects/${encodeURIComponent(projectId)}/asset-records`)
      .then(value => { recordCache.set(projectId, value); setRecords(value); setError('') })
      .catch((value: unknown) => { setError(value instanceof Error ? value.message : String(value)) })
  }, [projectId])
  // Another project: show its cached records at once (set while rendering, not in an effect).
  const [shownProject, setShownProject] = useState(projectId)
  if (shownProject !== projectId) { setShownProject(projectId); setRecords(projectId ? recordCache.get(projectId) ?? null : null) }
  useEffect(() => {
    void reload()
    return projectId ? onAssetsChanged(projectId, () => void reload()) : undefined
  }, [projectId, reload])
  return { records, error, reload }
}

export function useShowcase(projectId: string) {
  const [showcase, setShowcase] = useState<Showcase | null>(null)
  const reload = useCallback(() => api<Showcase>(`/projects/${encodeURIComponent(projectId)}/showcase`).then(setShowcase).catch(() => setShowcase({ tagline: '', about: '', cover: null, coverFit: 'cover', facts: [], shelf: [], concepts: null })), [projectId])
  useEffect(() => { void reload(); return onAssetsChanged(projectId, () => void reload()) }, [projectId, reload])
  return { showcase, reload, setShowcase }
}

/** The plans' list, kept fresh: which plan belongs to which project. */
export function usePlanIndex(enabled = true) {
  const [plans, setPlans] = useState<PlanSummary[] | null>(null)
  useEffect(() => {
    if (!enabled) return
    let live = true, timer = 0
    const load = () => api<{ plans: PlanSummary[] }>('/plans').then(value => { if (live) setPlans(value.plans) }).catch(() => { if (live) setPlans([]) })
    void load()
    const off = onServiceEvent(event => { if (event.type === 'plans') { clearTimeout(timer); timer = window.setTimeout(() => void load(), 250) } })
    return () => { live = false; off(); clearTimeout(timer) }
  }, [enabled])
  return plans
}

/** The project's plan, whole. `null` while loading or when it has none (`known` tells them apart). */
export function useProjectPlan(projectId: string) {
  const plans = usePlanIndex()
  const summary = plans?.find(item => item.project === projectId) ?? null
  const [doc, setDoc] = useState<PlanDoc | null>(null)
  const id = summary?.id, updated = summary?.updated
  // No plan any more: forget the old one (set while rendering, not in an effect).
  const [shownId, setShownId] = useState(id)
  if (shownId !== id) { setShownId(id); if (!id) setDoc(null) }
  useEffect(() => {
    if (!id) return
    let live = true
    api<PlanDoc>(`/plans/${encodeURIComponent(id)}`).then(value => { if (live) setDoc(value) }).catch(() => { if (live) setDoc(null) })
    return () => { live = false }
  }, [id, updated])
  return { doc, known: plans !== null, summary }
}

export interface Phase { id: string; title: string; total: number; done: number; going: number; next: string | null }
/** The roadmap in a plan's document: "### Heading" groups with "- [ ]", "- [~]" and "- [x]" lines. */
export function roadmapOf(sections: Section[]): { section: Section; phases: Phase[] } | null {
  for (const section of sections) {
    if (section.kind !== 'doc' || section.hidden || !section.text || !/^- \[[ x~]\]/m.test(section.text)) continue
    const phases: Phase[] = []
    for (const part of section.text.split(/^### /m).slice(1)) {
      const [head = '', ...rest] = part.split('\n'), body = rest.join('\n').split(/^## /m)[0]
      const boxes = body.match(/^- \[[ x~]\]/gm)
      if (!boxes) continue
      const words = head.split('—'), title = (words[1] ?? words[0]).split('(')[0].trim()
      const open = /^- \[ \] \*\*([^*]+)\*\*/m.exec(body)?.[1] ?? /^- \[ \] (.+)$/m.exec(body)?.[1] ?? null
      phases.push({ id: words.length > 1 ? words[0].trim().replace(/^FAZ\s+/i, '') : '', title, total: boxes.length, done: boxes.filter(box => box.includes('x')).length, going: boxes.filter(box => box.includes('~')).length, next: open ? open.trim().replace(/[.:]+$/, '') : null })
    }
    if (phases.length) return { section, phases }
  }
  return null
}

export interface BoardStep { id: string; title: string; note: string; count: number; image: string | null }
/** A plan board's frames from left to right: the story the board tells, drawn as a small diagram. */
export function boardSteps(section: Section | undefined): BoardStep[] {
  const items = section?.board?.items ?? []
  const inside = (frame: typeof items[number], item: typeof items[number]) => item.x >= frame.x && item.x < frame.x + frame.w && item.y >= frame.y && item.y < frame.y + frame.h
  return items.filter(item => item.type === 'frame').sort((a, b) => a.x - b.x).map(frame => {
    const pictures = items.filter(item => item.type === 'image' && item.src && inside(frame, item)).sort((a, b) => a.y - b.y || a.x - b.x)
    const note = items.find(item => item.type === 'note' && inside(frame, item))
    return { id: frame.id, title: frame.text || '', note: note?.text ?? '', count: pictures.length, image: pictures[0]?.src ?? null }
  })
}

const KINDS: Record<string, string> = { unity: 'Unity', godot: 'Godot', expo: 'Expo', 'react-native': 'React Native', node: 'Node', folder: 'Folder', workshop: 'Workshop' }
/** What kind of project this is, with its version: "Unity 6000.5.1f1". */
export const kindOf = (entity: WorkspaceEntity) => { const project = entity.project; return project ? `${t(KINDS[project.kind] || project.kind)}${project.version ? ` ${project.version}` : ''}` : '' }

/** The project's colour: the one the user picked for it, else its icon's own. */
export function useProjectTone(entity: WorkspaceEntity) {
  const style = useSidebarPrefs().projectStyle[entity.id]
  return style?.color || autoGlyph(entity).tone
}
