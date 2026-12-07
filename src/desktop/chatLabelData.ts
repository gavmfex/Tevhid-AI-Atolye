import { api, reportError, saveWorkspaceSettings, useDesktop } from './client'
import { chatMarks, chatMarkName, hasChatMark } from './chatMarks'
import type { ChatLabel, ChatLabelGroup, ChatSession, ChatTagSettings, ChatTopView, ChatListView } from './types'
import { t } from '../i18n'

// The chat's labels beyond its review state (see desktop/service/chat-labels.mjs): what the top panel, the
// chat list and the Labels page share. The list of groups and labels lives in the settings, a chat keeps ids.
const EMPTY: ChatTagSettings = { top: 'icons', list: 'off', listGroups: [], groups: [], labels: [], views: [] }
export const useChatTags = () => useDesktop().settings.chatTags ?? EMPTY
export const saveChatTags = async (patch: Partial<ChatTagSettings>) => {
  const saved = await saveWorkspaceSettings({ chatTags: patch } as never)
  for (const key of ['topNames', 'listNames', 'topCompact'] as const) {
    if (patch[key] !== undefined && (saved.chatTags?.[key] ?? (key !== 'topCompact')) !== patch[key]) {
      throw new Error(t('The label setting was not saved. Reopen the Workshop to load the update.'))
    }
  }
  if (patch.topGroups && JSON.stringify(saved.chatTags?.topGroups) !== JSON.stringify(patch.topGroups)) {
    throw new Error(t('The label setting was not saved. Reopen the Workshop to load the update.'))
  }
  if (patch.customMarks && JSON.stringify(saved.chatTags?.customMarks?.map(mark => mark.id)) !== JSON.stringify(patch.customMarks.map(mark => mark.id))) {
    throw new Error(t('The label setting was not saved. Reopen the Workshop to load the update.'))
  }
  if (patch.marks) {
    const actual = saved.chatTags?.marks || {}
    const matches = Object.keys(actual).length === Object.keys(patch.marks).length && Object.entries(patch.marks).every(([id, style]) => {
      const value = actual[id as keyof typeof actual]
      return (['name', 'glyph', 'color'] as const).every(key => value?.[key] === style?.[key])
    })
    if (!matches) throw new Error(t('The label setting was not saved. Reopen the Workshop to load the update.'))
  }
  return saved
}

/** Everything a row of labels draws, whichever group it comes from. */
export interface LabelItem { id: string; group: string; name: string; glyph: string; tone: string; mark?: boolean; archived?: boolean }
const fromLabel = (label: ChatLabel): LabelItem => ({ id: label.id, group: label.group, name: label.name, glyph: label.glyph, tone: label.color, archived: label.archived })
export const markItems = (tags?: ChatTagSettings): LabelItem[] => chatMarks(tags).map(mark => ({ id: mark.id, group: mark.tag ? 'flag' : 'status', name: chatMarkName(mark), glyph: mark.icon, tone: mark.tone, mark: true, archived: mark.archived }))
export const statusGroup = (): { id: string; name: string; multi: boolean } => ({ id: 'status', name: t('Status'), multi: false })
export const flagGroup = (): { id: string; name: string; multi: boolean } => ({ id: 'flag', name: t('Marks'), multi: true })

export const shownGroups = (tags: ChatTagSettings) => tags.groups.filter(group => !group.off)
/** The open chat has its own selection and ordering, separate from the sidebar. */
export const topLabelGroups = (tags: ChatTagSettings) => {
  const groups = shownGroups(tags)
  return tags.topGroups ? tags.topGroups.flatMap(id => groups.filter(group => group.id === id)) : groups
}
export const labelsIn = (tags: ChatTagSettings, group: string) => tags.labels.filter(label => label.group === group)
export const chatLabelsIn = (chat: ChatSession, tags: ChatTagSettings, group: string) => labelsIn(tags, group).filter(label => chat.labels?.includes(label.id))
/** The list's selected groups also specify its order, independently of the open chat. */
export const chatLabelItems = (chat: ChatSession, tags: ChatTagSettings, only?: string[]) => {
  const groups = shownGroups(tags)
  const ordered = only ? only.flatMap(id => groups.filter(group => group.id === id)) : groups
  return ordered.flatMap(group => chatLabelsIn(chat, tags, group.id).map(fromLabel))
}
export const chatMarkItems = (chat: ChatSession, tags?: ChatTagSettings) => markItems(tags).filter(item => hasChatMark(chat, item.id as never))

