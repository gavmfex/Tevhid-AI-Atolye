import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { reportError, soloChat, useDesktop } from './client'
import { AgentLogo, Icon } from './Icons'
import { CHAT_MARKS, hasChatMark, setChatMark } from './chatMarks'
import { addTopicTo, chatLabelItems, chatLabelsIn, chatMarkItems, clearChatLabels, flagGroup, labelsIn, looksLike, markItems, offeredLabels, sameName, shownGroups, topLabelGroups, statusGroup, toggleChatLabel, useChatTags, type LabelItem } from './chatLabelData'
import { ChatTopAppearanceMenu } from './ChatTagDisplay'
import { chatSignature } from './chatSignature'
import { placeOf, useChatProjects } from './chatProject'
import { openRoute } from './routes'
import { CHAT_LABELS_ID } from './chatLabelsRoute'
import type { ChatSession, ChatTagSettings } from './types'
import { t } from '../i18n'
import './chat-labels.css'
import { labelTone } from './labelTone'

const tone = (item: { tone: string; glyph: string }) => labelTone(item.tone, item.glyph)
const STRONG = ['priority', 'area']
const chipClass = (item: LabelItem) => `ct-chip g-${['status', 'flag', 'priority', 'area', 'kind', 'topic', 'note'].includes(item.group) ? item.group : 'custom'}${item.archived ? ' archived' : ''}`

export function LabelChip({ item, onOpen, ghost, names = true }: { item: LabelItem; onOpen?: (button: HTMLElement) => void; ghost?: boolean; names?: boolean }) {
  const inner = <><Icon name={ghost ? 'plus' : item.glyph} size={ghost ? 12 : 14} /><span>{item.name}</span></>
  const className = `${ghost ? 'ct-chip ghost' : chipClass(item)}${names ? '' : ' names-hidden'}`
  return onOpen ? <button type="button" className={className} style={ghost ? undefined : tone(item)} title={ghost ? t('Add {group}', { group: item.name }) : item.name} aria-label={ghost ? t('Add {group}', { group: item.name }) : item.name} aria-haspopup="menu" onClick={event => onOpen(event.currentTarget)}>{inner}</button>
    : <span className={className} style={tone(item)} title={item.name} aria-label={item.name}>{inner}</span>
}

/** A narrow row first drops the empty + buttons, then the names from the end, and last turns what is left into a number. */
function fitChips(box: HTMLElement, more: HTMLElement | null) {
  const items = [...box.children] as HTMLElement[], over = () => box.scrollWidth > box.clientWidth + 1
  for (const item of items) { item.hidden = false; item.classList.remove('icon-only') }
  if (more) more.hidden = true
  const tidy = () => { for (const item of items) if (item.classList.contains('ct-divider')) { const at = items.indexOf(item), seen = (list: HTMLElement[]) => list.some(other => !other.hidden && !other.classList.contains('ct-divider')); item.hidden = !seen(items.slice(0, at)) || !seen(items.slice(at + 1)) } }
  if (!over()) return
  for (const item of items) { if (!over()) break; if (item.classList.contains('ghost')) item.hidden = true }
  tidy()
  const chips = items.filter(item => item.classList.contains('ct-chip') && !item.classList.contains('ghost'))
  for (let at = chips.length - 1; at >= 0 && over(); at--) chips[at].classList.add('icon-only')
  if (!over() || !more) return
  more.hidden = false
  let hiddenCount = 0
  for (let at = chips.length - 1; at >= 0 && over(); at--) { chips[at].hidden = true; hiddenCount++; tidy() }
  more.textContent = `+${hiddenCount}`
  more.setAttribute('aria-label', t('{count} more labels', { count: hiddenCount }))
}
function TopAppearanceButton() {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const close = () => { anchor?.focus(); setAnchor(null) }
  return <>
    <button type="button" className="ct-round ct-appearance-button" data-chat-top-appearance aria-label={t('Top label appearance')} title={t('Top label appearance')} aria-haspopup="dialog" aria-expanded={!!anchor} onClick={event => setAnchor(anchor ? null : event.currentTarget)}><Icon name="settings" size={13} /></button>
    {anchor && <ChatTopAppearanceMenu anchor={anchor} close={close} />}
  </>
}

