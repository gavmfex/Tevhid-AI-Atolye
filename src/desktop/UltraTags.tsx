import { createContext, useContext } from 'react'
import { Icon } from './Icons'
import { chatLabelItems, chatMarkItems, markItems, shownGroups, labelsIn, useChatTags, type LabelItem } from './chatLabelData'
import { ChatHeaderTags, ChatTagRow, openChatLabels } from './ChatLabels'
import { MarkButtons } from './chatMarks'
import type { ChatSession, ChatTagSettings } from './types'
import { t } from '../i18n'
import { labelTone } from './labelTone'

// Chat labels on Ultra Takip (approved 2026-11-13, look: workspace/maketler/atolye/ultra-takip-etiketler.html): the
// labels a chat has in Chats (chatLabelData.ts, the same names, colours and icons) under each node, a strip over the views that picks one label and lights its chats (or shows only them), and the
// Chats screen's own picker to add or remove them. Nothing new is stored but the strip's way of showing.

/** A label or a mark, with a key that keeps the two apart: "l:<id>" or "m:<id>". */
export interface UltraTagItem extends LabelItem { key: string }
export type UltraTagMode = 'highlight' | 'only'
export const UNTAGGED = 'untagged'

/**
 * The Labels settings (Settings › Labels, ChatTagDisplay.tsx) apply here too (user, 2026-11-21): the map and the
 * strip follow the chat list's choices (Labels in the chat list: off, second line or label boxes; its groups and
 * their order; names). Off leaves the review state and the flags, as the list does.
 */
export function tagLook(tags: ChatTagSettings) {
  return { labels: tags.list !== 'off', groups: tags.listGroups, names: tags.listNames !== false, lines: tags.list === 'lines' }
}
/** The chat's labels in the order the settings give, then its review state and flags; `all` ignores the settings. */
export const chatTagItems = (chat: ChatSession, tags: ChatTagSettings, place: 'list' | 'all' = 'list'): UltraTagItem[] => {
  const look = place === 'all' ? null : tagLook(tags)
  const labels = (look && !look.labels ? [] : chatLabelItems(chat, tags, look?.groups)).map(item => ({ ...item, key: `l:${item.id}` }))
  const marks = chatMarkItems(chat, tags).map(item => ({ ...item, key: `m:${item.id}` }))
  return [...labels, ...marks]
}
/** Untagged means nothing shown on the node; a picked label still finds its chats when its group is hidden. */
export function hasTag(chat: ChatSession, key: string, tags: ChatTagSettings) {
  return key === UNTAGGED ? !chatTagItems(chat, tags).length : chatTagItems(chat, tags, 'all').some(item => item.key === key)
}
/** Every label one of the chats shows, in the groups' order: what the strip offers. */
export function usedTags(chats: ChatSession[], tags: ChatTagSettings) {
  const counts = new Map<string, number>()
  for (const chat of chats) for (const item of chatTagItems(chat, tags)) counts.set(item.key, (counts.get(item.key) || 0) + 1)
  const look = tagLook(tags)
  const groups = shownGroups(tags), ordered = look.labels ? look.groups.flatMap(id => groups.filter(group => group.id === id)) : []
  const all: UltraTagItem[] = [
    ...ordered.flatMap(group => labelsIn(tags, group.id).map(label => ({ id: label.id, group: label.group, name: label.name, glyph: label.glyph, tone: label.color, archived: label.archived, key: `l:${label.id}` }))),
    ...markItems(tags).filter(item => item.group === 'flag').map(item => ({ ...item, key: `m:${item.id}` })),
    ...markItems(tags).filter(item => item.group === 'status').map(item => ({ ...item, key: `m:${item.id}` })),
  ]
  return { items: all.filter(item => counts.has(item.key)), counts, all }
}

const MODE_KEY = 'atolye.ultra.labelMode'
export const readTagMode = (): UltraTagMode => { try { return localStorage.getItem(MODE_KEY) === 'only' ? 'only' : 'highlight' } catch { return 'highlight' } }
export const keepTagMode = (mode: UltraTagMode) => { try { localStorage.setItem(MODE_KEY, mode) } catch { /* yalnızca bu oturum */ } }

/** The strip's choice, for the chips on the nodes: a chip clicked there picks its label. Outside the strip's
 *  views a chip opens the chat's label picker instead. */
export const UltraTagContext = createContext<{ active: string | null; pick: (key: string | null) => void; filter?: boolean }>({ active: null, pick: () => {} })

const tone = (item: { tone: string; glyph: string }) => labelTone(item.tone, item.glyph)
const chipClass = (item: LabelItem) => `ct-chip g-${['status', 'flag', 'priority', 'area', 'kind', 'topic', 'note'].includes(item.group) ? item.group : 'custom'}${item.archived ? ' archived' : ''}`

/**
 * The labels below a chat's map node follow the Chats screen's settings.
 * The review label has its own place on the circle and still counts in the shared filter.
 */
