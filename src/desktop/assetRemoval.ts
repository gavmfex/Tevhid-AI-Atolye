import { useCallback, useMemo, useState } from 'react'
import { api, reportError } from './client'
import { t } from '../i18n'

// Deleting asset files for good, shared by the catalogue and the All files gallery: one
// confirmation and the selection while choosing. Files skip the Recycle Bin; a Unity .meta goes
// too (desktop/service/gallery.mjs `remove`). The bar and marks are in AssetDelete.tsx.

interface DeleteResult { deleted: string[]; failed: { path: string; error: string }[] }

/** Asks once, deletes the project-relative `paths` and returns the ones that are gone ([] when cancelled). */
export async function deleteAssetFiles(projectId: string, paths: string[]): Promise<string[]> {
  if (!paths.length) return []
  const name = paths[0].split('/').pop() || paths[0]
  const question = paths.length === 1 ? t('Delete “{name}” for good? It does not go to the Recycle Bin and cannot be undone.', { name }) : t('Delete {count} files for good? They do not go to the Recycle Bin and cannot be undone.', { count: paths.length })
  if (!window.confirm(question)) return []
  try {
    const result = await api<DeleteResult>(`/projects/${encodeURIComponent(projectId)}/files/delete`, { paths })
    if (result.failed.length) reportError(t('{count} files could not be deleted: {list}', { count: result.failed.length, list: result.failed.slice(0, 3).map(item => `${item.path} (${item.error})`).join(', ') }))
    return result.deleted
  } catch (error) { reportError(error); return [] }
}

/** Which files are ticked while choosing; off by default. */
export function useAssetPick() {
  const [on, setOn] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const toggle = useCallback((path: string) => setPicked(value => { const next = new Set(value); if (!next.delete(path)) next.add(path); return next }), [])
  const add = useCallback((paths: string[]) => setPicked(value => new Set([...value, ...paths])), [])
  const clear = useCallback(() => setPicked(new Set()), [])
  const start = useCallback(() => setOn(true), [])
  const stop = useCallback(() => { setOn(false); setPicked(new Set()) }, [])
  return useMemo(() => ({ on, picked, toggle, add, clear, start, stop }), [on, picked, toggle, add, clear, start, stop])
}
export type AssetPick = ReturnType<typeof useAssetPick>
