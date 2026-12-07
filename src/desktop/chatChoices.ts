import { t } from '../i18n'
import { api } from './client'
import type { ModelOption } from './AgentComposer'
import type { AgentId } from './types'

// Shared by a chat's message box, the new-chat screen and sending an issue: permission modes, thinking levels,
// the agent's models and how long ago.

export const effortLabels: Record<string, string> = { auto: 'Automatic', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Very high', max: 'Maximum', ultra: 'Ultra' }
export const claudeModes: { id: string; label: string; detail: string }[] = [
  { id: 'auto', label: 'Automatic', detail: 'Claude makes the permission decisions' },
  { id: 'default', label: 'Manual', detail: 'Always asks before making changes' },
  { id: 'acceptEdits', label: 'Accept edits', detail: 'Accepts all file edits automatically' },
  { id: 'plan', label: 'Plan', detail: 'Makes a plan before making changes' },
]
export const codexModes: { id: string; label: string; detail: string }[] = [
  { id: 'auto', label: 'Automatic', detail: 'Works in the folder, asks when it needs more' },
  { id: 'read-only', label: 'Read only', detail: 'Reads files, asks before every change' },
]

const locale = () => document.documentElement.lang === 'en' ? 'en-GB' : 'tr-TR'
/** "az önce", "2 dakika önce", "3 saat önce", "dün", then a date. */
export function relativeTime(at: string, now: number) {
  const seconds = Math.round((new Date(at).getTime() - now) / 1000)
  if (!Number.isFinite(seconds)) return ''
  const format = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' })
  if (seconds > -45) return t('just now')
  if (seconds > -3600) return format.format(Math.round(seconds / 60), 'minute')
  if (seconds > -86400) return format.format(Math.round(seconds / 3600), 'hour')
  if (seconds > -7 * 86400) return format.format(Math.round(seconds / 86400), 'day')
  return new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' })
}

const models = new Map<AgentId, Promise<ModelOption[]>>()
/** The models a visual chat of the agent can use, asked once per window. */
export const modelsOf = (agent: AgentId) => { if (!models.has(agent)) models.set(agent, api<ModelOption[]>(`/gui-models?agent=${agent}`).catch(() => { models.delete(agent); return [] })); return models.get(agent)! }
