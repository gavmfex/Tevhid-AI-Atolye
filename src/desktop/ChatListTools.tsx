import { useState } from 'react'
import { useDesktop } from './client'
import { Icon } from './Icons'
import { LabelOption, Popover } from './ChatLabels'
import { ChatListViewPicker, ChatListGroupsPicker, ChatLabelNamesToggle, ChatLabelPreview } from './ChatTagDisplay'
import { flagGroup, labelsIn, looksLike, markItems, matchesFilters, saveChatTags, shownGroups, statusGroup, useChatTags, type ChatFilters } from './chatLabelData'
import { openRoute } from './routes'
import { CHAT_LABELS_ID } from './chatLabelsRoute'
import type { ChatSession } from './types'
import { t } from '../i18n'

export type ChatGroupBy = 'place' | 'status' | 'area'
const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* yalnızca bu oturum */ } }
const filtersKey = 'atolye.chatList.filters', groupKey = 'atolye.chatList.groupBy'

/** The list's filter and grouping, remembered on this computer. */
export function useChatListView() {
  const [filters, setFiltersState] = useState<ChatFilters>(() => { try { const saved: unknown = JSON.parse(read(filtersKey) || '{}'); return saved && typeof saved === 'object' ? saved as ChatFilters : {} } catch { return {} } })
  const [viewId, setViewId] = useState<string | null>(null)
  const [groupBy, setGroupByState] = useState<ChatGroupBy>(() => { const saved = read(groupKey); return saved === 'status' || saved === 'area' ? saved : 'place' })
  const setFilters = (next: ChatFilters, view: string | null = null) => { setFiltersState(next); setViewId(view); write(filtersKey, JSON.stringify(next)) }
  const setGroupBy = (next: ChatGroupBy) => { setGroupByState(next); write(groupKey, next) }
  return { filters, setFilters, viewId, groupBy, setGroupBy, filtered: Object.values(filters).some(values => values.length > 0) }
}

