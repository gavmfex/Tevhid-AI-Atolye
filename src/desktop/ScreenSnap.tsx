import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { api, captureRegion, desktopState, onServiceEvent, reportError, soloChat, surface, useDesktop } from './client'
import Annotator from './Annotator'
import { AgentLogo, Icon } from './Icons'
import ProjectMark from './ProjectMark'
import { useFileUrl } from './fileUrl'
import { claudeModes, codexModes } from './chatChoices'
import { addToChat, addToNewChat, lastChat, showChat } from './snapTarget'
import { atWork, chatActivityLabel, chatsByUse } from './chatActivity'
import { placeOf, type ChatPlace } from './chatProject'
import { relativeTime } from './chatChoices'
import { WORKNET_ID } from './workNetRoute'
import { closePreviews, fileName, listenChatDrops, listenPictureMenus, markable, onFileMenu, onSendToChat, topLayer, type FileMenuRequest } from './sendToChat'
import FileMenu from './FileMenu'
import type { AgentId, ChatSession } from './types'
import type { WorkspaceEntity } from '../types'
import { t } from '../i18n'

const NEW = 'new'
// A copied image is offered for this long; older ones are not news any more.
const CLIPBOARD_FRESH = 10 * 60_000
const SEEN_KEY = 'atolye.clipboard.seen'
const seenClipboard = () => { try { return Number(localStorage.getItem(SEEN_KEY)) || 0 } catch { return 0 } }
const markClipboard = (seq: number) => { try { localStorage.setItem(SEEN_KEY, String(seq)) } catch { /* yalnızca bu oturum */ } }
/** The chats a screenshot can go to: open agent chats (not plain PowerShell). */
const targets = (sessions: ChatSession[]) => sessions.filter(item => item.open !== false && item.agent !== 'shell')

