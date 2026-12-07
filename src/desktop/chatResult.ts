import type { Element, ElementContent, Root, RootContent } from 'hast'

export type ChatResultTheme = 'liste' | 'kartlar' | 'oncelik' | 'cizgi' | 'sade'
export type ChatResultDensity = 'comfortable' | 'compact'
export const chatResultThemes: { id: ChatResultTheme; label: string; detail: string }[] = [
  { id: 'liste', label: 'List', detail: 'Headings and short items' },
  { id: 'kartlar', label: 'Cards', detail: 'Each topic in its own area' },
  { id: 'oncelik', label: 'Priority', detail: 'What you need to do comes first' },
  { id: 'cizgi', label: 'Line', detail: 'Follow the sections along a line' },
  { id: 'sade', label: 'Plain', detail: 'Less decoration, direct text' },
]
export const resultTheme = (value: unknown): ChatResultTheme => chatResultThemes.find(item => item.id === value)?.id || 'liste'
export const resultDensity = (value: unknown): ChatResultDensity => value === 'compact' ? 'compact' : 'comfortable'

type Kind = 'done' | 'warning' | 'next' | 'blocked' | 'question' | 'idea' | 'neutral'
const kinds: Record<string, Kind> = {
  yapılanlar: 'done', tamamlandı: 'done', dikkat: 'warning', kalanlar: 'blocked',
  'senden beklenen': 'next', soru: 'question', olmadı: 'warning', fikir: 'idea', inceleme: 'neutral',
  done: 'done', completed: 'done', attention: 'warning', warning: 'warning', remaining: 'blocked',
  'what you need to do': 'next', 'your next step': 'next', question: 'question', failed: 'warning', idea: 'idea', review: 'neutral',
}
const nodeText = (node: RootContent): string => node.type === 'text' ? node.value : 'children' in node ? node.children.map(child => nodeText(child as RootContent)).join('') : ''
const headingKind = (node: RootContent): Kind | undefined => {
  if (node.type !== 'element' || !/^(?:h[1-6]|p)$/.test(node.tagName)) return
  const label = nodeText(node).trim().replace(/^[^\p{L}\p{N}]+/u, '').replace(/[:：]\s*$/, '').toLocaleLowerCase('tr')
  return kinds[label]
}

const LABEL_LINE = /^([^\p{L}\p{N}]*)([\p{L} ]+?)\s*(?:[:：]\s*|\s[—–]\s*|$)/u
const isBreak = (node?: ElementContent) => node?.type === 'element' && node.tagName === 'br'
const isSpace = (node?: ElementContent) => node?.type === 'text' && !node.value.trim()
/** Drops what a line leaves at its end once it stands alone: breaks, spaces and, for a label, the separator. */
function trimEnd(nodes: ElementContent[], separator = false) {
  while (isBreak(nodes[nodes.length - 1]) || isSpace(nodes[nodes.length - 1])) nodes.pop()
  const last = nodes[nodes.length - 1]
  if (!separator || !last) return nodes
  if (last.type === 'element') trimEnd(last.children, true)
  else if (last.type === 'text') { last.value = last.value.replace(/\s*[:：—–]?\s*$/, ''); if (!last.value) nodes.pop() }
  return nodes
}
/** One line as its label and the rest. A sentence after a label needs an emoji or bold in front of the label,
 * so prose such as "Soru: neden?" stays as written; a label that shares its bold with the sentence stays too. */