export function UltraChatTags({ chat }: { chat: ChatSession }) {
  const tags = useChatTags()
  const { active, pick, filter } = useContext(UltraTagContext)
  const look = tagLook(tags)
  const items = chatTagItems(chat, tags).filter(item => item.group !== 'status')
  const names = look.names ? '' : ' names-hidden'
  const layout = `${look.lines ? ' lines' : ''}${look.names ? '' : ' names-off'}`
  const click = (item: UltraTagItem, button: HTMLElement) => filter ? pick(active === item.key ? null : item.key)
    : openChatLabels({ chatId: chat.id, group: 'all', opener: button, marks: true })
  const edit = (button: HTMLElement) => openChatLabels({ chatId: chat.id, group: 'all', opener: button, marks: true })
  return <div className={`ut-tags node${layout}${items.length ? '' : ' empty'}`} data-tag-place="list" role="group" aria-label={t('Labels of {name}', { name: chat.name })} onClick={event => event.stopPropagation()}>
    {items.map(item => <button key={item.key} type="button" className={`${chipClass(item)}${names}${active === item.key ? ' ut-tag-match' : ''}`} style={tone(item)} data-tag={item.key} title={filter ? t('Filter by {label}', { label: item.name }) : item.name} aria-label={item.name} onClick={event => click(item, event.currentTarget)}><Icon name={item.glyph} size={12} /><span>{item.name}</span></button>)}
    <button type="button" className="ct-chip ghost ut-tags-add" data-ultra-tags-add={chat.id} aria-haspopup="menu" title={t('Add or remove labels')} aria-label={t('Add or remove labels: {name}', { name: chat.name })} onClick={event => edit(event.currentTarget)}><Icon name="plus" size={12} /></button>
  </div>
}

/** The strip over the views: All, the labels in use, Untagged, Clear, and how the others show. */
export function UltraTagBar({ chats, active, pick, mode, setMode, matched }: {
  chats: ChatSession[]; active: string | null; pick: (key: string | null) => void
  mode: UltraTagMode; setMode: (mode: UltraTagMode) => void; matched: number
}) {
  const tags = useChatTags()
  const { items, counts, all } = usedTags(chats, tags)
  // A label picked and then taken off every chat keeps its button until the choice is cleared.
  const picked = active && active !== UNTAGGED && !counts.has(active) ? all.find(item => item.key === active) : undefined
  const shown = picked ? [...items, picked] : items
  const untagged = chats.filter(chat => !chatTagItems(chat, tags).length).length
  const names = tagLook(tags).names
  const activeName = active === UNTAGGED ? t('Untagged') : (all.find(item => item.key === active)?.name ?? tags.labels.find(label => `l:${label.id}` === active)?.name)
  return <div className="ut-tagbar" role="group" aria-label={t('Label filter')}>
    <span className="ut-tagbar-title"><Icon name="tag" size={14} />{t('Label')}</span>
    <button type="button" className={`ut-tagf all${active ? '' : ' on'}`} data-tag-filter="all" aria-pressed={!active} onClick={() => pick(null)}>{t('All')}<b>{chats.length}</b></button>
    {shown.map(item => <button key={item.key} type="button" className={`ut-tagf${names ? '' : ' names-hidden'}${active === item.key ? ' on' : ''}`} style={tone(item)} data-tag-filter={item.key} aria-pressed={active === item.key} title={item.name} aria-label={`${item.name} ${counts.get(item.key) || 0}`} onClick={() => pick(active === item.key ? null : item.key)}><Icon name={item.glyph} size={13} /><span className="ut-tagf-name">{item.name}</span><b>{counts.get(item.key) || 0}</b></button>)}
    <button type="button" className={`ut-tagf${active === UNTAGGED ? ' on' : ''}`} data-tag-filter={UNTAGGED} aria-pressed={active === UNTAGGED} onClick={() => pick(active === UNTAGGED ? null : UNTAGGED)}>{t('Untagged')}<b>{untagged}</b></button>
    {active && <button type="button" className="ut-tagf-clear" data-tag-clear onClick={() => pick(null)}>{t('Clear')} ×</button>}
    {active && <span className="ut-tagbar-note" data-tag-note><b>{t('{n} / {total} chats match', { n: matched, total: chats.length })}</b> · {activeName} · {mode === 'highlight' ? t('the others show faded') : t('the others are hidden')}</span>}
    <select className="ut-tagmode" value={mode} aria-label={t('How to filter by label')} onChange={event => setMode(event.target.value as UltraTagMode)}>
      <option value="highlight">{t('Highlight matches')}</option>
      <option value="only">{t('Show only matches')}</option>
    </select>
  </div>
}

/**
 * A chat opened big or small beside the map is an open chat: its labels use the Chats screen's own
 * components for the chosen top layout (agent row, strip, beside the title or icons only), with its groups, compact
 * size and names. `head` goes in the title row, `row` under it.
 */
export function OpenChatTags({ chat, part }: { chat: ChatSession; part: 'head' | 'row' }) {
  const tags = useChatTags()
  if (chat.agent === 'shell') return null
  if (part === 'head') return <span className="ut-open-tags" data-open-tags={tags.top}>
    {tags.top === 'inline' && <ChatHeaderTags session={chat} />}
    <MarkButtons chat={chat} icons marks={tags.top === 'icons' || tags.top === 'agent'} />
  </span>
  return tags.top === 'agent' || tags.top === 'strip' ? <div className="ut-open-row" data-open-row={tags.top}><ChatTagRow session={chat} mode={tags.top} /></div> : null
}
