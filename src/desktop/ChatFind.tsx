import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icons'
import { t } from '../i18n'

// Find in a visual chat (Ctrl+F): the matches in the shown messages light up without changing them
// (the CSS Custom Highlight API), Enter and Shift+Enter step through them, Escape closes.

type Registry = { set: (name: string, value: unknown) => void; delete: (name: string) => void }
const registry = () => (globalThis.CSS as unknown as { highlights?: Registry } | undefined)?.highlights
const Highlight = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight
const LIMIT = 500
// Buttons, times and the like are not the conversation.
const SKIP = '.agent-user-actions, .agent-copy, .agent-meta, button em'

function matchesIn(root: HTMLElement, query: string) {
  const wanted = query.toLocaleLowerCase('tr')
  const ranges: Range[] = []
  if (!wanted) return ranges
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: node => node.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT })
  for (let node = walker.nextNode(); node && ranges.length < LIMIT; node = walker.nextNode()) {
    const text = node.textContent || ''
    // Turkish lower case keeps the length (İ → i), so positions still fit the text.
    const lower = text.toLocaleLowerCase('tr')
    if (lower.length !== text.length) continue
    for (let at = lower.indexOf(wanted); at >= 0 && ranges.length < LIMIT; at = lower.indexOf(wanted, at + wanted.length)) {
      const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + wanted.length); ranges.push(range)
    }
  }
  return ranges
}

export default function ChatFind({ list, version, close, reading }: {
  list: React.RefObject<HTMLDivElement | null>
  /** Changes when the messages change, so the matches are found again. */
  version: unknown
  close: () => void
  /** The user moved to a match: the chat stops following new output. */
  reading: () => void
}) {
  const [query, setQuery] = useState('')
  const [ranges, setRanges] = useState<Range[]>([])
  const [current, setCurrent] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus(); input.current?.select() }, [])
  // Found again after the messages are drawn.
  useEffect(() => {
    let live = true
    void Promise.resolve().then(() => {
      if (!live) return
      const root = list.current
      const found = root ? matchesIn(root, query.trim()) : []
      setRanges(found); setCurrent(index => Math.min(index, Math.max(0, found.length - 1)))
    })
    return () => { live = false }
  }, [list, query, version])
  useEffect(() => {
    const highlights = registry()
    if (!highlights || !Highlight) return
    highlights.set('chat-find', new Highlight(...ranges))
    if (ranges[current]) highlights.set('chat-find-current', new Highlight(ranges[current]))
    else highlights.delete('chat-find-current')
    return () => { highlights.delete('chat-find'); highlights.delete('chat-find-current') }
  }, [ranges, current])
  const show = (index: number) => {
    const root = list.current, range = ranges[index]
    if (!root || !range) return
    setCurrent(index); reading()
    const box = range.getBoundingClientRect(), view = root.getBoundingClientRect()
    root.scrollBy({ top: box.top - view.top - view.height / 3 })
  }
  const step = (by: number) => { if (ranges.length) show((current + by + ranges.length) % ranges.length) }
  return <div className="agent-find" role="search">
    <Icon name="search" size={14} />
    <input ref={input} value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Find in this chat')} aria-label={t('Find in this chat')} spellCheck={false}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
        if (event.key === 'Enter') { event.preventDefault(); step(event.shiftKey ? -1 : 1) }
      }} />
    <span className="agent-find-count" aria-live="polite">{query.trim() ? ranges.length ? `${current + 1}/${ranges.length}${ranges.length >= LIMIT ? '+' : ''}` : t('No match') : ''}</span>
    <button className="desk-icon" onClick={() => step(-1)} disabled={!ranges.length} title={`${t('Previous')} · Shift+Enter`} aria-label={t('Previous')}><Icon name="up" size={14} /></button>
    <button className="desk-icon" onClick={() => step(1)} disabled={!ranges.length} title={`${t('Next')} · Enter`} aria-label={t('Next')}><Icon name="down" size={14} /></button>
    <button className="desk-icon" onClick={close} title={`${t('Close')} · Esc`} aria-label={t('Close')}><Icon name="close" size={13} /></button>
  </div>
}
