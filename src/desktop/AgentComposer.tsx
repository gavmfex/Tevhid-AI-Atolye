import { useEffect, useMemo, useRef, useState } from 'react'
import { api, captureRegion, keepUnsent, onServiceEvent, useDesktop, phoneScreenshot, pickFiles, pickFolder, reportError, type PhoneDevice, surface, takeDraft, unsentText, uploadAttachment, uploadImage, windowAction } from './client'
import type { ChatSession } from './types'
import { BrandMark, Icon } from './Icons'
import { fileUrl } from './fileUrl'
import { rememberChat } from './snapTarget'
import Annotator from './Annotator'
import ScreenshotShelf from './ScreenshotShelf'
import { t } from '../i18n'
import { commandText } from '../i18n/commands'
import { claudeModes, codexModes, effortLabels } from './chatChoices'
import './agent-composer.css'
import { draggedPaths, draggingOwn, dragFiles, takeDragged } from './sendToChat'
import { revisionBlock, visibleNotes, withRevisions } from './revisionText'
import GoalBar from './GoalBar'
import type { ChatGoal } from './types'

/** A chat's @ handle (desktop/service/chat-relay.mjs chatHandle): its name with dashes for spaces. */
export const chatHandle = (name: string) => name.trim().replace(/\s+/g, '-')
const fold = (value: string) => value.toLocaleLowerCase('tr')

// The message box of a visual chat, laid out like Claude Code's: folder chips above, the text
// box with attachments, and a bar below with +, voice, permission mode, model, effort and usage.

export type ComposerSettings = { model: string; effort: string; permissionMode: string; addDirs?: string[] }
export type ModelOption = { id: string; name: string; description?: string; isDefault?: boolean; efforts: string[]; noEffort?: boolean; autoMode?: boolean }
export type Limits = { at: number; windows: { id: string; utilization: number; resetsAt: number | null }[] } | null
export type SlashCommand = { name: string; description: string; hint: string; builtin: boolean }
export type McpServer = { name: string; status: string }
// revisionNotes: a marked image's whole revision block. The box shows only its notes; the heading and the
// paths join them on sending (revisionText.ts), so the agent still gets the marked and the source image.
type Attachment = { path: string; name: string; preview?: string; revisionNotes?: string }
/** The typed text with a revision's notes added, unless they are already there. */
const addNotes = (current: string, notes: string) => !notes || current.includes(notes) ? current : [current.trimEnd(), notes].filter(Boolean).join('\n\n')
const IMAGE = /\.(png|jpe?g|gif|webp|bmp)$/i
type MenuId = 'plus' | 'connectors' | 'skills' | 'shots' | 'phone' | 'mode' | 'model' | 'models' | 'effort' | 'usage'

const glyphs: Record<string, string> = {
  laptop: 'M4 5h16v11H4ZM2 19h20', folderPlus: 'M3 7V5h6l2 2h10v13H3ZM12 11v6M9 14h6', check: 'm5 12 5 5 9-10',
  chevronDown: 'm7 10 5 5 5-5', chevronRight: 'm10 7 5 5-5 5', chevronLeft: 'm14 7-5 5 5 5', enter: 'M20 5v7a3 3 0 0 1-3 3H5M9 11l-4 4 4 4',
  phoneShot: 'M7 2.5h10v19H7ZM12 6.5v7M9.5 11 12 13.5l2.5-2.5M11 18h2',
  slash: 'M15 4 9 20', snip: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 12h6M12 9v6', image: 'M3 5h18v14H3ZM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01', plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0ZM12 17v4',
  shield: 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z', spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18',
}
function Glyph({ name, size = 14 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={glyphs[name]} /></svg>
}

const base = (value: string) => value.split(/[\\/]/).filter(Boolean).pop() || value
const limitLabels: Record<string, string> = { five_hour: 'Session limit', seven_day: 'Weekly · all models', seven_day_opus: 'Weekly · Opus', seven_day_sonnet: 'Weekly · Sonnet', seven_day_fable: 'Weekly · Fable' }
const statusLabels: Record<string, string> = { connected: 'Connected', pending: 'Connecting', failed: 'Failed', 'needs-auth': 'Needs sign-in', disabled: 'Off' }

/** "claude-opus-5-5" → "Opus 5.5", "claude-haiku-4-5-20251001" → "Haiku 4.5", "claude-opus-4-8[1m]" → "Opus 4.8 (1M)". */
function prettyModel(id: string | null | undefined) {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{6,})?(\[1m\])?$/i.exec(id || '')
  if (!match) return id || ''
  return `${match[1][0].toUpperCase()}${match[1].slice(1)} ${match[2]}${match[3] ? `.${match[3]}` : ''}${match[4] ? ' (1M)' : ''}`
}
const compact = (value: number) => value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : value >= 1000 ? `${Math.round(value / 1000)}K` : String(value)
function resetText(at: number | null) {
  if (!at) return ''
  const minutes = Math.max(0, Math.round((at - Date.now()) / 60000))
  if (minutes < 60 * 24) return t('Resets in {time}', { time: minutes >= 60 ? t('{h} h {m} min', { h: Math.floor(minutes / 60), m: minutes % 60 }) : t('{m} min', { m: minutes }) })
  return t('Resets {time}', { time: new Date(at).toLocaleString(document.documentElement.lang === 'en' ? 'en-GB' : 'tr-TR', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) })
}
/** "Video izle — Bir videoyu …" when a Turkish text is known, else the agent's own description. */
const describeCommand = (command: SlashCommand) => { const text = commandText(command.name); return text ? `${text.title} — ${text.description}` : command.description }
const meterClass = (fraction: number) => fraction >= 0.9 ? 'danger' : fraction >= 0.75 ? 'warn' : ''

function Meter({ fraction }: { fraction: number }) {
  return <div className={`ac-meter ${meterClass(fraction)}`}><i style={{ width: `${Math.min(100, Math.max(0, fraction * 100))}%` }} /></div>
}
function Ring({ fraction }: { fraction: number | null }) {
  const radius = 6.5, length = 2 * Math.PI * radius
  return <svg width="18" height="18" viewBox="0 0 18 18" className={`ac-ring ${fraction == null ? 'empty' : meterClass(fraction)}`} aria-hidden="true">
    <circle cx="9" cy="9" r={radius} />
    {fraction != null && fraction > 0 && <circle cx="9" cy="9" r={radius} className="value" strokeDasharray={`${Math.min(1, fraction) * length} ${length}`} transform="rotate(-90 9 9)" />}
  </svg>
}

