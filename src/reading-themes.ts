import type { Palette } from './theme-engine'

// Keep saved selections usable when a ready-made theme is retired.
export const retiredThemeReplacements: Record<string, string> = {
  ada: 'kor', pusula: 'nar',
  uyum: 'grafit', 'tevhid-gecesi': 'grafit', 'zumrut-magarasi': 'grafit', 'kutup-isigi': 'buz-ejderi',
  'kizil-ayaz': 'kar-kalesi', 'yakut-gecesi': 'murdum-sarayi',
  turuncu: 'demirci-ocagi', turkuaz: 'grafit', mavi: 'buz-ejderi', mor: 'grafit', pembe: 'murdum-sarayi',
}
export const resolvePresetTheme = (id: string | undefined) => id ? retiredThemeReplacements[id] || id : undefined

// Complete surface systems: their lightness and navigation do not depend on the
// legacy colour-distribution setting. Keep readable text separate from decoration.
function readingTheme(name: string, note: string, scheme: 'light' | 'dark', colors: Palette['colors'], surfaces: string[], ink: string[], nav: string[], finish: Record<string, string>): Palette {
  const [page, card, inset, hover, line, strong] = surfaces
  const [text, secondary, muted] = ink
  const [rail, navText, navMuted, navAccent] = nav
  const [accent, support] = colors
  return {
    name, colors, reading: { scheme, note },
    tokens: {
      '--page': page, '--bg-deep': page, '--rail': rail, '--card': card, '--popover': card,
      '--inset': inset, '--hover': hover, '--hover-2': hover, '--line': line, '--line-strong': strong,
      '--ink': text, '--ink-2': secondary, '--ink-3': muted, '--ink-4': muted, '--text-bright': text,
      '--accent': accent, '--accent-fill': accent, '--accent-on': scheme === 'light' ? '#ffffff' : '#101b21',
      '--accent-fill-hover': `color-mix(in srgb, ${accent} 88%, ${text})`,
      '--accent-bright': accent, '--accent2': support,
      '--accent-tint': `color-mix(in srgb, ${accent} 12%, transparent)`,
      '--accent-dim': `color-mix(in srgb, ${accent} 12%, transparent)`,
      '--accent2-dim': `color-mix(in srgb, ${support} 12%, transparent)`,
      '--focus-edge': accent,
      '--nav-ink': navText, '--nav-muted': navMuted, '--nav-accent': navAccent,
      '--nav-hover': `color-mix(in srgb, ${rail} 90%, ${navText})`,
      '--nav-line': `color-mix(in srgb, ${rail} 78%, ${navText})`,
      '--nav-selection': `color-mix(in srgb, ${rail} 84%, ${navAccent})`,
      '--green': scheme === 'light' ? '#206c46' : '#8fd5ac',
      '--amber': scheme === 'light' ? '#88530d' : '#e7c182',
      '--blue': scheme === 'light' ? '#275dae' : '#99bfff',
      '--red': scheme === 'light' ? '#b12e3e' : '#ff9da4',
      '--working': 'var(--blue)', '--waiting': 'var(--amber)', '--ok': 'var(--green)', '--unread': accent,
      '--radius-card': '14px', '--radius-control': '9px',
      '--font-body': "'Geist', 'Segoe UI', system-ui, sans-serif",
      '--font-display': "'Geist', 'Segoe UI', system-ui, sans-serif",
      '--studio-shadow': scheme === 'light' ? '0 10px 32px -16px rgb(36 40 60 / .22)' : '0 14px 40px -20px rgb(0 0 0 / .65)',
      '--studio-wash': `color-mix(in srgb, ${accent} 9%, transparent)`,
      '--studio-bubble': `color-mix(in srgb, ${accent} 7%, ${card})`,
      '--studio-nav': rail,
      '--studio-heading': text,
      '--studio-heading-font': "'Zalando Sans SemiExpanded', 'Geist', sans-serif",
      '--studio-radius': '20px',
      ...finish,
    },
  }
}

/** Kor and Nar share the same light-gray materials and geometry. Only the accent changes. */
function lightStudioTheme(name: string, note: string, accent: { fill: string; ink: string; bright: string; support: string; wash: string; on: string; selectionOn: string }): Palette {
  return readingTheme(name, note, 'light',
    [accent.fill, accent.support, '#66686d', '#dedfe1'],
    ['#dedfe1', '#e9eaec', '#d2d4d7', '#c6c9cd', '#bcc0c4', '#9da2a7'],
    ['#25282d', '#3b3f46', '#484d55'], ['#d2d3d5', '#292c31', '#454950', accent.ink], {
      '--studio-canvas': 'radial-gradient(ellipse at 100% 0%, #d1d4d8 0, transparent 60%), #dedfe1',
      '--studio-nav': 'linear-gradient(165deg, #d9dadd, #d2d3d5 75%)',
      '--accent': accent.ink, '--accent-bright': accent.bright,
      '--accent-fill': accent.fill, '--accent-on': accent.on,
      '--studio-heading': accent.ink, '--studio-radius': '14px',
      '--studio-shadow': '0 12px 30px -22px rgb(40 43 50 / .22)',
      '--accent-tint': `color-mix(in srgb, ${accent.fill} 16%, transparent)`, '--studio-wash': accent.wash,
      '--studio-bubble': '#e4ded6', '--nav-selection': accent.fill, '--studio-selection-on': accent.selectionOn,
    })
}