const EFFORT_LABELS: Record<string, string> = { auto: 'Automatic', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Very high', max: 'Maximum', ultra: 'Ultra' }
type ModelOption = { id: string; name: string; isDefault?: boolean; efforts: string[]; noEffort?: boolean }
// The new chat's last agent, permission mode (per agent), model and thinking level, offered again next time (on this computer).
const NEW_KEY = 'atolye.snap.new'
const lastNew = (): { agent?: AgentId; modes?: Record<string, string>; model?: string; effort?: string } => { try { return JSON.parse(localStorage.getItem(NEW_KEY) || '{}') } catch { return {} } }
const models = new Map<AgentId, Promise<ModelOption[]>>()
const modelsOf = (agent: AgentId) => { if (!models.has(agent)) models.set(agent, api<ModelOption[]>(`/gui-models?agent=${agent}`).catch(() => { models.delete(agent); return [] })); return models.get(agent)! }

const PlaceMark = ({ place }: { place: ChatPlace }) => place.project ? <ProjectMark entity={place.project} small /> : <Icon name={place.scratch ? 'chats' : 'folder'} size={13} />

/** What should be done with the screenshot (or files sent from a screen with `files`), and where: a new chat
 * (agent, model, thinking level, project) or an open one. The user always stays on this screen; the note
 * afterwards offers "Go to chat". "Send" starts the work at once. */
function SnapPicker({ paths, files = false, close, done, markUp }: { paths: string[]; files?: boolean; close: () => void; done: (text: string, chat: string) => void; markUp: (chat: string, text: string) => void }) {
  const { sessions, selectedId, agents, settings, repo, scratch } = useDesktop()
  const path = paths[0]
  const picture = markable(path) || /\.svg$/i.test(path)
  const url = useFileUrl(picture ? path : '')
  // The chat in view on the Chats screen comes first; from another screen, the one last typed in.
  const inView = soloChat || (surface === 'chats' || window.location.hash.startsWith(`#/${WORKNET_ID}`) ? selectedId : null)
  const chats = chatsByUse(targets(sessions), inView || lastChat())
  const [remembered] = useState(lastNew)
  const [choice, setChoice] = useState(() => chats[0]?.id || NEW)
  const [text, setText] = useState('')
  const usable = agents.filter(item => item.available && item.id !== 'shell')
  const [agent, setAgent] = useState<AgentId>(() => [remembered.agent, settings.defaultAgent].find(id => usable.some(item => item.id === id)) ?? usable[0]?.id ?? settings.defaultAgent)
  const [model, setModel] = useState(remembered.model || 'auto')
  const [effort, setEffort] = useState(remembered.effort || 'auto')
  const [modes, setModes] = useState<Record<string, string>>(() => remembered.modes || {})
  const [list, setList] = useState<ModelOption[] | null>(null)
  const [cwd, setCwd] = useState(() => sessions.find(item => item.id === selectedId)?.cwd || repo)
  const [projects, setProjects] = useState<WorkspaceEntity[]>([])
  const [busy, setBusy] = useState(false)
  const [placeFilter, setPlaceFilter] = useState('')
  const [search, setSearch] = useState('')
  // Times are told from when the picker opened (as in ChatStart and ChatRewind), not re-read while rendering.
  const [now] = useState(() => Date.now())
  // Every chat with its place, the likeliest first; the filters only narrow this list.
  const placed = chats.map(item => ({ item, place: placeOf(item.cwd, projects, repo, scratch) }))
  const chatPlaces = new Map<string, { place: ChatPlace; count: number }>()
  for (const { place } of placed) chatPlaces.set(place.key, { place, count: (chatPlaces.get(place.key)?.count || 0) + 1 })
  // Chats without a project are few and easily lost: their filter is always last, where the eye finds it.
  const placeFilters = [...chatPlaces.values()].sort((a, b) => Number(a.place.scratch || false) - Number(b.place.scratch || false))
  const activePlace = chatPlaces.has(placeFilter) ? placeFilter : ''
  const query = search.trim().toLocaleLowerCase('tr')
  const shown = placed.filter(({ item, place }) => (!activePlace || place.key === activePlace) && (!query || `${item.name} ${place.title}`.toLocaleLowerCase('tr').includes(query)))
  // A chat the filters hide is not the one a message goes to: the first one shown takes its place.
  const isNew = choice === NEW
  const chat = isNew ? undefined : shown.find(({ item }) => item.id === choice)?.item || (activePlace || query ? shown[0]?.item : undefined)
  const request = text.trim()
  // A visual chat picks its model here; a terminal chat (the user's default view) uses the CLI's own.
  const visual = (agent === 'claude' ? settings.claudeView : agent === 'codex' ? settings.codexView : 'terminal') !== 'terminal'
  useEffect(() => { api<{ entities: WorkspaceEntity[] }>('/workspace').then(value => setProjects(value.entities.filter(item => item.project && item.status !== 'archived'))).catch(() => {}) }, [])
  useEffect(() => {
    if (!visual) return
    let live = true
    modelsOf(agent).then(value => { if (live) setList(value) })
    return () => { live = false; setList(null) }
  }, [agent, visual])
  const chosen = list?.find(item => item.id === model)
  const effortModel = chosen || list?.find(item => item.isDefault) || list?.[0]
  const levels = effortModel?.noEffort ? [] : effortModel?.efforts.length ? effortModel.efforts : []
  // A model or level the newly chosen agent does not have falls back to automatic.
  const pickedModel = list && !chosen ? 'auto' : model
  const pickedEffort = effort !== 'auto' && !levels.includes(effort) ? 'auto' : effort
  // The permission mode: a visual chat offers the agent's modes; a terminal chat asks in the CLI or skips permissions.
  const codex = agent === 'codex'
  const modeList = visual ? codex ? codexModes : claudeModes : [{ id: 'cli', label: 'CLI permissions', detail: '' }]
  const dangerMode = visual ? codex ? 'full-access' : 'bypassPermissions' : 'bypass'
  const saved = modes[`${agent}|${visual ? 'gui' : 'terminal'}`]
  const mode = saved && (saved === dangerMode || modeList.some(item => item.id === saved)) ? saved : settings.defaultBypass ? dangerMode : visual && !codex ? 'default' : modeList[0].id
  const pickMode = (value: string) => setModes(current => ({ ...current, [`${agent}|${visual ? 'gui' : 'terminal'}`]: value }))
  const places = [{ id: '', title: t('Workshop'), path: repo, entity: null as WorkspaceEntity | null }, ...projects.map(item => ({ id: item.id, title: item.title, path: item.project!.path, entity: item }))]
  if (!places.some(item => item.path.toLowerCase() === cwd.toLowerCase())) places.push({ id: 'current', title: cwd.split(/[\\/]/).filter(Boolean).pop() || cwd, path: cwd, entity: null })

  const deliver = async (submit: boolean) => {
    if (busy || (isNew && !usable.length) || (!isNew && !chat)) return
    setBusy(true)
    const options = { text: request, submit }
    try {
      let name = chat?.name || '', id = chat?.id || ''
      if (isNew) {
        const start = visual ? { permissionMode: mode, model: pickedModel, guiEffort: pickedEffort, bypass: mode === dangerMode } : { bypass: mode === dangerMode }
        const keptModes = Object.fromEntries(Object.entries(modes).filter(([, value]) => value !== 'plan'))
        try { localStorage.setItem(NEW_KEY, JSON.stringify({ agent, modes: keptModes, model: pickedModel, effort: pickedEffort })) } catch { /* yalnızca bu oturum */ }
        const made = await addToNewChat(agent, cwd, paths, options, start)
        name = made.name; id = made.id
      } else await addToChat(chat!.id, paths, options)
      done(t(submit ? 'Sent to "{chat}".' : 'Added to "{chat}". Send it from the chat.', { chat: name }), id)
    } catch (error) { reportError(error); setBusy(false) }
  }
  const deliverRef = useRef(deliver); useEffect(() => { deliverRef.current = deliver })
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close() }
      // Enter in the request sends it (Shift+Enter is a new line).
      else if (event.key === 'Enter' && !event.shiftKey && event.target instanceof HTMLTextAreaElement && event.target.closest('.snap-picker')) { event.preventDefault(); void deliverRef.current(true) }
    }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [close])
  const cannot = (isNew && !usable.length) || (!isNew && !chat)

  const label = files ? paths.length > 1 ? t('{count} files', { count: paths.length }) : fileName(path) : t('Studio screenshot')
  return createPortal(<div className="desk-scrim snap-layer" onClick={close}><div className="desk-dialog snap-picker" role="dialog" aria-label={files ? t('Send to a chat') : t('Where should the screenshot go?')} onClick={event => event.stopPropagation()}>
    <div className="desk-dialog-heading"><div><span className="desk-eyebrow" title={paths.join('\n')}>{label}</span><h2>{t('What should be done?')}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>
    <div className="snap-picker-top">
      <div className="snap-picker-shot">{!picture ? <span className="snap-picker-files">{paths.slice(0, 4).map(item => <span key={item} title={item}><Icon name="files" size={13} />{fileName(item)}</span>)}{paths.length > 4 && <small>+{paths.length - 4}</small>}</span> : url ? <img src={url} alt={label} /> : <span className="desk-muted">{t('Loading…')}</span>}{picture && paths.length > 1 && <small className="snap-picker-more">+{paths.length - 1}</small>}</div>
      <label className="snap-picker-text">
        <textarea aria-label={t('What should be done?')} autoFocus maxLength={20000} value={text} onChange={event => setText(event.target.value)} placeholder={t('Write what should be done with this image…')} />
        <small>{t('Enter sends · Shift+Enter new line')}</small>
      </label>
    </div>

    <div className="snap-seg" role="tablist" aria-label={t('Where should the screenshot go?')}>
      <button type="button" role="tab" aria-selected={isNew} onClick={() => setChoice(NEW)}><Icon name="plus" size={14} />{t('New chat')}</button>
      <button type="button" role="tab" aria-selected={!isNew} disabled={!chats.length} onClick={() => setChoice(chats[0].id)}><Icon name="chats" size={14} />{t('An open chat')}{chats.length > 0 && <small>{chats.length}</small>}</button>
    </div>

    {isNew ? <div className="snap-opts">
      <div className="snap-row"><span>{t('Agent')}</span><div className="snap-chips">
        {usable.map(item => <button type="button" key={item.id} aria-pressed={agent === item.id} className="snap-chip agent" style={{ '--agent-color': item.color } as CSSProperties} onClick={() => setAgent(item.id)}><AgentLogo agent={item.id} size={16} />{item.label}</button>)}
      </div></div>
      <div className="snap-row"><span>{t('Mode')}</span><div className="snap-chips">
        {modeList.map(item => <button type="button" key={item.id} aria-pressed={mode === item.id} className="snap-chip" onClick={() => pickMode(item.id)} title={item.detail ? t(item.detail) : undefined}>{t(item.label)}</button>)}
        <button type="button" aria-pressed={mode === dangerMode} className="snap-chip danger" onClick={() => pickMode(dangerMode)} title={codex && visual ? t('Runs anything without asking') : t('Never asks; use only in folders you trust')}>{codex && visual ? t('Full access') : t('Skip permissions')}</button>
      </div></div>
      {visual && <div className="snap-row"><span>{t('Model')}</span><div className="snap-chips">
        {!list ? <span className="snap-loading">{t('Loading models…')}</span> : <>
          <button type="button" aria-pressed={pickedModel === 'auto'} className="snap-chip" onClick={() => setModel('auto')} title={t('The agent\'s default model')}>{t('Automatic')}{list.find(item => item.isDefault) && <small>{list.find(item => item.isDefault)!.name}</small>}</button>
          {list.map(item => <button type="button" key={item.id} aria-pressed={pickedModel === item.id} className="snap-chip" onClick={() => setModel(item.id)}>{item.name}</button>)}
        </>}
      </div></div>}
      {visual && levels.length > 0 && <div className="snap-row"><span>{t('Thinking level')}</span><div className="snap-chips">
        {['auto', ...levels].map(level => <button type="button" key={level} aria-pressed={pickedEffort === level} className="snap-chip" onClick={() => setEffort(level)}>{t(EFFORT_LABELS[level] || level)}</button>)}
      </div></div>}
      <div className="snap-row"><span>{t('Project')}</span><div className="snap-chips">
        {places.map(item => <button type="button" key={item.id || 'workshop'} aria-pressed={cwd.toLowerCase() === item.path.toLowerCase()} className="snap-chip" onClick={() => setCwd(item.path)} title={item.path}>{item.entity ? <ProjectMark entity={item.entity} small /> : <Icon name="folder" size={13} />}{item.title}</button>)}
      </div></div>
    </div> : <>
      <div className="snap-picker-filters">
        <input type="search" aria-label={t('Search chats')} placeholder={t('Search chats')} value={search} onChange={event => setSearch(event.target.value)} />
        {placeFilters.length > 1 && <div className="snap-chips" role="group" aria-label={t('Filter by project')}>
          <button type="button" aria-pressed={!activePlace} className="snap-chip" onClick={() => setPlaceFilter('')}>{t('All')}<small>{chats.length}</small></button>
          {placeFilters.map(({ place, count }) => <button type="button" key={place.key} aria-pressed={activePlace === place.key} className="snap-chip" onClick={() => setPlaceFilter(place.key)} title={place.path}><PlaceMark place={place} />{place.title}<small>{count}</small></button>)}
        </div>}
      </div>
      <div className="snap-picker-list" role="radiogroup" aria-label={t('Chats')}>
        {shown.map(({ item, place }) => <button type="button" key={item.id} role="radio" aria-checked={chat?.id === item.id} className={chat?.id === item.id ? 'selected' : ''} onClick={() => setChoice(item.id)}>
          <AgentLogo agent={item.agent} size={15} /><span>{item.name}<small>{item.id === selectedId ? t('Current chat') : item.id === lastChat() ? t('Last used') : atWork(item) ? chatActivityLabel(item) : item.lastInputAt ? relativeTime(item.lastInputAt, now) : ''}</small></span>
          {!activePlace && <small className="snap-picker-place" title={place.path}><PlaceMark place={place} />{place.title}</small>}
        </button>)}
        {!shown.length && <p className="snap-picker-none">{t('No chat found')}</p>}
      </div>
    </>}

    <div className="snap-picker-actions">
      <span className="snap-spacer" />
      <button type="button" className="desk-secondary" onClick={close} title={files ? undefined : t('It stays in Screenshots.')}>{files ? t('Cancel') : t('Just save')}</button>
      {paths.length === 1 && markable(path) && <button type="button" className="desk-secondary" disabled={busy} onClick={() => markUp(chat?.id || '', request)}>{t('Mark up first')}</button>}
      <button type="button" className="desk-secondary" disabled={busy || cannot} onClick={() => void deliver(false)} title={t('Put it in the message box; you send it from the chat.')}>{t('Only add')}</button>
      <button type="button" className="desk-primary" disabled={busy || cannot} onClick={() => void deliver(true)}>{busy ? t('Sending…') : isNew ? t('Start and send') : t('Send')}<kbd>Enter</kbd></button>
    </div>
  </div></div>, topLayer())
}

