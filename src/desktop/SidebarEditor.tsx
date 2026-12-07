import { useRef, useState, type CSSProperties, type ReactNode, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { WorkspaceEntity } from '../types'
import { api, reportError } from './client'
import { Icon } from './Icons'
import ProjectMark from './ProjectMark'
import { autoGlyph, PICKER_GLYPHS, PROJECT_GLYPHS, ProjectGlyph } from './projectGlyphs'
import {
  groupTitle, move, newId, resetSidebarPrefs, setHidden, setProjectStyle, sortProjects, updateGroup, updateSidebarPrefs, useSidebarPrefs,
  type PinGroup, type ProjectStyle,
} from './sidebar-prefs'
import { t } from '../i18n'

const APP_IDS = [
  { id: 'unity-hub', icon: 'unity', label: 'Unity' },
  { id: 'blender', icon: 'blender', label: 'Blender' },
  { id: 'emulator', icon: 'phone', label: 'Emulator' },
  { id: 'aseprite', icon: 'pixel', label: 'Aseprite' },
] as const
const BLOCK_INFO: Record<string, { icon: string; label: string; hint?: string }> = {
  nav: { icon: 'home', label: 'Navigation', hint: 'Home, Chats, Ultra Tracking, Mockups, Phone screen and Labels' },
  projects: { icon: 'projects', label: 'My projects', hint: 'On the home page' },
}
export const EMOJIS = ['🎮', '🕹️', '👾', '🧩', '🎲', '🚀', '🏰', '🐉', '⚔️', '🛡️', '🌙', '⭐', '🔥', '💎', '🎯', '🎨', '🧸', '🐱', '🦊', '🐻', '🌳', '🌊', '🏁', '🚗', '⚽', '📚', '🕌', '📿', '🤲', '🧠', '🍎', '🎵']
export const COLORS = ['#f28c28', '#e5534b', '#e0b13a', '#4cb782', '#3fa7c9', '#6c7ee1', '#a371f7', '#d36ba6', '#9aa3ad']

/** The last character the user typed, keeping multi-part emoji (🕹️, 👨‍👩‍👧) whole. */
const segmenter = new (Intl as unknown as { Segmenter: new () => { segment(text: string): Iterable<{ segment: string }> } }).Segmenter()
const lastGrapheme = (value: string) => [...segmenter.segment(value)].pop()?.segment || ''
const isEmoji = (value: string) => /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(value)

/** The box an emoji is typed or pasted into: the newest emoji replaces the one before, so the keyboard's emoji panel
 * (Win + .) can stay open. Text being composed waits until it is finished, and anything but an emoji is refused. */
export function EmojiEntry({ value, change, autoFocus }: { value?: string; change: (emoji: string | undefined) => void; autoFocus?: boolean }) {
  const [typing, setTyping] = useState<string | null>(null)
  const [refused, setRefused] = useState(false)
  const composing = useRef(false)
  const take = (text: string) => {
    const last = lastGrapheme(text.trim())
    setTyping(null)
    setRefused(!!last && !isEmoji(last))
    if (!last) change(undefined)
    else if (isEmoji(last)) change(last)
  }
  return <div className="se-emoji-entry">
    <input className="se-input se-emoji-input" autoFocus={autoFocus} value={typing ?? value ?? ''} placeholder="😀" aria-label={t('Type an emoji')} onFocus={event => event.currentTarget.select()}
      onChange={event => { if (composing.current) setTyping(event.target.value); else take(event.target.value) }}
      onCompositionStart={() => { composing.current = true }}
      onCompositionEnd={event => { composing.current = false; take(event.currentTarget.value) }} />
    <small className={refused ? 'refused' : ''}>{refused ? t('Only an emoji fits here.') : t('Type or paste an emoji. On Windows, Win + . opens the emoji panel.')}</small>
  </div>
}

/**
 * Drag a row by its handle to reorder a list (pointer events: works inside the desktop
 * webview, where HTML drag and drop is taken by file drops). Arrow keys on the handle move it too.
 */
function useSortable(onMove: (from: number, to: number) => void) {
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null)
  const items = useRef<(HTMLElement | null)[]>([])
  const handle = (index: number, count: number) => ({
    onPointerDown(event: ReactPointerEvent) {
      if (event.button !== 0) return
      event.preventDefault()
      let over = index
      setDrag({ from: index, over })
      const follow = (move: PointerEvent) => {
        const boxes = items.current.slice(0, count).map(item => item?.getBoundingClientRect())
        let target = boxes.findIndex(box => box && move.clientY >= box.top && move.clientY <= box.bottom)
        if (target < 0 && boxes[0] && move.clientY < boxes[0].top) target = 0
        if (target < 0 && boxes[count - 1] && move.clientY > boxes[count - 1]!.bottom) target = count - 1
        if (target >= 0 && target !== over) { over = target; setDrag({ from: index, over }) }
      }
      const drop = () => {
        window.removeEventListener('pointermove', follow); window.removeEventListener('pointerup', drop); window.removeEventListener('pointercancel', drop)
        setDrag(null)
        if (over !== index) onMove(index, over)
      }
      window.addEventListener('pointermove', follow); window.addEventListener('pointerup', drop); window.addEventListener('pointercancel', drop)
    },
    onKeyDown(event: ReactKeyboardEvent) {
      const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : -1
      if (to < 0 || to >= count) return
      event.preventDefault()
      onMove(index, to)
    },
  })
  const item = (index: number) => ({
    ref: (element: HTMLElement | null) => { items.current[index] = element },
    'data-drag': drag?.from === index ? 'self' : drag && drag.over === index ? (drag.from < index ? 'after' : 'before') : undefined,
  })
  return { handle, item }
}

