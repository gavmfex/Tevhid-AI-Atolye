import { useEffect, useSyncExternalStore } from 'react'
import type { WorkspaceEntity } from '../types'
import { api } from './client'
import { t } from '../i18n'

const folderKey = (value: string) => value.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase()
/** Whether a folder is the root itself or lies inside it. */
export const inFolder = (cwd: string, root: string) => folderKey(cwd) === folderKey(root) || folderKey(cwd).startsWith(folderKey(root) + '\\')

/** The project a chat belongs to: the one whose folder holds its working folder (the deepest one, for nested folders). */
export function projectOf(cwd: string, projects: WorkspaceEntity[]) {
  let best: WorkspaceEntity | undefined
  for (const item of projects) if (item.project?.path && inFolder(cwd, item.project.path) && (!best || item.project.path.length > best.project!.path.length)) best = item
  return best
}

// The active projects, loaded once per window and shared by every chat view; refreshed when the workspace changes.
let projects: WorkspaceEntity[] = []
let loaded = false
const listeners = new Set<() => void>()
const load = () => api<{ entities: WorkspaceEntity[] }>('/workspace').then(value => {
  projects = value.entities.filter(item => item.project && item.status !== 'archived')
  listeners.forEach(listener => listener())
}).catch(() => {})
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  if (listeners.size === 1) window.addEventListener('atolye-workspace-changed', load)
  return () => { listeners.delete(listener); if (!listeners.size) window.removeEventListener('atolye-workspace-changed', load) }
}

/** The projects chats can belong to (unarchived workspace entities with a project folder). */
export function useChatProjects() {
  const value = useSyncExternalStore(subscribe, () => projects)
  useEffect(() => { if (!loaded) { loaded = true; void load() } }, [])
  return value
}

const placeKey = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
/** Where a chat works, as the chat list groups chats: a project, the Workshop, no project, or a folder of its own. */
export interface ChatPlace { key: string; title: string; path: string; project?: WorkspaceEntity; scratch?: boolean }
/** `scratch`: the folder of chats without a project (from the service; empty when unknown). */
export function placeOf(cwd: string, projects: WorkspaceEntity[], repo: string, scratch?: string): ChatPlace {
  if (scratch && inFolder(cwd, scratch)) return { key: placeKey(scratch), title: t('Without a project'), path: scratch, scratch: true }
  const project = projectOf(cwd, projects), path = project?.project?.path || cwd, key = placeKey(path)
  return { key, title: project?.title || (key === placeKey(repo) ? t('Workshop') : path.split(/[\\/]/).filter(Boolean).slice(-1)[0] || path), path, project }
}
