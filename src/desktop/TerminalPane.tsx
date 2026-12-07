import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { SearchAddon } from '@xterm/addon-search'
import '@xterm/xterm/css/xterm.css'
import { api, captureRegion, onServiceEvent, pickFiles, reportError, sendEvent, uploadImage } from './client'
import { rememberChat } from './snapTarget'
import { Icon } from './Icons'
import type { AgentId } from './types'
import { t } from '../i18n'
import { decorateTerminal, focusTheme, originalTheme, type TerminalAppearance } from './terminalAppearance'
import type { ITheme } from '@xterm/xterm'
import { resolveColor } from '../theme'
import { openRoute } from './routes'
import { workshopRoute, workshopUrlRegex } from './workshopLinks'
import { localFilePath, openInEditor, type Resolved } from './chatPaths'
import { webHref } from './linkTargets'
import { registerFileLinks } from './terminalFileLinks'
import { draggedPaths, draggingOwn, takeDragged } from './sendToChat'


/** Seçili temanın zemin ve vurgu renklerini terminal temasına uygular. */
export function terminalTheme(appearance: TerminalAppearance): ITheme {
  const background = resolveColor('var(--page)')
  const accent = resolveColor('var(--accent)')
  const base = appearance === 'focus' ? focusTheme : originalTheme
  const day = document.documentElement.dataset.scheme === 'light'
  const daytime: ITheme = day ? {
    black: '#25282d', brightBlack: '#535b68', white: '#3b424e', brightWhite: '#25282d',
    red: '#a42638', brightRed: '#a42638', green: '#17613a', brightGreen: '#17613a',
    yellow: '#78500b', brightYellow: '#78500b', blue: '#2355a2', brightBlue: '#2355a2',
    magenta: '#74418d', brightMagenta: '#74418d', cyan: '#13646d', brightCyan: '#13646d',
    extendedAnsi: appearance === 'focus' ? Array.from({ length: 240 }, () => '#3b424e') : undefined,
  } : {}
  return { ...base, ...daytime, background, foreground: resolveColor('var(--ink)'), cursor: accent, cursorAccent: background, selectionBackground: `${accent}40` }
}

