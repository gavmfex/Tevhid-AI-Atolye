// Hafif çeviri katmanı. Anahtar = İngilizce kaynak metin; Türkçe karşılığı
// i18n/tr/*.ts sözlüklerinde. Dil değişince pencere yeniden yüklenir (nadir olay).
import tr from './tr'

export type Lang = 'tr' | 'en'
const storageKey = 'atolye.lang'
const stored = (() => { try { return localStorage.getItem(storageKey) } catch { return null } })()
export const lang: Lang = stored === 'en' ? 'en' : 'tr'
document.documentElement.lang = lang

export function t(text: string, vars?: Record<string, string | number>): string {
  const out = lang === 'tr' ? (tr[text] ?? text) : text
  return vars ? out.replace(/\{(\w+)\}/g, (match, key: string) => key in vars ? String(vars[key]) : match) : out
}

/** Sunucudaki dil ayarı yereldekinden farklıysa kaydet ve yeniden yükle. */
export function syncLanguage(next: string | undefined) {
  if ((next !== 'tr' && next !== 'en') || next === lang) return
  try { localStorage.setItem(storageKey, next) } catch { /* yalnızca bu oturum */ }
  location.reload()
}