/** An archived label stays on chats that have it but is no longer offered; a topic belongs to one project. */
export const offeredLabels = (chat: ChatSession | null, tags: ChatTagSettings, group: string, place?: string) =>
  labelsIn(tags, group).filter(label => (!label.archived || chat?.labels?.includes(label.id)) && (!label.project || !place || label.project === place))

export function toggleChatLabel(chat: ChatSession, label: ChatLabel, tags: ChatTagSettings) {
  const current = chat.labels || [], multi = tags.groups.find(group => group.id === label.group)?.multi
  const others = multi ? current : current.filter(id => tags.labels.find(item => item.id === id)?.group !== label.group)
  const next = current.includes(label.id) ? current.filter(id => id !== label.id) : [...others, label.id]
  return api(`/sessions/${chat.id}`, { labels: next }, 'PATCH').catch(reportError)
}
export const clearChatLabels = (chat: ChatSession, tags: ChatTagSettings, group: string) =>
  api(`/sessions/${chat.id}`, { labels: (chat.labels || []).filter(id => tags.labels.find(item => item.id === id)?.group !== group) }, 'PATCH').catch(reportError)

export const newLabelId = () => `l-${Date.now().toString(36)}-${Math.floor(Math.random() * 1296).toString(36)}`
export const newMarkId = (kind: 'status' | 'flag') => `${kind === 'flag' ? 'mf' : 'ms'}-${newLabelId().slice(2)}` as `ms-${string}` | `mf-${string}`
export const LABEL_TONES = ['red', 'orange', 'yellow', 'lime', 'green', 'cyan', 'blue', 'reference', 'purple', 'pink', 'muted']
export const nextTone = (count: number) => LABEL_TONES[(count * 3) % LABEL_TONES.length]
export const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase('tr') === b.trim().toLocaleLowerCase('tr')
export const looksLike = (text: string, query: string) => text.toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr'))

export async function addTopicTo(chat: ChatSession, name: string, place: string, tags: ChatTagSettings) {
  const label: ChatLabel = { id: newLabelId(), group: 'topic', name: name.trim(), glyph: 'topic', color: nextTone(tags.labels.length), ...(place ? { project: place } : {}) }
  await saveChatTags({ labels: [...tags.labels, label] })
  await api(`/sessions/${chat.id}`, { labels: [...(chat.labels || []), label.id] }, 'PATCH')
}

/** The list's filter: inside a group any value is enough, across groups all must hold. */
export type ChatFilters = Record<string, string[]>
export function matchesFilters(chat: ChatSession, filters: ChatFilters, placeOfChat: (chat: ChatSession) => string) {
  return Object.entries(filters).every(([key, values]) => {
    if (!values.length) return true
    if (key === 'status') return values.includes(chat.mark || '')
    if (key === 'flag') return values.some(id => chat.tags?.includes(id as never))
    if (key === 'place') return values.includes(placeOfChat(chat))
    if (key === 'agent') return values.includes(chat.agent)
    return values.some(id => chat.labels?.includes(id))
  })
}

export const TOP_VIEWS: { id: ChatTopView; name: string; note: string }[] = [
  { id: 'agent', name: 'Beside the agent name', note: 'Status stays as icons in the title. The other labels sit by name in the row with the agent name.' },
  { id: 'strip', name: 'Label strip', note: 'A row of its own under the title, with every label by name.' },
  { id: 'inline', name: 'With the title', note: 'Labels sit by name in the title row. What does not fit becomes a number.' },
  { id: 'icons', name: 'Extra labels off', note: 'Only the status and mark icons stay in the title.' },
]
export const LIST_VIEWS: { id: ChatListView; name: string; note: string }[] = [
  { id: 'off', name: 'Off', note: 'As before: the name and the status icons.' },
  { id: 'lines', name: 'Second line', note: 'The status icons stay. A quiet line below shows the labels.' },
  { id: 'chips', name: 'Label boxes', note: 'Every extra label in its own coloured box. Status icons stay beside the name.' },
]
export type { ChatLabel, ChatLabelGroup }
