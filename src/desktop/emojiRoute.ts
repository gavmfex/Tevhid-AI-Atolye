// Emojiler ekranının adresi; ekranın kendisi (Emojis.tsx) tembel yüklenir.

export const EMOJIS_ID = 'emojiler'
/** #/emojiler[/<set id>] */
export const emojiHash = (set?: string) => `#/${EMOJIS_ID}${set ? `/${set}` : ''}`
/** null = not on the Emojiler screen; otherwise the open set ('' for the set list). */
export function emojiFromHash(): { set: string } | null {
  const match = /^#\/?emojiler(?:\/([a-z0-9][a-z0-9-]*))?\/?(?:\?.*)?$/.exec(window.location.hash)
  return match ? { set: match[1] ?? '' } : null
}
