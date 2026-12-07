import type { CSSProperties } from 'react'

/** Keep label ink separate from Mercan's filled chips, including user-chosen colours. */
export const labelTone = (name: string, glyph?: string): CSSProperties => ({
  '--c': `var(--tag-${name})`,
  '--label-fill': `var(--mercan-tag-${name}, var(--mercan-tag-muted))`,
  '--label-on': `var(--mercan-tag-${name}-on, var(--mercan-navy))`,
  '--label-icon-fill': glyph === 'code' || glyph === 'terminal' ? 'var(--mercan-teal)' : glyph === 'sound' ? 'var(--mercan-yellow)' : 'var(--label-fill)',
  '--label-icon-on': glyph === 'code' || glyph === 'terminal' || glyph === 'sound' ? 'var(--mercan-navy)' : 'var(--label-on)',
} as CSSProperties)

export function labelColorStyle(color: string): CSSProperties {
  const hex = color.replace(/^#([\da-f])([\da-f])([\da-f])$/i, '#$1$1$2$2$3$3')
  const luminance = (value: string) => [1, 3, 5].map(at => parseInt(value.slice(at, at + 2), 16) / 255)
    .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
    .reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0)
  const valid = /^#[\da-f]{6}$/i.test(hex)
  const light = valid ? luminance(hex) : 0
  const navy = (light + .05) / (luminance('#1c1b2e') + .05)
  return { '--c': color, '--label-fill': valid ? color : 'var(--mercan-tag-muted)',
    '--label-on': valid ? navy >= 4.5 ? '#1c1b2e' : light > .179 ? '#000000' : '#ffffff' : 'var(--mercan-navy)',
  } as CSSProperties
}