type FitRefs = [React.RefObject<HTMLDivElement | null>, React.RefObject<HTMLButtonElement | null>]
const fitNow = ([box, more]: FitRefs) => { if (box.current) fitChips(box.current, more.current) }
function useFit(box: FitRefs[0], more: FitRefs[1]) {
  useLayoutEffect(() => fitNow([box, more]))
  useEffect(() => {
    if (!box.current?.parentElement) return
    const watch = new ResizeObserver(() => fitNow([box, more]))
    watch.observe(box.current.parentElement)
    return () => watch.disconnect()
  }, [box, more])
}

/** The labels of one chat as a row: the agent's row (`agent`) or a strip that also names the review state (`strip`). */
export function ChatTagRow({ session, mode, preview }: { session: ChatSession; mode: 'agent' | 'strip'; preview?: boolean }) {
  const { settings } = useDesktop()
  const tags = useChatTags()
  const box = useRef<HTMLDivElement>(null), more = useRef<HTMLButtonElement>(null)
  useFit(box, more)
  const open = (group: string) => preview ? undefined : (button: HTMLElement) => openChatLabels({ chatId: session.id, group, opener: button, marks: mode === 'strip' })
  const signature = mode === 'agent' ? chatSignature(session.agent, settings) : undefined
  const parts: ReactNode[] = []
  // A chip of a one-label group keeps its place (and the focus) when its label changes.
  if (mode === 'strip') for (const item of chatMarkItems(session, tags)) parts.push(<LabelChip key={item.group === 'status' ? 'status' : item.id} item={item} names={tags.topNames} onOpen={open(item.group)} />)
  let strongSeen = false, divided = false
  for (const group of topLabelGroups(tags)) {
    const list = chatLabelItems(session, tags, [group.id]), strong = STRONG.includes(group.id)
    if (!strong && strongSeen && !divided && list.length) { parts.push(<i key="divider" className="ct-divider" />); divided = true }
    if (list.length) { parts.push(...list.map(item => <LabelChip key={group.multi ? item.id : group.id} item={item} names={tags.topNames} onOpen={open(group.id)} />)); strongSeen ||= strong }
    else if (strong) {
      strongSeen = true
      parts.push(<LabelChip key={group.id} ghost names={tags.topNames} item={{ id: group.id, group: group.id, name: group.name, glyph: 'plus', tone: 'muted' }} onOpen={open(group.id)} />)
    }
  }
  const openAll = (button: HTMLElement) => openChatLabels({ chatId: session.id, group: 'all', opener: button, marks: mode === 'strip' })
  return <div className={`ct-row ct-row-${mode}${tags.topCompact ? ' ct-top-compact' : ''}${signature ? ' chat-signature-mark' : ''}`} role="group" aria-label={signature ? t('{agent} chat theme active', { agent: signature === 'claude' ? 'Claude' : signature === 'codex' ? 'Codex' : 'Kimi' }) : t('Chat labels')}>
    {signature && <span className="ct-agent" title={signature === 'claude' ? 'Claude' : signature === 'codex' ? 'Codex' : 'Kimi'}><AgentLogo agent={signature} size={15} /><span>{signature === 'claude' ? 'Claude' : signature === 'codex' ? 'Codex' : 'Kimi'}</span></span>}
    {mode === 'strip' && <span className="ct-caption">{t('Chat labels')}</span>}
    <div ref={box} className="ct-chips">{parts}</div>
    <button ref={more} type="button" className="ct-round ct-more" hidden aria-haspopup="menu" disabled={preview} onClick={event => openAll(event.currentTarget)} />
    <button type="button" className="ct-round" aria-haspopup="menu" disabled={preview} title={`${t('Add a label')} · Ctrl+Shift+L`} aria-label={t('Add a label')} data-chat-labels-add={session.id} onClick={event => openAll(event.currentTarget)}><Icon name="plus" size={13} /></button>
    {!preview && <TopAppearanceButton />}
  </div>
}

