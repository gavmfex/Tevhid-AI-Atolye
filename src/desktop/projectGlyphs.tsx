import type { CSSProperties } from 'react'
import type { WorkspaceEntity } from '../types'

/** The Workshop's own project icons (Linear's idea: one small two-tone glyph in the project's colour).
 * `shape` is the filled silhouette, `line` the details drawn over it. */
export const PROJECT_GLYPHS: Record<string, { label: string; shape: string; line?: string }> = {
  anvil: { label: 'Anvil', shape: 'M8 6h13v3c-2.8 0-4 1.4-4 3.5 0 1.5.7 2.6 2 3.5v2H7v-2c1.3-.9 2-2 2-3.5V11C6 11 3.5 9.5 3 6Z' },
  town: { label: 'Town', shape: 'M3 20v-8l5-4.5 5 4.5v8ZM13 20V9l4-3.5L21 9v11Z', line: 'M7 20v-4h2v4M17 11h.01M17 15h.01' },
  child: { label: 'Child', shape: 'M12 21.5a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z', line: 'M12 5.5c0-1.6 1-2.8 2.6-3M9 12h.01M15 12h.01M9 15.5a3.6 3.6 0 0 0 6 0' },
  voice: { label: 'Voice', shape: 'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0Z', line: 'M5 11v1a7 7 0 0 0 14 0v-1M12 19v3M8.5 22h7' },
  gamepad: { label: 'Gamepad', shape: 'M7 6.5h10a5 5 0 0 1 5 5V15a3 3 0 0 1-5.3 1.9L15 15H9l-1.7 1.9A3 3 0 0 1 2 15v-3.5a5 5 0 0 1 5-5Z', line: 'M7 10v3.5M5.3 11.7h3.4M15.5 10.5h.01M18 13h.01' },
  cube: { label: 'Cube', shape: 'M12 3l8 4.5v9L12 21l-8-4.5v-9Z', line: 'M4 7.5l8 4.5 8-4.5M12 12v9' },
  phone: { label: 'Phone', shape: 'M7 2.5h10v19H7Z', line: 'M11 18.5h2' },
  code: { label: 'Code', shape: 'M3 5h18v14H3Z', line: 'm7 9 3 3-3 3M13 15h4' },
  rocket: { label: 'Rocket', shape: 'M12 2.5c3 2 4.5 5.5 4.5 9L15 16H9l-1.5-4.5c0-3.5 1.5-7 4.5-9Z', line: 'M12 9h.01M7.5 12l-3 3v3l4-1.5M16.5 12l3 3v3l-4-1.5M12 19v2.5' },
  star: { label: 'Star', shape: 'm12 3 2.8 5.7 6.3.9-4.5 4.4 1 6.2-5.6-3-5.6 3 1-6.2L2.9 9.6l6.3-.9Z' },
  moon: { label: 'Moon', shape: 'M20 14.5A8.5 8.5 0 1 1 9.5 4 7 7 0 0 0 20 14.5Z' },
  mosque: { label: 'Mosque', shape: 'M7 20v-7a5 5 0 0 1 10 0v7Z', line: 'M12 8V4.5M3 20h18M4.5 20v-9M19.5 20v-9M10 20v-3a2 2 0 0 1 4 0v3' },
  book: { label: 'Book', shape: 'M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2Z', line: 'M4 20a2 2 0 0 0 2 1.5h14V18M9 8h6' },
  puzzle: { label: 'Puzzle', shape: 'M4 8h4a2 2 0 1 1 4 0h4v4a2 2 0 1 1 0 4v4H4Z' },
  palette: { label: 'Palette', shape: 'M12 3a9 9 0 1 0 0 18c1.5 0 2.2-1 2.2-2 0-1.4-1-1.7-1-3 0-1 .8-1.7 1.8-1.7H18a3 3 0 0 0 3-3C21 6.5 17 3 12 3Z', line: 'M7.5 11h.01M10 7.5h.01M14.5 7.5h.01' },
  castle: { label: 'Castle', shape: 'M4 21V5h3v2.5h3V5h4v2.5h3V5h3v16h-6v-5a2 2 0 0 0-4 0v5Z' },
  tree: { label: 'Tree', shape: 'M12 2.5 18 10h-2.5l4 5.5h-15l4-5.5H6Z', line: 'M12 15.5V21' },
  heart: { label: 'Heart', shape: 'M12 20.5s-8.5-5-8.5-11A4.8 4.8 0 0 1 12 6.5a4.8 4.8 0 0 1 8.5 3c0 6-8.5 11-8.5 11Z' },
  speaker: { label: 'Sound', shape: 'M3.5 9.5h3.5L11.5 5.5v13L7 14.5H3.5Z', line: 'M15 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11' },
  radar: { label: 'Tracking', shape: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', line: 'M12 7.5a4.5 4.5 0 1 0 4.5 4.5M12 12l5-5M12 12h.01' },
  chat: { label: 'Chat', shape: 'M4 4h16v12H9l-5 4Z', line: 'M8 8h8M8 12h5' },
  folder: { label: 'Folder', shape: 'M3 7V5h6l2 2h10v13H3Z' },
}
/** The glyphs offered in the picker (the last two stand for places without a project). */
export const PICKER_GLYPHS = Object.keys(PROJECT_GLYPHS).filter(id => id !== 'chat' && id !== 'folder')
const TONES = ['#f28c28', '#4cb782', '#d36ba6', '#a371f7', '#3fa7c9', '#6c7ee1', '#e5534b', '#e0b13a']
// The Workshop's own groups keep their icon by name; another project gets one by its kind.
const NAMED: [RegExp, string, string][] = [
  [/atölye|stüdyo/, 'anvil', '#f28c28'],
  [/kasaba/, 'town', '#4cb782'],
  [/çocuk/, 'child', '#d36ba6'],
  [/dublaj/, 'voice', '#a371f7'],
]
const BY_KIND: Record<string, string> = { workshop: 'anvil', unity: 'cube', expo: 'phone', node: 'code' }

/** The icon and colour a project has until the user chooses its own. */
export function autoGlyph(entity: WorkspaceEntity) {
  const title = entity.title.toLocaleLowerCase('tr-TR')
  const named = NAMED.find(([word]) => word.test(title))
  if (named) return { glyph: named[1], tone: named[2] }
  let hash = 0
  for (const letter of entity.id) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0
  return { glyph: BY_KIND[entity.project?.kind || ''] || 'gamepad', tone: TONES[hash % TONES.length] }
}

export function ProjectGlyph({ name }: { name: string }) {
  const glyph = PROJECT_GLYPHS[name] || PROJECT_GLYPHS.gamepad
  return <svg className="project-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={glyph.shape} fill="currentColor" fillOpacity=".28" />{glyph.line && <path d={glyph.line} />}
  </svg>
}

/** The small mark of a chat group that is not a project: chats without a project, a folder of their own, or the Workshop. */
export function PlaceGlyph({ name }: { name: 'chat' | 'folder' | 'anvil' }) {
  return <span className="ws-mark ws-mark-sm ws-mark-glyph ws-mark-place" style={name === 'anvil' ? { '--glyph': '#f28c28' } as CSSProperties : undefined} aria-hidden="true"><ProjectGlyph name={name} /></span>
}