function labelOf(line: ElementContent[]): [ElementContent[], ElementContent[]] | undefined {
  const text = line.map(node => nodeText(node as RootContent)).join('')
  const found = text.toLocaleLowerCase('tr').match(LABEL_LINE)
  if (!found || !kinds[found[2]]) return
  const first = line[0]
  if (found[0].length < text.length && !found[1] && !(first.type === 'element' && first.tagName === 'strong')) return
  const label: ElementContent[] = [], rest: ElementContent[] = []
  let left = found[0].length
  for (const node of line) {
    const size = nodeText(node as RootContent).length
    if (left <= 0) rest.push(node)
    else if (size <= left) { label.push(node); left -= size }
    else if (node.type === 'text') { label.push({ type: 'text', value: node.value.slice(0, left) }); rest.push({ type: 'text', value: node.value.slice(left) }); left = 0 }
    else return
  }
  return [trimEnd(label, true), trimEnd(rest)]
}
/** Replies usually keep a label and its sentence on one line, the next label on the next line of the same
 * paragraph ("✅ Yapılanlar: …\n👉 **Senden beklenen:** …"). Each label becomes its own heading paragraph. */
function splitLabelledParagraph(node: RootContent): RootContent[] {
  if (node.type !== 'element' || node.tagName !== 'p') return [node]
  const lines: ElementContent[][] = [[]]
  for (const child of node.children) {
    if (child.type === 'text') child.value.split('\n').forEach((part, index) => { if (index) lines.push([]); if (part) lines[lines.length - 1].push({ type: 'text', value: part }) })
    else { lines[lines.length - 1].push(child); if (isBreak(child)) lines.push([]) }
  }
  const labelled = lines.map(line => line.length ? labelOf(line) : undefined)
  if (!labelled.some(Boolean)) return [node]
  const blocks: Element[] = []
  let open: Element | undefined
  const paragraph = (children: ElementContent[]) => { const block: Element = { type: 'element', tagName: 'p', properties: {}, children }; blocks.push(block); return block }
  lines.forEach((line, index) => {
    if (!line.length) return
    const label = labelled[index]
    if (label) { paragraph(label[0]); open = label[1].length ? paragraph(label[1]) : undefined; return }
    if (open) open.children.push({ type: 'text', value: '\n' }, ...line)
    else open = paragraph([...line])
  })
  blocks.forEach(block => trimEnd(block.children))
  return blocks
}

/** Work on the rendered Markdown tree: fences, tables, links, image nodes and anchors stay intact.
 * Only familiar result headings start themed sections; unrecognised text is always kept.
 * No text is generated, summarised or sent to an agent. */
export function rehypeResultSections({ theme }: { theme: ChatResultTheme }) {
  return (tree: Root) => {
    tree.children = tree.children.flatMap(splitLabelledParagraph)
    if (!tree.children.some(node => headingKind(node) !== undefined)) return
    const prefix: RootContent[] = [], sections: Element[] = []
    let section: Element | undefined
    for (const node of tree.children) {
      const kind = headingKind(node)
      if (kind !== undefined || (section && node.type === 'element' && /^h[1-6]$/.test(node.tagName))) {
        section = { type: 'element', tagName: 'section', properties: { className: ['cr-section'], dataResultKind: kind || 'neutral' }, children: [] }
        sections.push(section)
        if (node.type === 'element') node.properties.className = [...(Array.isArray(node.properties.className) ? node.properties.className : []), 'cr-heading']
      }
      if (section) section.children.push(node as Element['children'][number])
      else prefix.push(node)
    }
    if (theme === 'oncelik') {
      const rank = (node: Element) => ['next', 'question'].includes(String(node.properties.dataResultKind)) ? 0 : ['warning', 'blocked'].includes(String(node.properties.dataResultKind)) ? 1 : 2
      // Change both visual and screen reader order; keep the original order within each priority.
      sections.sort((a, b) => rank(a) - rank(b))
    }
    tree.children = [...prefix, ...sections]
  }
}

/** The final text after the last tool belongs to the result. Earlier narration remains ordinary. */
export function finalResultIndex(blocks: { type: string; text?: string }[], completed: boolean): number {
  if (!completed) return -1
  let lastTool = -1, lastText = -1
  blocks.forEach((block, index) => { if (block.type === 'tool') lastTool = index; if (block.type === 'text' && block.text?.trim()) lastText = index })
  return lastText > lastTool ? lastText : -1
}