export const terminalLedColors = [
  { id: 'yesil', name: 'Yeşil', color: '#46ff98' },
  { id: 'turuncu', name: 'Turuncu', color: '#ff9a3d' },
  { id: 'kirmizi', name: 'Kırmızı', color: '#ff5b6e' },
  { id: 'turkuaz', name: 'Turkuaz', color: '#31efd7' },
  { id: 'mavi', name: 'Mavi', color: '#6daeff' },
  { id: 'mor', name: 'Mor', color: '#cf8bff' },
] as const

/** Persist only the accent in the existing palette setting; reconstruct fixed,
 * readable terminal surfaces after the server normalizes saved palettes. */
export function terminalTheme(color?: string): Palette {
  const accent = terminalLedColors.find(item => item.color === color?.toLowerCase())?.color || terminalLedColors[0].color
  const mono = "'Cascadia Mono', Consolas, 'Courier New', monospace"
  return readingTheme('Terminal', 'Terminal yazısı, ince çizgiler ve seçilebilir LED renkleri.', 'dark',
    [accent, '#8dc7e8', '#303638', '#101214'],
    ['#101214', '#141719', '#101214', '#202724', '#303638', '#59665e'],
    ['#e0e5df', '#c1cbc3', '#a1ada4'], ['#141719', '#e0e5df', '#a1ada4', accent], {
      '--font-body': mono, '--font-display': mono, '--font-mono': mono,
      '--radius-card': '2px', '--radius-control': '2px', '--radius-sm': '2px', '--radius-lg': '2px',
      '--studio-canvas': '#101214', '--studio-nav': '#141719', '--studio-heading': accent,
      '--studio-heading-font': mono, '--studio-radius': '2px', '--studio-shadow': 'none',
      '--studio-bubble': '#101214', '--studio-selection-on': '#101214',
      '--terminal-led': accent, '--hall-ink': '#e0e5df', '--hall-accent': accent,
      '--hall-accent-fill': accent, '--hall-accent2': '#8dc7e8',
    })
}

export const readingThemes: Record<string, Palette> = {
  kagit: readingTheme('Kâğıt', 'Krem ve bakır · sıcak, editoryal bir görünüm.', 'light',
    ['#975139', '#21664f', '#dcd8cb', '#f5f3ec'],
    ['#f5f3ec', '#fffefa', '#edeae0', '#e7e4d9', '#d9d5c9', '#b7b2a4'],
    ['#232923', '#394238', '#4d544a'], ['#e9e6dc', '#232923', '#454d40', '#975139'], {
      '--studio-canvas': 'radial-gradient(ellipse at 90% 0%, #e8dcc9 0, transparent 55%), #f5f3ec',
      '--studio-nav': 'linear-gradient(160deg, #f3eee3, #e9e6dc 65%)',
      '--studio-heading': '#684634', '--studio-heading-font': "Georgia, 'Times New Roman', serif",
      '--studio-radius': '10px', '--studio-shadow': '0 3px 0 #e6dfd2, 0 12px 28px -22px #6b5036',
    }),
  nar: lightStudioTheme('Nar', 'Kan kırmızısı ve açık gri · açık tema.', { fill: '#b5090b', ink: '#981216', bright: '#a51518', support: '#8d2325', wash: '#eac9c9', on: '#fff4ef', selectionOn: '#fff4ef' }),
  kor: lightStudioTheme('Kor', 'Canlı turuncu ve açık gri · açık tema.', { fill: '#ff6b00', ink: '#9d3d00', bright: '#a84100', support: '#a4531c', wash: '#f0d3bd', on: '#3b2414', selectionOn: '#2c1c10' }),
  grafit: readingTheme('Grafit', 'Kömür ve ametist · keskin, modern bir görünüm.', 'dark',
    ['#c4b5fd', '#9ebff7', '#23252e', '#191b21'],
    ['#191b21', '#24272f', '#2c303a', '#353a46', '#484e5c', '#6d7587'],
    ['#f0f1f5', '#d0d3df', '#afb5c7'], ['#13151b', '#f0f1f5', '#afb5c7', '#c4b5fd'], {
      '--studio-canvas': 'radial-gradient(ellipse at 100% 0%, #34304e 0, transparent 55%), radial-gradient(ellipse at 0% 100%, #202d40 0, transparent 50%), #191b21',
      '--studio-nav': 'linear-gradient(165deg, #242335, #13151b 70%)',
      '--studio-heading': '#d7cbff', '--studio-radius': '12px',
    }),
  terminal: terminalTheme(),
}
