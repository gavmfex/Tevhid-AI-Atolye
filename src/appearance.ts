import { readingThemes, resolvePresetTheme } from './reading-themes'
import { builtinPalettes, isHex, isPalette, type Kurgu, type Palette } from './theme-engine'
import { mercanTokens } from './mercan-theme'

export type Appearance = 'terminal' | 'gamer' | 'mercan'
export type ColorScheme = 'dark' | 'light'
export type ChatStyle = 'kart' | 'akis'
export interface ThemeConfig {
  appearance?: Appearance; colorScheme?: ColorScheme; accentColor?: string; chatStyle?: ChatStyle
  // Read old preferences without discarding the user's saved palettes.
  theme?: string; kurgu?: Kurgu; palettes?: Record<string, Palette>
}
export const appearances: { id: Appearance; name: string; note: string }[] = [
  { id: 'terminal', name: 'Terminal', note: 'Düz yazı, ince çizgiler.' },
  { id: 'gamer', name: 'Oyuncu', note: 'Parıltılar, belirgin vurgular.' },
  { id: 'mercan', name: 'Mercan', note: 'Lacivert menü; mercan, sarı ve turkuaz ayrıntılar.' },
]
export const accentColors = [
  { name: 'Yeşil', color: '#46ff98' }, { name: 'Turuncu', color: '#ff9a3d' },
  { name: 'Kırmızı', color: '#ff5b6e' }, { name: 'Turkuaz', color: '#31efd7' },
  { name: 'Mavi', color: '#6daeff' }, { name: 'Mor', color: '#cf8bff' },
  { name: 'Bakır', color: '#975139' }, { name: 'Buz', color: '#bbd5da' },
  { name: 'Mercan', color: '#ff6748' },
]

/** Resolve each axis once. Changing another axis must never change this result. */
export function resolveAppearance(config: ThemeConfig = {}) {
  const candidate = resolvePresetTheme(config.theme) || 'grafit'
  const id = builtinPalettes[candidate] || isPalette(config.palettes?.[candidate]) ? candidate : 'grafit'
  const own = config.palettes?.[id]
  const legacy = isPalette(own) ? own : builtinPalettes[id] || builtinPalettes.grafit
  const preset = builtinPalettes[id]
  // Ofis was removed (2026-11-21); a saved 'office' falls through to the default below.
  const appearance = appearances.some(item => item.id === config.appearance) ? config.appearance!
    : id === 'terminal' ? 'terminal' : 'gamer'
  const colorScheme: ColorScheme = config.colorScheme === 'light' || config.colorScheme === 'dark' ? config.colorScheme
    : appearance === 'mercan' ? 'dark' : preset?.reading?.scheme || (config.kurgu === 'safak' ? 'light' : 'dark')
  const accentColor = (isHex(config.accentColor) ? config.accentColor : appearance === 'mercan' ? '#ff6748' : legacy.colors[0]).toLowerCase()
  const chatStyle: ChatStyle = config.chatStyle === 'kart' || config.chatStyle === 'akis' ? config.chatStyle
    : appearance === 'mercan' || (id !== 'terminal' && preset?.reading) ? 'kart' : 'akis'
  return { appearance, colorScheme, accentColor, chatStyle }
}

const mix = (hex: string, target: number, amount: number) => '#' + [1, 3, 5].map(at =>
  Math.round(parseInt(hex.slice(at, at + 2), 16) * (1 - amount) + target * amount).toString(16).padStart(2, '0')).join('')
const luminance = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
  .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0)
const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05)
function readable(color: string, background: string, light: boolean) {
  for (let step = 0; step <= 20; step++) {
    const next = mix(color, light ? 0 : 255, step / 20)
    if (contrast(next, background) >= 4.8) return next
  }
  return light ? '#000000' : '#ffffff'
}

