// Sohbetler ekranının adresi. Ekran, eski Çalışma ağının yerini aldı (2026-10-19): kartlar kalktı,
// sohbetler Atölye penceresinin tamamını kullanır. Eski adresler (#/calisma-agi…) buraya döner.

export const WORKNET_ID = 'sohbetler'
const OLD_ID = 'calisma-agi'
/** #/sohbetler[/<net id>[/<chat id>]]: the Chats screen; the ids only say which chat was opened. */
export const workNetHash = (id?: string, chat?: string) => `#/${WORKNET_ID}${id ? `/${id}${chat ? `/${chat}` : ''}` : ''}`
export const workPoolHash = (id: string) => `#/${WORKNET_ID}/havuz/${id}`
/** null = not on the Chats screen; otherwise the net ('' = none) and the picked chat. */
export function workNetFromHash(): { id: string; chat: string | null; pool: string | null } | null {
  const match = /^#\/?(?:sohbetler|calisma-agi)(?:\/havuz\/([\w-]+)|\/([\w-]+)(?:\/([\w-]+))?)?\/?(?:\?.*)?$/.exec(window.location.hash)
  return match ? { id: match[2] ?? '', chat: match[3] ?? null, pool: match[1] ?? null } : null
}
/** Rewrites an old Work net address (saved routes, links in notes) to the Chats screen. */
export function upgradeOldRoute() {
  if (window.location.hash.startsWith(`#/${OLD_ID}`)) window.location.replace(`#/${WORKNET_ID}`)
}
