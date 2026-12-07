type Node = { type: string; value?: string; alt?: string; children?: Node[]; data?: { hProperties?: Record<string, unknown> } }
const textOf = (node: Node): string => node.value || node.alt || node.children?.map(textOf).join('') || ''

/** Stable heading anchors, including Turkish text and repeated headings. */
export function remarkLinkAnchors() {
  return (tree: Node) => {
    const used = new Set<string>()
    const walk = (node: Node) => {
      if (node.type === 'heading') {
        const base = textOf(node).toLowerCase().replace(/[^\p{L}\p{N}_\s-]/gu, '').replace(/\s/g, '-')
        let id = base, next = 0
        while (used.has(id)) id = `${base}-${++next}`
        used.add(id)
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, id } }
      }
      node.children?.forEach(walk)
    }
    walk(tree)
  }
}

/** In-document anchors scroll the document; they never replace the Workshop's hash route. */
export function scrollLinkAnchor(link: HTMLElement, hash: string) {
  let id: string
  try { id = decodeURIComponent(hash.slice(1)) } catch { return }
  const article = link.closest('.mak-markdown, .agent-markdown, .agent-user-markdown')
  const target = [...(article?.querySelectorAll<HTMLElement>('[id]') || [])].find(node => node.id === id)
  target?.scrollIntoView({ block: 'start' })
}