/** All appearances share colour roles; only typography, geometry and decoration differ. */
export function appearancePalette(config: ThemeConfig): Palette {
  const { appearance, colorScheme, accentColor } = resolveAppearance(config)
  const light = colorScheme === 'light', terminal = appearance === 'terminal', gamer = appearance === 'gamer'
  const page = light ? '#f4f5f7' : '#101214', card = light ? '#ffffff' : '#1d2026'
  const rail = light ? '#e9ebef' : '#15181d', ink = light ? '#25282d' : '#f0f1f5'
  const muted = light ? '#535b68' : '#b2bac8', line = light ? '#d0d5dc' : '#373e49'
  const accent = readable(accentColor, light ? page : '#343b46', light)
  const on = contrast('#ffffff', accentColor) >= 4.5 ? '#ffffff' : '#000000'
  const mono = "'Cascadia Mono', Consolas, 'Courier New', monospace"
  const sans = "'Geist', 'Segoe UI', system-ui, sans-serif"
  const radius = terminal ? '2px' : gamer ? '14px' : '12px'
  const wash = `color-mix(in srgb, ${accent} 10%, transparent)`
  return {
    name: appearances.find(item => item.id === appearance)!.name,
    colors: [accentColor, accentColor, rail, page], reading: { scheme: colorScheme, note: '' },
    tokens: {
      ...readingThemes[light ? 'kor' : 'grafit'].tokens,
      '--page': page, '--bg-deep': page, '--rail': rail, '--card': card, '--popover': card,
      '--nl0': light ? '100%' : '0%', '--nlk': light ? '-1' : '1',
      '--as-surface': card, '--pt-surface': card,
      '--shadow-raised': light ? `0 0 0 1px ${line}, 0 8px 24px rgb(0 0 0 / .07)` : `0 0 0 1px ${line}, 0 8px 24px rgb(0 0 0 / .18)`,
      '--shadow-overlay': light ? `0 0 0 1px ${line}, 0 16px 48px rgb(0 0 0 / .14)` : `0 0 0 1px ${line}, 0 16px 48px rgb(0 0 0 / .45)`,
      '--inset': rail, '--hover': light ? '#e3e6ec' : '#2b3039', '--hover-2': light ? '#dce0e7' : '#343b46',
      '--line': line, '--line-strong': light ? '#aab2bf' : '#596474',
      '--ink': ink, '--ink-2': light ? '#3b424e' : '#d0d5df', '--ink-3': muted, '--ink-4': muted, '--text-bright': ink,
      '--accent': accent, '--accent-bright': accent, '--accent-fill': accentColor, '--accent-on': on,
      '--accent-fill-hover': `color-mix(in srgb, ${accentColor} 88%, ${ink})`, '--accent-press': accent,
      '--accent2': accent, '--accent-tint': wash, '--accent-dim': wash, '--accent2-dim': wash, '--focus-edge': accent,
      '--nav-ink': ink, '--nav-muted': muted, '--nav-accent': accent, '--nav-hover': light ? '#dce0e7' : '#2b3039',
      '--nav-line': line, '--nav-selection': wash,
      '--font-body': terminal ? mono : sans, '--font-display': terminal ? mono : sans, '--font-mono': mono,
      '--radius-card': radius, '--radius-control': terminal ? '2px' : '9px', '--radius-sm': terminal ? '2px' : '6px', '--radius-lg': radius,
      '--studio-canvas': page, '--studio-nav': rail, '--studio-heading': accent, '--studio-heading-font': terminal ? mono : sans,
      '--studio-radius': radius, '--studio-shadow': terminal ? 'none' : light ? '0 8px 24px -18px rgb(36 40 60 / .24)' : '0 12px 32px -20px rgb(0 0 0 / .65)',
      '--studio-wash': wash, '--studio-bubble': `color-mix(in srgb, ${accent} 6%, ${card})`, '--studio-selection-on': on,
      '--terminal-led': accent, '--pal-heading': accent, '--pal-mark': accent,
      '--pal-bubble': `color-mix(in srgb, ${accent} 8%, ${card})`, '--pal-bubble-edge': line,
      '--pal-glow-1': `color-mix(in srgb, ${accent} ${gamer ? 18 : 0}%, transparent)`,
      '--pal-glow-2': `color-mix(in srgb, ${accent} ${gamer ? 10 : 0}%, transparent)`,
      '--pal-edge': `color-mix(in srgb, ${accent} 30%, ${line})`,
      '--pal-title': `linear-gradient(100deg, ${ink}, ${accent})`,
      '--btn-grad': `linear-gradient(135deg, ${accentColor}, color-mix(in srgb, ${accentColor} 75%, ${on}))`,
      ...(appearance === 'mercan' ? mercanTokens(colorScheme, accentColor) : {}),
    },
  }
}