function Grip({ props, label }: { props: ReturnType<ReturnType<typeof useSortable>['handle']>; label: string }) {
  return <button type="button" className="se-grip" {...props} title={t('Drag to reorder')} aria-label={t('Move {name}', { name: label })}><Icon name="grip" size={14} /></button>
}
function Eye({ shown, onToggle, label }: { shown: boolean; onToggle: () => void; label: string }) {
  return <button type="button" className={`se-icon${shown ? '' : ' off'}`} onClick={onToggle} aria-pressed={shown} title={shown ? t('Hide {name}', { name: label }) : t('Show {name}', { name: label })}><Icon name={shown ? 'eye' : 'eyeoff'} size={15} /></button>
}

/** The left bar's edit mode: headings (show, hide, order, add), projects (name, badge, colour, order), pins and app shortcuts. */
export default function SidebarEditor({ projects, onDone }: { projects: WorkspaceEntity[]; onDone: () => void }) {
  const prefs = useSidebarPrefs()
  const blocks = useSortable((from, to) => updateSidebarPrefs(value => ({ ...value, order: move(value.order, from, to) })))
  const ordered = sortProjects(projects, prefs.projectOrder)
  const projectSort = useSortable((from, to) => updateSidebarPrefs(value => ({ ...value, projectOrder: move(ordered.map(item => item.id), from, to) })))
  const shown = (id: string) => !prefs.hidden.includes(id)
  const addGroup = () => {
    const id = newId()
    updateSidebarPrefs(value => ({ ...value, groups: [...value.groups, { id, title: t('New heading'), links: [] }], order: [...value.order, `g:${id}`] }))
  }
  const removeGroup = (id: string) => updateSidebarPrefs(value => ({ ...value, groups: value.groups.filter(group => group.id !== id), order: value.order.filter(block => block !== `g:${id}`), collapsed: value.collapsed.filter(block => block !== `g:${id}`) }))
  return <div className="se" role="region" aria-label={t('Edit the menu')}>
    <div className="se-head"><strong>{t('Edit the menu')}</strong><button type="button" className="se-done" onClick={onDone}>{t('Done')}</button></div>

    <div className="ws-label">{t('Headings')}</div>
    {prefs.order.map((id, index) => {
      const group = id.startsWith('g:') ? prefs.groups.find(item => `g:${item.id}` === id) : null
      const info = BLOCK_INFO[id]
      if (!group && !info) return null
      const label = group ? groupTitle(group) : t(info.label)
      return <div key={id} className={`se-block${shown(id) ? '' : ' se-off'}`} {...blocks.item(index)}>
        <div className="se-row">
          <Grip props={blocks.handle(index, prefs.order.length)} label={label} />
          {group ? <>
            <span className="se-lead"><Icon name="pin" size={14} /></span>
            <input className="se-input" value={group.title} placeholder={t('Favorites')} onChange={event => updateGroup(group.id, value => ({ ...value, title: event.target.value }))} aria-label={t('Heading name')} maxLength={40} />
            <Eye shown={shown(id)} onToggle={() => setHidden(id, shown(id))} label={label} />
            <button type="button" className="se-icon" onClick={() => removeGroup(group.id)} title={t('Delete heading')}><Icon name="trash" size={14} /></button>
          </> : <>
            <span className="se-lead"><Icon name={info.icon} size={14} /></span>
            <span className="se-name"><strong>{label}</strong>{info.hint && <small>{t(info.hint)}</small>}</span>
            <Eye shown={shown(id)} onToggle={() => setHidden(id, shown(id))} label={label} />
          </>}
        </div>
        {group && group.links.length > 0 && <PinnedLinks group={group} />}
      </div>
    })}
    <button type="button" className="se-add" onClick={addGroup}><Icon name="plus" size={13} /><span>{t('Add a heading')}</span></button>

    <div className="ws-label">{t('Projects')}</div>
    {ordered.map((item, index) => <div key={item.id} className="se-block" {...projectSort.item(index)}>
      <ProjectEditor entity={item} grip={<Grip props={projectSort.handle(index, ordered.length)} label={item.title} />} />
    </div>)}
    {!ordered.length && <p className="ws-empty">{t('No projects yet.')}</p>}

    <div className="ws-label">{t('App shortcuts')}</div>
    <div className="se-apps">
      {APP_IDS.map(app => <button type="button" key={app.id} className={`se-app${shown(`app:${app.id}`) ? ' on' : ''}`} aria-pressed={shown(`app:${app.id}`)} onClick={() => setHidden(`app:${app.id}`, shown(`app:${app.id}`))}>
        <Icon name={app.icon} size={15} /><span>{t(app.label)}</span>
      </button>)}
    </div>

    <button type="button" className="se-reset" onClick={() => { if (window.confirm(t('Return the menu to its first layout? Project names stay as they are.'))) resetSidebarPrefs() }}><Icon name="undo" size={13} /><span>{t('Reset the menu')}</span></button>
  </div>
}

