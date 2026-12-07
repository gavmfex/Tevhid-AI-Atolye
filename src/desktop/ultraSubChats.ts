import type { ChatSession } from './types'

// Sub-chats on Ultra Takip and in the chat list (the user, 2026-11-24: "Koordinatörler iş verebilir ama onların açtığı
// sohbetler onlara bağlı ve alt ajan olarak çalışsın; senin açtıkların sana bağlı kaldığı gibi iplerle bağlanması
// lazım."). A chat another chat opened with open_chat (openedBy, beyin: false) stands beside its opener, a line joins
// the two and it moves with it; the chain goes on down. A sub-chat whose opener is gone stands free in its project.

/** The chat that opened this one, when that is another chat (not Beyin) and it is among `ids`. */
export const openerIn = (chat: ChatSession, ids: ReadonlySet<string>) =>
  chat.openedBy?.beyin === false && chat.openedBy.id !== chat.id && ids.has(chat.openedBy.id) ? chat.openedBy.id : null

/** Sub-chats to show with the chats already shown: each one whose opener is shown, down the chain. */
export function subChatsTo(shown: ChatSession[], sessions: ChatSession[], keep: (chat: ChatSession) => boolean) {
  const ids = new Set(shown.map(chat => chat.id)), added: ChatSession[] = []
  for (let found = true; found;) {
    found = false
    for (const chat of sessions) {
      if (ids.has(chat.id) || chat.archived || !openerIn(chat, ids) || !keep(chat)) continue
      ids.add(chat.id); added.push(chat); found = true
    }
  }
  return added
}

/** How many sub-chat links lie between the chat and the first of its openers not among `ids` (0: not a sub-chat here). */
export function depthIn(chat: ChatSession, byId: ReadonlyMap<string, ChatSession>) {
  const ids = new Set(byId.keys()), seen = new Set<string>()
  let depth = 0, at: ChatSession | undefined = chat
  while (at && !seen.has(at.id)) {
    seen.add(at.id)
    const up = openerIn(at, ids)
    if (!up) break
    depth++; at = byId.get(up)
  }
  return depth
}

/** The chats below one (its sub-chats and theirs) among `chats`. */
export function subChatsBelow(id: string, chats: ChatSession[]) {
  const ids = new Set(chats.map(chat => chat.id)), out: string[] = [], seen = new Set([id])
  for (let at = 0, next = [id]; at < next.length; at++) for (const chat of chats) {
    if (seen.has(chat.id) || openerIn(chat, ids) !== next[at]) continue
    seen.add(chat.id); out.push(chat.id); next.push(chat.id)
  }
  return out
}

/** A list with each sub-chat right under its opener (when the opener is in the list), keeping the order otherwise. */
export function nestedOrder(items: ChatSession[]): { item: ChatSession; depth: number }[] {
  const ids = new Set(items.map(item => item.id)), children = new Map<string, ChatSession[]>(), roots: ChatSession[] = []
  for (const item of items) {
    const up = openerIn(item, ids)
    if (up) children.set(up, [...(children.get(up) || []), item]); else roots.push(item)
  }
  const out: { item: ChatSession; depth: number }[] = [], seen = new Set<string>()
  const walk = (item: ChatSession, depth: number) => {
    if (seen.has(item.id)) return
    seen.add(item.id); out.push({ item, depth })
    for (const child of children.get(item.id) || []) walk(child, depth + 1)
  }
  roots.forEach(item => walk(item, 0))
  // A loop of openers has no root: those keep their place, unindented.
  items.forEach(item => walk(item, 0))
  return out
}
