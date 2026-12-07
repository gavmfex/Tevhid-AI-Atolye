// One image revision inside a message: a heading line, the marked copy, the untouched source and the notes,
// with no blank line inside. The agent reads every line; the chat shows the block as one card (RevisionCard).
// The message box shows only the notes (visibleNotes); the heading and both paths join them on sending (withRevisions).

export type Revision = { name: string; marked: string; source: string; notes: string[] }
export type MessagePart = { kind: 'text'; text: string } | { kind: 'revision'; revision: Revision }

const HEAD = /^(?:Görsel revizesi|Image revision): (.+)$/
const MARKED = /^(?:İşaretli görüntü|Marked image): (.+)$/
const SOURCE = /^(?:Kaynak görsel|Source image): (.+)$/

export function revisionBlock({ name, marked, source, notes }: { name: string; marked: string; source: string; notes: string }) {
  return [
    `Görsel revizesi: ${name}`, `İşaretli görüntü: ${marked}`, `Kaynak görsel: ${source}`,
    ...notes.split('\n').map(line => line.trim()).filter(Boolean),
  ].join('\n')
}

/** The message split into plain text and revision blocks, in order; text without a block comes back whole. */
export function splitRevisions(text: string): MessagePart[] {
  const lines = text.split(/\r?\n/), parts: MessagePart[] = []
  let plain: string[] = []
  const flush = () => { const value = plain.join('\n').trim(); if (value) parts.push({ kind: 'text', text: value }); plain = [] }
  for (let index = 0; index < lines.length; index++) {
    const head = HEAD.exec(lines[index].trim()), marked = head && MARKED.exec(lines[index + 1]?.trim() || '')
    if (!head || !marked) { plain.push(lines[index]); continue }
    let next = index + 2, source = ''
    const found = SOURCE.exec(lines[next]?.trim() || '')
    if (found) { source = found[1].trim(); next++ }
    const notes: string[] = []
    while (next < lines.length && lines[next].trim() && !HEAD.test(lines[next].trim())) notes.push(lines[next++].trim())
    flush()
    parts.push({ kind: 'revision', revision: { name: head[1].trim(), marked: marked[1].trim(), source, notes } })
    index = next - 1
  }
  flush()
  return parts
}

/** What the message box shows of a revision block: only the user's notes, without the heading and the paths. */
export function visibleNotes(block: string) {
  const part = splitRevisions(block).find(item => item.kind === 'revision')
  return part?.kind === 'revision' ? part.revision.notes.join('\n') : block
}

/**
 * The text the agent receives: each revision's notes in the typed text get their heading and both paths back, in
 * place. A revision whose notes were edited or removed still goes along, as its heading and paths at the end.
 */
export function withRevisions(text: string, blocks: string[]) {
  let result = text
  const rest: string[] = []
  for (const block of blocks) {
    if (!block || result.includes(block)) continue
    const notes = visibleNotes(block), at = notes ? result.indexOf(notes) : -1
    // The heading must start its own line, or the chat would not show the block as a card.
    if (at >= 0) result = result.slice(0, at) + (at && result[at - 1] !== '\n' ? '\n' : '') + block + result.slice(at + notes.length)
    else rest.push(block.split('\n').slice(0, 3).join('\n'))
  }
  return [result, ...rest].filter(Boolean).join('\n\n')
}
