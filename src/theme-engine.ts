// Tema motoru: bir palet dört rol rengidir (Vurgu · Destek · Derinlik · Zemin), isteğe bağlı
// beşinci renk İşaret'tir. Kurgu, bu rollerin arayüze nasıl dağılacağını seçer. Burada yalnızca
// rol renkleri normalleştirilir ve <html> üzerine yazılır; arayüzün ~40 rengi
// styles/theme-engine.css içindeki formüllerle bu değişkenlerden türetilir.

import { readingThemes, retiredThemeReplacements } from './reading-themes'

export type Kurgu = 'muhur' | 'firtina' | 'safak'
export type PaletteColors = [vurgu: string, destek: string, derinlik: string, zemin: string]
/**
 * tokens: yalnızca hazır paletlerde, koyu kurgularda (Gece Mührü, Kor Fırtınası) formül yerine
 * kullanılan sabit değerler (onaylı bir maketin yüzeyleri gibi). Kullanıcının düzenlediği
 * palet bunları taşımaz; o zaman bütün renkler yine rol renklerinden türetilir.
 */
export interface Palette { name: string; colors: PaletteColors; isaret?: string | null; tokens?: Record<string, string>; reading?: { scheme: 'light' | 'dark'; note: string }; note?: string }

export const kurgular: { id: Kurgu; tag: string; name: string; note: string }[] = [
  // Adlar ve açıklamalar çeviri anahtarıdır (Türkçesi i18n/tr/settings.ts).
  { id: 'muhur', tag: 'A', name: 'Night Seal', note: 'Balanced: colour only where you act.' },
  { id: 'firtina', tag: 'C', name: 'Ember Storm', note: 'Intense: gradient buttons and glows.' },
  { id: 'safak', tag: 'D', name: 'Dawn', note: 'Light surfaces, dark sidebars.' },
]
export const isKurgu = (value: unknown): value is Kurgu => kurgular.some(item => item.id === value)

// Rol adları çeviri anahtarıdır: Vurgu · Destek · Derinlik · Zemin.
export const roleNames = ['Accent', 'Support', 'Depth', 'Ground'] as const
export const roleNotes = ['Buttons, focus, selection', 'Secondary buttons, badges', 'Sidebars, bubbles, glows', 'All surfaces']

/** Hazır paletler. Kullanıcının düzenlemesi ayarlarda aynı kimlikle saklanır ve bunun yerine geçer. */
export const builtinPalettes: Record<string, Palette> = {
  ...readingThemes,
  // Renk temaları: motorun formülleriyle çalışır, düzen (Gece Mührü · Kor Fırtınası · Şafak) seçilebilir.
  // Buz mavisi vurgu, kırmızı yalnızca ejderin gözü: başlıklar ve seçim çizgileri (İşaret).
  'buz-ejderi': { name: 'Buz Ejderi', note: 'Buz mavisi ve ejder gözü kırmızısı · koyu tema.', colors: ['#BBD5DA', '#DFF1F1', '#2B5A64', '#1A424C'], isaret: '#FF0000' },
  'demirci-ocagi': { name: 'Demirci Ocağı', note: 'Kor turuncusu ve çelik grisi · koyu tema.', colors: ['#FF9B51', '#BFC9D1', '#EAEFEF', '#25343F'] },
  'kar-kalesi': { name: 'Kar Kalesi', note: 'Kar beyazı ve kırmızı · soğuk, keskin.', colors: ['#FF0000', '#BBD5DA', '#DFF1F1', '#F5F5F5'] },
  'gunes-parsomeni': { name: 'Güneş Parşömeni', note: 'Güneş turuncusu ve krem · sıcak.', colors: ['#FA8112', '#F5E7C6', '#FAF3E1', '#222222'] },
  'murdum-sarayi': { name: 'Mürdüm Sarayı', note: 'Mürdüm ve inci beyazı · koyu tema.', colors: ['#853953', '#612D53', '#4A2040', '#2C2C2C'], isaret: '#F3F4F4' },
}

const hexPattern = /^#[0-9a-f]{6}$/i
export const isHex = (value: unknown): value is string => typeof value === 'string' && hexPattern.test(value)
export function isPalette(value: unknown): value is Palette {
  const palette = value as Palette
  return !!palette && typeof palette.name === 'string' && Array.isArray(palette.colors) && palette.colors.length === 4
    && palette.colors.every(isHex) && (palette.isaret == null || isHex(palette.isaret))
    && (palette.tokens == null || (typeof palette.tokens === 'object' && Object.entries(palette.tokens).every(([key, value]) => key.startsWith('--') && typeof value === 'string')))
    && (palette.reading == null || (['light', 'dark'].includes(palette.reading.scheme) && typeof palette.reading.note === 'string'))
}

/** Düzenleyicide kullanılan biçim: sabit değerler bırakılır, düzenlenen palet rol renklerinden türetilir. */
export const editablePalette = ({ name, colors, isaret }: Palette): Palette => ({ name, colors, isaret })

/** Hazır paletler (düzenlenmişse kullanıcının sürümü) ve kullanıcının kendi paletleri. */
export function listPalettes(custom: Record<string, Palette> | undefined) {
  const own = custom || {}
  const builtins = Object.entries(builtinPalettes).map(([id, palette]) => ({ id, palette: isPalette(own[id]) ? own[id] : palette, builtin: true, edited: isPalette(own[id]) }))
  const extras = Object.entries(own).filter(([id, palette]) => !(id in builtinPalettes) && !(id in retiredThemeReplacements) && isPalette(palette)).map(([id, palette]) => ({ id, palette, builtin: false, edited: false }))
  return [...builtins, ...extras]
}