/** The labels beside the title, in the title row's own form of the view. */
export function ChatHeaderTags({ session, preview }: { session: ChatSession; preview?: boolean }) {
  const tags = useChatTags()
  const box = useRef<HTMLDivElement>(null), more = useRef<HTMLButtonElement>(null)
  useFit(box, more)
  const items = [...chatMarkItems(session, tags), ...chatLabelItems(session, tags, topLabelGroups(tags).map(group => group.id))]
  const openAll = (button: HTMLElement) => openChatLabels({ chatId: session.id, group: 'all', opener: button, marks: true })
  return <div className={`ct-inline${tags.topCompact ? ' ct-top-compact' : ''}`} role="group" aria-label={t('Chat labels')}>
    <div ref={box} className="ct-chips">{items.map(item => <LabelChip key={item.group === 'status' ? 'status' : tags.groups.find(group => group.id === item.group)?.multi === false ? item.group : item.id} item={item} names={tags.topNames} onOpen={preview ? undefined : button => openChatLabels({ chatId: session.id, group: item.group, opener: button, marks: true })} />)}</div>
    <button ref={more} type="button" className="ct-round ct-more" hidden aria-haspopup="menu" disabled={preview} onClick={event => openAll(event.currentTarget)} />
    {!preview && <TopAppearanceButton />}
  </div>
}

/** The labels under a chat's name in the list: nothing when the list is off, so the row stays as it was. */
export function useChatRowLabels(chat: ChatSession, tags: ChatTagSettings, off?: boolean): { mode: 'off' | 'lines' | 'chips'; node: ReactNode } {
  const mode = off ? 'off' : tags.list
  if (mode === 'off') return { mode: 'off', node: null }
  const labels = chatLabelItems(chat, tags, tags.listGroups)
  if (mode === 'lines') return { mode, node: labels.length ? <span className={`ct-row-lines${tags.listNames === false ? ' names-hidden' : ''}`}>{labels.map(item => <span key={item.id} style={tone(item)} title={item.name} aria-label={item.name}><Icon name={item.glyph} size={12} /><span>{item.name}</span></span>)}</span> : null }
  return { mode, node: labels.length ? <span className="ct-row-boxes">{labels.map(item => <LabelChip key={item.id} item={item} names={tags.listNames} />)}</span> : null }
}

/** A small panel beside its button: closes on Esc, on a click elsewhere and when the window changes. */
export function Popover({ anchor, width, className, label, role = 'menu', onClose, children }: { anchor: HTMLElement | null; width: number; className?: string; label: string; role?: 'menu' | 'dialog'; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<CSSProperties>({ left: 8, top: 8, width, opacity: 0 })
  const measure = useCallback(() => {
    if (!panel.current) return
    const at = anchor?.isConnected ? anchor.getBoundingClientRect() : new DOMRect(innerWidth / 2 - width / 2, 60, 0, 0), height = panel.current.offsetHeight
    setPlace({ left: Math.max(8, Math.min(at.left, innerWidth - width - 8)), top: at.bottom + 6 + height <= innerHeight - 8 ? at.bottom + 6 : Math.max(8, innerHeight - height - 8), width })
  }, [anchor, width])
  useLayoutEffect(() => {
    measure()
    if (!panel.current) return
    const watch = new ResizeObserver(measure)
    watch.observe(panel.current)
    return () => watch.disconnect()
  }, [measure])
  useEffect(() => { panel.current?.querySelector<HTMLElement>('input[type=search], [aria-checked="true"], button')?.focus() }, [])
  useEffect(() => {
    const dismiss = (event: PointerEvent) => { const target = event.target as Node; if (!panel.current?.contains(target) && !anchor?.contains(target)) onClose() }
    const leave = () => onClose()
    // Esc closes it wherever the focus went, for example after a line inside it was removed.
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() } }
    document.addEventListener('pointerdown', dismiss); document.addEventListener('keydown', escape, true); window.addEventListener('resize', leave); window.addEventListener('blur', leave)
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape, true); window.removeEventListener('resize', leave); window.removeEventListener('blur', leave) }
  }, [anchor, onClose])
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return }
    if (event.key === 'Tab') { if (role === 'menu') onClose(); return }
    if (role === 'dialog') return
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button.ct-opt:not(:disabled)')], at = items.indexOf(document.activeElement as HTMLButtonElement)
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      if (items.length) items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (at + (event.key === 'ArrowUp' ? -1 : 1) + items.length + (at < 0 && event.key === 'ArrowDown' ? 1 : 0)) % items.length]?.focus()
      return
    }
    const search = event.currentTarget.querySelector<HTMLInputElement>('input[type=search]')
    if (search && document.activeElement !== search && event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.altKey && !event.metaKey) search.focus()
  }
  return createPortal(<div ref={panel} className={`ct-pop ${className || ''}`.trim()} role={role} aria-label={label} style={place} onKeyDown={keys} onClick={event => event.stopPropagation()}>{children}</div>, document.body)
}

