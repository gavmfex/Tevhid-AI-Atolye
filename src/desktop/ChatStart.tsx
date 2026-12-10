import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { api, pickFiles, pickFolder, queueDraft, reportError, selectChat, uploadAttachment, uploadImage, useDesktop } from './client'
import type { AgentId, ChatSession, WorkType } from './types'
import type { ModelOption } from './AgentComposer'
import { claudeModes, codexModes, effortLabels, modelsOf, relativeTime } from './chatChoices'
import type { NewChatRequest } from './dock'
import { AgentLogo, BrandMark, Icon } from './Icons'
import ProjectMark from './ProjectMark'
import { openTool } from './WorkSidebar'
import { WORK_TYPE_AI_PROMPT, WORK_TYPES_ABOUT, WORK_TYPES_HOW, workTypeMessage, workTypesEmpty } from './workTypes'
import ToolNamesInput from './ToolNamesInput'
import { PlaceGlyph } from './projectGlyphs'
import SessionLogo from './SessionLogo'
import { chatPhase } from './chatActivity'
import { putChatInFolder } from './chatFolders'
import { placeOf, useChatProjects, type ChatPlace } from './chatProject'
import { fileUrl } from './fileUrl'
import ScreenshotShelf from './ScreenshotShelf'
import { t } from '../i18n'
import './agent-composer.css'
import './chat-start.css'
import { draggedPaths, draggingOwn, takeDragged } from './sendToChat'
import { clearStartDraft, keepStartDraft, startDraft, type StartChoices, type StartSlot } from './chatStartDraft'

// The new-chat screen, laid out like Claude Code's new session: no form, the message box itself.
// Where the chat works (a project, the Workshop, no project, any folder), the agent and its view,
// the permission mode, model and thinking level sit around the box, set to the last choices; the
// first message starts the chat. The place's latest chats wait underneath, to carry one on instead.

type Attachment = { path: string; name: string; preview?: string }
type Menu = 'place' | 'mode' | 'model' | 'effort' | 'branch' | 'shots'
type Branches = { repo: boolean; branch?: string | null; branches?: string[] }
const CHOICES_KEY = 'atolye.newChat'
// Only a mode the user picked is kept (2026-11-24). Earlier versions kept every start's mode, so the old default
// (asking for approval) stuck to each folder; those are dropped once and the Settings default (full access) applies.
const MODES_VERSION = 2
const pickedModes = (value: StartChoices): StartChoices => value.modesVersion === MODES_VERSION ? value : { ...value, modes: {}, folderModes: {}, modesVersion: MODES_VERSION }
const lastChoices = (): StartChoices => { try { return pickedModes(JSON.parse(localStorage.getItem(CHOICES_KEY) || '{}') || {}) } catch { return pickedModes({}) } }
const keepChoices = (value: StartChoices) => { try { localStorage.setItem(CHOICES_KEY, JSON.stringify({ ...value, modesVersion: MODES_VERSION })) } catch { /* yalnızca bu oturum */ } }
const IMAGE = /\.(png|jpe?g|gif|webp|bmp)$/i
const base = (value: string) => value.split(/[\\/]/).filter(Boolean).pop() || value
const touched = (item: ChatSession) => item.updatedAt || item.lastOutputAt || item.createdAt
const newestFirst = (a: ChatSession, b: ChatSession) => String(touched(b)).localeCompare(String(touched(a)))
const quoted = (path: string) => /\s/.test(path) ? `"${path}"` : path
const Check = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>
const Chevron = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
// The permission and thinking pills both may read "Automatic": a shield and a spark tell them apart.
const Mark = ({ path }: { path: string }) => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
const shield = 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z', spark = 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18'

