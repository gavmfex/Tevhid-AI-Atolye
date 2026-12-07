import { useState, type KeyboardEvent } from 'react'
import { reportError } from './client'
import { Icon } from './Icons'
import { LIST_VIEWS, TOP_VIEWS, saveChatTags, shownGroups, useChatTags } from './chatLabelData'
import { ChatHeaderTags, ChatTagRow, LabelChip, Popover, useChatRowLabels } from './ChatLabels'
import { chatMarkItems, labelsIn, nextTone } from './chatLabelData'
import type { ChatSession, ChatListView, ChatTopView } from './types'
import { t } from '../i18n'
import { labelTone } from './labelTone'

function radioKeys(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')], at = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (at + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1) + buttons.length) % buttons.length
  event.preventDefault(); buttons[index]?.focus(); buttons[index]?.click()
}

// Small pictures of each view, drawn with the same chips and fixed sample words, as the theme cards are.
const chip = (name: string, glyph: string, tone: string, kind: string, key?: string, names = true) => <span key={key || name} className={`ct-chip g-${kind}${names ? '' : ' names-hidden'}`} style={labelTone(tone, glyph)}><Icon name={glyph} size={10} /><span>{name}</span></span>
const mark = (glyph: string, tone: string) => <span key={glyph} style={{ color: `var(--tag-${tone})`, display: 'inline-flex' }}><Icon name={glyph} size={10} /></span>
function TopPicture({ view, names = true }: { view: ChatTopView; names?: boolean }) {
  const title = <span className="ct-mini-title"><i /></span>
  const status = () => chip(t('Needs changes'), 'edit', 'red', 'status', undefined, names)
  const priority = chip(t('High'), 'high', 'orange', 'priority', undefined, names), area = chip(t('3D'), 'box', 'blue', 'area', undefined, names)
  const kind = chip(t('Feature'), 'feature', 'blue', 'kind', undefined, names)
  const icons = <span className="ct-mini-marks"><span className="ct-mini-tag"><Icon name="tag" size={9} /></span>{mark('edit', 'red')}{mark('star', 'purple')}</span>
  return <span className="ct-mini" aria-hidden="true">
    <span className="ct-mini-head">{title}
      {view === 'inline' && <span className="ct-mini-chips">{status()}{area}<b>+3</b></span>}
      {(view === 'icons' || view === 'agent') && icons}
      {(view === 'strip' || view === 'inline') && <span className="ct-mini-marks"><span className="ct-mini-tag"><Icon name="tag" size={9} /></span></span>}
    </span>
    {view === 'agent' && <span className="ct-mini-row agent"><i className="ct-mini-agent" />{priority}{area}{kind}</span>}
    {view === 'strip' && <span className="ct-mini-row">{status()}{priority}{area}{kind}</span>}
    <span className="ct-mini-body"><i /><i /></span>
  </span>
}
function ListPicture({ view, names = true }: { view: ChatListView; names?: boolean }) {
  const line = (key: string) => <span key={key} className="ct-mini-list-row">
    <span className="ct-mini-list-name"><i className="ct-mini-agent" /><i className="ct-mini-text" />{mark('edit', 'red')}{mark('star', 'purple')}</span>
    {view === 'lines' && <span className={`ct-mini-lines${names ? '' : ' names-hidden'}`}><span style={labelTone('blue', 'box')}><Icon name="box" size={9} />{names && '3D'}</span><span style={labelTone('orange', 'high')}><Icon name="high" size={9} />{names && t('High')}</span></span>}
    {view === 'chips' && <span className="ct-mini-chips ct-mini-boxes">{chip(t('High'), 'high', 'orange', 'priority', `${key}-p`, names)}{chip('3D', 'box', 'blue', 'area', `${key}-a`, names)}{chip(t('Feature'), 'feature', 'blue', 'kind', `${key}-k`, names)}</span>}
  </span>
  return <span className="ct-mini ct-mini-list" aria-hidden="true">{line('a')}{line('b')}</span>
}

export function ChatTopViewPicker({ compact }: { compact?: boolean }) {
  const tags = useChatTags()
  return <div className={`ct-view-picker ct-top-view-picker${compact ? ' compact' : ''}`}  role="radiogroup" aria-label={t('Labels in the top panel')} onKeyDown={radioKeys}>
    {TOP_VIEWS.map(item => { const on = tags.top === item.id; return <button key={item.id} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} className={on ? 'selected' : ''} data-top-view={item.id} onClick={() => { saveChatTags({ top: item.id }).catch(reportError) }}>
      {!compact && <TopPicture view={item.id} names={tags.topNames} />}<b>{t(item.name)}{on && <Icon name="check" size={12} />}{item.id === 'agent' && <em className="ct-recommended">{t('Recommended')}</em>}</b>{!compact && <small>{t(item.note)}</small>}
    </button> })}
  </div>
}
export function ChatListViewPicker({ compact }: { compact?: boolean }) {
  const tags = useChatTags()
  return <div className={`ct-view-picker${compact ? ' compact' : ''}`} role="radiogroup" aria-label={t('Show labels in chats')} onKeyDown={radioKeys}>
    {LIST_VIEWS.map(item => { const on = tags.list === item.id; return <button key={item.id} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} className={on ? 'selected' : ''} data-list-view={item.id} onClick={() => { saveChatTags({ list: item.id }).catch(reportError) }}>
      <ListPicture view={item.id} names={tags.listNames} /><b>{t(item.name)}{on && <Icon name="check" size={12} />}</b>{!compact && <small>{t(item.note)}</small>}
    </button> })}
  </div>
}

