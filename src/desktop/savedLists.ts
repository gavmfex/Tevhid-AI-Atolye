// Saved lists of the to-do screen (Kayıtlı listeler, 2026-10-24): a tab, scope, filters, search and time
// window kept under a name by the service (desktop/service/issues.mjs addList), so they survive a restart.

export type When = '' | 'today' | 'week'
export type ListView = 'all' | 'active' | 'backlog' | 'recent'
export interface SavedList { id: string; name: string; view: ListView; scope: string; filters: Record<string, string[]>; search: string; when: When; createdAt: string }

const DAY = 86400000
/** Whether an item was touched (created, changed or finished) in the time window. */
export function inWindow(issue: { createdAt: string; updatedAt: string; completedAt: string | null }, when: When, now = new Date()) {
  if (!when) return true
  const latest = [issue.createdAt, issue.updatedAt, issue.completedAt || ''].reduce((last, value) => value > last ? value : last, '')
  if (!latest) return false
  const at = new Date(latest)
  if (when === 'today') return at.toDateString() === now.toDateString()
  return now.getTime() - at.getTime() < 7 * DAY
}
export const WHEN_LABEL: Record<Exclude<When, ''>, string> = { today: 'Touched today', week: 'Touched this week' }
