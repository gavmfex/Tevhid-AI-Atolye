// Emoji sets: agents keep writing ordinary Unicode emojis (no extra tokens, and terminals still
// show them); chat messages swap the emojis the active set has a picture for at display time.
// The sets live on disk (workspace/emoji, see its README) and are edited in the Emojiler screen.
// This module only finds emojis in text; EmojiIcon.tsx draws them from the active set.

// One emoji: a flag pair, a keycap, or a pictograph with an optional skin tone and ZWJ parts.
const EMOJI = /\p{RI}\p{RI}|[#*0-9]️?⃣|\p{Extended_Pictographic}️?\p{EMod}?(?:‍\p{Extended_Pictographic}️?\p{EMod}?)*/gu

/** The key an emoji is stored under in a set: the emoji without U+FE0F variation selectors. */
export const emojiKey = (emoji: string) => emoji.replace(/️/g, '')

/** Whether the text is exactly one emoji. */
export const isSingleEmoji = (text: string) => { const found = text.match(EMOJI); return !!found && found.length === 1 && found[0] === text }

/** Splits text into plain strings and emojis (kept exactly as written). */
export function splitEmoji(text: string): Array<string | { emoji: string }> {
  const parts: Array<string | { emoji: string }> = []
  let last = 0
  for (const match of text.matchAll(EMOJI)) {
    if (match.index > last) parts.push(text.slice(last, match.index))
    parts.push({ emoji: match[0] })
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

type MdNode = { type: string; value?: string; children?: MdNode[]; data?: Record<string, unknown> }

/** Remark plugin: every emoji in text becomes a `<span data-emoji>` node; the renderer shows the
 *  set's picture or, without one, the emoji itself. Code blocks and inline code are separate node
 *  types, so they are never touched. */
export function remarkAppEmoji() {
  const walk = (node: MdNode) => {
    if (!node.children) return
    node.children = node.children.flatMap(child => {
      if (child.type !== 'text') { walk(child); return [child] }
      const parts = splitEmoji(child.value || '')
      if (parts.length === 1 && typeof parts[0] === 'string') return [child]
      return parts.map(part => typeof part === 'string' ? { type: 'text', value: part } : { type: 'appEmoji', value: part.emoji, data: { hName: 'span', hProperties: { dataEmoji: part.emoji }, hChildren: [{ type: 'text', value: part.emoji }] } })
    })
  }
  return (tree: MdNode) => walk(tree)
}
