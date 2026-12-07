import type { Terminal, ILink } from '@xterm/xterm'
import { terminalFileRegex } from './linkTargets.ts'

/** Unlike WebLinksAddon, file paths need no URL scheme. Cell mapping preserves wrapped Unicode paths. */
export function registerFileLinks(terminal: Terminal, activate: (event: MouseEvent, text: string) => void) {
  // Xterm 6 retains an empty line's link cache when an agent rewrites that same line.
  // No public invalidation API exists. Guard this compatibility workaround so later versions can omit it.
  const parsed = terminal.onWriteParsed(() => {
    const core = (terminal as unknown as { _core?: { linkifier?: { _activeLine: number; _lastBufferCell?: unknown } } })._core
    const cache = core?.linkifier
    if (cache && '_activeLine' in cache && '_lastBufferCell' in cache) { cache._activeLine = -1; cache._lastBufferCell = undefined }
  })
  const provider = terminal.registerLinkProvider({
    provideLinks(y, callback) {
      const buffer = terminal.buffer.active
      let start = y - 1
      while (start > 0 && y - start < 40 && buffer.getLine(start)?.isWrapped) start--
      let text = ''
      const positions: { start: { x: number; y: number }; end: { x: number; y: number } }[] = []
      for (let row = start; row < start + 40 && text.length < 4096; row++) {
        const line = buffer.getLine(row)
        if (!line || (row > start && !line.isWrapped)) break
        const rowText = line.translateToString(!buffer.getLine(row + 1)?.isWrapped)
        let length = 0
        for (let x = 0; x < terminal.cols && length < rowText.length; x++) {
          const cell = line.getCell(x)
          if (!cell || !cell.getWidth()) continue
          const chars = cell.getChars() || ' '
          for (let i = 0; i < chars.length; i++) positions.push({ start: { x: x + 1, y: row + 1 }, end: { x: Math.min(terminal.cols, x + cell.getWidth()), y: row + 1 } })
          text += chars; length += chars.length
        }
      }
      const links: ILink[] = []
      for (const regex of [terminalFileRegex, /(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}(?:\/[^\s<>"'`]+)?/i]) {
        for (const match of text.matchAll(new RegExp(regex.source, `${regex.flags}g`))) {
          if (match.index && !/[\s([{]/.test(text[match.index - 1])) continue
          const label = match[0].replace(/[.,;!?]+$/, '')
          const from = positions[match.index], to = positions[match.index + label.length - 1]
          if (from && to) links.push({ text: label, range: { start: from.start, end: to.end }, activate })
        }
      }
      callback(links)
    },
  })
  return { dispose() { parsed.dispose(); provider.dispose() } }
}