/** The pages pinned under an added heading: rename, reorder, remove. */
function PinnedLinks({ group }: { group: PinGroup }) {
  const sort = useSortable((from, to) => updateGroup(group.id, value => ({ ...value, links: move(value.links, from, to) })))
  return <>{group.links.map((link, index) => <div key={link.id} className="se-row se-sub" {...sort.item(index)}>
    <Grip props={sort.handle(index, group.links.length)} label={link.label} />
    <input className="se-input" value={link.label} onChange={event => updateGroup(group.id, value => ({ ...value, links: value.links.map(item => item.id === link.id ? { ...item, label: event.target.value } : item) }))} aria-label={t('Link name')} maxLength={60} />
    <button type="button" className="se-icon" onClick={() => updateGroup(group.id, value => ({ ...value, links: value.links.filter(item => item.id !== link.id) }))} title={t('Unpin')}><Icon name="close" size={13} /></button>
  </div>)}</>
}

/** One project: drag handle, badge (opens the emoji / picture / colour picker) and its name, saved for the whole Workshop. */
function ProjectEditor({ entity, grip }: { entity: WorkspaceEntity; grip: ReactNode }) {
  const [picking, setPicking] = useState(false)
  const [name, setName] = useState(entity.title)
  const [saved, setSaved] = useState(entity.title)
  if (saved !== entity.title) { setSaved(entity.title); setName(entity.title) }
  const commit = () => {
    const title = name.trim()
    if (!title) { setName(entity.title); return }
    if (title === entity.title) return
    api(`/workspace/cards/${encodeURIComponent(entity.id)}`, { title }, 'PATCH')
      .then(() => window.dispatchEvent(new Event('atolye-workspace-changed')))
      .catch(error => { setName(entity.title); reportError(error) })
  }
  return <>
    <div className="se-row">
      {grip}
      <button type="button" className={`se-mark${picking ? ' active' : ''}`} onClick={() => setPicking(value => !value)} aria-expanded={picking} title={t('Change icon and colour')}><ProjectMark entity={entity} /></button>
      <input className="se-input" value={name} onChange={event => setName(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { setName(entity.title); event.currentTarget.blur() } }} aria-label={t('Project name')} maxLength={120} title={t('The name changes everywhere in the Workshop')} />
    </div>
    {picking && <ProjectLookPicker entity={entity} />}
  </>
}