/** Names are independent in the open chat and the chat list. The icon keeps its tooltip. */
export function ChatLabelNamesToggle({ where }: { where: 'top' | 'list' }) {
  const tags = useChatTags()
  const [busy, setBusy] = useState(false)
  const key = where === 'top' ? 'topNames' : 'listNames'
  const on = tags[key] !== false
  const label = t(where === 'top' ? 'Show label names in the top panel' : 'Show label names in the chat list')
  const change = async () => {
    if (busy) return
    setBusy(true)
    try { await saveChatTags({ [key]: !on }) } catch (error) { reportError(error) }
    finally { setBusy(false) }
  }
  return <button type="button" className="ct-names-toggle" data-label-names={where} role="switch" aria-checked={on} aria-label={label} disabled={busy} onClick={() => void change()}><span>{label}</span><span className="ct-names-state" aria-hidden="true"><small>{t(on ? 'On' : 'Off')}</small><i><b /></i></span></button>
}
export function ChatTopCompactToggle() {
  const tags = useChatTags()
  const [busy, setBusy] = useState(false)
  const on = tags.topCompact === true
  const change = async () => {
    if (busy) return
    setBusy(true)
    try { await saveChatTags({ topCompact: !on }) } catch (error) { reportError(error) }
    finally { setBusy(false) }
  }
  return <button type="button" className="ct-names-toggle" data-top-compact role="switch" aria-checked={on} disabled={busy} onClick={() => void change()}><span>{t('Compact top labels')}</span><span className="ct-names-state" aria-hidden="true"><small>{t(on ? 'On' : 'Off')}</small><i><b /></i></span></button>
}

/** Both panels share the same controls and keep independent selections. Status/flags stay visible. */
export function ChatListGroupsPicker() { return <ChatGroupsPicker where="list" /> }
export function ChatTopGroupsPicker() { return <ChatGroupsPicker where="top" /> }
function ChatGroupsPicker({ where }: { where: 'top' | 'list' }) {
  const tags = useChatTags()
  const [busy, setBusy] = useState(false)
  if (where === 'top' && tags.top === 'icons') return <p className="ct-pop-note">{t('Choose a top layout to show extra labels and select their groups.')}</p>
  if (where === 'list' && tags.list === 'off') return <p className="ct-pop-note">{t('Extra labels are hidden in the list. Choose Second line or Label boxes to select which groups appear.')}</p>
  const groups = shownGroups(tags)
  const key = where === 'top' ? 'topGroups' : 'listGroups'
  const selectedIds = tags[key] ?? groups.map(group => group.id)
  const selected = groups.filter(group => selectedIds.includes(group.id)).sort((a, b) => selectedIds.indexOf(a.id) - selectedIds.indexOf(b.id))
  const choices = [...selected, ...groups.filter(group => !selectedIds.includes(group.id))]
  const save = async (ids: string[]) => {
    if (busy) return
    setBusy(true)
    try { await saveChatTags({ [key]: ids }) } catch (error) { reportError(error) }
    finally { setBusy(false) }
  }
  const move = (id: string, step: number) => {
    const other = selected[selected.findIndex(group => group.id === id) + step]
    if (!other) return
    const next = [...selectedIds], at = next.indexOf(id), to = next.indexOf(other.id)
    ;[next[at], next[to]] = [next[to], next[at]]
    void save(next)
  }
  return <div className="ct-list-groups" data-label-groups={where}>
    <p className="ct-pop-note">{t('Select the groups; use the arrows to change their order. The preview above follows your choices.')}</p>
    <div className="ct-list-group-options">{choices.map(group => {
      const position = selected.findIndex(item => item.id === group.id), on = position >= 0
      const example = labelsIn(tags, group.id).find(label => !label.archived)
      const color = example?.color || nextTone(tags.groups.indexOf(group))
      return <div key={group.id} className={`ct-list-group${on ? ' on' : ''}`} data-list-group={where === 'list' ? group.id : undefined} data-top-group={where === 'top' ? group.id : undefined} style={labelTone(color)}>
        <label><input type="checkbox" checked={on} disabled={busy} onChange={() => void save(on ? selectedIds.filter(id => id !== group.id) : [...selectedIds, group.id])} /><span className="ct-list-group-icon"><Icon name={group.glyph} size={17} /></span><span className="ct-list-group-title"><strong>{group.name}</strong><small>{on ? t('Position {position}', { position: position + 1 }) : t('Hidden')}{example ? ` · ${example.name}` : ` · ${t('No labels yet')}`}</small></span></label>
        {on && <span className="ct-list-group-move"><button type="button" data-list-group-move={where === 'list' ? 'up' : undefined} data-top-group-move={where === 'top' ? 'up' : undefined} disabled={busy || position === 0} aria-label={t('Show {group} earlier', { group: group.name })} title={t('Show {group} earlier', { group: group.name })} onClick={() => move(group.id, -1)}><Icon name="up" size={13} /></button><button type="button" data-list-group-move={where === 'list' ? 'down' : undefined} data-top-group-move={where === 'top' ? 'down' : undefined} disabled={busy || position === selected.length - 1} aria-label={t('Show {group} later', { group: group.name })} title={t('Show {group} later', { group: group.name })} onClick={() => move(group.id, 1)}><Icon name="down" size={13} /></button></span>}
      </div>
    })}</div>
  </div>
}

