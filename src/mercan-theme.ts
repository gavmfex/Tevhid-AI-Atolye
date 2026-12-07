/** Mercan keeps the same accents and geometry in day and soft navy night surfaces. */
export function mercanTokens(scheme: 'light' | 'dark', fill: string): Record<string, string> {
  const light = scheme === 'light'
  const navy = '#1c1b2e', yellow = '#ffca56', teal = '#27bfb3'
  const page = light ? '#f0f0f6' : '#191827', card = light ? '#ffffff' : '#242337'
  const soft = light ? '#f3f3f8' : '#2a293e', line = light ? '#e5e5ef' : '#38364d'
  const ink = light ? '#252438' : '#dddce9', muted = light ? '#68687e' : '#aaa8be'
  const lum = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0)
  const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + .05) / (Math.min(lum(a), lum(b)) + .05)
  const readable = (bg: string) => {
    for (let step = 0; step <= 20; step++) {
      const amount = step / 20, target = lum(bg) > .3 ? 0 : 255
      const color = '#' + [1, 3, 5].map(at => Math.round(parseInt(fill.slice(at, at + 2), 16) * (1 - amount) + target * amount).toString(16).padStart(2, '0')).join('')
      if (ratio(color, bg) >= 4.8) return color
    }
    return light ? '#000000' : '#ffffff'
  }
  const accent = readable(light ? page : '#3d3b56'), navAccent = readable(navy)
  const on = ratio(navy, fill) >= 4.5 ? navy : '#ffffff'
  const wash = `color-mix(in srgb, ${fill} 12%, ${card})`
  return {
    '--page': page, '--bg-deep': page, '--rail': navy, '--card': card, '--popover': card,
    '--inset': soft, '--hover': light ? '#eaeaf3' : '#323047', '--hover-2': light ? '#e2e2ee' : '#3b3852',
    '--line': line, '--line-strong': light ? '#bfbfce' : '#58556f',
    '--ink': ink, '--ink-2': light ? '#444359' : '#c7c5d8', '--ink-3': muted, '--ink-4': muted, '--text-bright': ink,
    '--accent': accent, '--accent-bright': accent, '--accent-fill': fill, '--accent-on': on,
    '--accent-fill-hover': `color-mix(in srgb, ${fill} 90%, ${ink})`, '--accent-press': accent,
    '--accent2': light ? '#14776f' : teal, '--accent-tint': wash, '--accent-dim': wash,
    '--accent2-dim': `color-mix(in srgb, ${teal} 12%, ${card})`, '--focus-edge': accent,
    '--nav-ink': light ? '#f5f4fb' : ink, '--nav-muted': light ? '#b0afc4' : muted, '--nav-accent': navAccent,
    '--nav-hover': '#2d2b43', '--nav-line': '#38364c', '--nav-selection': fill,
    '--green': light ? '#14776f' : teal, '--amber': light ? '#886000' : yellow,
    '--yellow': light ? '#886000' : yellow, '--cyan': light ? '#14776f' : teal,
    '--purple': light ? '#6045d8' : '#b4a5ff', '--red': light ? '#bb342c' : '#ff958b',
    '--as-surface': card, '--pt-surface': card,
    '--radius-card': '12px', '--radius-control': '9px', '--radius-sm': '7px', '--radius-lg': '12px',
    '--studio-canvas': page, '--studio-nav': navy, '--studio-heading': ink, '--studio-radius': '12px',
    '--studio-shadow': 'none', '--studio-wash': wash, '--studio-bubble': light ? '#fff0eb' : '#352a32', '--studio-selection-on': on,
    '--pal-heading': ink, '--pal-mark': accent, '--pal-title': `linear-gradient(${ink}, ${ink})`,
    '--pal-bubble': wash, '--pal-bubble-edge': line, '--pal-glow-1': 'transparent', '--pal-glow-2': 'transparent', '--pal-edge': line,
    '--btn-grad': `linear-gradient(${fill}, ${fill})`,
    '--mercan-navy': navy, '--mercan-yellow': yellow, '--mercan-teal': teal,
    '--mercan-page': page, '--mercan-card': card, '--mercan-soft': soft, '--mercan-line': line,
    '--mercan-ink': ink, '--mercan-muted': muted, '--mercan-accent': accent,
    '--mercan-hero-ink': light ? '#f5f4fb' : ink,
    '--shadow-raised': `0 0 0 1px ${line}, 0 6px 18px rgb(28 27 46 / .04)`,
    '--shadow-overlay': `0 0 0 1px ${line}, 0 16px 48px rgb(28 27 46 / .18)`,
  }
}