/** A project's badge choice: an icon, its picture, its initials or an emoji, and a colour (kept per computer). */
export function ProjectLookPicker({ entity }: { entity: WorkspaceEntity }) {
  const style = useSidebarPrefs().projectStyle[entity.id] || {}
  return <LookPicker style={style} auto={autoGlyph(entity)} change={value => setProjectStyle(entity.id, value)} autoTitle={t('The icon chosen for this project by its name')} hasPicture={!!entity.icon} />
}

/** The badge choice itself, shared by projects and chat groups. */
export function LookPicker({ style, auto, change, autoTitle, hasPicture = false, focusEmoji = false }: { style: ProjectStyle; auto: { glyph: string; tone: string }; change: (style: ProjectStyle) => void; autoTitle: string; hasPicture?: boolean; focusEmoji?: boolean }) {
  const iconShown = !style.emoji && !style.image && !style.initials
  // Picking from the lists leaves the typing box in use, so the keyboard's emoji panel keeps working.
  return <div className="se-picker" onMouseDown={event => { if (!(event.target as HTMLElement).closest('input')) event.preventDefault() }}>
    <div className="se-picker-row">
      <button type="button" className={iconShown && !style.glyph ? 'on' : ''} onClick={() => change({ emoji: undefined, image: false, initials: false, glyph: undefined })} title={autoTitle}>{t('Automatic')}</button>
      <button type="button" className={style.initials && !style.image && !style.emoji ? 'on' : ''} onClick={() => change({ emoji: undefined, image: false, initials: true })}>{t('Initials')}</button>
      {hasPicture && <button type="button" className={style.image && !style.emoji ? 'on' : ''} onClick={() => change({ emoji: undefined, image: true })}>{t('Project picture')}</button>}
    </div>
    <span className="se-label">{t('Emoji')}</span>
    <EmojiEntry value={style.emoji} change={emoji => change({ emoji })} autoFocus={focusEmoji} />
    <div className="se-emojis">{EMOJIS.map(emoji => <button type="button" key={emoji} className={style.emoji === emoji ? 'on' : ''} onClick={() => change({ emoji })}>{emoji}</button>)}</div>
    <span className="se-label">{t('Icon')}</span>
    <div className="se-glyphs" style={{ '--glyph': style.color || auto.tone } as CSSProperties}>{PICKER_GLYPHS.map(id => <button type="button" key={id} data-glyph={id} className={iconShown && (style.glyph || auto.glyph) === id ? 'on' : ''} onClick={() => change({ emoji: undefined, image: false, initials: false, glyph: id })} title={t(PROJECT_GLYPHS[id].label)} aria-label={t(PROJECT_GLYPHS[id].label)}><ProjectGlyph name={id} /></button>)}</div>
    <span className="se-label">{t('Colour')}</span>
    <div className="se-colors">
      <button type="button" className={`se-color se-color-auto${style.color ? '' : ' on'}`} onClick={() => change({ color: undefined })} title={t('Default colour')} />
      {COLORS.map(color => <button type="button" key={color} className={`se-color${style.color === color ? ' on' : ''}`} style={{ background: color }} onClick={() => change({ color })} aria-label={color} />)}
    </div>
  </div>
}
