// Oyun Sesleri ekranının adresi; ekranın kendisi (Sounds.tsx) tembel yüklenir.

export const SOUNDS_ID = 'oyun-sesleri'
/** #/oyun-sesleri[?kategori=<category id>] (atolye://oyun-sesleri?kategori=agiz-ve-pop) */
export const soundsHash = (category?: string) => `#/${SOUNDS_ID}${category ? `?kategori=${encodeURIComponent(category)}` : ''}`
/** null = not on the Oyun Sesleri screen; otherwise the category in the address ('' for all). */
export function soundsFromHash(): { category: string } | null {
  const match = /^#\/?oyun-sesleri\/?(?:\?(.*))?$/.exec(window.location.hash)
  if (!match) return null
  return { category: new URLSearchParams(match[1] ?? '').get('kategori') ?? '' }
}