export const paletteSwatch = (palette: Palette) => {
  const [v, d, r, z] = palette.colors
  return `linear-gradient(135deg, ${z} 0 34%, ${r} 34% 58%, ${d} 58% 78%, ${v} 78%)`
}

/* ── Renk hesapları (sRGB ⇄ OKLab/OKLCH) ── */
type Vec = [number, number, number]
const toLinear = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
const fromLinear = (c: number) => c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055
const hexToRgb = (hex: string): Vec => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as Vec
const rgbToHex = (rgb: Vec) => '#' + rgb.map(c => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('')

function rgbToOklch(rgb: Vec): Vec {
  const [r, g, b] = rgb.map(toLinear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360]
}
function oklchToLinear([L, C, H]: Vec): Vec {
  const A = C * Math.cos(H * Math.PI / 180), B = C * Math.sin(H * Math.PI / 180)
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
}
/** Renk alanı dışına taşarsa tonu koruyup doygunluğu azaltır. */
function oklchToHex([L, C, H]: Vec): string {
  const inGamut = (c: number) => oklchToLinear([L, c, H]).every(v => v >= -0.0005 && v <= 1.0005)
  let lo = 0, hi = C
  if (!inGamut(C)) { for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (inGamut(mid)) lo = mid; else hi = mid } C = lo }
  return rgbToHex(oklchToLinear([L, C, H]).map(fromLinear) as Vec)
}
const luminance = (hex: string) => { const [r, g, b] = hexToRgb(hex).map(toLinear); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
function hsl(hex: string): Vec {
  const [r, g, b] = hexToRgb(hex), max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min
  if (!d) return [0, 0, l * 100]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s * 100, l * 100]
}
const reshape = (hex: string, fn: (lch: Vec) => Vec) => oklchToHex(fn(rgbToOklch(hexToRgb(hex))))
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/**
 * Paletin rol renklerini kurguya göre normalleştirir ve <html> üzerine yazılacak değişkenleri döndürür.
 * Zemin ve Derinlik'in açıklığı sabitlenir: açık bir renk de seçilse yüzeyler okunur kalır.
 */
export function paletteVars(palette: Palette, kurgu: Kurgu): Record<string, string> {
  const light = palette.reading ? palette.reading.scheme === 'light' : kurgu === 'safak'
  const [rawV, destek, rawR, rawZ] = palette.colors
  // Vurgu koyu zeminde parlamalı, açık zeminde okunmalı.
  const vurgu = reshape(rawV, ([L, C, H]) => [light ? Math.min(L, 0.64) : Math.max(L, 0.55), C, H])
  const derinlik = reshape(rawR, ([L, C, H]) => [clamp(L, 0.22, 0.4), Math.min(C, 0.17), H])
  // Zemin'in açıklığı 0.24–0.36 aralığında kalır: koyu lacivert de, kar beyazı da okunur yüzey verir.
  const zemin = reshape(rawZ, ([L, C, H]) => [clamp(L, 0.24, 0.36), Math.min(C, 0.09), H])
  const darkInk = reshape(zemin, ([, C, H]) => [0.16, Math.min(C, 0.04), H])
  const accentOn = contrast('#ffffff', vurgu) >= 4.5 ? '#ffffff' : darkInk
  const isaret = palette.isaret && isHex(palette.isaret) ? palette.isaret : null
  const [vh, vs, vl] = hsl(vurgu), [ah, as, al] = hsl(isaret || destek), [zh, zs] = hsl(zemin)
  return {
    '--vurgu': vurgu, '--destek': destek, '--derinlik': derinlik, '--zemin': zemin,
    ...(isaret ? { '--isaret': isaret } : {}),
    '--accent-on': accentOn,
    // Sabit hsl(var(--accent-h) …) yazılmış yerler için ton parametreleri
    '--accent-h': vh.toFixed(1), '--accent-s': `${vs.toFixed(1)}%`, '--accent-l': `${(vl - 72).toFixed(1)}%`,
    '--accent2-h': ah.toFixed(1), '--accent2-s': `${as.toFixed(1)}%`, '--accent2-l': `${(al - 77).toFixed(1)}%`,
    '--neutral-h': zh.toFixed(1), '--neutral-s': `${Math.min(zs, 60).toFixed(1)}%`,
    '--soft-k': '1.4', '--accent-soft-l': '-6%',
    // Açık kurguda koyu kalan iç salonlar (Varlıklar, Motor Odası, Ödül Haritası)
    '--hall-h': zh.toFixed(1), '--hall-s': `${Math.min(zs * 0.5, 30).toFixed(1)}%`,
    '--hall-ink': reshape(zemin, ([, C, H]) => [0.94, Math.min(C, 0.02), H]),
    '--hall-accent': reshape(rawV, ([L, C, H]) => [Math.max(L, 0.7), C, H]),
    '--hall-accent-fill': reshape(rawV, ([L, C, H]) => [Math.max(L, 0.58), C, H]),
    '--hall-accent2': reshape(isaret || destek, ([L, C, H]) => [Math.max(L, 0.75), C, H]),
    // Sabit değerler yalnızca koyu kurgularda: Şafak'ın açık yüzeyleri yine formüllerden gelir.
    ...((!light || palette.reading) && palette.tokens ? palette.tokens : {}),
  }
}