export default function TerminalPane({ id, agent, fontSize, appearance, onAttachmentStatus }: { id: string; agent: AgentId; fontSize: number; appearance: TerminalAppearance; onAttachmentStatus: (id: string, text: string) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const searchRef = useRef<SearchAddon | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const [search, setSearch] = useState<{ open: boolean; query: string; index: number; count: number }>({ open: false, query: '', index: -1, count: 0 })
  const [dragging, setDragging] = useState(false)
  const statusTimer = useRef(0)
  const uploading = useRef(false)
  const choosing = useRef(false)
  const decorations = () => {
    const accent = resolveColor('var(--accent)')
    const ink = resolveColor('var(--ink)')
    return { matchBackground: `${ink}22`, matchBorder: `${ink}55`, matchOverviewRuler: `${ink}88`, activeMatchBackground: `${accent}88`, activeMatchBorder: accent, activeMatchColorOverviewRuler: accent }
  }
  function openSearch() {
    setSearch(current => ({ ...current, open: true }))
    window.setTimeout(() => { searchInput.current?.focus(); searchInput.current?.select() }, 0)
  }
  const find = (query: string, backwards = false) => {
    const finder = searchRef.current
    if (!finder) return
    if (!query) { finder.clearDecorations(); setSearch(current => ({ ...current, query, index: -1, count: 0 })); return }
    setSearch(current => ({ ...current, query }))
    const options = { caseSensitive: false, decorations: decorations() }
    if (backwards) finder.findPrevious(query, options); else finder.findNext(query, { ...options, incremental: true })
  }
  const closeSearch = () => { searchRef.current?.clearDecorations(); terminalRef.current?.clearSelection(); setSearch({ open: false, query: '', index: -1, count: 0 }); terminalRef.current?.focus() }
  async function pasteImages(files: File[]) {
    if (!files.length || uploading.current) return
    clearTimeout(statusTimer.current)
    uploading.current = true; setDragging(false); onAttachmentStatus(id, t('Saving image to inbox…'))
    try {
      if (files.length > 12) throw new Error(t('Attach up to 12 images at a time.'))
      const paths: string[] = []
      for (const file of files) paths.push((await uploadImage(file)).path)
      await api(`/sessions/${id}/attach`, { paths })
      onAttachmentStatus(id, paths.length === 1 ? t('Image saved in inbox · path inserted') : t('{count} images saved in inbox · paths inserted', { count: paths.length }))
      terminalRef.current?.focus()
    } catch (error) { onAttachmentStatus(id, t('Image was not attached')); reportError(error) }
    finally { uploading.current = false; clearTimeout(statusTimer.current); statusTimer.current = window.setTimeout(() => onAttachmentStatus(id, ''), 1600) }
  }
  async function attachPaths(paths: string[]) {
    if (!paths.length || uploading.current) return
    clearTimeout(statusTimer.current)
    uploading.current = true; setDragging(false)
    try {
      await api(`/sessions/${id}/attach`, { paths })
      onAttachmentStatus(id, paths.length === 1 ? t('Path inserted') : t('{count} paths inserted', { count: paths.length }))
      terminalRef.current?.focus()
    } catch (error) { onAttachmentStatus(id, t('Paths were not inserted')); reportError(error) }
    finally { uploading.current = false; clearTimeout(statusTimer.current); statusTimer.current = window.setTimeout(() => onAttachmentStatus(id, ''), 1600) }
  }
  // Ctrl+Shift+S in this terminal: the chosen screen area goes straight into this chat's prompt.
  async function captureInto() {
    if (uploading.current) return
    try {
      const saved = await captureRegion(false)
      if (!('cancelled' in saved)) await attachPaths([saved.path])
    } catch (error) { reportError(error) }
    finally { terminalRef.current?.focus() }
  }
  const pasteImagesRef = useRef(pasteImages), attachPathsRef = useRef(attachPaths), captureRef = useRef(captureInto)
  useEffect(() => { pasteImagesRef.current = pasteImages; attachPathsRef.current = attachPaths; captureRef.current = captureInto })
  useEffect(() => {
    const nativeDrop = (event: Event) => {
      const detail = (event as CustomEvent<{ phase: string; paths?: string[]; x?: number; y?: number }>).detail
      if (!detail) return
      if (detail.phase === 'leave') { setDragging(false); return }
      if (!Number.isFinite(detail.x) || !Number.isFinite(detail.y)) return
      const target = document.elementFromPoint(detail.x!, detail.y!)
      // Do not attach through History, the voice overlay or another control.
      const inside = !!target && !!area.current?.contains(target)
      setDragging(detail.phase !== 'drop' && inside)
      if (detail.phase === 'drop' && inside) void attachPathsRef.current(detail.paths?.length ? detail.paths : takeDragged())
    }
    const pick = async (event: Event) => {
      // The button of the chat it was pressed for; another chat may be open beside it.
      const target = (event as CustomEvent<{ id?: string }>).detail?.id
      if (choosing.current || (target && target !== id)) return
      choosing.current = true
      // Keep the initiating chat, even if another tab is selected during the picker.
      const attach = attachPathsRef.current
      try { await attach(await pickFiles()) } catch (error) { reportError(error) }
      finally { choosing.current = false }
    }
    window.addEventListener('atolye-file-drop', nativeDrop)
    window.addEventListener('atolye-attach-file', pick)
    return () => { window.removeEventListener('atolye-file-drop', nativeDrop); window.removeEventListener('atolye-attach-file', pick) }
  }, [id])
  useEffect(() => {
    if (!host.current) return
    const openLink = (event: MouseEvent, text: string) => {
      event.preventDefault()
      text = text.replace(/^["']|["']$/g, '')
      const route = workshopRoute(text, window.location.origin)
      if (route) { openRoute(route); return }
      if (/^(?:mailto|tel):/i.test(text)) { void api('/open-external', { href: text }).catch(reportError); return }
      const web = webHref(text)
      if (web) { window.open(web, '_blank', 'noopener,noreferrer'); return }
      const local = localFilePath(text)
      if (local) void api<{ found: Record<string, Resolved> }>(`/sessions/${id}/paths`, { paths: [local] }).then(({ found }) => {
        if (found[local]) return openInEditor(found[local])
        throw new Error(t('File not found'))
      }).catch(reportError)
    }
    const terminal = new Terminal({
      fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, monospace', fontSize: 13, lineHeight: 1.18,
      cursorBlink: true, cursorStyle: 'bar', scrollback: 3000, allowTransparency: false, allowProposedApi: true, minimumContrastRatio: 4.5,
      theme: terminalTheme('original'),
      macOptionIsMeta: true,
      linkHandler: { activate: openLink, allowNonHttpProtocols: true },
    })
    const fit = new FitAddon(); terminal.loadAddon(fit); terminal.loadAddon(new WebLinksAddon(openLink)); terminal.open(host.current)
    terminal.loadAddon(new WebLinksAddon(openLink, { urlRegex: workshopUrlRegex }))
    const fileLinks = registerFileLinks(terminal, openLink)
    const finder = new SearchAddon(); terminal.loadAddon(finder)
    const results = finder.onDidChangeResults(({ resultIndex, resultCount }) => setSearch(current => ({ ...current, index: resultIndex, count: resultCount })))
    terminalRef.current = terminal; fitRef.current = fit; searchRef.current = finder
    let sequence = -1
    let ready = false
    let queued: { sequence: number; data: string }[] = []
    const resize = () => {
      if (!host.current?.clientWidth || !host.current?.clientHeight) return
      fit.fit()
      sendEvent({ type: 'resize', id, cols: terminal.cols, rows: terminal.rows })
    }
    const subscribe = () => { ready = false; queued = []; sendEvent({ type: 'subscribe', id }) }
    const off = onServiceEvent(event => {
      if (event.type === 'connected') subscribe()
      if (event.type === 'disconnected') ready = false
      if (event.type === 'screen-cleared' && event.id === id) subscribe()
      if (event.type === 'snapshot' && event.session?.id === id) {
        sequence = event.sequence ?? 0
        terminal.reset()
        terminal.resize(event.session.cols, event.session.rows)
        terminal.write(event.data || '', () => {
          ready = true
          for (const chunk of queued) if (chunk.sequence > sequence) { terminal.write(chunk.data); sequence = chunk.sequence }
          queued = []; resize(); if (!document.activeElement?.closest('.side-chat.renaming')) terminal.focus()
        })
      }
      if (event.type === 'output' && event.id === id) {
        if (!ready) { queued.push({ data: event.data || '', sequence: event.sequence || 0 }); return }
        if ((event.sequence || 0) > sequence) { terminal.write(event.data || ''); sequence = event.sequence || 0 }
      }
    })
    const input = terminal.onData(data => {
      // Terminal protocol replies intentionally contain ASCII control characters.
      // eslint-disable-next-line no-control-regex
      const deviceReply = /^\x1b\[[?>0-9;]*[RcnIO]$/.test(data) || /^\x1b\][\s\S]*(?:\x07|\x1b\\)$/.test(data)
      if (ready && !deviceReply) sendEvent({ type: 'input', id, data })
    })
    terminal.attachCustomKeyEventHandler(event => {
      // Agent chats use Ctrl+C exclusively for copy. Even an empty selection
      // must not send ETX to the CLI or terminate its wrapper process.
      if (event.ctrlKey && !event.altKey && (event.code === 'KeyC' || event.key.toLowerCase() === 'c') && (agent !== 'shell' || event.shiftKey)) {
        event.preventDefault(); event.stopPropagation()
        const selection = terminal.getSelection()
        if (event.type === 'keydown' && !event.repeat && selection) navigator.clipboard.writeText(selection).catch(reportError)
        return false
      }
      if (event.type !== 'keydown') return true
      // Leave paste to the DOM clipboard event; do not send Ctrl+V to the CLI.
      if (event.ctrlKey && (event.code === 'KeyV' || event.key.toLowerCase() === 'v')) return false
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyF') { event.preventDefault(); openSearch(); return false }
      if (event.ctrlKey && event.shiftKey && !event.altKey && event.code === 'KeyS') { event.preventDefault(); if (!event.repeat) void captureRef.current(); return false }
      // In the docked panel Ctrl+B toggles the panel instead of reaching the CLI.
      if (event.ctrlKey && !event.shiftKey && !event.altKey && event.code === 'KeyB' && host.current?.closest('.chat-dock')) return false
      if ((event.ctrlKey && event.code === 'Tab') || (event.ctrlKey && event.shiftKey && ['KeyP', 'KeyT', 'KeyH', 'KeyW', 'KeyK', 'KeyD'].includes(event.code)) || (event.altKey && /^Digit[1-9]$/.test(event.code))) return false
      return true
    })
    // Agent TUIs can enable mouse reporting even in the normal buffer. Keep
    // wheel navigation local whenever there is actual scrollback to browse.
    let wheelRemainder = 0
    terminal.attachCustomWheelEventHandler(event => {
      if (agent === 'shell' || event.ctrlKey || !event.deltaY || terminal.buffer.active.type !== 'normal' || !terminal.buffer.active.baseY) return true
      event.preventDefault()
      wheelRemainder += event.deltaMode === 1 ? event.deltaY : event.deltaMode === 2 ? event.deltaY * terminal.rows : event.deltaY / (Number(terminal.options.fontSize || 13) * 1.5)
      const lines = Math.trunc(wheelRemainder)
      if (lines) { terminal.scrollLines(lines); wheelRemainder -= lines }
      return false
    })
    const paste = (event: ClipboardEvent) => {
      if (!event.clipboardData) return
      event.preventDefault(); event.stopImmediatePropagation()
      const images = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/'))
      if (images.length) { pasteImagesRef.current(images); return }
      const text = event.clipboardData.getData('text/plain')
      if (text) terminal.paste(text)
    }
    const element = host.current
    element.addEventListener('paste', paste, true)
    // The last chat typed in receives screenshots taken from elsewhere (ScreenSnap, Ctrl+Alt+S).
    const remember = () => { if (agent !== 'shell') rememberChat(id) }
    terminal.textarea?.addEventListener('focus', remember)
    const observer = new ResizeObserver(resize); observer.observe(host.current)
    subscribe()
    const focus = () => { if (!host.current?.closest('.chat-pane.secondary')) terminal.focus() }
    window.addEventListener('focus', focus)
    const searchRequest = (event: Event) => { if ((event as CustomEvent<{ id: string }>).detail?.id === id) openSearch() }
    window.addEventListener('atolye-terminal-search', searchRequest)
    return () => { off(); input.dispose(); results.dispose(); fileLinks.dispose(); window.removeEventListener('atolye-terminal-search', searchRequest); sendEvent({ type: 'unsubscribe', id }); observer.disconnect(); element.removeEventListener('paste', paste, true); terminal.textarea?.removeEventListener('focus', remember); window.removeEventListener('focus', focus); clearTimeout(statusTimer.current); onAttachmentStatus(id, ''); terminal.dispose(); terminalRef.current = null; fitRef.current = null; searchRef.current = null }
  }, [id, agent, onAttachmentStatus])
  useEffect(() => {
    const terminal = terminalRef.current
    if (!terminal) return
    const retheme = () => { terminal.options.theme = terminalTheme(appearance) }
    retheme()
    window.addEventListener('atolye-theme', retheme)
    const undecorate = appearance === 'focus' ? decorateTerminal(terminal, agent, () => ({ user: resolveColor('var(--accent)'), agent: resolveColor('var(--ink)'), detail: resolveColor('var(--ink-3)') })) : () => {}
    return () => { window.removeEventListener('atolye-theme', retheme); undecorate() }
  }, [id, agent, appearance])
  useEffect(() => {
    if (terminalRef.current) { terminalRef.current.options.fontSize = fontSize; fitRef.current?.fit(); sendEvent({ type: 'resize', id, cols: terminalRef.current.cols, rows: terminalRef.current.rows }) }
  }, [fontSize, id])
  return <div ref={area} className={`terminal-area ${appearance === 'focus' ? 'terminal-focus' : ''}`} onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = draggingOwn(event) ? 'copy' : 'none' }} onDrop={event => { event.preventDefault(); event.stopPropagation(); setDragging(false); const own = draggedPaths(event); if (own) { if (own.length) api(`/sessions/${id}/attach`, { paths: own }).catch(reportError); return } reportError(t('Drop original files or folders from Explorer into the desktop app. Paste clipboard images with Ctrl+V.')) }}>
    <div ref={host} className="terminal-host" aria-label={t('Interactive agent terminal')} />
    {search.open && <div className="terminal-search" role="search">
      <Icon name="search" size={13} />
      <input ref={searchInput} value={search.query} placeholder={t('Search this chat…')} aria-label={t('Search this chat')} onChange={event => find(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); find(search.query, event.shiftKey) } if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSearch() } }} />
      <span className="terminal-search-count">{search.query ? search.count ? `${search.index + 1}/${search.count}` : t('No results') : ''}</span>
      <button className="desk-icon" onClick={() => find(search.query, true)} title={t('Previous · Shift+Enter')} aria-label={t('Previous result')}><Icon name="up" size={13} /></button>
      <button className="desk-icon" onClick={() => find(search.query)} title={t('Next · Enter')} aria-label={t('Next result')}><Icon name="up" size={13} style={{ transform: 'rotate(180deg)' }} /></button>
      <button className="desk-icon" onClick={closeSearch} title={t('Close · Esc')} aria-label={t('Close search')}><Icon name="close" size={13} /></button>
    </div>}
    {dragging && <div className="terminal-drop"><Icon name="attach" size={30} /><strong>{t('Drop to insert paths')}</strong><span>{t('Files, folders and images')}</span></div>}
  </div>
}