export function LabelOption({ item, on, multi, count, onPick }: { item: LabelItem; on: boolean; multi: boolean; count?: number; onPick: () => void }) {
  return <button type="button" className={`ct-opt${on ? ' on' : ''}`} style={tone(item)} role={multi ? 'menuitemcheckbox' : 'menuitemradio'} aria-checked={on} onClick={onPick}>
    <Icon name={item.glyph} size={15} /><span>{item.name}</span>{count !== undefined && <b>{count}</b>}{on && <Icon name="check" size={13} className="ct-tick" />}
  </button>
}

interface PickerRequest { chatId: string; group: string; opener: HTMLElement | null; marks?: boolean }
const EVENT = 'atolye-chat-labels'
export const openChatLabels = (request: PickerRequest) => { window.dispatchEvent(new CustomEvent<PickerRequest>(EVENT, { detail: request })) }

function ChatLabelPicker({ request, close }: { request: PickerRequest; close: (back?: boolean) => void }) {
  const state = useDesktop()
  const tags = useChatTags()
  const projects = useChatProjects()
  const [query, setQuery] = useState('')
  const chat = state.sessions.find(item => item.id === request.chatId)
  const place = chat ? placeOf(chat.cwd, projects, state.repo, state.scratch).key : ''
  const search = useRef<HTMLInputElement>(null), body = useRef<HTMLDivElement>(null)
  const isHead = request.group === 'status' || request.group === 'flag'
  const all = request.group === 'all'
  const group = tags.groups.find(item => item.id === request.group)
  const wantsSearch = all || request.group === 'topic' || (!isHead && labelsIn(tags, request.group).length > 6)
  useEffect(() => { (search.current ?? body.current?.querySelector<HTMLElement>('[aria-checked="true"],button'))?.focus() }, [])
  useEffect(() => { if (!chat) close() }, [chat, close])
  if (!chat) return null
  const matches = (name: string) => !query.trim() || looksLike(name, query)
  const heads = all ? (request.marks ? [statusGroup(), flagGroup()] : []) : isHead ? [request.group === 'status' ? statusGroup() : flagGroup()] : []
  const labelGroups = all ? shownGroups(tags) : group ? [group] : []
  const newTopic = query.trim() && (all || request.group === 'topic') && !labelsIn(tags, 'topic').some(label => sameName(label.name, query)) ? query.trim() : ''
  const addTopic = () => { const name = newTopic; setQuery(''); addTopicTo(chat, name, place, tags).catch(reportError) }
  const sections = [
    ...heads.map(head => {
      const items = markItems(tags).filter(item => item.group === head.id && matches(item.name) && (!item.archived || hasChatMark(chat, item.id as never)))
      return items.length ? <section key={head.id} className="ct-pop-group">{(all || heads.length > 1) && <header>{head.name}<small>{head.multi ? t('Several') : t('One')}</small></header>}<div className={all ? 'ct-pop-grid' : undefined}>
        {items.map(item => { const on = chatMarkItems(chat, tags).some(mark => mark.id === item.id), mark = CHAT_MARKS.find(value => value.id === item.id); return <span key={item.id} title={mark ? t(mark.hint) : undefined} style={{ display: 'contents' }}><LabelOption item={item} on={on} multi={head.multi} onPick={() => { void setChatMark(chat, item.id as never); if (!all && !head.multi) close(true) }} /></span> })}
      </div></section> : null
    }),
    ...labelGroups.map(value => {
      const items = offeredLabels(chat, tags, value.id, place).filter(label => matches(label.name))
      return items.length ? <section key={value.id} className="ct-pop-group">{all && <header>{value.name}<small>{value.multi ? t('Several') : t('One')}</small></header>}<div className={all ? 'ct-pop-grid' : undefined}>
        {items.map(label => <LabelOption key={label.id} item={{ id: label.id, group: label.group, name: label.name, glyph: label.glyph, tone: label.color }} on={!!chat.labels?.includes(label.id)} multi={value.multi} onPick={() => { void toggleChatLabel(chat, label, tags); if (!all && !value.multi) close(true) }} />)}
      </div></section> : null
    }),
  ].filter(Boolean)
  const clearable = !all && !isHead && group && !query && chatLabelsIn(chat, tags, group.id).length > 0
  return <Popover anchor={request.opener} width={all ? 430 : wantsSearch ? 240 : 200} label={all ? t('Chat labels') : group?.name || t('Chat labels')} onClose={() => close(true)}>
    {wantsSearch && <label className="ct-pop-search"><Icon name="search" size={14} /><input ref={search} type="search" value={query} placeholder={request.group === 'topic' || all ? t('Search labels or type a new topic…') : t('Search…')} aria-label={t('Search labels')} autoComplete="off" spellCheck={false} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key !== 'Enter') return; event.preventDefault(); body.current?.querySelector<HTMLButtonElement>('button.ct-opt')?.click() }} /></label>}
    <div ref={body} className="ct-pop-body">
      {sections}
      {newTopic && <button type="button" className="ct-opt make" role="menuitem" onClick={addTopic}><Icon name="plus" size={15} /><span>{t('New topic: “{name}”', { name: newTopic })}</span></button>}
      {!sections.length && !newTopic && <p className="ct-pop-empty">{t('No matching label.')}</p>}
      {clearable && <><hr /><button type="button" className="ct-opt" role="menuitem" onClick={() => { void clearChatLabels(chat, tags, group.id); close(true) }}><Icon name="close" size={15} /><span>{group.multi ? t('Clear this group') : t('Remove the choice')}</span></button></>}
      {!query && <><hr /><button type="button" className="ct-opt ct-manage" role="menuitem" onClick={() => { close(); openRoute(`#/${CHAT_LABELS_ID}?tab=manage`) }}><Icon name="settings" size={15} /><span>{t('Manage labels')}</span></button></>}
    </div>
    {all && <footer className="ct-pop-foot"><span>{t('↑↓ move · Enter choose · Esc close')}</span><kbd>Ctrl+Shift+L</kbd></footer>}
  </Popover>
}

