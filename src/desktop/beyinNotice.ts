/** Older saved notices are recognized by their prefix when they have no `notice` mark. */
export function isNotice(message: { role: string; text?: string; notice?: boolean }) {
  if (message.role !== 'user') return false
  if (message.notice === true) return true
  const lines = (message.text || '').split('\n').map(line => line.trim()).filter(Boolean)
  return lines.length > 0 && lines.every(line => line.startsWith('[Atölye bildirimi]'))
}

/** Beyin's last words of a notice turn that start with this stay unseen (2026-12-06): nothing to tell the user. */
export const SILENT = /^\s*\[sessiz\]/i
/** The Workshop's own chat tools (desktop/service/conductor.mjs), hidden as cards in the Beyin chat. */
export const isWorkshopTool = (name?: string) => /^mcp__atolye__/.test(String(name || ''))
type ShownBlock = { type: string; text?: string; name?: string }
type Shown = { role: string; text?: string; notice?: boolean; startsTurn?: boolean; blocks?: ShownBlock[] }
const hasWords = (block?: ShownBlock) => block?.type === 'text' && !!String(block.text || '').trim()
/** A picture a block carries or names by its full path. */
const PICTURE = /(?:[A-Za-z]:[\\/]|\\\\)[^\n]*?\.(?:png|jpe?g|gif|webp|avif|bmp)\b/i
const namesPicture = (block?: ShownBlock) => block?.type === 'image' || (hasWords(block) && PICTURE.test(block?.text || ''))

/**
 * What a chat shows (2026-12-06, the user: "diğer sohbetlerden gelen mesajları ve senin onlara gönderdiklerini görmek
 * istemiyorum; arka planda olsun"), the same rule as desktop/service/beyin-notify.mjs beyinShown. A notice and the turn
 * it started are hidden: only that turn's last words show, alone (no tools, no thinking), not while it still runs, and
 * not when they start with [sessiz]. A question or approval in such a turn shows with the turn's words; errors show.
 * `tools`: the Beyin chat, whose Workshop tool cards never show. Unchanged messages keep their object.
 */
export function beyinShown<T extends Shown>(messages: T[], { working = false, tools = false }: { working?: boolean; tools?: boolean } = {}): T[] {
  const shown: T[] = []
  let start = 0
  const flush = (end: number, last: boolean) => {
    const turn = messages.slice(start, end)
    if (!turn.length) return
    if (!isNotice(turn[0])) {
      for (const message of turn) {
        if (!tools || message.role !== 'assistant' || !(message.blocks || []).some(block => block.type === 'tool' && isWorkshopTool(block.name))) { shown.push(message); continue }
        const blocks = (message.blocks || []).filter(block => !(block.type === 'tool' && isWorkshopTool(block.name)))
        if (blocks.length) shown.push({ ...message, blocks })
      }
      return
    }
    const keep = new Map<T, ShownBlock[]>()
    const add = ([message, block]: [T, ShownBlock]) => keep.set(message, [...(keep.get(message) || []), block])
    let part: [T, ShownBlock][] = []
    for (const message of turn.slice(1)) {
      if (message.role === 'assistant') {
        for (const block of message.blocks || []) if (hasWords(block) || block.type === 'image') part.push([message, block])
      } else if (message.role === 'permission') {
        // A question shows with everything Beyin wrote before it in the turn, not only its last words (2026-12-08).
        part.forEach(add)
        part = []
      }
    }
    if (!(last && working)) {
      // The turn's end: its last words, and the pictures it named earlier in the turn.
      const words = part.filter(([, block]) => hasWords(block)).pop()
      for (const item of part) if (item === words || namesPicture(item[1])) add(item)
    }
    for (const message of turn.slice(1)) {
      if (message.role === 'permission' || message.role === 'error') { shown.push(message); continue }
      const blocks = (keep.get(message) || []).filter(block => !(hasWords(block) && SILENT.test(block.text || '')))
      if (blocks.length) shown.push({ ...message, blocks })
    }
  }
  messages.forEach((message, index) => { if ((message.role === 'user' || message.startsTurn) && index > start) { flush(index, false); start = index } })
  flush(messages.length, true)
  return shown
}

/** The running turn was started by a notice: the chat works in the background (no "is working" line). */
export const noticeTurnRunning = (messages: Shown[], working: boolean) => {
  if (!working) return false
  for (let index = messages.length - 1; index >= 0; index--) if (messages[index].role === 'user' || messages[index].startsTurn) return isNotice(messages[index])
  return false
}
