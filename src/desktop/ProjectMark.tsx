import type { CSSProperties } from 'react'
import type { WorkspaceEntity } from '../types'
import { contentUrl } from './client'
import { autoGlyph, ProjectGlyph } from './projectGlyphs'
import { useSidebarPrefs } from './sidebar-prefs'
import './work-sidebar.css'

/** A project's small badge: the user's emoji or the project picture, else its icon (Linear's two-tone glyph in the
 * project's colour) or, when chosen, its initials.
 * The left bar uses the regular size; chat tabs, headers and lists use `small`; other screens may give a pixel `size`. */
export default function ProjectMark({ entity, small = false, size, title }: { entity: WorkspaceEntity; small?: boolean; size?: number; title?: string }) {
  const style = useSidebarPrefs().projectStyle[entity.id] || {}
  const compact = small || (size !== undefined && size < 18)
  const letters = entity.title.split(/\s+/).filter(Boolean).slice(0, compact ? 1 : 2).map(word => word[0]).join('').toLocaleUpperCase('tr-TR')
  const picture = style.image && entity.icon ? contentUrl(`/workspace/${entity.folder}/${entity.icon}`) : ''
  const box: CSSProperties = size ? { width: size, height: size, borderRadius: Math.round(size * 0.28), fontSize: Math.round(size * (style.emoji ? 0.75 : 0.58)) } : {}
  if (!style.emoji && !picture && !style.initials) {
    const auto = autoGlyph(entity), glyph = style.glyph || auto.glyph
    return <span className={`ws-mark ws-mark-glyph${small ? ' ws-mark-sm' : ''}`} data-glyph={glyph} style={{ ...box, '--glyph': style.color || auto.tone } as CSSProperties} title={title} aria-hidden={title ? undefined : true}><ProjectGlyph name={glyph} /></span>
  }
  return <span className={`ws-mark${small ? ' ws-mark-sm' : ''}${style.emoji ? ' ws-mark-emoji' : ''}${picture ? ' ws-mark-image' : ''}`} data-kind={style.color ? undefined : entity.project?.kind} style={{ ...box, ...(style.color ? { background: style.color, color: '#14110d' } : {}) }} title={title} aria-hidden={title ? undefined : true}>
    {style.emoji ? style.emoji : picture ? <img src={picture} alt="" decoding="async" /> : letters}
  </span>
}