export default function AgentComposer({ session, settings, modelName, models, working, waiting, context, limits, commands, mcp, activeMode, configure, send, suggestion, stop, inputRef, takeBack, history = [], spinOff, goal = null }: {
  session: ChatSession; settings: ComposerSettings; modelName: string | null; models: ModelOption[]; working: boolean; waiting: boolean
  context: { used: number; window: number } | null; limits: Limits; commands: SlashCommand[]; mcp: McpServer[] | null; activeMode: string | null
  configure: (patch: Partial<ComposerSettings>) => void; send: (text: string) => Promise<boolean>; suggestion: string | null; stop: () => void
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  /** After Stop: ↑ in the empty box takes the stopped prompt back and rewinds the chat, as in Claude Code. */
  takeBack: (() => void) | null
  /** The messages sent in this chat, oldest first: ↑ and ↓ bring them back into the box, as in Claude Code. */
  history?: string[]
  /** Alt+Enter: the message starts a new chat in the same folder instead (work outside this chat's task). */
  spinOff?: (text: string) => Promise<boolean>
  /** Goal mode (desktop/service/chat-goal.mjs): the chat's goal, shown above the box with its turns and an end button. */
  goal?: ChatGoal | null
}) {
  // A handoff can open this chat with its first message waiting here; else what the user typed and did not send.
  const [draft, setDraft] = useState(() => takeDraft(session.id) || unsentText(session.id))
  // The unsent text is kept as it is typed, so it is back when the chat opens again (sending empties it).
  useEffect(() => keepUnsent(session.id, draft), [session.id, draft])
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [menu, setMenu] = useState<MenuId | null>(null)
  const [slashIndex, setSlashIndex] = useState(0)
  const [slashClosed, setSlashClosed] = useState('')
  const [dragging, setDragging] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [phoneBusy, setPhoneBusy] = useState(false)
  const [phones, setPhones] = useState<PhoneDevice[]>([])
  const [marking, setMarking] = useState<Attachment | null>(null)
  // The suggested next message shows faded while the box is empty (again after the text is deleted); → takes it.
  const ghost = suggestion && !draft && !attachments.length ? suggestion : null
  const root = useRef<HTMLDivElement>(null)
  const agent = session.agent
  const codex = agent === 'codex'
  const name = codex ? 'Codex' : 'Claude'

  // Text the voice assistant drafts for this chat; the user sends it.
  useEffect(() => onServiceEvent(event => {
    const value = event as unknown as { type: string; id?: string; text?: string }
    if (value.type !== 'gui-draft' || value.id !== session.id || !value.text) return
    const text = value.text
    setDraft(current => current + (current && !current.endsWith(' ') ? ' ' : '') + text)
    inputRef.current?.focus()
  }), [session.id, inputRef])
  // A prompt the chat went back from (Stop before any answer, ↑) returns here, ahead of anything typed since.
  useEffect(() => onServiceEvent(event => {
    const value = event as unknown as { type: string; id?: string; text?: string }
    if (value.type !== 'gui-restore' || value.id !== session.id || !value.text) return
    const text = value.text
    setDraft(current => current.trim() ? `${text}\n${current}` : text)
    inputRef.current?.focus()
  }), [session.id, inputRef])
  // The service keeps this box's files, as the typed text is kept above: another chat, another screen or a restart
  // does not empty it. Files sent here from elsewhere (a screenshot, the assistant) are among them.
  const kept = useRef<Set<string> | null>(null)
  useEffect(() => {
    let live = true
    const claim = () => api<{ paths?: string[]; files?: { path: string; notes?: string }[]; text?: string }>(`/sessions/${session.id}/attachments`, {}).then(async ({ paths = [], files = [], text }) => {
      if (text) { if (live) setDraft(current => [current.trimEnd(), text].filter(Boolean).join('\n\n')); else keepUnsent(session.id, [unsentText(session.id).trimEnd(), text].filter(Boolean).join('\n\n')) }
      // A marked image sent here from elsewhere (Screenshots, Telefon Ekranı, ScreenSnap): its notes join the text once
      // (a file this box already holds, or notes already typed, are left alone), kept like the text above when the box
      // closed meanwhile.
      const fresh = files.filter(file => file.notes && !kept.current?.has(file.path)).map(file => visibleNotes(file.notes!))
      if (fresh.length) { if (live) setDraft(current => fresh.reduce(addNotes, current)); else keepUnsent(session.id, fresh.reduce(addNotes, unsentText(session.id))) }
      const items = await Promise.all(files.map(async file => ({ path: file.path, name: base(file.path), preview: IMAGE.test(file.path) ? await fileUrl(file.path) ?? undefined : undefined, revisionNotes: file.notes })))
      if (!live) return
      kept.current = new Set([...(kept.current || []), ...items.map(item => item.path)])
      setAttachments(current => [...current, ...items.filter(item => !current.some(entry => entry.path === item.path))])
      if (text || paths.length) inputRef.current?.focus()
    }).catch(reportError)
    void claim()
    const off = onServiceEvent(event => { if (event.type === 'gui-attach' && event.id === session.id) void claim() })
    return () => { live = false; off() }
  }, [session.id, inputRef])
  useEffect(() => {
    if (!kept.current) return
    const known = kept.current, now = new Set(attachments.map(item => item.path))
    const add = attachments.filter(item => !known.has(item.path)).map(item => ({ path: item.path, notes: item.revisionNotes }))
    const remove = [...known].filter(path => !now.has(path))
    kept.current = now
    if (add.length || remove.length) api(`/sessions/${session.id}/kept`, { add, remove }).catch(reportError)
  }, [attachments, session.id])
  // "Add to chat" on a file in the conversation, a diff or the file pane: the path waits beside the message.
  useEffect(() => {
    const attach = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; paths: string[]; notes?: string }>).detail
      if (detail?.id !== session.id) return
      setAttachments(current => [...current, ...detail.paths.filter(path => !current.some(item => item.path === path)).map(path => ({ path, name: base(path), revisionNotes: detail.notes }))])
      if (detail.notes) { const notes = visibleNotes(detail.notes); setDraft(current => addNotes(current, notes)) }
      for (const path of detail.paths.filter(path => IMAGE.test(path))) void fileUrl(path).then(preview => {
        if (preview) setAttachments(current => current.map(item => item.path === path ? { ...item, preview } : item))
      })
      inputRef.current?.focus()
    }
    window.addEventListener('atolye-attach-path', attach)
    return () => window.removeEventListener('atolye-attach-path', attach)
  }, [session.id, inputRef])
  useEffect(() => {
    const queued = (event: Event) => {
      if ((event as CustomEvent<{ id: string }>).detail?.id !== session.id) return
      const text = takeDraft(session.id)
      if (text) { setDraft(text); inputRef.current?.focus() }
    }
    window.addEventListener('atolye-draft', queued)
    return () => window.removeEventListener('atolye-draft', queued)
  }, [session.id, inputRef])
  useEffect(() => { const element = inputRef.current; if (element) { element.style.height = 'auto'; element.style.height = `${Math.min(240, element.scrollHeight)}px` } }, [draft, inputRef])
  // Menus close on a click elsewhere or Escape; digits pick an entry like in Claude Code.
  useEffect(() => {
    if (!menu) return
    const down = (event: MouseEvent) => { if (!(event.target as Element).closest?.('.ac-anchor.open')) setMenu(null) }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); setMenu(null); inputRef.current?.focus(); return }
      const digit = Number(event.key)
      if (!event.ctrlKey && !event.altKey && digit >= 1 && digit <= 9) {
        const items = root.current?.querySelectorAll<HTMLButtonElement>('.ac-anchor.open [data-digit]')
        const item = Array.from(items || []).find(button => button.dataset.digit === event.key)
        if (item) { event.preventDefault(); item.click() }
      }
    }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true) }
  }, [menu, inputRef])
  useEffect(() => () => attachments.forEach(item => item.preview && URL.revokeObjectURL(item.preview)), []) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: MenuId) => setMenu(current => current === id ? null : id)
  // Claude Code's menu keys: Ctrl+Shift+M permission mode, Ctrl+Shift+I model, Ctrl+Shift+E thinking; digits then pick.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!event.ctrlKey || !event.shiftKey || event.altKey || document.activeElement !== inputRef.current) return
      const id = ({ KeyM: 'mode', KeyI: 'model', KeyE: 'effort' } as Record<string, MenuId>)[event.code]
      if (!id) return
      event.preventDefault(); setMenu(current => current === id ? null : id)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [inputRef])
  const choose = (patch: Partial<ComposerSettings>) => { configure(patch); setMenu(null); inputRef.current?.focus() }

  // ── Slash commands ──
  const slashQuery = /^\/(\S*)$/.exec(draft)?.[1]
  const slashMatches = useMemo(() => {
    if (slashQuery === undefined) return []
    const query = slashQuery.toLowerCase()
    const starts = commands.filter(item => item.name.toLowerCase().startsWith(query))
    // Turkish titles are searchable too: "/video" finds video-watch, "/sesle" finds voice-dictation-setup.
    const contains = commands.filter(item => !item.name.toLowerCase().startsWith(query) && (item.name.toLowerCase().includes(query) || !!commandText(item.name)?.title.toLocaleLowerCase('tr').includes(query)))
    return [...starts, ...contains].slice(0, 9)
  }, [commands, slashQuery])
  const slashOpen = slashMatches.length > 0 && slashClosed !== draft && !menu
  const pickCommand = (command: SlashCommand) => { setDraft(`/${command.name} `); setSlashIndex(0); inputRef.current?.focus() }

  // ── @ files, as in Claude Code: the files and folders of the chat's folders matching what follows @ ──
  const [caret, setCaret] = useState(0)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionClosed, setMentionClosed] = useState('')
  const [mentionFound, setMentionFound] = useState<{ query: string; items: { path: string; folder: boolean }[] }>({ query: '', items: [] })
  const mention = /(^|\s)@"?([^\s"@]*)$/.exec(draft.slice(0, caret))
  const mentionQuery = mention ? mention[2] : null
  const mentionKey = mention ? `${caret}:${mention[0]}` : ''
  useEffect(() => {
    if (mentionQuery === null) return
    let live = true
    const timer = window.setTimeout(() => {
      api<{ path: string; folder: boolean }[]>(`/sessions/${session.id}/mention?q=${encodeURIComponent(mentionQuery)}`).then(items => { if (live) { setMentionFound({ query: mentionQuery, items }); setMentionIndex(0) } }).catch(() => {})
    }, 120)
    return () => { live = false; clearTimeout(timer) }
  }, [mentionQuery, session.id])
  // "@sohbet-adı …" at the start of the message sends it to that chat instead (chat-relay.mjs): open agent chats come first.
  const { sessions: allChats } = useDesktop()
  const relayChats = useMemo(() => allChats.filter(item => item.id !== session.id && item.agent !== 'shell' && !item.archived && item.open), [allChats, session.id])
  const leadingMention = !!mention && caret - mention[0].length === 0
  const chatMatches = leadingMention && mentionQuery !== null ? relayChats.filter(item => fold(chatHandle(item.name)).includes(fold(mentionQuery))).slice(0, 5) : []
  const fileMatches = mentionQuery !== null && mentionFound.query === mentionQuery ? mentionFound.items : []
  const mentionMatches: { path: string; folder: boolean; chat?: ChatSession }[] = [...chatMatches.map(chat => ({ path: chatHandle(chat.name), folder: false, chat })), ...fileMatches]
  const mentionOpen = mentionMatches.length > 0 && mentionClosed !== mentionKey && !slashOpen && !menu
  const pickMention = (item: { path: string; folder: boolean; chat?: ChatSession }) => {
    if (!mention) return
    const start = caret - mention[0].length + mention[1].length
    if (item.chat) {
      const reference = `@${item.path} `
      const next = `${draft.slice(0, start)}${reference}${draft.slice(caret)}`
      const at = start + reference.length
      setDraft(next); setCaret(at); setMentionIndex(0)
      window.requestAnimationFrame(() => { const element = inputRef.current; if (element && element.value === next) { element.focus(); element.setSelectionRange(at, at) } })
      return
    }
    // A folder ends with / so its files are offered next.
    const name = item.folder ? `${item.path}/` : item.path
    const reference = /\s/.test(name) ? `@"${name}"` : `@${name}`
    const next = `${draft.slice(0, start)}${reference}${item.folder ? '' : ' '}${draft.slice(caret)}`
    const at = start + reference.length + (item.folder ? 0 : 1)
    setDraft(next); setCaret(at); setMentionIndex(0)
    window.requestAnimationFrame(() => { const element = inputRef.current; if (element && element.value === next) { element.focus(); element.setSelectionRange(at, at) } })
  }

  // ── ↑ / ↓: earlier messages back in the box (the same message twice in a row counts once) ──
  const [recall, setRecall] = useState<{ index: number; saved: string } | null>(null)
  const sent = history.filter((text, index) => text !== history[index - 1]).reverse()
  const recallTo = (index: number | null) => {
    const text = index === null ? recall?.saved || '' : sent[index]
    setRecall(index === null ? null : { index, saved: recall?.saved ?? draft })
    setDraft(text)
    // Only while the box still holds this text: keys typed before the frame must not have the caret thrown back.
    window.requestAnimationFrame(() => { const element = inputRef.current; if (element && element.value === text) element.setSelectionRange(text.length, text.length) })
  }

  // ── Attachments ──
  const addImages = async (files: File[]) => {
    try {
      for (const file of files) { const saved = await uploadImage(file); setAttachments(current => [...current, { path: saved.path, name: saved.name || file.name, preview: URL.createObjectURL(file) }]) }
    } catch (error) { reportError(error) }
  }
  const attachFiles = () => { setMenu(null); pickFiles().then(paths => setAttachments(current => [...current, ...paths.filter(path => !current.some(item => item.path === path)).map(path => ({ path, name: base(path) }))])).catch(reportError) }
  const captureArea = async (hide = true) => {
    setMenu(null)
    if (capturing) return
    setCapturing(true)
    try {
      const saved = await captureRegion(hide)
      if ('cancelled' in saved) return
      const preview = await api<{ url?: string }>(`/preview?path=${encodeURIComponent(saved.path)}`).then(value => value.url, () => undefined)
      setAttachments(current => [...current, { path: saved.path, name: saved.name, preview }])
    } catch (error) { reportError(error) } finally { setCapturing(false); inputRef.current?.focus() }
  }
  // The connected Android phone's screen, into this chat's attachments (the same path as a dropped image).
  const capturePhone = async (serial?: string) => {
    setMenu(null)
    if (phoneBusy) return
    setPhoneBusy(true)
    try {
      const saved = await phoneScreenshot(serial)
      if ('choose' in saved) { setPhones(saved.choose); setMenu('phone'); return }
      const preview = await api<{ url?: string }>(`/preview?path=${encodeURIComponent(saved.path)}`).then(value => value.url, () => undefined)
      setAttachments(current => [...current, { path: saved.path, name: saved.name, preview }])
    } catch (error) { reportError(error) } finally { setPhoneBusy(false); inputRef.current?.focus() }
  }
  const removeAttachment = (path: string) => setAttachments(current => { const item = current.find(entry => entry.path === path); if (item?.preview) URL.revokeObjectURL(item.preview); return current.filter(entry => entry.path !== path) })
  const addFolder = () => { setMenu(null); pickFolder(session.cwd).then(folder => { if (folder) configure({ addDirs: [...(settings.addDirs || []), folder] }) }).catch(reportError) }
  const removeFolder = (folder: string) => configure({ addDirs: (settings.addDirs || []).filter(item => item !== folder) })

  const [relayed, setRelayed] = useState<string | null>(null)
  const [goalForm, setGoalForm] = useState(false)
  useEffect(() => { if (!relayed) return; const timer = window.setTimeout(() => setRelayed(null), 5000); return () => clearTimeout(timer) }, [relayed])
  /** "@sohbet-adı metin": the chat it names and the text without the mention, or null for a message of this chat. */
  const relayOf = (message: string) => {
    const match = /^@(\S+)\s+([\s\S]+)$/.exec(message)
    const chat = match && relayChats.find(item => fold(chatHandle(item.name)) === fold(match[1]))
    return chat && match ? { chat, text: match[2].trim() } : null
  }
  const relay = (chat: ChatSession) => async (text: string) => {
    try { await api(`/sessions/${session.id}/relay`, { to: chat.id, text }); setRelayed(chat.name); return true }
    catch (error) { reportError(error); return false }
  }
  const submit = async (target = send) => {
    const leading = target === send ? relayOf(draft.trim()) : null
    if (leading && !attachments.length) { const previous = draft; setDraft(''); if (!await relay(leading.chat)(leading.text)) setDraft(previous); return }
    const text = draft.trim()
    // While the agent works the message goes to the chat's queue (ChatFlow.tsx) and waits for its turn.
    if (!text && !attachments.length) return
    // Each marked image's heading and both paths join its notes here; the box showed only the notes.
    const full = withRevisions(text, attachments.flatMap(item => item.revisionNotes ? [item.revisionNotes] : []))
    // A revision block already names its marked image; the path is not repeated at the end.
    const paths = attachments.filter(item => !full.includes(item.path)).map(item => /\s/.test(item.path) ? `"${item.path}"` : item.path)
    const message = [full, paths.join('\n')].filter(Boolean).join('\n\n')
    const previous = { draft, attachments }
    setDraft(''); setAttachments([])
    if (!await target(message)) { setDraft(previous.draft); setAttachments(previous.attachments) }
    else previous.attachments.forEach(item => item.preview && URL.revokeObjectURL(item.preview))
  }
  const keyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (ghost && (event.key === 'ArrowRight' || event.key === 'Tab') && !event.ctrlKey && !event.altKey && !event.shiftKey) { event.preventDefault(); setDraft(ghost); return }
    if (mentionOpen) {
      if (event.key === 'ArrowDown') { event.preventDefault(); setMentionIndex(index => (index + 1) % mentionMatches.length); return }
      if (event.key === 'ArrowUp') { event.preventDefault(); setMentionIndex(index => (index - 1 + mentionMatches.length) % mentionMatches.length); return }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) { event.preventDefault(); pickMention(mentionMatches[Math.min(mentionIndex, mentionMatches.length - 1)]); return }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMentionClosed(mentionKey); return }
    }
    if (slashOpen) {
      if (event.key === 'ArrowDown') { event.preventDefault(); setSlashIndex(index => (index + 1) % slashMatches.length); return }
      if (event.key === 'ArrowUp') { event.preventDefault(); setSlashIndex(index => (index - 1 + slashMatches.length) % slashMatches.length); return }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) { event.preventDefault(); pickCommand(slashMatches[Math.min(slashIndex, slashMatches.length - 1)]); return }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setSlashClosed(draft); return }
    }
    if (takeBack && event.key === 'ArrowUp' && !draft && !attachments.length && !event.ctrlKey && !event.altKey && !event.shiftKey) { event.preventDefault(); takeBack(); return }
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.ctrlKey && !event.altKey && !event.shiftKey && !slashOpen) {
      const element = event.currentTarget, before = draft.slice(0, element.selectionStart), after = draft.slice(element.selectionEnd)
      // From the first line ↑ goes to the message before; from the last line ↓ comes back, then to what was being typed.
      if (event.key === 'ArrowUp' && !before.includes('\n') && (recall || !draft.trim() || element.selectionStart === 0) && (recall?.index ?? -1) + 1 < sent.length) { event.preventDefault(); recallTo((recall?.index ?? -1) + 1); return }
      if (event.key === 'ArrowDown' && recall && !after.includes('\n')) { event.preventDefault(); recallTo(recall.index > 0 ? recall.index - 1 : null); return }
    }
    if (event.ctrlKey && event.key.toLowerCase() === 'u') { event.preventDefault(); attachFiles(); return }
    if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 's') { event.preventDefault(); void captureArea(false); return }
    if (event.key === 'Enter' && event.altKey && spinOff && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(spinOff); return }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit() }
  }
  const paste = (event: React.ClipboardEvent) => {
    const images = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/'))
    if (!images.length) return
    event.preventDefault()
    void addImages(images)
  }
  const addPaths = async (paths: string[]) => {
    const items = await Promise.all(paths.map(async path => ({ path, name: base(path), preview: IMAGE.test(path) ? await fileUrl(path) ?? undefined : undefined })))
    setAttachments(current => [...current, ...items.filter(item => !current.some(entry => entry.path === item.path))])
    inputRef.current?.focus()
  }
  // The Workspace window's browser drop gives files without their paths: images and other files are copied in.
  const drop = async (event: React.DragEvent) => {
    setDragging(false)
    // A picture or model dragged from a Workshop screen keeps its own path.
    const own = draggedPaths(event)
    if (own) { event.preventDefault(); await addPaths(own).catch(reportError); return }
    const files = Array.from(event.dataTransfer.files)
    if (!files.length) return
    event.preventDefault()
    const images = files.filter(file => file.type.startsWith('image/'))
    await addImages(images)
    try {
      for (const file of files.filter(file => !images.includes(file))) { const saved = await uploadAttachment(file); setAttachments(current => [...current, { path: saved.path, name: saved.name }]) }
    } catch (error) { reportError(error) }
  }
  // The Chats window gets drops natively, with each file's own path (src-tauri/src/main.rs).
  const addPathsRef = useRef(addPaths)
  useEffect(() => { addPathsRef.current = addPaths })
  useEffect(() => {
    const nativeDrop = (event: Event) => {
      const detail = (event as CustomEvent<{ phase: string; paths?: string[]; x?: number; y?: number }>).detail
      if (!detail) return
      if (detail.phase === 'leave') { setDragging(false); return }
      if (!Number.isFinite(detail.x) || !Number.isFinite(detail.y)) return
      const target = document.elementFromPoint(detail.x!, detail.y!)
      const inside = !!target && !!root.current?.contains(target)
      setDragging(detail.phase !== 'drop' && inside)
      // A picture dragged from another chat in this window comes without paths; the drag kept them.
      const paths = detail.phase === 'drop' && inside ? detail.paths?.length ? detail.paths : takeDragged() : []
      if (paths.length) addPathsRef.current(paths).catch(reportError)
    }
    window.addEventListener('atolye-file-drop', nativeDrop)
    return () => window.removeEventListener('atolye-file-drop', nativeDrop)
  }, [])

  // ── Mode, model, effort ──
  const modes = codex ? codexModes : claudeModes
  const dangerMode = codex ? 'full-access' : 'bypassPermissions'
  const currentMode = settings.permissionMode === dangerMode ? { id: dangerMode, label: codex ? 'Full access' : 'Skip permissions', detail: '' } : modes.find(mode => mode.id === settings.permissionMode) || modes[0]
  const chosenModel = models.find(model => model.id === settings.model)
  const defaultModel = models.find(model => model.isDefault)
  // Claude Code's own list: the current models first, older ones under "More models".
  const featured = models.length > 5 ? models.slice(0, 4) : models
  const more = models.slice(featured.length)
  // Names come from the CLI; the plain aliases of the offline fallback get the version of the last run.
  const modelLabel = (model: ModelOption) => !codex && !/\d/.test(model.name) && modelName?.includes(`-${model.id}-`) ? prettyModel(modelName) : model.name
  const currentModelLabel = settings.model === 'auto' ? defaultModel?.name || prettyModel(modelName) || t('Automatic') : chosenModel ? modelLabel(chosenModel) : prettyModel(settings.model)
  const expectedName = (settings.model === 'auto' ? defaultModel : chosenModel)?.name
  const ranOther = !codex && !working && !!modelName && !!expectedName && /\d/.test(expectedName) && prettyModel(modelName) !== expectedName
  const effortModel = chosenModel || defaultModel || models[0]
  const noEffort = !!effortModel?.noEffort
  const levels = effortModel?.efforts.length ? effortModel.efforts : ['low', 'medium', 'high', 'xhigh', 'max']
  const autoFellBack = !codex && settings.permissionMode === 'auto' && (activeMode === 'default' || effortModel?.autoMode === false)
  const recommended = levels.includes(codex ? 'medium' : 'high') ? (codex ? 'medium' : 'high') : levels[Math.floor(levels.length / 2)]
  const effortIndex = Math.max(0, levels.indexOf(settings.effort === 'auto' ? recommended : settings.effort))
  const contextFraction = context?.window ? context.used / context.window : null
  const skills = commands.filter(item => !item.builtin)
  const openMcpPanel = () => { setMenu(null); if (surface !== 'workspace') void windowAction('workspace'); window.dispatchEvent(new CustomEvent('atolye-rail-panel', { detail: 'mcp' })) }
  // The system's voice typing writes into the focused box and never sends: Windows voice typing (Win+H)
  // or macOS Dictation (Edit › Start Dictation).
  const dictate = () => { inputRef.current?.focus(); api('/dictate', {}).catch(reportError) }

  return <div className={`ac-wrap${working ? ' working' : ''}`} ref={root} data-composer={session.id}>
    <div className="ac-chips">
      <span className="ac-chip static" title={t('Runs on this computer')}><Glyph name="laptop" size={13} />{t('Local')}</span>
      <button className="ac-chip" title={`${session.cwd} · ${t('Show in Explorer')}`} onClick={() => api('/reveal', { path: session.cwd }).catch(reportError)}><Icon name="folder" size={13} />{base(session.cwd)}</button>
      {!codex && <button className="ac-chip icon" title={t('Add a folder Claude may also work in')} aria-label={t('Add folder')} onClick={addFolder}><Glyph name="folderPlus" size={14} /></button>}
      {(settings.addDirs || []).map(folder => <span key={folder} className="ac-chip added" title={folder}><Icon name="folder" size={13} />{base(folder)}<button onClick={() => removeFolder(folder)} title={t('Remove folder')} aria-label={t('Remove folder')}><Icon name="close" size={11} /></button></span>)}
      <span className="ac-mascot" title={working ? t('{agent} is working', { agent: name }) : undefined}><BrandMark size={20} /></span>
    </div>

    {!codex && <GoalBar chatId={session.id} goal={goal} formOpen={goalForm} closeForm={() => { setGoalForm(false); inputRef.current?.focus() }} />}
    {relayed && <p className="ac-relayed" role="status">{t('Sent to the {name} chat.', { name: relayed })}</p>}
    <div className={`ac-box${dragging ? ' dragging' : ''}`} onDragOver={event => { if (draggingOwn(event) || Array.from(event.dataTransfer.items).some(item => item.kind === 'file')) { event.preventDefault(); setDragging(true) } }} onDragLeave={() => setDragging(false)} onDrop={event => void drop(event)}>
      {slashOpen && <div className="ac-slash" role="listbox" aria-label={t('Slash commands')}>
        {slashMatches.map((command, index) => <button key={command.name} role="option" aria-selected={index === slashIndex} className={index === slashIndex ? 'active' : ''} onMouseEnter={() => setSlashIndex(index)} onMouseDown={event => { event.preventDefault(); pickCommand(command) }}>
          <strong>/{command.name}</strong>{command.hint && <em>{command.hint}</em>}<span>{describeCommand(command)}</span>
        </button>)}
      </div>}
      {mentionOpen && <div className="ac-slash ac-mention" role="listbox" aria-label={t('Files and folders')}>
        {mentionMatches.map((item, index) => { if (item.chat) return <button key={`chat:${item.chat.id}`} role="option" aria-selected={index === mentionIndex} className={`ac-mention-chat${index === mentionIndex ? ' active' : ''}`} title={t('Send the message to the {name} chat', { name: item.chat.name })} onMouseEnter={() => setMentionIndex(index)} onMouseDown={event => { event.preventDefault(); pickMention(item) }}>
          <Icon name="chats" size={13} /><strong>{item.chat.name}</strong><span>{t('Chat · the message goes there')}</span>
        </button>
        const at = item.path.lastIndexOf('/'); return <button key={item.path} role="option" aria-selected={index === mentionIndex} className={index === mentionIndex ? 'active' : ''} title={item.path} onMouseEnter={() => setMentionIndex(index)} onMouseDown={event => { event.preventDefault(); pickMention(item) }}>
          <Icon name={item.folder ? 'folder' : 'files'} size={13} /><strong>{item.path.slice(at + 1)}{item.folder ? '/' : ''}</strong><span>{at > 0 ? item.path.slice(0, at) : ''}</span>
        </button> })}
      </div>}
      {attachments.length > 0 && <div className="ac-attachments">
        {attachments.map(item => <div key={item.path} className={`ac-attachment${item.preview ? ' image' : ''}`} title={item.path} draggable onDragStart={event => dragFiles(event, [item.path])}>
          {item.preview ? <img src={item.preview} alt={item.name} /> : <><Icon name="files" size={14} /><span>{item.name}</span></>}
          {item.preview && <button className="ac-mark" onClick={() => setMarking(item)} title={t('Mark up: arrows, circles and notes on the image')} aria-label={t('Mark up {name}', { name: item.name })}><Icon name="mockup" size={10} /></button>}
          <button onClick={() => removeAttachment(item.path)} title={t('Remove')} aria-label={t('Remove')}><Icon name="close" size={10} /></button>
        </div>)}
      </div>}
      <div className="ac-input-row">
        <textarea ref={inputRef} value={draft} rows={1} onFocus={() => rememberChat(session.id)} onChange={event => { setDraft(event.target.value); setSlashIndex(0); setRecall(null); setCaret(event.target.selectionStart) }} onSelect={event => setCaret(event.currentTarget.selectionStart)} onPaste={paste} onKeyDown={keyDown}
          className={ghost ? 'ghost' : undefined} title={ghost ? t('Press → to take the suggestion') : undefined}
          placeholder={ghost ? `${ghost}  →` : working ? t('{agent} is working… your message will wait in the queue', { agent: name }) : takeBack ? t('What should {agent} do instead? ↑ brings back the stopped message', { agent: name }) : t('Describe a task or ask a question')} />
        {working && (draft.trim() || attachments.length > 0) && <button className="ac-send" onClick={() => void submit()} title={t('Add to queue · Enter')} aria-label={t('Add to queue · Enter')}><Glyph name="enter" size={15} /></button>}
        {working ? <button className="ac-send stop" onClick={stop} title={t('Stop')} aria-label={t('Stop')}><Icon name="stop" size={12} /></button>
          : <button className="ac-send" onClick={() => void submit()} disabled={!draft.trim() && !attachments.length} title={t('Send · Enter')} aria-label={t('Send · Enter')}><Glyph name="enter" size={15} /></button>}
      </div>
    </div>

    <div className="ac-bar">
      <div className={`ac-anchor${menu === 'plus' || menu === 'connectors' || menu === 'skills' ? ' open' : ''}`}>
        <button className={`ac-tool${menu === 'plus' || menu === 'connectors' || menu === 'skills' ? ' active' : ''}`} onClick={() => setMenu(current => current === 'plus' || current === 'connectors' || current === 'skills' ? null : 'plus')} title={t('Add')} aria-label={t('Add')}><Icon name="plus" size={16} /></button>
        {menu === 'plus' && <div className="ac-pop left" role="menu">
          <button className="ac-item" onClick={attachFiles}><Icon name="attach" size={14} /><span>{t('Add files or photos')}</span><kbd>Ctrl+U</kbd></button>
          <button className="ac-item" onClick={() => setMenu('shots')}><Icon name="camera" size={14} /><span>{t('Choose from screenshots')}</span></button>
          <button className="ac-item" onClick={event => void captureArea(!event.shiftKey)} disabled={capturing}><Glyph name="snip" /><span>{t('Capture a screen area')}</span><kbd>Ctrl+Shift+S</kbd></button>
          <button className="ac-item" onClick={addFolder} disabled={codex} title={codex ? t('Codex works in one folder.') : undefined}><Icon name="folder" size={14} /><span>{t('Add folder')}</span></button>
          <button className="ac-item" onClick={() => { setMenu(null); setDraft('/'); setSlashClosed(''); inputRef.current?.focus() }} disabled={!commands.length} title={!commands.length ? t('The list appears after the first message.') : undefined}><Glyph name="slash" /><span>{t('Slash commands')}</span></button>
          <button className="ac-item" onClick={() => {
            setMenu(null)
            const next = draft + (draft && !/\s$/.test(draft) ? ' @' : '@')
            setDraft(next); setCaret(next.length); setMentionClosed('')
            window.requestAnimationFrame(() => { const element = inputRef.current; if (element) { element.focus(); element.setSelectionRange(next.length, next.length) } })
          }}><Icon name="files" size={14} /><span>{t('Mention a file')}</span><kbd>@</kbd></button>
          <button className="ac-item" onClick={() => {
            setMenu(null)
            const next = draft.startsWith('@') ? draft : `@${draft ? ` ${draft}` : ''}`
            setDraft(next); setCaret(1); setMentionClosed('')
            window.requestAnimationFrame(() => { const element = inputRef.current; if (element) { element.focus(); element.setSelectionRange(1, 1) } })
          }} disabled={!relayChats.length} title={t('Write @ and the chat name at the start: the message goes to that chat')}><Icon name="chats" size={14} /><span>{t('Send to another chat')}</span><kbd>@</kbd></button>
          {!codex && <button className="ac-item" onClick={() => { setMenu(null); setGoalForm(true) }} title={t('Claude Code /goal: the chat keeps working until the condition holds')}><Icon name="flag" size={14} /><span>{t('Set a goal')}</span><kbd>/goal</kbd></button>}
          {spinOff && <button className="ac-item" onClick={() => { setMenu(null); void submit(spinOff) }} disabled={!draft.trim() && !attachments.length} title={t('For work outside this chat: the message starts a new chat in the same folder')}><Icon name="compose" size={14} /><span>{t('Send in a new chat')}</span><kbd>Alt+Enter</kbd></button>}
          <div className="ac-sep" />
          <button className="ac-item" onClick={() => setMenu('connectors')}><Glyph name="plug" /><span>{t('Connectors')}</span><Glyph name="chevronRight" size={13} /></button>
          {!codex && <button className="ac-item" onClick={() => setMenu('skills')} disabled={!skills.length}><Icon name="skills" size={14} /><span>{t('Skills')}</span><Glyph name="chevronRight" size={13} /></button>}
        </div>}
        {menu === 'connectors' && <div className="ac-pop left wide" role="menu">
          <button className="ac-back" onClick={() => setMenu('plus')}><Glyph name="chevronLeft" size={13} />{t('Connectors')}</button>
          <div className="ac-scroll">
            {mcp?.length ? mcp.map(server => <div key={server.name} className="ac-item static"><i className={`ac-dot ${server.status}`} /><span>{server.name.replace(/^claude\.ai /, '')}</span><small>{t(statusLabels[server.status] || server.status)}</small></div>)
              : <p className="ac-note">{codex ? t('Codex lists its connections in its own settings.') : t('The list appears after the first message.')}</p>}
          </div>
          <div className="ac-sep" />
          <button className="ac-item" onClick={openMcpPanel}><Icon name="mcp" size={14} /><span>{t('Manage MCP connections')}</span></button>
        </div>}
        {menu === 'skills' && <div className="ac-pop left wide" role="menu">
          <button className="ac-back" onClick={() => setMenu('plus')}><Glyph name="chevronLeft" size={13} />{t('Skills')}</button>
          <div className="ac-scroll">{skills.map(skill => { const text = commandText(skill.name); return <button key={skill.name} className="ac-item two" onClick={() => { setMenu(null); setDraft(`/${skill.name} `); inputRef.current?.focus() }}><span><strong>{text?.title || `/${skill.name}`}</strong><small>{text ? `/${skill.name} · ${text.description}` : skill.description}</small></span></button> })}</div>
        </div>}
      </div>

      <button className={`ac-tool${capturing ? ' active' : ''}`} disabled={capturing} onClick={event => void captureArea(!event.shiftKey)}
        title={t('Capture a screen area into this chat · Click moves the Studio aside; Shift-click or Ctrl+Shift+S keeps it visible')} aria-label={t('Capture a screen area')}><Glyph name="snip" size={15} /></button>
      <div className={`ac-anchor${menu === 'phone' ? ' open' : ''}`}>
        <button className={`ac-tool ac-phone${phoneBusy || menu === 'phone' ? ' active' : ''}`} disabled={phoneBusy} onClick={() => void capturePhone()}
          title={t('Take a screenshot from the phone')} aria-label={t('Take a screenshot from the phone')}><Glyph name="phoneShot" size={15} /></button>
        {menu === 'phone' && <div className="ac-pop left" role="menu">
          <p className="ac-note">{t('Which phone?')}</p>
          {phones.map(phone => <button key={phone.serial} className="ac-item" role="menuitem" onClick={() => void capturePhone(phone.serial)}><Glyph name="phoneShot" /><span>{phone.model}</span></button>)}
        </div>}
      </div>
      <div className={`ac-anchor${menu === 'shots' ? ' open' : ''}`}>
        <button className={`ac-tool${menu === 'shots' ? ' active' : ''}`} onClick={() => toggle('shots')} title={t('Choose from screenshots')} aria-label={t('Choose from screenshots')}><Icon name="camera" size={15} /></button>
        {menu === 'shots' && <ScreenshotShelf attached={attachments.map(item => item.path)} add={paths => { setMenu(null); addPaths(paths).catch(reportError) }} />}
      </div>
      <button className="ac-tool" onMouseDown={event => event.preventDefault()} onClick={dictate}
        title={/Mac/.test(navigator.userAgent) ? t('Dictate into this box with macOS Dictation · press Fn twice; press Fn again to stop') : t('Dictate into this box with Windows voice typing · Win+H; click again to stop')} aria-label={t('Voice')}><Icon name="mic" size={15} /></button>

      <div className={`ac-anchor${menu === 'mode' ? ' open' : ''}`}>
        <button className={`ac-pill${settings.permissionMode === dangerMode ? ' danger' : ''}${menu === 'mode' ? ' active' : ''}`} onClick={() => toggle('mode')} title={`${t('Permission mode')} · Ctrl+Shift+M`}>
          {settings.permissionMode === dangerMode && <Glyph name="shield" size={12} />}{t(currentMode.label)}{autoFellBack && <sup>!</sup>}
        </button>
        {menu === 'mode' && <div className="ac-pop left wide" role="menu">
          <h4>{t('Mode')}</h4>
          {modes.map((mode, index) => <button key={mode.id} className={`ac-item two${settings.permissionMode === mode.id ? ' selected' : ''}`} data-digit={index + 1} onClick={() => choose({ permissionMode: mode.id })}>
            <span><strong>{t(mode.label)}</strong><small>{t(mode.detail)}</small></span>{settings.permissionMode === mode.id && <Glyph name="check" />}<kbd>{index + 1}</kbd>
          </button>)}
          {autoFellBack && <p className="ac-note warn">{t('This model cannot use automatic mode, so it asks every time.')}</p>}
          <div className="ac-sep" />
          <div className="ac-item static two danger-row"><span><strong>{codex ? t('Full access') : t('Skip permissions')}</strong><small>{codex ? t('Runs anything without asking') : t('Never asks; use only in folders you trust')}</small></span>
            {settings.permissionMode === dangerMode ? <button className="ac-mini" onClick={() => choose({ permissionMode: modes[0].id })}>{t('Turn off')}</button> : <button className="ac-mini danger" onClick={() => choose({ permissionMode: dangerMode })}>{t('Enable')}</button>}
          </div>
        </div>}
      </div>

      <span className="ac-spacer" />
      {working && <span className="ac-status"><i />{waiting ? t('Waiting for your approval') : t('Working')}</span>}

      <div className={`ac-anchor${menu === 'model' || menu === 'models' ? ' open' : ''}`}>
        <button className={`ac-pill plain${menu === 'model' || menu === 'models' ? ' active' : ''}`} onClick={() => setMenu(current => current === 'model' || current === 'models' ? null : 'model')} title={`${t('Model')} · Ctrl+Shift+I`}>{currentModelLabel}<Glyph name="chevronDown" size={12} /></button>
        {menu === 'model' && <div className="ac-pop right" role="menu">
          {featured.map((model, index) => <button key={model.id} title={model.description} className={`ac-item${settings.model === model.id ? ' selected' : ''}`} data-digit={index + 1} onClick={() => choose({ model: model.id })}>
            <span>{modelLabel(model)}</span>{settings.model === model.id && <Glyph name="check" />}<kbd>{index + 1}</kbd>
          </button>)}
          {!models.length && <p className="ac-note">{t('Loading models…')}</p>}
          <div className="ac-sep" />
          <button className={`ac-item${settings.model === 'auto' ? ' selected' : ''}`} title={t('Uses the model Claude Code recommends')} onClick={() => choose({ model: 'auto' })}><span>{t('Automatic')}{defaultModel && <small className="inline"> · {defaultModel.name}</small>}</span>{settings.model === 'auto' && <Glyph name="check" />}</button>
          {more.length > 0 && <button className={`ac-item${more.some(model => model.id === settings.model) ? ' selected' : ''}`} onClick={() => setMenu('models')}><span>{t('More models')}</span><Glyph name="chevronRight" size={13} /></button>}
          {ranOther && <p className="ac-note">{t('Last turn ran on {model}.', { model: prettyModel(modelName) })}</p>}
        </div>}
        {menu === 'models' && <div className="ac-pop right" role="menu">
          <button className="ac-back" onClick={() => setMenu('model')}><Glyph name="chevronLeft" size={13} />{t('More models')}</button>
          <div className="ac-scroll">{more.map((model, index) => <button key={model.id} title={model.description} className={`ac-item${settings.model === model.id ? ' selected' : ''}`} data-digit={index < 9 ? index + 1 : undefined} onClick={() => choose({ model: model.id })}>
            <span>{modelLabel(model)}</span>{settings.model === model.id && <Glyph name="check" />}{index < 9 && <kbd>{index + 1}</kbd>}
          </button>)}</div>
        </div>}
      </div>

      <div className={`ac-anchor${menu === 'effort' ? ' open' : ''}`}>
        <button className={`ac-pill plain${menu === 'effort' ? ' active' : ''}`} onClick={() => toggle('effort')} disabled={noEffort} title={noEffort ? t('This model has no thinking levels') : `${t('Thinking level')} · Ctrl+Shift+E`}>{noEffort ? '—' : t(effortLabels[settings.effort] || settings.effort)}</button>
        {menu === 'effort' && <div className="ac-pop right effort" role="dialog" aria-label={t('Thinking level')}>
          <div className="ac-effort-head"><span>{t('Effort')}</span><strong>{t(effortLabels[settings.effort] || settings.effort)}</strong><span title={t('More effort means deeper thinking: better results on hard work, but slower and it uses more of your limit.')}><Icon name="help" size={14} /></span></div>
          <div className="ac-effort-ends"><span>{t('Faster')}</span><span>{t('Smarter')}</span></div>
          <div className={`ac-slider${settings.effort === 'auto' ? ' auto' : ''}`} style={{ '--steps': levels.length - 1, '--at': effortIndex } as React.CSSProperties}>
            <div className="ac-track"><i />{levels.map((level, index) => <span key={level} style={{ left: `${levels.length > 1 ? index / (levels.length - 1) * 100 : 50}%` }} className={index <= effortIndex ? 'on' : ''} />)}</div>
            <input type="range" min={0} max={Math.max(0, levels.length - 1)} step={1} value={effortIndex} aria-label={t('Thinking level')} aria-valuetext={t(effortLabels[levels[effortIndex]] || levels[effortIndex])} onChange={event => configure({ effort: levels[Number(event.target.value)] })} />
          </div>
          <div className="ac-effort-labels">{levels.map((level, index) => <button key={level} style={{ left: `${levels.length > 1 ? index / (levels.length - 1) * 100 : 50}%` }} className={settings.effort === level ? 'selected' : ''} onClick={() => configure({ effort: level })}>{level === recommended ? t('Recommended') : ''}</button>)}</div>
          <button className={`ac-auto${settings.effort === 'auto' ? ' selected' : ''}`} onClick={() => configure({ effort: 'auto' })}><Glyph name={settings.effort === 'auto' ? 'check' : 'spark'} size={13} />{t('Automatic: let {agent} decide', { agent: name })}</button>
        </div>}
      </div>

      <div className={`ac-anchor${menu === 'usage' ? ' open' : ''}`}>
        <button className={`ac-tool${menu === 'usage' ? ' active' : ''}`} onClick={() => toggle('usage')} title={contextFraction != null ? t('Context {percent}% full', { percent: Math.round(contextFraction * 100) }) : t('Context and usage limits')} aria-label={t('Context and usage limits')}><Ring fraction={contextFraction} /></button>
        {menu === 'usage' && <div className="ac-pop right usage" role="dialog" aria-label={t('Context and usage limits')}>
          <div className="ac-usage-row"><span>{t('Context window')}</span><small>{context ? `${compact(context.used)} / ${compact(context.window)}` : '—'}</small></div>
          <Meter fraction={contextFraction || 0} />
          {!context && <p className="ac-note">{t('Shown after the first answer.')}</p>}
          {!!session.spend?.turns && <div className="ac-usage-row" title={t('An estimate at API prices; a subscription is not charged this amount.')}><span>{t('This chat')}</span><small>{session.spend.usd > 0 ? `≈ $${session.spend.usd.toFixed(2)} · ` : ''}{t('{tokens} tokens', { tokens: compact(session.spend.tokens) })}</small></div>}
          <div className="ac-sep" />
          <h4>{t('Plan usage limits')}</h4>
          {limits?.windows.length ? limits.windows.map(window => <div key={window.id} className="ac-limit">
            <div className="ac-usage-row"><strong>{t(limitLabels[window.id] || window.id)}</strong><small>{resetText(window.resetsAt)}</small><b>{Math.round(window.utilization * 100)}%</b></div>
            <Meter fraction={window.utilization} />
          </div>) : <p className="ac-note">{t('{agent} reports its limits during a chat.', { agent: name })}</p>}
          {limits && <p className="ac-note">{t('Updated {time}', { time: new Date(limits.at).toLocaleTimeString(document.documentElement.lang === 'en' ? 'en-GB' : 'tr-TR', { hour: '2-digit', minute: '2-digit' }) })}</p>}
        </div>}
      </div>
    </div>
    {/* The marked copy takes the original's place; the notes go into the message. */}
    {marking && <Annotator source={marking.path} draftScope={session.id} label={marking.name} close={() => setMarking(null)} done={() => setMarking(null)}
      marked={async result => {
        const original = marking
        const preview = await fileUrl(result.path) ?? undefined
        const notes = revisionBlock({ name: base(result.source), marked: result.path, source: result.source, notes: result.notes })
        setAttachments(current => current.map(item => item.path === original.path ? { path: result.path, name: base(result.path), preview, revisionNotes: notes } : item))
        if (original.preview?.startsWith('blob:')) URL.revokeObjectURL(original.preview)
        // The box shows only the notes; marking the image again puts the new notes where the old ones were.
        const shown = visibleNotes(notes), old = original.revisionNotes ? [original.revisionNotes, visibleNotes(original.revisionNotes)] : []
        setDraft(current => { const found = old.find(value => value && current.includes(value)); return found ? current.replace(found, shown) : addNotes(current, shown) })
        setMarking(null); inputRef.current?.focus()
      }} />}
  </div>
}
