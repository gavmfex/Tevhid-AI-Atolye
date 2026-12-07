import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icons'
import { ChatFolderMark, createChatFolder, folderLook, putChatInFolder, removeChatFolder, takeChatOutOfFolder, updateChatFolder, useChatLayout, type ChatFolder } from './chatFolders'
import { COLORS, EMOJIS, EmojiEntry } from './SidebarEditor'
import { PROJECT_GLYPHS, ProjectGlyph } from './projectGlyphs'
import { LABEL_ICONS } from './labelIcons'
import { looksLike } from './chatLabelData'
import type { ChatSession } from './types'
import { t } from '../i18n'
import './chat-folder-editor.css'

const ICONS = [
  ...Object.entries(PROJECT_GLYPHS).map(([id, value]) => ({ id, label: value.label })),
  ...LABEL_ICONS.map(([id, label]) => ({ id: `label:${id}`, label })),
]

/** Changes stay in a draft until Save; cancelling creation never leaves an empty group behind. */
export default function ChatFolderEditor({ folder, place, placeTitle, chats, initialChat, close, created }: {
  folder?: ChatFolder; place: string; placeTitle: string; chats: ChatSession[]; initialChat?: string
  close: () => void; created: (id: string) => void
}) {
  const layout = useChatLayout()
  const [draft, setDraft] = useState<ChatFolder>(() => folder ? { ...folder } : { id: '', place, title: '' })
  const [original] = useState(() => new Set(chats.filter(chat => folder ? layout.homes[chat.id] === folder.id : chat.id === initialChat).map(chat => chat.id)))
  const [selected, setSelected] = useState(() => new Set(original))
  const [mode, setMode] = useState<'icons' | 'emoji' | 'initials'>(draft.emoji ? 'emoji' : draft.initials ? 'initials' : 'icons')
  const [source, setSource] = useState('all')
  const [query, setQuery] = useState('')
  const [chatQuery, setChatQuery] = useState('')
  const [armed, setArmed] = useState(false)
  const dialog = useRef<HTMLFormElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const id = useId()
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    name.current?.focus(); name.current?.select()
    return () => { if (opener?.isConnected) opener.focus() }
  }, [])
  const change = (patch: Partial<ChatFolder>) => setDraft(value => ({ ...value, ...patch }))
  const title = folder ? t('Group settings') : t('New chat group')
  const icons = ICONS.filter(icon => (source === 'all' || icon.id.startsWith('label:') === (source === 'labels')) && looksLike(t(icon.label), query))
  const shownChats = chats.filter(chat => looksLike(chat.name, chatQuery))
  const commit = () => {
    if (!draft.title.trim() || (folder && !layout.folders.some(item => item.id === folder.id))) return
    const details = { title: draft.title.trim(), glyph: draft.glyph, emoji: draft.emoji, color: draft.color, initials: draft.initials }
    const target = folder ? folder.id : createChatFolder(place, details)
    if (folder) updateChatFolder(target, details)
    for (const chat of chats) {
      if (selected.has(chat.id) && (!folder || !original.has(chat.id))) putChatInFolder(chat.id, target)
      else if (folder && original.has(chat.id) && !selected.has(chat.id) && layout.homes[chat.id] === folder.id) takeChatOutOfFolder(chat.id, place)
    }
    if (!folder) created(target)
    close()
  }
  return createPortal(<div className="desk-scrim ps-scrim folder-editor-scrim" onClick={event => { if (event.target === event.currentTarget) close() }} onKeyDown={event => {
    event.stopPropagation()
    if (event.key === 'Escape') { event.preventDefault(); close() }
    if (event.key === 'Tab') {
      const items = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),summary') || [])].filter(item => item.getClientRects().length)
      const first = items[0], last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
  }}><form ref={dialog} className="desk-dialog folder-settings folder-editor" role="dialog" aria-modal="true" aria-labelledby={`${id}-heading`} aria-describedby={`${id}-place`} onSubmit={event => { event.preventDefault(); commit() }}>
    <header className="desk-dialog-heading"><div><h2 id={`${id}-heading`}>{title}</h2><p id={`${id}-place`}>{placeTitle}</p></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></header>
    <div className="folder-editor-body">
      <div className="folder-settings-name"><ChatFolderMark named folder={{ ...draft, title: draft.title || t('New group') }} size={46} /><label htmlFor={`${id}-name`}><span>{t('Group name')}</span><input id={`${id}-name`} ref={name} value={draft.title} onChange={event => change({ title: event.target.value })} maxLength={60} required placeholder={t('For example: Characters, Sounds…')} autoComplete="off" /></label></div>
      <div className="folder-appearance-modes" role="group" aria-label={t('Group appearance')}>
        {([['icons', 'Icon'], ['emoji', 'Emoji'], ['initials', 'Initials']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => { if (mode !== value) { setMode(value); change({ emoji: undefined, initials: value === 'initials' }) } }}>{t(label)}</button>)}
      </div>
      {mode === 'icons' && <section className="folder-icon-picker" aria-label={t('Icon')}>
        <label className="folder-search"><Icon name="search" size={15} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} placeholder={t('Search icons…')} aria-label={t('Search icons…')} /></label>
        <div className="folder-icon-sources" role="group" aria-label={t('Icon collection')}>{[['all', 'All icons'], ['projects', 'Project icons'], ['labels', 'Label icons']].map(([value, label]) => <button type="button" key={value} aria-pressed={source === value} onClick={() => setSource(value)}>{t(label)}</button>)}</div>
        <div className="folder-icon-grid" style={{ '--glyph': folderLook(draft).color } as CSSProperties} role="group" aria-label={t('Choose a group icon')}>
          {icons.map(icon => <button key={icon.id} type="button" data-glyph={icon.id} aria-pressed={folderLook(draft).glyph === icon.id} aria-label={t(icon.label)} title={t(icon.label)} onClick={() => change({ glyph: icon.id, emoji: undefined, initials: false })}>{icon.id.startsWith('label:') ? <Icon name={icon.id.slice(6)} size={21} /> : <ProjectGlyph name={icon.id} />}</button>)}
          {!icons.length && <p className="folder-editor-note">{t('No matching icon.')}</p>}
        </div>
      </section>}
      {mode === 'emoji' && <section className="folder-emoji-picker" aria-label={t('Emoji')}><EmojiEntry value={draft.emoji} change={emoji => change({ emoji })} /><div className="se-emojis">{EMOJIS.map(emoji => <button type="button" key={emoji} aria-pressed={draft.emoji === emoji} onClick={() => change({ emoji })}>{emoji}</button>)}</div></section>}
      {mode === 'initials' && <p className="folder-editor-note">{t('The first letter of the group name becomes its icon.')}</p>}
      {mode !== 'emoji' && <section className="folder-editor-colour"><span>{t('Colour')}</span><div className="se-colors" role="group" aria-label={t('Colour')}><button type="button" className="se-color se-color-auto" aria-pressed={!draft.color} aria-label={t('Default colour')} title={t('Default colour')} onClick={() => change({ color: undefined })} />{COLORS.map(color => <button type="button" key={color} className="se-color" aria-pressed={draft.color === color} style={{ background: color }} aria-label={color} title={color} onClick={() => change({ color })} />)}</div></section>}
      <details className="folder-members">
        <summary><Icon name="topic" size={16} /><span>{t('Chats in this group')}</span><b>{selected.size}</b><Icon name="down" size={13} /></summary>
        {chats.length > 0 ? <><label className="folder-search"><Icon name="search" size={14} /><input type="search" value={chatQuery} onChange={event => setChatQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} placeholder={t('Search chats')} aria-label={t('Search group chats')} /></label><div className="folder-member-list">{shownChats.map(chat => {
          const home = layout.folders.find(item => item.id === layout.homes[chat.id])
          return <label key={chat.id}><input type="checkbox" checked={selected.has(chat.id)} onChange={event => { const checked = event.target.checked; setSelected(value => { const next = new Set(value); if (checked) next.add(chat.id); else next.delete(chat.id); return next }) }} /><span>{chat.name}<small>{home && home.id !== folder?.id ? t('From {name}', { name: home.title }) : ''}</small></span></label>
        })}{!shownChats.length && <p className="folder-editor-note">{t('No matching conversations.')}</p>}</div></> : <p className="folder-editor-note">{t('Drag chats here or start a new chat after creating the group.')}</p>}
        <p className="folder-editor-note">{t('Unselected chats stay in the project. No chat is deleted.')}</p>
      </details>
    </div>
    <footer className="ps-footer">
      {folder ? <button type="button" className={`ps-remove${armed ? ' armed' : ''}`} onClick={() => { if (!armed) setArmed(true); else { removeChatFolder(folder.id); close() } }}>{armed ? t('Click again to delete') : t('Delete group')}</button> : <span />}
      <span className="ps-buttons"><button type="button" className="folder-cancel" onClick={close}>{t('Cancel')}</button><button type="submit" className="desk-primary" disabled={!draft.title.trim()}>{folder ? t('Save changes') : t('Create group')}</button></span>
    </footer>
    {armed && <p className="folder-delete-note" role="status">{t('Only the group is removed; its chats return to the project.')}</p>}
  </form></div>, document.querySelector('.desktop-root') || document.body)
}