/** When a finished turn's final text becomes a result card; otherwise it stays an ordinary message, so a short
 * "tamam" is never a card. The thresholds live here and nowhere else. */
export const RESULT_CARD = {
  /** (a) A section that asks something of the user: 👉 Senden beklenen, ❓ Soru, ⚠️ Dikkat. */
  askLabels: ['senden beklenen', 'soru', 'dikkat', 'what you need to do', 'your next step', 'question', 'attention'],
  /** (b) At least this many familiar headings. */
  minHeadings: 2,
  /** (c) A real result: a 🏁 Bitti line, a picture in the turn, or files the turn changed. */
  finishedLine: /^[ \t]*(?:[-*+][ \t]+)?(?:\*\*|__)?🏁/mu,
  imageText: /!\[[^\]\n]*\]\([^)\n]+\)|^[ \t]*["']?(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/)[^\n]*\.(?:png|jpe?g|gif|webp|bmp)["']?[ \t]*$/imu,
}

/** The familiar headings a reply's text starts lines with, as rehypeResultSections reads them: outside fences
 * and lists; a sentence after the label needs a heading mark, an emoji or bold in front of it. */
export function resultHeadings(text: string): string[] {
  const found: string[] = []
  let fence = false
  for (const raw of text.split(/\r?\n/)) {
    if (/^[ \t]*(?:```|~~~)/.test(raw)) { fence = !fence; continue }
    if (fence || /^[ \t]*(?:[-*+]|\d+[.)])[ \t]/.test(raw)) continue
    const heading = /^[ \t]*#{1,6}[ \t]+/.test(raw), line = raw.replace(/^[ \t]*#{1,6}[ \t]+/, '').trim()
    const plain = line.replace(/[*_]/g, ''), match = plain.toLocaleLowerCase('tr').match(LABEL_LINE)
    if (!match || !kinds[match[2]]) continue
    if (match[0].length < plain.length && !heading && !match[1] && !/^(?:\*\*|__)/.test(line)) continue
    found.push(match[2])
  }
  return found
}

/** Whether a finished turn's final text is shown as a result card. `image` and `changes` describe the whole turn. */
export function wantsResultCard(text: string, turn: { image?: boolean; changes?: boolean } = {}): boolean {
  const headings = resultHeadings(text)
  if (headings.some(label => RESULT_CARD.askLabels.includes(label))) return true
  if (headings.length >= RESULT_CARD.minHeadings) return true
  return !!turn.image || !!turn.changes || RESULT_CARD.finishedLine.test(text) || RESULT_CARD.imageText.test(text)
}

type ResultMessage = { id: string; role: string; seconds?: number | null; blocks?: { type: string; text?: string }[]; permission?: { status: string } }
/** Imported histories may lack durations. A later user message also proves that turn finished.
 * The current turn is eligible only when idle and not waiting on a permission or question.
 * Only a final text that wantsResultCard becomes a card; `changed` holds the last answer of each turn that changed files. */
export function completedResultIds(messages: ResultMessage[], working: boolean, changed: ReadonlySet<string> = new Set()): Set<string> {
  const result = new Set<string>()
  let candidate: string | undefined, text = '', image = false, pending = false
  const add = () => { if (candidate && wantsResultCard(text, { image, changes: changed.has(candidate) })) result.add(candidate) }
  for (const message of messages) {
    if (message.role === 'user') { if (!pending) add(); candidate = undefined; image = false; pending = false }
    else if (message.role === 'permission' && message.permission?.status === 'pending') pending = true
    else if (message.role === 'assistant') {
      const blocks = message.blocks || [], index = finalResultIndex(blocks, true)
      if (blocks.some(block => block.type === 'image')) image = true
      candidate = index >= 0 ? message.id : undefined
      text = index >= 0 ? blocks[index].text || '' : ''
      if (message.seconds != null) add()
    }
  }
  if (!working && !pending) add()
  return result
}