/**
 * Screenshots outside a message box. Ctrl+Shift+S anywhere in the window (a message box takes the image
 * itself), Ctrl+Alt+S from any program (the service shows the window and sends 'snap-pick'),
 * and an image copied to the clipboard (e.g. Win+Shift+S) offered when the user comes back.
 */
export default function ScreenSnap() {
  const [shot, setShot] = useState<string | null>(null)
  // Files sent from a screen's right-click menu (sendToChat.tsx) rather than a fresh screenshot.
  const [sending, setSending] = useState<string[] | null>(null)
  const [menu, setMenu] = useState<FileMenuRequest | null>(null)
  const [marking, setMarking] = useState<{ path: string; chat: string; text: string; file?: boolean } | null>(null)
  // The short note after a send; with `chat` it offers "Go to chat", the only way from here to the Chats screen.
  const [note, setNote] = useState<{ text: string; chat?: string } | null>(null)
  const [offer, setOffer] = useState<{ seq: number; at: string } | null>(null)
  const clipboard = useRef<{ seq: number; at: string } | null>(null)
  const busy = useRef(false)
  const open = !!shot || !!marking || !!sending

  useEffect(() => {
    const offMenu = onFileMenu(setMenu)
    const offSend = onSendToChat(({ paths, markUp }) => {
      setMenu(null); setShot(null)
      if (markUp) { closePreviews(); setSending(null); setMarking({ path: paths[0], chat: '', text: '', file: true }) } else { setMarking(null); setSending(paths) }
    })
    const offPictures = listenPictureMenus()
    const offDrops = listenChatDrops((chat, paths, id) => setNote({ text: t(paths.length > 1 ? '{count} files added to "{chat}". Send them from the chat.' : 'Added to "{chat}". Send it from the chat.', { chat, count: paths.length }), chat: id }))
    return () => { offMenu(); offSend(); offPictures(); offDrops() }
  }, [])

  useEffect(() => {
    const snap = () => {
      if (busy.current || open) return
      busy.current = true
      captureRegion(false).then(saved => { if (!('cancelled' in saved)) setShot(saved.path) }, reportError).finally(() => { busy.current = false })
    }
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !event.ctrlKey || !event.shiftKey || event.altKey || event.key.toLowerCase() !== 's') return
      event.preventDefault(); snap()
    }
    // A card or report open in a frame keeps the keys; report-chrome.mjs forwards the shortcut from there.
    const message = (event: MessageEvent) => {
      if (event.data?.type === 'mak:snap' && event.origin === new URL(desktopState().contentBase || location.origin, location.href).origin) snap()
    }
    window.addEventListener('keydown', key)
    window.addEventListener('message', message)
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('message', message) }
  }, [open])

  // Offer a copied image while it is fresh, in the window the user is looking at.
  useEffect(() => {
    const consider = () => {
      const image = clipboard.current
      if (!image || !document.hasFocus() || image.seq === seenClipboard() || Date.now() - Date.parse(image.at) > CLIPBOARD_FRESH) { setOffer(null); return }
      setOffer(image)
    }
    api<{ clipboardImage: { seq: number; at: string } | null }>('/screen-keys').then(value => { clipboard.current = value.clipboardImage }).catch(() => {})
    const off = onServiceEvent(event => {
      if (event.type === 'clipboard-image' && event.seq !== undefined && event.at) { clipboard.current = { seq: event.seq, at: event.at }; consider() }
      if (event.type === 'snap-pick' && event.path && event.surface === surface) { setMarking(null); setShot(event.path) }
    })
    // Pasting it somewhere is an answer too.
    const pasted = () => { if (clipboard.current) markClipboard(clipboard.current.seq); setOffer(null) }
    const blur = () => setOffer(null)
    window.addEventListener('focus', consider)
    window.addEventListener('blur', blur)
    window.addEventListener('paste', pasted, true)
    return () => { off(); window.removeEventListener('focus', consider); window.removeEventListener('blur', blur); window.removeEventListener('paste', pasted, true) }
  }, [])
  useEffect(() => { if (!note) return; const timer = window.setTimeout(() => setNote(null), note.chat ? 7000 : 5000); return () => window.clearTimeout(timer) }, [note])

  const takeClipboard = async () => {
    if (!offer) return
    markClipboard(offer.seq); setOffer(null)
    try { const saved = await api<{ path: string }>('/clipboard-image', {}); setMarking(null); setShot(saved.path) } catch (error) { reportError(error) }
  }
  const dismissClipboard = () => { if (offer) markClipboard(offer.seq); setOffer(null) }

  return <>
    {menu && <FileMenu request={menu} close={() => setMenu(null)} done={(text, chat) => setNote({ text, chat })} />}
    {sending && !marking && <SnapPicker paths={sending} files close={() => setSending(null)} done={(text, chat) => { setSending(null); setNote({ text, chat }) }} markUp={(chat, text) => { closePreviews(); setMarking({ path: sending[0], chat, text, file: true }) }} />}
    {shot && !marking && <SnapPicker paths={[shot]} close={() => { setShot(null); setNote({ text: t('Saved in Screenshots.') }) }} done={(text, chat) => { setShot(null); setNote({ text, chat }) }} markUp={(chat, text) => setMarking({ path: shot, chat, text })} />}
    {marking && <Annotator source={marking.path} label={marking.file ? fileName(marking.path).replace(/\.[^.]+$/, '') : t('Studio screenshot')} initialChat={marking.chat} initialNote={marking.text} close={() => { setMarking(null); setShot(null); setSending(null); if (!marking.file) setNote({ text: t('Saved in Screenshots.') }) }}
      done={result => { setMarking(null); setShot(null); setSending(null); setNote({ text: result.chat ? t(result.submitted ? 'Sent to "{chat}".' : 'Added to "{chat}". Send it from the chat.', { chat: result.chat }) : t('Saved to the task "{task}".', { task: result.task || '' }) }) }} />}
    {offer && !open && <div className="clipboard-offer" role="status">
      <Icon name="camera" size={15} /><span>{t('You copied an image.')}</span>
      <button type="button" className="desk-primary" onClick={() => void takeClipboard()}>{t('Add it to a chat')}</button>
      <button type="button" className="desk-icon" onClick={dismissClipboard} aria-label={t('Dismiss')} title={t('Dismiss')}><Icon name="close" size={14} /></button>
    </div>}
    {note && <div className="screen-snap-note" role="status">{note.text}{note.chat && <button type="button" onClick={() => { showChat(note.chat!); setNote(null) }}>{t('Go to chat')}</button>}</div>}
  </>
}