/** The open chat offers its appearance controls beside its labels, like the sidebar. */
export function ChatTopAppearanceMenu({ anchor, close }: { anchor: HTMLElement; close: () => void }) {
  return <Popover anchor={anchor} width={340} className="ct-top-menu" label={t('Top label appearance')} role="dialog" onClose={close}>
    <div className="ct-pop-body">
      <p className="ct-pop-title">{t('Labels in the top panel')}</p>
      <ChatLabelPreview topOnly compact />
      <ChatTopViewPicker compact />
      <ChatTopCompactToggle />
      <ChatLabelNamesToggle where="top" />
      <p className="ct-pop-title">{t('Groups shown in the top panel')}</p>
      <ChatTopGroupsPicker />
    </div>
  </Popover>
}

/** Read-only examples use the same rendering as real chats and follow both saved choices. */
export function ChatLabelPreview({ session, compact, listOnly, topOnly }: { session?: ChatSession; compact?: boolean; listOnly?: boolean; topOnly?: boolean }) {
  const tags = useChatTags()
  const sample = session || { id: 'label-preview', name: t('Example chat'), agent: 'claude', cwd: '', mark: 'red', tags: ['blue'], labels: shownGroups(tags).flatMap(group => labelsIn(tags, group.id).find(label => !label.archived)?.id || []) } as ChatSession
  const row = useChatRowLabels(sample, tags)
  const marks = chatMarkItems(sample, tags)
  return <figure className={`ct-live-preview${compact ? ' compact' : ''}${listOnly ? ' list-only' : ''}${topOnly ? ' top-only' : ''}`} aria-label={t('Preview')}>
    <figcaption><strong>{t('Preview')}</strong><span>{t('Example only; your chats stay unchanged.')}</span></figcaption>
    <div className="ct-demo-layout">
      {!compact && !topOnly && <div className="ct-demo-list"><small>{t('Chat list')}</small><div className="ct-demo-list-item"><div className="ct-demo-title"><Icon name="chats" size={14} /><span>{t('Example chat')}</span>{marks.map(item => <span key={item.id} style={{ color: `var(--tag-${item.tone})` }}><Icon name={item.glyph} size={13} /></span>)}</div>{row.node}</div></div>}
      {!listOnly && <div className="ct-demo-chat" data-preview-top={tags.top} data-preview-list={tags.list}>
        <div className="ct-demo-title"><span>{t('Example chat')}</span>{tags.top === 'inline' ? <ChatHeaderTags session={sample} preview /> : tags.top !== 'strip' && <span className="ct-demo-marks">{marks.map(item => <LabelChip key={item.id} item={item} />)}</span>}</div>
        {(tags.top === 'agent' || tags.top === 'strip') && <ChatTagRow session={sample} mode={tags.top} preview />}
        {!compact && <div className="ct-demo-body" aria-hidden="true"><i /><i /><i /></div>}
      </div>}
    </div>
  </figure>
}

/** Choosing how labels look, as a theme is chosen: on the Settings screen and on the Labels page. */
export default function ChatTagDisplay() {
  const tags = useChatTags()
  return <div className="ct-display">
    <ChatLabelPreview />
    <div className="reading-theme-intro"><strong>{t('In the open chat')}</strong><p>{t('How the open chat shows its labels. The choice applies at once.')}</p></div>
    <ChatTopViewPicker />
    {tags.top !== 'icons' && <>
      <div className="ct-top-options"><ChatTopCompactToggle /><ChatLabelNamesToggle where="top" /></div>
      <div className="ct-display-top-groups"><div className="reading-theme-intro"><strong>{t('Groups shown in the top panel')}</strong></div><ChatTopGroupsPicker /></div>
    </>}
    <div className="reading-theme-intro"><strong>{t('In the chat list')}</strong><p>{t('How the chat list shows them. When off, the list stays as it was.')}</p></div>
    <ChatListViewPicker />
    {tags.list === 'off' ? <ChatListGroupsPicker /> : <div className="ct-display-groups"><div className="reading-theme-intro"><strong>{t('Groups shown in the chat list')}</strong></div><ChatListGroupsPicker /></div>}
    <ChatLabelNamesToggle where="list" />
    <p className="ct-save-note"><Icon name="check" size={13} />{t('Selections apply and save immediately.')}</p>
  </div>
}
