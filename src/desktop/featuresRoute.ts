// Özellikler ekranının adresi; ekranın kendisi (Features.tsx) tembel yüklenir.

export const FEATURES_ID = 'ozellikler'
/** #/ozellikler[/<group>[/<item>]] */
export const featuresHash = (group?: string, item?: string) => `#/${FEATURES_ID}${group ? `/${group}${item ? `/${item}` : ''}` : ''}`
/** null = not on the Features screen; otherwise the open group and item ('' for none). */
export function featuresFromHash(): { group: string; item: string } | null {
  const match = /^#\/?ozellikler(?:\/([a-z0-9][a-z0-9-]*)(?:\/([a-z0-9][a-z0-9-]*))?)?\/?(?:\?.*)?$/.exec(window.location.hash)
  return match ? { group: match[1] ?? '', item: match[2] ?? '' } : null
}