/** The one label picker of a window; chips, the + button, the menus and the shortcut open it through an event. */
export function ChatLabelPickerHost() {
  const [request, setRequest] = useState<PickerRequest | null>(null)
  const picked = useDesktop().selectedId
  const selectedId = soloChat || picked
  useEffect(() => {
    const open = (event: Event) => setRequest((event as CustomEvent<PickerRequest>).detail)
    window.addEventListener(EVENT, open)
    return () => window.removeEventListener(EVENT, open)
  }, [])
  useEffect(() => {
    // Ctrl+Shift+L on the open chat, beside whichever button it has in the chosen view.
    const key = (event: globalThis.KeyboardEvent) => {
      if (!event.ctrlKey || !event.shiftKey || event.key.toLowerCase() !== 'l' || !selectedId) return
      const opener = document.querySelector<HTMLElement>(`[data-chat-labels-add="${selectedId}"]`) ?? document.querySelector<HTMLElement>('.mark-picker-button')
      if (!opener) return
      event.preventDefault()
      setRequest(current => current ? null : { chatId: selectedId, group: 'all', opener, marks: !!opener.closest('.ct-row-strip') })
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [selectedId])
  const close = useCallback((back?: boolean) => {
    setRequest(current => { if (back && current?.opener?.isConnected) current.opener.focus(); return null })
  }, [])
  return request ? <ChatLabelPicker key={`${request.chatId}-${request.group}`} request={request} close={close} /> : null
}
