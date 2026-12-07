import { PRODUCT_NAME } from '@/lib/product'
import { useEffect, useMemo, useRef, useState } from 'react'
import { labelTone as tone } from './labelTone'
import { desktopState, reportError, useDesktop } from './client'
import { Icon } from './Icons'
import { Popover } from './ChatLabels'
import ChatTagDisplay, { ChatLabelPreview } from './ChatTagDisplay'
import { LABEL_TONES, labelsIn, looksLike, markItems, newLabelId, newMarkId, nextTone, sameName, saveChatTags, useChatTags } from './chatLabelData'
import { LABEL_ICONS } from './labelIcons'
import { placeOf, useChatProjects } from './chatProject'
import type { BuiltInMark, ChatLabel, ChatLabelGroup, ChatMark, ChatMarkStyle, ChatSession, CustomChatMark } from './types'
import { t } from '../i18n'

// #/etiketler: how labels look (as a theme is chosen) and the labels themselves. The two groups of the title,
// review states and flags, keep the behavior of their built-in items and allow presentation edits; every group allows additions.

const SAMPLE = { id: 'sample', name: '', agent: 'claude', cwd: '', mark: null, tags: [], labels: [] } as unknown as ChatSession

function IconAndColor({ anchor, glyph, color, onGlyph, onColor, onClose }: { anchor: HTMLElement | null; glyph: string; color?: string; onGlyph: (name: string) => void; onColor?: (name: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const shown = LABEL_ICONS.filter(([, label]) => !query.trim() || looksLike(t(label), query))
  return <Popover anchor={anchor} width={296} className="ct-icon-pop" label={t('Icon and colour')} role="dialog" onClose={onClose}>
    {onColor && <><p className="ct-pop-title">{t('Colour')}</p><div className="ct-swatches" role="radiogroup" aria-label={t('Colour')}>{LABEL_TONES.map(name => <button key={name} type="button" className="ct-swatch" role="radio" aria-checked={color === name} aria-label={t(`Label colour ${name}`)} title={t(`Label colour ${name}`)} data-color={name} style={tone(name)} onClick={() => onColor(name)}><i /></button>)}</div></>}
    <p className="ct-pop-title">{t('Icon')}</p>
    <label className="ct-pop-search"><Icon name="search" size={14} /><input type="search" value={query} placeholder={t('Search icons…')} aria-label={t('Search icons…')} autoComplete="off" spellCheck={false} onChange={event => setQuery(event.target.value)} /></label>
    <div className="ct-icon-grid" role="radiogroup" aria-label={t('Icon')} style={color ? tone(color) : undefined}>
      {shown.map(([name, label]) => <button key={name} type="button" role="radio" aria-checked={glyph === name} title={t(label)} aria-label={t(label)} data-glyph={name} onClick={() => onGlyph(name)}><Icon name={name} size={16} /></button>)}
      {!shown.length && <p className="ct-pop-empty">{t('No matching icon.')}</p>}
    </div>
  </Popover>
}

function NameInput({ value, label, maxLength, taken, onSave, id }: { value: string; label: string; maxLength: number; taken: (name: string) => boolean; onSave: (name: string) => void; id?: string }) {
  const [text, setText] = useState(value)
  // A new value from outside replaces the text being typed (set while rendering, not in an effect).
  const [shownValue, setShownValue] = useState(value)
  if (shownValue !== value) { setShownValue(value); setText(value) }
  const commit = () => { const name = text.trim(); if (!name || taken(name)) setText(value); else if (name !== value) onSave(name) }
  return <input id={id} className="ct-input" value={text} maxLength={maxLength} aria-label={label} onChange={event => setText(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.stopPropagation(); setText(value) } }} />
}

const tabFromHash = () => new URLSearchParams(window.location.hash.split('?')[1]).get('tab') === 'manage' ? 'manage' : 'appearance'

export default function ChatLabelsPage() {
  const state = useDesktop()
  const tags = useChatTags()
  const projects = useChatProjects()
  const [tab, setTab] = useState(tabFromHash)
  const chooseTab = (next: string) => { setTab(next); setPicker(null); window.history.replaceState(null, '', `#/etiketler${next === 'manage' ? '?tab=manage' : ''}`) }
  const [chosen, setChosen] = useState('priority')
  const [picker, setPicker] = useState<{ label?: string; mark?: ChatMark; draft?: boolean; anchor: HTMLElement } | null>(null)
  const [newName, setNewName] = useState('')
  const [newGlyph, setNewGlyph] = useState<string | null>(null)
  const [newColor, setNewColor] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [message, setMessage] = useState('')
  const [armed, setArmed] = useState(false)
  const nameBox = useRef<HTMLInputElement>(null)
  const focusName = useRef(false)
  const labelWrites = useRef(Promise.resolve())
  useEffect(() => { const sync = () => { setTab(tabFromHash()); setPicker(null) }; window.addEventListener('hashchange', sync); return () => window.removeEventListener('hashchange', sync) }, [])
  useEffect(() => { document.title = `${PRODUCT_NAME} — ${t('Labels')}` }, [])
  // Another group chosen: its add form, message and picker start empty (reset while rendering, not in an effect).
  const [shownGroup, setShownGroup] = useState(chosen)
  if (shownGroup !== chosen) { setShownGroup(chosen); setArmed(false); setMessage(''); setNewName(''); setNewGlyph(null); setNewColor(null); setPicker(null) }
  useEffect(() => { if (focusName.current) { focusName.current = false; const input = document.getElementById('ct-group-name') as HTMLInputElement | null; input?.focus(); input?.select() } })

  const used = (id: string) => state.sessions.filter(chat => chat.labels?.includes(id)).length
  const markUsed = (id: string) => state.sessions.filter(chat => chat.mark === id || chat.tags?.some(tag => tag === id)).length
  const placeTitles = useMemo(() => {
    const titles = new Map<string, string>()
    for (const chat of state.sessions) { const place = placeOf(chat.cwd, projects, state.repo, state.scratch); titles.set(place.key, place.title) }
    return titles
  }, [state.sessions, projects, state.repo, state.scratch])

  const group = tags.groups.find(item => item.id === chosen)
  const headGroup = chosen === 'status' || chosen === 'flag'
  const customHead = (tags.customMarks || []).filter(item => item.id.startsWith(chosen === 'flag' ? 'mf-' : 'ms-'))
  const list = group ? labelsIn(tags, group.id) : []
  const saveLabels = (labels: ChatLabel[]) => saveChatTags({ labels }).catch(reportError)
  const saveGroups = (groups: ChatLabelGroup[]) => saveChatTags({ groups }).catch(reportError)
  // A quick colour change followed by an icon change must keep both choices.
  const patchLabel = (id: string, patch: Partial<ChatLabel>) => {
    labelWrites.current = labelWrites.current.then(() => {
      const current = desktopState().settings.chatTags?.labels || []
      return saveChatTags({ labels: current.map(item => item.id === id ? { ...item, ...patch } : item) })
    }).then(() => {}, reportError)
    return labelWrites.current
  }
  const patchMark = (id: ChatMark, patch: ChatMarkStyle | null) => {
    labelWrites.current = labelWrites.current.then(() => {
      const saved = desktopState().settings.chatTags
      if (saved?.customMarks?.some(item => item.id === id)) return saveChatTags({ customMarks: saved.customMarks.map(item => item.id === id ? { ...item, ...patch } : item) })
      const marks = { ...saved?.marks }, builtIn = id as BuiltInMark
      if (patch) marks[builtIn] = { ...marks[builtIn], ...patch }
      else delete marks[builtIn]
      return saveChatTags({ marks })
    }).then(() => {}, reportError)
    return labelWrites.current
  }
  // Every change to the user's own marks reads the latest list, after the edits already on their way.
  const editCustomMarks = (change: (marks: CustomChatMark[]) => CustomChatMark[]) => {
    labelWrites.current = labelWrites.current.then(() => saveChatTags({ customMarks: change(desktopState().settings.chatTags?.customMarks || []) })).then(() => {}, reportError)
    return labelWrites.current
  }
  const moveCustomMark = (id: string, step: number) => void editCustomMarks(marks => {
    const kind = marks.filter(item => item.id.slice(0, 3) === id.slice(0, 3)), other = kind[kind.findIndex(item => item.id === id) + step]
    if (!other) return marks
    const next = [...marks], a = next.findIndex(item => item.id === id), b = next.indexOf(other)
    ;[next[a], next[b]] = [next[b], next[a]]
    return next
  })
  const patchGroup = (patch: Partial<ChatLabelGroup>) => saveGroups(tags.groups.map(item => item.id === chosen ? { ...item, ...patch } : item))
  const moveLabel = (label: ChatLabel, step: number) => {
    const other = list[list.indexOf(label) + step]
    if (!other) return
    const next = [...tags.labels], a = next.indexOf(label), b = next.indexOf(other)
    ;[next[a], next[b]] = [next[b], next[a]]
    void saveLabels(next)
  }
  const moveGroup = (step: number) => {
    const at = tags.groups.findIndex(item => item.id === chosen), other = tags.groups[at + step]
    if (!other) return
    const next = [...tags.groups]
    ;[next[at], next[at + step]] = [next[at + step], next[at]]
    void saveGroups(next)
  }
  const headItems = markItems(tags).filter(item => item.group === chosen)
  const draftGlyph = newGlyph || (chosen === 'status' ? 'check-circle' : chosen === 'flag' ? 'star' : group?.id === 'topic' ? 'topic' : group?.glyph || 'tag')
  const draftColor = newColor || nextTone(headGroup ? headItems.length : tags.labels.length)
  const addLabel = async () => {
    const name = newName.trim()
    if (!name || (!group && !headGroup) || adding) return
    if ((headGroup ? headItems : list).some(item => sameName(item.name, name))) { setMessage(t('This group already has a label with that name.')); return }
    setAdding(true)
    try {
      await labelWrites.current
      const saved = desktopState().settings.chatTags
      if (headGroup) await saveChatTags({ customMarks: [...(saved?.customMarks || []), { id: newMarkId(chosen === 'flag' ? 'flag' : 'status'), name, glyph: draftGlyph, color: draftColor }] })
      else await saveChatTags({ labels: [...(saved?.labels || []), { id: newLabelId(), group: group!.id, name, glyph: draftGlyph, color: draftColor }] })
      setMessage(''); setNewName(''); setNewGlyph(null); setNewColor(null)
      nameBox.current?.focus()
    } catch (error) { reportError(error) }
    finally { setAdding(false) }
  }
  const addGroup = () => {
    let name = t('New group'), number = 1
    while (tags.groups.some(item => sameName(item.name, name))) name = `${t('New group')} ${++number}`
    const id = `g-${Date.now().toString(36)}`
    focusName.current = true
    void saveGroups([...tags.groups, { id, name, glyph: 'tag', multi: false }]).then(() => setChosen(id))
  }
  const removeGroup = () => {
    if (!armed) { setArmed(true); return }
    setArmed(false); setChosen('priority')
    saveChatTags({ groups: tags.groups.filter(item => item.id !== chosen), labels: tags.labels.filter(item => item.group !== chosen), listGroups: tags.listGroups.filter(id => id !== chosen) }).catch(reportError)
  }
  const usedInGroup = group ? state.sessions.filter(chat => list.some(label => chat.labels?.includes(label.id))).length : 0
  const addForm = <>
    <form className="ct-add" onSubmit={event => { event.preventDefault(); void addLabel() }}>
      <button type="button" className="ct-glyph ct-add-style" data-new-label-style style={tone(draftColor)} aria-label={t('New label icon and colour')} title={t('Choose an icon and colour before adding')} aria-haspopup="dialog" aria-expanded={!!picker?.draft} disabled={adding} onClick={event => setPicker({ draft: true, anchor: event.currentTarget })}><Icon name={draftGlyph} size={16} /><Icon name="down" size={10} /></button>
      <input ref={nameBox} className="ct-input" value={newName} maxLength={32} disabled={adding} placeholder={group?.id === 'topic' ? t('New topic name') : t('New label name')} aria-label={t('New label name')} onChange={event => { setNewName(event.target.value); setMessage('') }} />
      <button type="submit" className="ct-primary" disabled={adding || !newName.trim()}>{t('Add')}</button>
    </form>
    <p className="ct-add-hint">{t('Choose its icon and colour with the button beside the name, then add the label.')}</p>
    {message && <p className="ct-message" role="status">{message}</p>}
  </>
  const pickedMark = picker?.mark ? markItems(tags).find(item => item.id === picker.mark) : undefined
  const pickedLabel = picker?.label ? tags.labels.find(item => item.id === picker.label) : undefined

  // `list` is a new array on every render, so this was never kept between renders; the compiler memoizes it now.
  const selectedSample = state.sessions.find(chat => chat.labels?.length) || state.sessions[0] || SAMPLE
  const firstLabel = list.find(label => !label.archived)
  const sample = firstLabel && !selectedSample.labels?.includes(firstLabel.id) ? { ...selectedSample, labels: [...(selectedSample.labels || []), firstLabel.id] } : selectedSample

  return <div className="ct-page">
    <header className="ct-page-head"><h1><Icon name="tag" size={21} />{t('Labels')}</h1><p>{t('Choose how labels look and manage the labels themselves. Only you add labels to a chat.')}</p></header>
    <nav className="ct-page-tabs" aria-label={t('Labels')}>
      <button type="button" aria-current={tab === 'appearance' ? 'page' : undefined} aria-controls="ct-appearance-panel" onClick={() => chooseTab('appearance')}><Icon name="layout" size={15} />{t('Appearance')}</button>
      <button type="button" aria-current={tab === 'manage' ? 'page' : undefined} aria-controls="ct-manage-panel" data-labels-manage onClick={() => chooseTab('manage')}><Icon name="tag" size={15} />{t('Edit labels')}</button>
    </nav>
    <section id="ct-appearance-panel" className="ct-page-section" hidden={tab !== 'appearance'}><ChatTagDisplay /></section>
    <section id="ct-manage-panel" className="ct-page-section" hidden={tab !== 'manage'}>
      <p className="ct-section-hint">{t('Choose a group to change its labels. Click an icon to change its colour and shape.')}</p>
      <div className="ct-manager">
        <nav className="ct-manager-nav" aria-label={t('Label groups')}>
          <p>{t('Title row')}</p>
          {[{ id: 'status', name: t('Status') }, { id: 'flag', name: t('Marks') }].map(item => ({ ...item, n: markItems(tags).filter(mark => mark.group === item.id && !mark.archived).length })).map(item => <button key={item.id} type="button" aria-current={chosen === item.id} onClick={() => setChosen(item.id)}><Icon name={item.id === 'status' ? 'check-circle' : 'star'} size={14} /><span>{item.name}</span><b>{item.n}</b></button>)}
          <p>{t('Label row')}</p>
          {tags.groups.map(item => <button key={item.id} type="button" className={item.off ? 'off' : ''} aria-current={chosen === item.id} data-group={item.id} onClick={() => setChosen(item.id)}><Icon name={item.glyph} size={14} /><span>{item.name}</span><b>{labelsIn(tags, item.id).filter(label => !label.archived).length}</b></button>)}
          <button type="button" className="add" data-add-group onClick={addGroup}><Icon name="plus" size={14} /><span>{t('New group')}</span></button>
        </nav>
        <div className="ct-manager-main">
          {headGroup ? <>
            <p className="ct-note"><Icon name="edit" size={14} /><span>{t('Change names, colours and icons here. Existing chat selections and linked to-do actions stay the same.')}</span></p>
            <div className="ct-preview"><ChatLabelPreview session={sample} compact /></div>
            <h3>{t('Labels')}</h3>
            {headItems.map(item => { const count = markUsed(item.id), own = customHead.findIndex(mark => mark.id === item.id); return <div key={item.id} className={`ct-label-line${item.archived ? ' archived' : ''}`} data-mark-label={item.id}>
              <button type="button" className="ct-glyph" style={tone(item.tone)} title={t('Icon and colour')} aria-label={t('Icon and colour of {name}', { name: item.name })} aria-haspopup="dialog" aria-expanded={picker?.mark === item.id} onClick={event => setPicker({ mark: item.id as ChatMark, anchor: event.currentTarget })}><Icon name={item.glyph} size={15} /></button>
              <NameInput value={item.name} label={t('Label name')} maxLength={32} taken={name => headItems.some(other => other.id !== item.id && sameName(other.name, name))} onSave={name => void patchMark(item.id as ChatMark, { name })} />
              <span className="ct-count">{t('{count} chats', { count })}</span>
              {own < 0 ? tags.marks?.[item.id as BuiltInMark] && <button type="button" className="ct-tiny" data-reset-mark={item.id} aria-label={t('Restore defaults for {name}', { name: item.name })} title={t('Restore defaults')} onClick={() => void patchMark(item.id as ChatMark, null)}><Icon name="undo" size={13} /></button> : <>
                <span className="ct-label-order">
                <button type="button" className="ct-tiny" disabled={own === 0} aria-label={t('Move up')} title={t('Move up')} onClick={() => moveCustomMark(item.id, -1)}><Icon name="up" size={13} /></button>
                <button type="button" className="ct-tiny" disabled={own === customHead.length - 1} aria-label={t('Move down')} title={t('Move down')} onClick={() => moveCustomMark(item.id, 1)}><Icon name="down" size={13} /></button>
                </span>
                {item.archived ? <button type="button" className="ct-text" onClick={() => void editCustomMarks(marks => marks.map(mark => { if (mark.id !== item.id) return mark; const kept = { ...mark }; delete kept.archived; return kept }))}>{t('Take out of the archive')}</button>
                  : count ? <button type="button" className="ct-tiny" data-archive aria-label={t('Archive label {name}', { name: item.name })} title={t('Archive: it can no longer be chosen, but stays on its chats')} onClick={() => void editCustomMarks(marks => marks.map(mark => mark.id === item.id ? { ...mark, archived: true } : mark))}><Icon name="archive" size={13} /></button>
                    : <button type="button" className="ct-tiny" data-delete aria-label={t('Delete label {name}', { name: item.name })} title={t('Delete: no chat uses it')} onClick={() => void editCustomMarks(marks => marks.filter(mark => mark.id !== item.id))}><Icon name="trash" size={13} /></button>}
              </>}
            </div> })}
            {addForm}
          </> : group ? <>
            <div className="ct-preview">{group.off ? <p>{t('This group is off: it does not show in the row or the menus.')}</p> : <ChatLabelPreview session={sample} compact />}</div>
            <div className="ct-group-fields">
              <span className="ct-group-name"><button type="button" className="ct-glyph" title={t('Group icon')} aria-label={t('Group icon')} onClick={event => setPicker({ anchor: event.currentTarget })}><Icon name={group.glyph} size={15} /></button><NameInput id="ct-group-name" value={group.name} label={t('Group name')} maxLength={24} taken={name => tags.groups.some(item => item !== group && sameName(item.name, name))} onSave={name => void patchGroup({ name })} /></span>
              <span className="ct-field">{t('Visible')}<span className="ct-seg"><button type="button" aria-pressed={!group.off} onClick={() => void patchGroup({ off: false })}>{t('On')}</button><button type="button" aria-pressed={!!group.off} data-group-off onClick={() => void patchGroup({ off: true })}>{t('Off')}</button></span></span>
            </div>
            <details className="ct-group-options" key={group.id}>
              <summary>{t('Other settings')}</summary>
              <div className="ct-group-fields">
              {group.id !== 'topic' && <span className="ct-field">{t('Choice')}<span className="ct-seg"><button type="button" aria-pressed={!group.multi} onClick={() => void patchGroup({ multi: false })}>{t('One')}</button><button type="button" aria-pressed={!!group.multi} data-group-multi onClick={() => void patchGroup({ multi: true })}>{t('Several')}</button></span></span>}
              <span className="ct-field">{t('Order')}<button type="button" className="ct-tiny" disabled={tags.groups[0] === group} aria-label={t('Move up')} title={t('Move up')} onClick={() => moveGroup(-1)}><Icon name="up" size={13} /></button><button type="button" className="ct-tiny" disabled={tags.groups[tags.groups.length - 1] === group} aria-label={t('Move down')} title={t('Move down')} onClick={() => moveGroup(1)}><Icon name="down" size={13} /></button></span>
              </div>
              <p className="ct-hint">{group.multi ? t('A chat can take several labels from this group.') : t('A chat takes one label from this group.')} {t('A group that is off is not deleted; turning it on brings its labels back.')}</p>
              <p className="ct-hint">{t('The arrows beside labels change their order.')}</p>
            </details>
            <h3>{t('Labels')}</h3>
            {!list.length && <p className="ct-hint">{t('No labels yet. Add the first one below.')}</p>}
            {list.map((label, index) => { const count = used(label.id); return <div key={label.id} className={`ct-label-line${label.archived ? ' archived' : ''}`} data-label={label.name}>
              <button type="button" className="ct-glyph" style={tone(label.color)} title={t('Icon and colour')} aria-label={t('Icon and colour of {name}', { name: label.name })} onClick={event => setPicker({ label: label.id, anchor: event.currentTarget })}><Icon name={label.glyph} size={15} /></button>
              <NameInput value={label.name} label={t('Label name')} maxLength={32} taken={name => list.some(item => item !== label && sameName(item.name, name))} onSave={name => void patchLabel(label.id, { name })} />
              {label.project && <span className="ct-badge" title={label.project}>{placeTitles.get(label.project) || label.project.split('/').pop()}</span>}
              <span className="ct-count">{t('{count} chats', { count })}</span>
              <span className="ct-label-order">
              <button type="button" className="ct-tiny" disabled={index === 0} aria-label={t('Move up')} title={t('Move up')} onClick={() => moveLabel(label, -1)}><Icon name="up" size={13} /></button>
              <button type="button" className="ct-tiny" disabled={index === list.length - 1} aria-label={t('Move down')} title={t('Move down')} onClick={() => moveLabel(label, 1)}><Icon name="down" size={13} /></button>
              </span>
              {label.archived ? <button type="button" className="ct-text" onClick={() => void patchLabel(label.id, { archived: false })}>{t('Take out of the archive')}</button>
                : count ? <button type="button" className="ct-tiny" data-archive aria-label={t('Archive label {name}', { name: label.name })} title={t('Archive: it can no longer be chosen, but stays on its chats')} onClick={() => void patchLabel(label.id, { archived: true })}><Icon name="archive" size={13} /></button>
                  : <button type="button" className="ct-tiny" data-delete aria-label={t('Delete label {name}', { name: label.name })} title={t('Delete: no chat uses it')} onClick={() => void saveLabels(tags.labels.filter(item => item.id !== label.id))}><Icon name="trash" size={13} /></button>}
            </div> })}
            {addForm}
            {!group.builtin && <div className="ct-danger"><button type="button" className={`ct-text${armed ? ' armed' : ''}`} data-delete-group onClick={removeGroup}>{armed ? t('Press again to delete · it leaves {count} chats', { count: usedInGroup }) : t('Delete the group')}</button></div>}
          </> : null}
        </div>
      </div>
    </section>
    {picker && <IconAndColor anchor={picker.anchor} glyph={picker.draft ? draftGlyph : pickedMark?.glyph || pickedLabel?.glyph || group?.glyph || 'tag'} color={picker.draft ? draftColor : pickedMark?.tone || pickedLabel?.color} onClose={() => setPicker(null)}
      onColor={picker.draft ? setNewColor : pickedMark ? name => void patchMark(pickedMark.id as ChatMark, { color: name }) : pickedLabel ? name => void patchLabel(pickedLabel.id, { color: name }) : undefined}
      onGlyph={name => { if (picker.draft) setNewGlyph(name); else if (pickedMark) void patchMark(pickedMark.id as ChatMark, { glyph: name }); else if (pickedLabel) void patchLabel(pickedLabel.id, { glyph: name }); else void patchGroup({ glyph: name }); const anchor = picker.anchor; setPicker(null); anchor.focus() }} />}
  </div>
}