export default function ChatStart({ slot, request, close, choose, started, stay }: {
  /** Which chat column's unsent screen this is. */
  slot: StartSlot
  request: NewChatRequest
  /** Clears the screen and goes back to the open chat; null when there is none. */
  close: (() => void) | null
  choose: (id: string) => void
  /** The new chat is open: the screen gives way to it (`id`: the chat it started). */
  started: (id?: string) => void
  /** On another screen (Ultra Takip's panel): the chat starts without the Chats screen being shown, and only a new chat starts here. */
  stay?: boolean
}) {
  const { agents, settings, sessions, selectedId, repo, scratch, connected } = useDesktop()
  const projects = useChatProjects()
  // The screen as it was left; a request for another folder moves it there.
  const [saved] = useState(() => startDraft(slot))
  const moved = !!request.cwd && request.cwd !== saved?.asked
  const [choices] = useState(() => saved?.choices ? pickedModes(saved.choices) : lastChoices())
  const usable = agents.filter(item => item.available)
  const [agent, setAgent] = useState<AgentId>(() => [request.agent as AgentId | undefined, choices.agent, settings.defaultAgent].find((id): id is AgentId => !!id && usable.some(item => item.id === id)) ?? usable[0]?.id ?? settings.defaultAgent)
  // A new chat opens where the user is working: the asked folder, else the open chat's place.
  const [cwd, setCwd] = useState(() => (!moved && saved?.cwd) || request.cwd || sessions.find(item => item.id === selectedId)?.cwd || repo)
  const [views, setViews] = useState<Record<string, 'gui' | 'terminal'>>(() => saved?.views || {})
  const [modes, setModes] = useState<Record<string, string>>(() => choices.modes || {})
  const [folderModes, setFolderModes] = useState<Record<string, string>>(() => choices.folderModes || {})
  const [modelChoice, setModelChoice] = useState<Record<string, string>>(() => choices.models || {})
  const [effortChoice, setEffortChoice] = useState<Record<string, string>>(() => choices.efforts || {})
  const [bypass, setBypass] = useState(() => saved?.bypass ?? settings.defaultBypass)
  const [list, setList] = useState<ModelOption[] | null>(null)
  const [draft, setDraft] = useState(() => request.text || saved?.text || '')
  const [error, setError] = useState('')
  const [workType, setWorkType] = useState(saved?.workType || '')
  const [skill, setSkill] = useState(saved?.skill || '')
  const [mcp, setMcp] = useState<string[] | undefined>(saved?.mcp)
  const [guideContext, setGuideContext] = useState({ cwd: '', guide: '', found: false })
  const guideRef = useRef(saved?.guide || '')
  useEffect(() => {
    let live = true
    api<{ guide: string; found: boolean }>(`/work-types/context?cwd=${encodeURIComponent(cwd)}`).then(value => {
      if (!live) return
      const previous = guideRef.current
      if (previous && previous !== value.guide) setDraft(text => text.split(previous).join(value.guide))
      guideRef.current = value.guide
      setGuideContext({ ...value, cwd })
    }, error => { if (live) setError(error instanceof Error ? error.message : String(error)) })
    return () => { live = false }
  }, [cwd])
  const [attachments, setAttachments] = useState<Attachment[]>(() => saved?.attachments || [])
  const [dragging, setDragging] = useState(false)
  const [menu, setMenu] = useState<Menu | null>(null)
  const [placeQuery, setPlaceQuery] = useState('')
  const [resuming, setResuming] = useState(false)
  const [resumeId, setResumeId] = useState('')
  // Claude Code conversations started outside (a terminal) in this place, to continue without copying an ID.
  const [outside, setOutside] = useState<{ id: string; cwd: string; title: string; last: string; updatedAt: string }[] | null>(null)
  useEffect(() => { if (resuming && agent === 'claude' && !outside) api<{ conversations: NonNullable<typeof outside> }>('/claude-conversations').then(value => setOutside(value.conversations), () => setOutside([])) }, [resuming, agent, outside])
  const [busy, setBusy] = useState(false)
  const [now] = useState(() => Date.now())
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  const codex = agent === 'codex', shell = agent === 'shell'
  const canChat = agent === 'claude' || codex
  const view = canChat ? views[agent] || ((codex ? settings.codexView : settings.claudeView) === 'terminal' ? 'terminal' : 'gui') : 'terminal'
  const visual = view === 'gui'
  const modeList = codex ? codexModes : claudeModes
  const dangerMode = codex ? 'full-access' : 'bypassPermissions'
  const folderKey = `${agent}|${placeOf(cwd, projects, repo, scratch).key}`
  const savedMode = folderModes[folderKey] ?? modes[agent]
  const pickWorkType = (type: WorkType) => {
    setWorkType(type.id); setAgent(type.agent); setSkill(type.skill); setMcp([...type.mcp])
    setViews(current => ({ ...current, [type.agent]: 'gui' }))
    setModelChoice(current => ({ ...current, [type.agent]: type.model }))
    setEffortChoice(current => ({ ...current, [type.agent]: type.effort }))
    setModes(current => ({ ...current, [type.agent]: type.permissionMode }))
    const key = `${type.agent}|${placeOf(cwd, projects, repo, scratch).key}`
    setFolderModes(current => ({ ...current, [key]: type.permissionMode }))
    setBypass(['full-access', 'bypassPermissions'].includes(type.permissionMode))
    setDraft(workTypeMessage(type, guideContext.guide)); setMenu(null); input.current?.focus()
  }
  const pickMode = (value: string) => { setModes(current => ({ ...current, [agent]: value })); setFolderModes(current => ({ ...current, [folderKey]: value })) }
  const mode = savedMode && (savedMode === dangerMode || modeList.some(item => item.id === savedMode)) ? savedMode : settings.defaultBypass ? dangerMode : codex ? 'auto' : 'default'
  const currentMode = mode === dangerMode ? { label: codex ? 'Full access' : 'Skip permissions' } : modeList.find(item => item.id === mode) || modeList[0]
  useEffect(() => {
    if (!visual) return
    let live = true
    void modelsOf(agent).then(value => { if (live) setList(value) })
    return () => { live = false; setList(null) }
  }, [agent, visual])
  const wantedModel = modelChoice[agent] || 'auto'
  const chosen = list?.find(item => item.id === wantedModel)
  // A model or level the agent does not offer falls back to automatic.
  const model = list && !chosen ? 'auto' : wantedModel
  const defaultModel = list?.find(item => item.isDefault)
  const effortModel = chosen || defaultModel || list?.[0]
  const levels = effortModel?.noEffort ? [] : effortModel?.efforts || []
  const wantedEffort = effortChoice[agent] || 'auto'
  const effort = wantedEffort !== 'auto' && !levels.includes(wantedEffort) ? 'auto' : wantedEffort

  // ── Places: no project, the Workshop, the projects, then other folders chats worked in ──
  const place = placeOf(cwd, projects, repo, scratch)
  const placeData = useMemo(() => {
    const where = (folder: string) => placeOf(folder, projects, repo, scratch)
    const counts = new Map<string, number>()
    for (const item of sessions) { const key = where(item.cwd).key; counts.set(key, (counts.get(key) || 0) + 1) }
    const fixed: ChatPlace[] = []
    for (const item of [...(scratch ? [where(scratch)] : []), where(repo), ...projects.map(entity => where(entity.project!.path))]) if (!fixed.some(other => other.key === item.key)) fixed.push(item)
    const folders: ChatPlace[] = []
    for (const item of [...sessions].sort(newestFirst).map(chat => where(chat.cwd))) if (!item.project && !item.scratch && ![...fixed, ...folders].some(other => other.key === item.key)) folders.push(item)
    return { counts, fixed, folders: folders.slice(0, 5) }
  }, [sessions, projects, repo, scratch])
  const known = [...placeData.fixed, ...placeData.folders]
  // A folder picked with "Choose a folder…" stays on the list while it is the choice.
  const folders = known.some(item => item.key === place.key) ? placeData.folders : [place, ...placeData.folders]
  const q = placeQuery.trim().toLocaleLowerCase('tr')
  const matches = (item: ChatPlace) => !q || `${item.title} ${item.path}`.toLocaleLowerCase('tr').includes(q)
  const here = sessions.filter(item => placeOf(item.cwd, projects, repo, scratch).key === place.key).sort(newestFirst).slice(0, 4)
  const pickPlace = (path: string) => { setCwd(path); setMenu(null); setPlaceQuery(''); setWorktree(null); input.current?.focus() }
  // In a Git repository: the branch it is on, or a separate copy (worktree) on a new branch from a chosen one.
  const [git, setGit] = useState<Branches | null>(null)
  const [worktree, setWorktree] = useState<{ base: string } | null>(() => moved ? null : saved?.worktree || null)
  useEffect(() => {
    let live = true
    const timer = window.setTimeout(() => { api<Branches>(`/branches?cwd=${encodeURIComponent(cwd)}`).then(value => { if (live) setGit(value) }, () => { if (live) setGit(null) }) }, 150)
    return () => { live = false; clearTimeout(timer) }
  }, [cwd])
  const browse = () => { setMenu(null); pickFolder(cwd).then(path => { if (path) setCwd(path); input.current?.focus() }).catch(reportError) }

  useEffect(() => {
    keepStartDraft(slot, {
      text: draft, workType, skill, mcp, guide: guideContext.guide || guideRef.current, attachments: attachments.map(({ path, name }) => ({ path, name })), cwd, asked: request.cwd, views, bypass, worktree,
      choices: { agent, modes, folderModes, models: modelChoice, efforts: effortChoice, modesVersion: MODES_VERSION },
    })
  }, [slot, draft, workType, skill, mcp, guideContext.guide, attachments, cwd, request.cwd, views, bypass, worktree, agent, modes, folderModes, modelChoice, effortChoice])

  // ── Attachments: a screenshot the chat was opened for, pasted images, picked or dropped files ──
  // Previews do not outlive the screen; the kept images get theirs again.
  useEffect(() => {
    const images = saved?.attachments.filter(item => IMAGE.test(item.path)) || []
    if (!images.length) return
    let live = true
    void Promise.all(images.map(async item => [item.path, await fileUrl(item.path)] as const)).then(found => {
      if (live) setAttachments(current => current.map(item => ({ ...item, preview: item.preview || found.find(([path]) => path === item.path)?.[1] || undefined })))
    })
    return () => { live = false }
  }, [saved])
  useEffect(() => {
    if (!request.attach?.length) return
    let live = true
    void Promise.all(request.attach.map(async path => ({ path, name: base(path), preview: IMAGE.test(path) ? await fileUrl(path) ?? undefined : undefined }))).then(items => {
      if (live) setAttachments(current => [...current, ...items.filter(item => !current.some(entry => entry.path === item.path))])
    })
    return () => { live = false }
  }, [request.attach])
  const shown = useRef(attachments)
  useEffect(() => { shown.current = attachments })
  useEffect(() => () => shown.current.forEach(item => item.preview?.startsWith('blob:') && URL.revokeObjectURL(item.preview)), [])
  const addPaths = async (paths: string[]) => {
    const items = await Promise.all(paths.map(async path => ({ path, name: base(path), preview: IMAGE.test(path) ? await fileUrl(path) ?? undefined : undefined })))
    setAttachments(current => [...current, ...items.filter(item => !current.some(entry => entry.path === item.path))])
    input.current?.focus()
  }
  const addFiles = async (files: File[]) => {
    try {
      for (const file of files) {
        const image = file.type.startsWith('image/')
        const saved = image ? await uploadImage(file) : await uploadAttachment(file)
        setAttachments(current => [...current, { path: saved.path, name: saved.name || file.name, preview: image ? URL.createObjectURL(file) : undefined }])
      }
    } catch (error) { reportError(error) }
  }
  const attachFiles = () => { pickFiles().then(paths => addPaths(paths)).catch(reportError) }
  const removeAttachment = (path: string) => setAttachments(current => { const item = current.find(entry => entry.path === path); if (item?.preview?.startsWith('blob:')) URL.revokeObjectURL(item.preview); return current.filter(entry => entry.path !== path) })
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
      const paths = detail.phase === 'drop' && inside ? detail.paths?.length ? detail.paths : takeDragged() : []
      if (paths.length) addPathsRef.current(paths).catch(reportError)
    }
    window.addEventListener('atolye-file-drop', nativeDrop)
    return () => window.removeEventListener('atolye-file-drop', nativeDrop)
  }, [])

  useEffect(() => { const element = input.current; if (element) { element.focus(); element.setSelectionRange(element.value.length, element.value.length) } }, [])
  useEffect(() => { const element = input.current; if (element) { element.style.height = 'auto'; element.style.height = `${Math.min(260, element.scrollHeight)}px` } }, [draft])
  // Menus close on a click elsewhere or Escape (which then leaves the screen open).
  useEffect(() => {
    if (!menu) return
    const down = (event: MouseEvent) => { if (!(event.target as Element).closest?.('.ac-anchor.open')) setMenu(null) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setMenu(null); input.current?.focus() } }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true) }
  }, [menu])

  // ── Start ──
  const text = draft.trim()
  const available = usable.some(item => item.id === agent)
  // A visual chat starts with its first message (or a conversation to resume); a terminal opens as it is.
  const ready = connected && available && !busy && (!visual || !!text || attachments.length > 0 || !!resumeId.trim())
  async function start() {
    if (!ready) return
    setBusy(true); setError('')
    const paths = attachments.map(item => item.path)
    const message = [text, paths.map(quoted).join('\n')].filter(Boolean).join('\n\n')
    try {
      const session = await api<ChatSession>('/sessions', {
        agent, cwd, view, ...(workType ? { workType, mcpAllow: mcp } : {}), resumeId: resumeId.trim() || undefined, ...(scratch && cwd === scratch ? { scratch: true } : {}),
        ...(visual ? { permissionMode: mode, model, guiEffort: effort, bypass: mode === dangerMode } : { bypass: !shell && bypass }),
        ...(worktree && git?.repo ? { worktree: { base: worktree.base, name: text.split('\n')[0].slice(0, 40) } } : {}),
        ...(stay ? { focus: false } : {}),
      })
      const keptModes = Object.fromEntries(Object.entries(modes).filter(([, value]) => value !== 'plan'))
      const keptFolders = Object.fromEntries(Object.entries(folderModes).filter(([, value]) => value !== 'plan').slice(-200))
      keepChoices({ agent, modes: keptModes, folderModes: keptFolders, models: { ...modelChoice, ...(visual ? { [agent]: model } : {}) }, efforts: { ...effortChoice, ...(visual ? { [agent]: effort } : {}) } })
      api('/settings', { defaultAgent: agent, ...(visual || shell ? {} : { defaultBypass: bypass }) }).catch(reportError)
      if (request.folder) putChatInFolder(session.id, request.folder)
      clearStartDraft(slot)
      if (!stay) selectChat(session.id)
      // A message that could not be sent waits in the new chat's box.
      if (visual && message) await api(`/gui/${session.id}/send`, { text: message }).catch(error => { queueDraft(session.id, message); reportError(error) })
      else if (!visual && message) api(`/sessions/${session.id}/snap`, { paths, text, submit: !!text }).catch(reportError)
      started(session.id)
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false) }
  }
  const keyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.ctrlKey && event.key.toLowerCase() === 'u' && !shell) { event.preventDefault(); attachFiles(); return }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void start() }
  }
  const paste = (event: React.ClipboardEvent) => {
    const images = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/'))
    if (!images.length || shell) return
    event.preventDefault(); void addFiles(images)
  }
  const drop = (event: React.DragEvent) => {
    setDragging(false)
    const own = shell ? null : draggedPaths(event)
    if (own) { event.preventDefault(); void addPaths(own).catch(reportError); return }
    const files = Array.from(event.dataTransfer.files)
    if (!files.length || shell) return
    event.preventDefault(); void addFiles(files)
  }
  async function open(item: ChatSession) {
    try { if (!item.open || item.status !== 'running') await api(`/sessions/${item.id}/resume`, {}); choose(item.id) }
    catch (error) { reportError(error) }
  }
  const toggle = (id: Menu) => setMenu(current => current === id ? null : id)
  const name = agents.find(item => item.id === agent)?.label || agent
  const placeholder = shell ? t('A command to run (optional)') : visual ? t('Describe a task or ask a question') : t('First message (optional) · the terminal opens either way')
  const workshopKey = placeOf(repo, [], repo).key
  const placeItem = (item: ChatPlace) => {
    const count = placeData.counts.get(item.key) || 0
    return <button key={item.key} className={`ac-item two${item.key === place.key ? ' selected' : ''}`} onClick={() => pickPlace(item.path)} title={item.path} role="menuitemradio" aria-checked={item.key === place.key}>
      <i className="cs-place-mark">{item.project ? <ProjectMark entity={item.project} small /> : <PlaceGlyph name={item.scratch ? 'chat' : item.key === workshopKey ? 'anvil' : 'folder'} />}</i>
      <span><strong>{item.title}</strong><small>{item.scratch ? t('Its own folder; your projects stay out of it') : item.path}</small></span>
      {count > 0 && <small className="cs-count">{t('{count} chats', { count })}</small>}
      {item.key === place.key && <Check />}
    </button>
  }
  const fixedShown = placeData.fixed.filter(matches), foldersShown = folders.filter(matches)

  return <div className="chat-start" ref={root}>
    {close && <button className="desk-icon cs-close" onClick={close} title={t('Close and clear')} aria-label={t('Close and clear')}><Icon name="close" size={16} /></button>}
    <div className="cs-inner">
      <div className="cs-hello"><BrandMark size={34} /><h1>{t('What shall we work on?')}</h1></div>

      <section className="cs-work-types" aria-label="İş türü">
        <header><h2>İş türü</h2><button type="button" className="cs-link" onClick={() => { sessionStorage.setItem('atolye.settingsSection', 'work-types'); openTool('settings') }}>İş türlerini düzenle</button></header>
        <div className="cs-type-grid" role="group" aria-label="İş türü seçimi">{(settings.workTypes || []).map(type => <button type="button" key={type.id} aria-pressed={type.id === workType} disabled={busy || guideContext.cwd !== cwd} onClick={() => pickWorkType(type)}>
          <Icon name={({ 'konsept-cizim': 'palette', '3b-modelleme': 'package', 'ui-ux': 'monitor', animasyon: 'play', ses: 'sound', serbest: 'chats' } as Record<string, string>)[type.id] || 'skills'} size={20} /><span><b>{type.name}</b><small>{type.description}</small></span>
        </button>)}</div>
        {workType && <p className="cs-type-note">Seçimine göre doldu; başlamadan önce her alanı değiştirebilirsin.</p>}
        {workTypesEmpty(settings.workTypes) && <div className="cs-type-empty" role="note" aria-label="İş türleri boş">
          <p>{WORK_TYPES_ABOUT} {WORK_TYPES_HOW}</p>
          <div><button type="button" className="cs-link" onClick={() => { sessionStorage.setItem('atolye.settingsSection', 'work-types'); openTool('settings') }}>El ile ekle</button>
            <button type="button" className="cs-link" disabled={busy} onClick={() => { setWorkType(''); setSkill(''); setMcp(undefined); setDraft(WORK_TYPE_AI_PROMPT); input.current?.focus() }}>Yapay zekâ ile oluştur</button></div>
        </div>}
      </section>
      <div className="cs-agents" role="radiogroup" aria-label={t('Agent')}>
        {agents.map(item => <button key={item.id} role="radio" aria-checked={agent === item.id} disabled={!item.available} onClick={() => { setAgent(item.id); input.current?.focus() }}
          title={item.available ? item.subscription ? t('Your subscription') : t('Local terminal') : t('Not installed')} style={{ '--agent-color': item.color } as CSSProperties}>
          <AgentLogo agent={item.id} size={16} /><span>{item.label}</span>
        </button>)}
        {canChat && <span className="cs-views" role="radiogroup" aria-label={t('View')}>
          <button role="radio" aria-checked={visual} onClick={() => setViews(current => ({ ...current, [agent]: 'gui' }))} title={t('Messages, model and permission choices')}><Icon name="chats" size={14} />{t('Chat')}</button>
          <button role="radio" aria-checked={!visual} onClick={() => setViews(current => ({ ...current, [agent]: 'terminal' }))} title={codex ? t('The original Codex screen') : t('The original Claude Code screen')}><Icon name="terminal" size={14} />{t('Terminal')}</button>
        </span>}
      </div>

      <div className="ac-wrap cs-composer">
        <div className="ac-chips">
          <div className={`ac-anchor${menu === 'place' ? ' open' : ''}`}>
            <button className={`ac-chip cs-place${place.scratch ? ' scratch' : ''}${menu === 'place' ? ' active' : ''}`} onClick={() => toggle('place')} title={`${t('Where the chat works')} · ${place.path}`} aria-haspopup="menu" aria-expanded={menu === 'place'}>
              {place.project ? <ProjectMark entity={place.project} small /> : <PlaceGlyph name={place.scratch ? 'chat' : place.key === workshopKey ? 'anvil' : 'folder'} />}<span>{place.title}</span><Chevron />
            </button>
            {menu === 'place' && <div className="ac-pop left cs-places" role="menu" aria-label={t('Where the chat works')}>
              <label className="cs-place-search"><Icon name="search" size={13} /><input autoFocus value={placeQuery} onChange={event => setPlaceQuery(event.target.value)} placeholder={t('Find a project or folder')} aria-label={t('Find a project or folder')} spellCheck={false}
                onKeyDown={event => { if (event.key === 'Enter') { const first = [...fixedShown, ...foldersShown][0]; if (first) pickPlace(first.path) } }} /></label>
              <div className="ac-scroll">
                {fixedShown.map(placeItem)}
                {foldersShown.length > 0 && <><h4>{t('Other folders')}</h4>{foldersShown.map(placeItem)}</>}
                {!fixedShown.length && !foldersShown.length && <p className="ac-note">{t('No project or folder matches.')}</p>}
              </div>
              <div className="ac-sep" />
              <button className="ac-item" onClick={browse}><Icon name="folder" size={14} /><span>{t('Choose a folder…')}</span></button>
            </div>}
          </div>
          {git?.repo && !shell && <div className={`ac-anchor${menu === 'branch' ? ' open' : ''}`}>
            <button className={`ac-chip cs-branch${worktree ? ' copy' : ''}${menu === 'branch' ? ' active' : ''}`} onClick={() => toggle('branch')} title={worktree ? t('A separate copy on a new branch from {base}', { base: worktree.base }) : t('Works on the branch {branch}', { branch: git.branch || 'HEAD' })} aria-haspopup="menu" aria-expanded={menu === 'branch'}>
              <Icon name="branch" size={13} /><span>{worktree ? t('New copy · from {base}', { base: worktree.base }) : git.branch || 'HEAD'}</span><Chevron />
            </button>
            {menu === 'branch' && <div className="ac-pop left cs-branches" role="menu" aria-label={t('Branch')}>
              <button className={`ac-item two${!worktree ? ' selected' : ''}`} role="menuitemradio" aria-checked={!worktree} onClick={() => { setWorktree(null); setMenu(null); input.current?.focus() }}><Icon name="folder" size={14} /><span><strong>{t('In this folder')}</strong><small>{t('On the branch {branch}, with the other chats here', { branch: git.branch || 'HEAD' })}</small></span>{!worktree && <Check />}</button>
              <h4>{t('Separate copy (worktree) from…')}</h4>
              <div className="ac-scroll">{(git.branches || []).map(item => <button key={item} className={`ac-item${worktree?.base === item ? ' selected' : ''}`} role="menuitemradio" aria-checked={worktree?.base === item} onClick={() => { setWorktree({ base: item }); setMenu(null); input.current?.focus() }}><Icon name="branch" size={14} /><span>{item}</span>{worktree?.base === item && <Check />}</button>)}</div>
              <p className="ac-note">{t('The copy gets its own folder and branch; the main folder and its chats stay as they are.')}</p>
            </div>}
          </div>}
        </div>

        <div className={`ac-box${dragging ? ' dragging' : ''}`} onDragOver={event => { if (!shell && (draggingOwn(event) || Array.from(event.dataTransfer.items).some(item => item.kind === 'file'))) { event.preventDefault(); setDragging(true) } }} onDragLeave={() => setDragging(false)} onDrop={drop}>
          {attachments.length > 0 && <div className="ac-attachments">
            {attachments.map(item => <div key={item.path} className={`ac-attachment${item.preview ? ' image' : ''}`} title={item.path}>
              {item.preview ? <img src={item.preview} alt={item.name} /> : <><Icon name="files" size={14} /><span>{item.name}</span></>}
              <button onClick={() => removeAttachment(item.path)} title={t('Remove')} aria-label={t('Remove')}><Icon name="close" size={10} /></button>
            </div>)}
          </div>}
          <div className="ac-input-row">
            <textarea ref={input} value={draft} rows={2} onChange={event => setDraft(event.target.value)} onKeyDown={keyDown} onPaste={paste} placeholder={placeholder} aria-label={t('First message')} />
            {visual ? <button className="ac-send" onClick={() => void start()} disabled={!ready} title={t('Start the chat · Enter')} aria-label={t('Start the chat · Enter')}><Icon name="send" size={15} /></button>
              : <button className="cs-open" onClick={() => void start()} disabled={!ready} title={t('Open · Enter')}>{busy ? t('Opening…') : shell ? t('Open PowerShell') : t('Open the terminal')}</button>}
          </div>
        </div>

        <div className="ac-bar">
          {!shell && <button className="ac-tool" onClick={attachFiles} title={`${t('Add files or photos')} · Ctrl+U · ${t('Ctrl+V for screenshots')}`} aria-label={t('Add files or photos')}><Icon name="plus" size={16} /></button>}
          {!shell && <div className={`ac-anchor${menu === 'shots' ? ' open' : ''}`}>
            <button className={`ac-tool${menu === 'shots' ? ' active' : ''}`} onClick={() => toggle('shots')} title={t('Choose from screenshots')} aria-label={t('Choose from screenshots')}><Icon name="camera" size={15} /></button>
            {menu === 'shots' && <ScreenshotShelf attached={attachments.map(item => item.path)} add={paths => { setMenu(null); addPaths(paths).catch(reportError) }} />}
          </div>}
          {!shell && <div className={`ac-anchor${menu === 'mode' ? ' open' : ''}`}>
            <button className={`ac-pill${(visual ? mode === dangerMode : bypass) ? ' danger' : ''}${menu === 'mode' ? ' active' : ''}`} onClick={() => toggle('mode')} title={t('Permission mode')}>
              <Mark path={shield} />{visual ? t(currentMode.label) : bypass ? t('Skip permissions') : t('CLI permissions')}<Chevron />
            </button>
            {menu === 'mode' && <div className="ac-pop left wide" role="menu">
              <h4>{t('Mode')}</h4>
              {visual ? modeList.map(item => <button key={item.id} className={`ac-item two${mode === item.id ? ' selected' : ''}`} onClick={() => { pickMode(item.id); setMenu(null) }}>
                <span><strong>{t(item.label)}</strong><small>{t(item.detail)}</small></span>{mode === item.id && <Check />}
              </button>) : <button className={`ac-item two${!bypass ? ' selected' : ''}`} onClick={() => { setBypass(false); setMenu(null) }}>
                <span><strong>{t('CLI permissions')}</strong><small>{t('{agent} asks in the terminal, as it always does', { agent: name })}</small></span>{!bypass && <Check />}
              </button>}
              <div className="ac-sep" />
              <div className="ac-item static two danger-row"><span><strong>{codex && visual ? t('Full access') : t('Skip permissions')}</strong><small>{codex && visual ? t('Runs anything without asking') : t('Never asks; use only in folders you trust')}</small></span>
                {(visual ? mode === dangerMode : bypass)
                  ? <button className="ac-mini" onClick={() => { if (visual) pickMode(modeList[0].id); else setBypass(false); setMenu(null) }}>{t('Turn off')}</button>
                  : <button className="ac-mini danger" onClick={() => { if (visual) pickMode(dangerMode); else setBypass(true); setMenu(null) }}>{t('Enable')}</button>}
              </div>
            </div>}
          </div>}
          <span className="ac-spacer" />
          {visual && <div className={`ac-anchor${menu === 'model' ? ' open' : ''}`}>
            <button className={`ac-pill plain${menu === 'model' ? ' active' : ''}`} onClick={() => toggle('model')} title={t('Model')}>{model === 'auto' ? defaultModel?.name || t('Automatic') : chosen?.name || model}<Chevron /></button>
            {menu === 'model' && <div className="ac-pop right" role="menu">
              <button className={`ac-item${model === 'auto' ? ' selected' : ''}`} onClick={() => { setModelChoice(current => ({ ...current, [agent]: 'auto' })); setMenu(null) }} title={t('Uses the model Claude Code recommends')}><span>{t('Automatic')}{defaultModel && <small className="inline"> · {defaultModel.name}</small>}</span>{model === 'auto' && <Check />}</button>
              <div className="ac-sep" />
              <div className="ac-scroll">{list ? list.map(item => <button key={item.id} title={item.description} className={`ac-item${model === item.id ? ' selected' : ''}`} onClick={() => { setModelChoice(current => ({ ...current, [agent]: item.id })); setMenu(null) }}>
                <span>{item.name}</span>{model === item.id && <Check />}
              </button>) : <p className="ac-note">{t('Loading models…')}</p>}</div>
            </div>}
          </div>}
          {visual && levels.length > 0 && <div className={`ac-anchor${menu === 'effort' ? ' open' : ''}`}>
            <button className={`ac-pill plain${menu === 'effort' ? ' active' : ''}`} onClick={() => toggle('effort')} title={t('Thinking level')}><Mark path={spark} />{t(effortLabels[effort] || effort)}<Chevron /></button>
            {menu === 'effort' && <div className="ac-pop right" role="menu">
              <h4>{t('Thinking level')}</h4>
              {['auto', ...levels].map(level => <button key={level} className={`ac-item${effort === level ? ' selected' : ''}`} onClick={() => { setEffortChoice(current => ({ ...current, [agent]: level })); setMenu(null) }}>
                <span>{level === 'auto' ? t('Automatic: let {agent} decide', { agent: name }) : t(effortLabels[level] || level)}</span>{effort === level && <Check />}
              </button>)}
            </div>}
          </div>}
        </div>
      </div>

      {workType && <div className="cs-type-options">
        <label>Giriş becerisi<input value={skill} onChange={event => { const value = event.target.value; setDraft(text => skill ? text.split(skill).join(value) : text); setSkill(value) }} /></label>
        <label>Araç bağlantıları (MCP)<ToolNamesInput label="Bu sohbetin araçları" value={mcp || []} placeholder="Araç yok" onChange={setMcp} /></label>
        {guideContext.cwd === cwd && !guideContext.found && <small>Bu yerin proje rehberi bulunamadı; başlangıç için klasörün AGENTS.md yolu kullanıldı.</small>}
      </div>}
      {error && <p className="desk-error-inline cs-error" role="alert">{error}</p>}
      <div className="cs-foot">
        <p className="cs-where">{place.scratch ? t('Without a project the chat works in its own folder; your projects and the Workshop stay out of it.') : <><Icon name="folder" size={12} /><span title={cwd}>{cwd}</span></>}</p>
        {!shell && !stay && <button className={`cs-link${resuming ? ' active' : ''}`} onClick={() => setResuming(value => !value)} aria-expanded={resuming}>{t('Resume a CLI conversation')}</button>}
      </div>
      {resuming && agent === 'claude' && (() => {
        const inside = (folder: string) => { const a = folder.replace(/[\\/]+$/, '').toLowerCase(), b = place.path.replace(/[\\/]+$/, '').toLowerCase(); return a === b || a.startsWith(`${b}\\`) || a.startsWith(`${b}/`) }
        const list = (outside || []).filter(item => inside(item.cwd)).slice(0, 8)
        return <section className="cs-recent cs-outside" aria-label={t('Started elsewhere in {place}', { place: place.title })}>
          <h3>{t('Started elsewhere in {place}', { place: place.title })}</h3>
          {outside === null ? <p className="cs-outside-note">{t('Looking for conversations…')}</p> : !list.length ? <p className="cs-outside-note">{t('No Claude Code conversation started outside in this place.')}</p>
            : list.map(item => <button key={item.id} onClick={() => { api<ChatSession>('/claude-conversations/continue', item).then(made => { choose(made.id); started() }, reportError) }} title={item.last}>
              <AgentLogo agent="claude" size={15} /><span className="cs-recent-name">{item.title}</span><time dateTime={item.updatedAt}>{relativeTime(item.updatedAt, now)}</time><Icon name="arrow" size={13} />
            </button>)}
        </section>
      })()}
      {resuming && !shell && <label className="cs-resume" title={t("For a conversation started outside this app, copy its ID from your CLI's session details or resume picker. Chats created here return automatically.")}>
        <span>{t('Native session ID')}</span><input value={resumeId} onChange={event => setResumeId(event.target.value)} placeholder={t('Optional session ID')} spellCheck={false} />
      </label>}

      {here.length > 0 && !stay && <section className="cs-recent" aria-label={t('Latest chats in {place}', { place: place.title })}>
        <h3>{t('Latest chats in {place}', { place: place.title })}</h3>
        {here.map(item => <button key={item.id} onClick={() => void open(item)} title={t('Carry on with {name}', { name: item.name })}>
          <i className={`cs-dot ${chatPhase(item)}`} /><SessionLogo session={item} size={15} /><span className="cs-recent-name">{item.name}</span><time dateTime={touched(item)}>{relativeTime(touched(item), now)}</time><Icon name="arrow" size={13} />
        </button>)}
      </section>}
    </div>
  </div>
}
