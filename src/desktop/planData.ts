import { t } from '../i18n'
import { authHeaders, contentUrl } from './client'

// The shape of workspace/planlar/<id>/plan.json (desktop/service/plans.mjs keeps it tidy on save).

export type SectionKind = 'board' | 'cards' | 'doc' | 'list' | 'table'
export type ItemType = 'image' | 'note' | 'text' | 'frame'
export interface BoardItem { id: string; type: ItemType; x: number; y: number; w: number; h: number; z: number; src?: string; text?: string; color?: string; size?: number; link?: string }
export interface BoardLink { id: string; from: string; to: string; text?: string }
export interface Board { items: BoardItem[]; links: BoardLink[]; background: 'dots' | 'grid' | 'plain'; snap: boolean }
export interface Field { id: string; label: string }
export interface PlanCard { id: string; title: string; emoji?: string; image?: string; model?: string; line?: string; status?: string; text?: string; prompt?: string; values: Record<string, string>; gallery: string[]; levels: string[][] }
export interface Entry { id: string; title: string; text: string; tag?: string }
export interface Section {
  id: string; title: string; emoji: string; kind: SectionKind; color?: string; hidden?: boolean; note?: string
  board?: Board
  view?: 'tiles' | 'gallery'; fields?: Field[]; levelColumns?: string[]; cards?: PlanCard[]
  text?: string
  copy?: boolean; numbered?: boolean; entries?: Entry[]
  columns?: string[]; rows?: string[][]
}
/** The four idea fields. An absent field may be filled in from the project; '' means the user emptied it. */
export interface PlanIdea { sentence?: string; play?: string; look?: string; scale?: string }
/** A note or decision dropped along the way; `card` is "<section id>/<card id>". */
export interface PlanNote { id: string; date: string; kind: 'not' | 'karar'; text: string; topic?: string; card?: string }
/** The Yol tab's road: its stops in road order, `current` is the id of the one we are at. */
export interface RoadStreet { id: string; title: string; done: boolean }
export interface RoadStop extends RoadStreet { branch?: RoadStreet[] }
export interface PlanRoad { current: string; stops: RoadStop[] }
export interface Plan { version: 1; title: string; emoji: string; color: string; summary?: string; project?: string; cover?: string; updated?: string; idea?: PlanIdea; notes?: PlanNote[]; road?: PlanRoad; sections: Section[] }
export interface PlanDoc { id: string; folder: string; rev: number | null; plan: Plan }
export interface PlanSummary { id: string; title: string; emoji: string; color: string; summary: string | null; project: string | null; cover: string | null; updated: string | null; sections: number; items: number }

export const PLAN_COLORS = ['#f5b54a', '#f43f5e', '#a78bfa', '#3b82f6', '#22c55e', '#14b8a6', '#f97316', '#ec4899']
export const NOTE_COLORS = ['#fde68a', '#fbcfe8', '#bfdbfe', '#bbf7d0', '#ddd6fe', '#fed7aa', '#e5e7eb', '#1f2937']
export const STATUSES: { id: string; label: string; color: string }[] = [
  { id: 'fikir', label: 'Idea', color: '#94a3b8' },
  { id: 'taslak', label: 'Draft', color: '#f59e0b' },
  { id: 'cizimde', label: 'Being drawn', color: '#3b82f6' },
  { id: 'onayli', label: 'Approved', color: '#22c55e' },
]
export const KINDS: { id: SectionKind; emoji: string; label: string; line: string }[] = [
  { id: 'board', emoji: '🗺️', label: 'Board', line: 'Pictures, notes and lines placed freely, like Miro' },
  { id: 'cards', emoji: '🗂️', label: 'Cards', line: 'Buildings, characters, avatars, screens: each with a detail page' },
  { id: 'doc', emoji: '📄', label: 'Document', line: 'Free text with headings and pictures' },
  { id: 'list', emoji: '✍️', label: 'List', line: 'Prompts, skills or rules, each one copyable' },
  { id: 'table', emoji: '🏆', label: 'Table', line: 'Levels, rewards, prices…' },
]

/** Where a decision record's columns are: a table whose columns include Tarih, Konu and Karar is one. */
export function decisionColumns(section: Section) {
  if (section.kind !== 'table') return null
  const names = (section.columns || []).map(name => name.trim().toLocaleLowerCase('tr')), at = (name: string) => names.indexOf(name)
  return at('tarih') < 0 || at('konu') < 0 || at('karar') < 0 ? null : { date: at('tarih'), topic: at('konu'), text: at('karar'), status: at('durum') }
}

export const newId = () => Math.random().toString(36).slice(2, 12)
export const message = (value: unknown) => value instanceof Error ? value.message : String(value)
/** A plan picture (gorseller/…, relative to the plan) as a URL; full URLs pass through. */
export const planImage = (plan: string, file: string | undefined | null) => !file ? '' : /^(https?:|data:|blob:)/.test(file) ? file : contentUrl(`/workspace/planlar/${plan}/${file.replace(/^\.?\//, '')}`)

/** The file on disk behind a plan picture or model (the Workshop content folder is `repo`); none for a web address. */
export const planFile = (repo: string, plan: string, file: string | undefined | null) => !file || !repo || /^(https?:|data:|blob:)/.test(file) ? undefined : [repo.replace(/[\\/]+$/, ''), 'workspace', 'planlar', plan, ...file.replace(/^\.?[\\/]/, '').split(/[\\/]/)].join('\\')

export async function uploadPlanImage(plan: string, file: Blob, name: string): Promise<string> {
  const response = await fetch(`/api/plans/${encodeURIComponent(plan)}/image`, { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) }, body: file })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || t('Request failed ({status})', { status: response.status }))
  return value.file as string
}

/** A picture's own size, to place it on the board without stretching. */
export function imageSize(file: Blob): Promise<{ w: number; h: number }> {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file), image = new Image()
    image.onload = () => { resolve({ w: image.naturalWidth || 320, h: image.naturalHeight || 240 }); URL.revokeObjectURL(url) }
    image.onerror = () => { resolve({ w: 320, h: 240 }); URL.revokeObjectURL(url) }
    image.src = url
  })
}

export const isImageFile = (file: File) => /^image\//.test(file.type) || /\.(png|jpe?g|webp|gif|svg)$/i.test(file.name)
export const typing = (target: EventTarget | null) => { const element = target as HTMLElement | null; return !!element && (['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName) || element.isContentEditable) }
