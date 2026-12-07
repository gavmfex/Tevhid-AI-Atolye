import { api } from './client'
import type { Mark, Stroke } from './annotate'

export type RevisionDraft = { identity: string; source: string; width: number; height: number; marks: Mark[]; note: string; strokes?: Stroke[] }
const writes = new Map<string, Promise<unknown>>()
export const loadRevision = async (scope: string, image: string) => {
  await Promise.allSettled([...writes.values()])
  return api<{ draft: RevisionDraft | null }>(`/image-revisions?scope=${encodeURIComponent(scope)}&image=${encodeURIComponent(image)}`)
}
export const saveRevision = (scope: string, draft: RevisionDraft, output?: string) => {
  const key = JSON.stringify([scope, draft.identity])
  const next = (writes.get(key) || Promise.resolve()).catch(() => {}).then(() => api('/image-revisions', { scope, ...draft, ...(output ? { output } : {}) }))
  writes.set(key, next)
  void next.finally(() => { if (writes.get(key) === next) writes.delete(key) }).catch(() => {})
  return next
}
