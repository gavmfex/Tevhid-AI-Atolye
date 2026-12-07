// Bütün görünümler aynı renk rollerini kullanır; eski ayarlar appearance.ts içinde çözülür.
import { useSyncExternalStore } from 'react'
import { paletteVars } from './theme-engine'
import { appearancePalette, resolveAppearance, type ThemeConfig } from './appearance'
export type { ChatStyle, ThemeConfig } from './appearance'

const storageKey = 'atolye.theme'
let applied = ''
let inlineKeys: string[] = []

export function applyTheme(next: ThemeConfig | string | null | undefined) {
  const supplied: ThemeConfig = typeof next === 'string' ? { theme: next } : next || {}
  const config = { ...supplied, ...resolveAppearance(supplied) }
  const palette = appearancePalette(config)
  const id = config.appearance
  const kurgu = config.colorScheme === 'light' ? 'safak' : id === 'gamer' ? 'firtina' : 'muhur'
  const chatStyle = config.chatStyle
  const signature = JSON.stringify([config.appearance, config.colorScheme, config.accentColor, chatStyle])
  if (signature === applied) return
  applied = signature
  const root = document.documentElement
  for (const key of inlineKeys) root.style.removeProperty(key)
  inlineKeys = []
  const vars = paletteVars(palette, kurgu)
  for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value)
  inlineKeys = Object.keys(vars)
  root.dataset.theme = 'motor'
  root.dataset.palette = id
  root.dataset.engine = ''
  root.dataset.kurgu = kurgu
  if (id !== 'gamer') { root.dataset.reading = ''; delete root.dataset.vivid }
  else { root.dataset.vivid = '1'; delete root.dataset.reading }
  root.dataset.scheme = config.colorScheme
  root.dataset.appearance = config.appearance
  root.dataset.accentColor = config.accentColor
  delete root.dataset.isaret
  if (chatStyle === 'kart') root.dataset.chatCard = ''
  else delete root.dataset.chatCard
  // Açılışta renk sıçramasın diye etkin palet yerelde de tutulur.
  try { localStorage.setItem(storageKey, JSON.stringify(resolveAppearance(config))) } catch { /* yalnızca bu oturum */ }
  window.dispatchEvent(new Event('atolye-theme'))
}

/** CSS değişkenini (ör. --accent) xterm gibi gerçek renk isteyen yerler için rgb() değerine çevirir. */
export function resolveColor(cssValue: string): string {
  const probe = document.createElement('span')
  probe.style.color = cssValue
  probe.style.display = 'none'
  document.body.appendChild(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  const [r, g, b, a] = (color.match(/[\d.]+/g) || ['0', '0', '0']).map(Number)
  const hex = (value: number) => Math.round(value).toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}${a === undefined || a >= 1 ? '' : hex(a * 255)}`
}

applyTheme((() => {
  try {
    const stored = localStorage.getItem(storageKey)
    return stored?.startsWith('{') ? JSON.parse(stored) as ThemeConfig : stored
  } catch { return null }
})())

// Hafif mod: <html data-light="1">. Bulanıklık, sürekli parıltılar ve kenar çubuğu
// parçacıkları kapanır; 3B görüntüleyici ve canlı ekranlar zayıf ekran kartını daha az yorar.
const lightKey = 'atolye.light'
export const isLightMode = () => document.documentElement.dataset.light === '1'
export function applyLightMode(on: unknown) {
  if (typeof on !== 'boolean' || on === isLightMode()) return
  if (on) document.documentElement.dataset.light = '1'
  else delete document.documentElement.dataset.light
  try { localStorage.setItem(lightKey, on ? '1' : '0') } catch { /* yalnızca bu oturum */ }
  window.dispatchEvent(new Event('atolye-light'))
}
const subscribeLight = (listener: () => void) => { window.addEventListener('atolye-light', listener); return () => window.removeEventListener('atolye-light', listener) }
export const useLightMode = () => useSyncExternalStore(subscribeLight, isLightMode)

applyLightMode((() => { try { return localStorage.getItem(lightKey) === '1' } catch { return false } })())