/** Filter, Views and Labels under the state tracks of the chat list. */
export function ChatListTools({ view, places, shown, total, placeOfChat }: { view: ReturnType<typeof useChatListView>; places: { key: string; title: string }[]; shown: number; total: number; placeOfChat: (chat: ChatSession) => string }) {
  const state = useDesktop()
  const tags = useChatTags()
  const [open, setOpen] = useState<'filter' | 'views' | 'labels' | null>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState<string | null>(null)
  const { filters, setFilters, viewId, groupBy, setGroupBy, filtered } = view
  const toggle = (next: typeof open, button: HTMLElement) => { setQuery(''); setSaving(null); setAnchor(button); setOpen(open === next ? null : next) }
  const close = () => { setOpen(null); anchor?.focus() }
  const flip = (key: string, id: string) => {
    const values = filters[key] || [], list = values.includes(id) ? values.filter(value => value !== id) : [...values, id], next = { ...filters, [key]: list }
    if (!list.length) delete next[key]
    setFilters(next)
  }
  const sessions = state.sessions
  const countOf = (key: string, id: string) => sessions.filter(chat => matchesFilters(chat, { [key]: [id] }, placeOfChat)).length
  const matches = (name: string) => !query.trim() || looksLike(name, query)
  const groupsOf = [
    { key: 'status', ...statusGroup(), items: markItems(tags).filter(item => item.group === 'status') },
    { key: 'flag', ...flagGroup(), items: markItems(tags).filter(item => item.group === 'flag') },
    ...shownGroups(tags).map(group => ({ key: group.id, name: group.name, multi: group.multi, items: labelsIn(tags, group.id).map(label => ({ id: label.id, group: label.group, name: label.name, glyph: label.glyph, tone: label.color })) })),
    { key: 'place', name: t('Project'), multi: true, items: places.map(place => ({ id: place.key, group: 'place', name: place.title, glyph: 'folder', tone: 'muted' })) },
    { key: 'agent', name: t('AI'), multi: true, items: [...new Set(sessions.map(chat => chat.agent))].map(agent => ({ id: agent, group: 'agent', name: state.agents.find(item => item.id === agent)?.label || agent, glyph: 'terminal', tone: 'muted' })) },
  ]
  const nameOfValue = (key: string, id: string) => groupsOf.find(group => group.key === key)?.items.find(item => item.id === id)?.name
  const count = Object.values(filters).reduce((sum, values) => sum + values.length, 0)
  const saveView = () => {
    const name = (saving || '').trim()
    if (!name) return
    const id = `v-${Date.now().toString(36)}`
    void saveChatTags({ views: [...tags.views, { id, name, filters }] }).then(() => { setSaving(null); setFilters(filters, id) })
  }
  const removeView = (id: string) => { void saveChatTags({ views: tags.views.filter(item => item.id !== id) }); if (viewId === id) setFilters(filters) }
  return <>
    <div className="ct-tools">
      <button type="button" className={`ct-tool${filtered ? ' active' : ''}`} aria-haspopup="menu" aria-expanded={open === 'filter'} data-chat-tool="filter" onClick={event => toggle('filter', event.currentTarget)}><Icon name="filter" size={14} /><span>{t('Filter')}</span>{count > 0 && <b>{count}</b>}</button>
      <button type="button" className={`ct-tool${viewId || groupBy !== 'place' ? ' active' : ''}`} aria-haspopup="menu" aria-expanded={open === 'views'} data-chat-tool="views" title={t('Views')} aria-label={t('Views')} onClick={event => toggle('views', event.currentTarget)}><Icon name="layers" size={14} /><span>{t('Views')}</span></button>
      <button type="button" className={`ct-tool${tags.list !== 'off' ? ' active' : ''}`} aria-haspopup="menu" aria-expanded={open === 'labels'} data-chat-tool="labels" title={t('Show labels in chats')} aria-label={t('Show labels in chats')} onClick={event => toggle('labels', event.currentTarget)}><Icon name="tag" size={14} /><span>{t('Labels')}</span></button>
      {filtered && <span className="ct-tool-count">{shown} / {total}</span>}
    </div>
    {filtered && <div className="ct-actives">
      {Object.entries(filters).filter(([, values]) => values.length).map(([key, values]) => <span key={key} className="ct-active"><span><em>{groupsOf.find(group => group.key === key)?.name || key}:</em> {values.map(id => nameOfValue(key, id) || id).join(', ')}</span><button type="button" aria-label={t('Remove filter')} title={t('Remove filter')} onClick={() => { const next = { ...filters }; delete next[key]; setFilters(next) }}><Icon name="close" size={11} /></button></span>)}
      <button type="button" className="ct-clear" onClick={() => setFilters({})}>{t('Clear')}</button>
    </div>}
    {open === 'filter' && <Popover anchor={anchor} width={430} label={t('Filter')} onClose={close}>
      <label className="ct-pop-search"><Icon name="search" size={14} /><input type="search" value={query} placeholder={t('Search filters…')} aria-label={t('Search filters…')} autoComplete="off" spellCheck={false} onChange={event => setQuery(event.target.value)} /></label>
      <div className="ct-pop-body">
        {groupsOf.map(group => { const items = group.items.filter(item => matches(item.name)); return items.length ? <section key={group.key} className="ct-pop-group"><header>{group.name}{(group.key === 'place' || group.key === 'agent') && <small>{t('Automatic')}</small>}</header><div className="ct-pop-grid">
          {items.map(item => <LabelOption key={item.id} item={item} on={!!filters[group.key]?.includes(item.id)} multi count={countOf(group.key, item.id)} onPick={() => flip(group.key, item.id)} />)}
        </div></section> : null })}
      </div>
      <footer className="ct-pop-foot"><span>{t('Any within a group, all across groups')}</span><span>{t('{count} chats', { count: shown })}</span></footer>
    </Popover>}
    {open === 'views' && <Popover anchor={anchor} width={250} label={t('Views')} onClose={close}>
      <div className="ct-pop-body">
        <p className="ct-pop-title">{t('Saved views')}</p>
        {tags.views.map(item => { const on = viewId === item.id; return <span key={item.id} className="ct-view-line">
          <button type="button" className={`ct-opt${on ? ' on' : ''}`} role="menuitemradio" aria-checked={on} onClick={() => { if (on) setFilters({}); else setFilters(item.filters, item.id) }}><Icon name="layers" size={15} /><span>{item.name}</span><b>{sessions.filter(chat => matchesFilters(chat, item.filters, placeOfChat)).length}</b></button>
          <button type="button" className="ct-view-drop" aria-label={t('Delete label {name}', { name: item.name })} title={t('Delete')} onClick={() => removeView(item.id)}><Icon name="close" size={11} /></button>
        </span> })}
        {filtered && (saving === null ? <button type="button" className="ct-opt make" role="menuitem" onClick={() => setSaving('')}><Icon name="plus" size={15} /><span>{t('Save this filter')}</span></button>
          : <form className="ct-save-view" onSubmit={event => { event.preventDefault(); saveView() }}><input ref={input => input?.focus()} value={saving} maxLength={32} placeholder={t('Name of the view')} aria-label={t('Name of the view')} onChange={event => setSaving(event.target.value)} /><button type="submit">{t('Save')}</button></form>)}
        <hr />
        <p className="ct-pop-title">{t('Group the list')}</p>
        {([['place', t('Project'), 'folder'], ['status', t('Status'), 'check-circle'], ['area', tags.groups.find(group => group.id === 'area')?.name || t('Area'), 'box']] as const).map(([id, name, glyph]) => <button key={id} type="button" className={`ct-opt${groupBy === id ? ' on' : ''}`} role="menuitemradio" aria-checked={groupBy === id} onClick={() => setGroupBy(id)}><Icon name={glyph} size={15} /><span>{name}</span>{groupBy === id && <Icon name="check" size={13} className="ct-tick" />}</button>)}
      </div>
    </Popover>}
    {open === 'labels' && <Popover anchor={anchor} width={300} className="ct-list-menu" label={t('Show labels in chats')} onClose={close}>
      <div className="ct-pop-body">
        <p className="ct-pop-title">{t('Show labels in chats')}</p>
        <ChatLabelPreview listOnly />
        <ChatListViewPicker compact />
        <ChatListGroupsPicker />
        <ChatLabelNamesToggle where="list" />
        <hr />
        <button type="button" className="ct-opt ct-manage" role="menuitem" onClick={() => { setOpen(null); openRoute(`#/${CHAT_LABELS_ID}?tab=manage`) }}><Icon name="settings" size={15} /><span>{t('Manage labels')}</span></button>
      </div>
    </Popover>}
  </>
}
