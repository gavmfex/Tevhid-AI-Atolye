type Node = { type: string; value?: string; url?: string; alt?: string; children?: Node[] }

import { workshopRoute } from './workshopLinks.ts'

// Only prose is scanned: links, inline code, fenced code and image destinations stay intact.
// Paths with spaces should be quoted or written as Markdown links to avoid guessing their end.
const IMAGE = /\.(png|jpe?g|gif|webp|bmp)$/i
const PATH = /(?:atolye:\/\/[^\s<>"'`]+|file:\/\/\/[^\s<>"'`]+|#\/[^\s<>"'`]+|(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}(?:\/[^\s<>"'`]+)?|(?<=^|\n)(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/)[^<>"'`|?*\r\n]+|"(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/)[^"\r\n]+"|'(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/)[^'\r\n]+'|(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/)[^\s<>"'`|?*]+|(?:[\p{L}\p{N}_@.-]+[\\/])+[\p{L}\p{N}_@.:-]+(?:#L\d+)?)/gu

/**
 * Markdown reads a backslash before punctuation as an escape, so `C:\Example\a.png` would lose one and point
 * nowhere. In a Windows path outside code it is doubled, which Markdown reads back as the one that was written.
 */
export function keepPathSlashes(text: string) {
  return text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/).map((part, index) => index % 2 ? part
    : part.replace(/(?<![\p{L}\p{N}])[A-Za-z]:\\[^\n<>"'`|?*]*/gu, path => path.replace(/(?<!\\)\\(?=[!-/:-@[\]-`{-~])/g, '\\\\'))).join('')
}

export function remarkChatPaths() {
  const walk = (node: Node) => {
    if (!node.children || ['link', 'linkReference', 'code', 'inlineCode', 'image', 'imageReference'].includes(node.type)) return
    node.children = node.children.flatMap(child => {
      if (child.type !== 'text') { walk(child); return [child] }
      return linkPathText(child.value || '')
    })
  }
  return (tree: Node) => walk(tree)
}

export function linkPathText(value: string): Node[] {
  const result: Node[] = []
  let last = 0
  for (const match of value.matchAll(PATH)) {
    // Avoid matching the tail of a URL or an ordinary word.
    if (match.index && !/[\s([{：:]/u.test(value[match.index - 1])) continue
    let label = match[0].replace(/[.,;!?]+$/, '')
    while (label.endsWith(')') && (label.match(/\)/g)?.length || 0) > (label.match(/\(/g)?.length || 0)) label = label.slice(0, -1)
    const raw = label.replace(/^["']|["']$/g, '')
    const localPage = /^(?:localhost|127\.0\.0\.1|\[::1\]):\d/.test(raw)
    if (!workshopRoute(raw) && !localPage && !/^(?:file:|[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/)/.test(raw) && !/\.[A-Za-z\d]{1,10}(?:[:#].*)?$/.test(raw)) continue
    const destination = localPage ? `http://${raw}` : raw
    if (match.index > last) result.push({ type: 'text', value: value.slice(last, match.index) })
    // An image path on a line of its own (an attached screenshot, a capture the agent made) shows as the picture.
    const alone = (match.index === 0 || value[match.index - 1] === '\n') && /^[ \t]*(?:\n|$)/.test(value.slice(match.index + label.length))
    result.push(alone && !localPage && !workshopRoute(raw) && IMAGE.test(raw)
      ? { type: 'image', url: destination, alt: raw.split(/[\\/]/).pop() }
      : { type: 'link', url: destination, children: [{ type: 'text', value: label }] })
    last = match.index + label.length
  }
  if (last < value.length) result.push({ type: 'text', value: value.slice(last) })
  return result
}
