import { lazy, Suspense, useState } from 'react'
import { createPortal } from 'react-dom'
import type { TaskState, WorkspaceEntity, WorkspaceTask } from '../types'
import type { ChatSession, Preview } from './types'
import { entityHash } from '../lib/route'
import { api, isDesktop, reportError, setPreview, useDesktop } from './client'
import { AgentLogo, Icon } from './Icons'
import SessionLogo from './SessionLogo'
import { CompareImages } from './Annotator'
import { useFileUrl } from './fileUrl'
import ContextPack from './ContextPack'
import ProductionPanel from './ProductionPanel'
import { t } from '../i18n'
import './tasks.css'
import './task-graph.css'

const TaskGraph = lazy(() => import('./TaskGraph'))
const TaskGraphDialog = lazy(() => import('./TaskGraph').then(module => ({ default: module.TaskGraphDialog })))
const BOARD_VIEW = 'atolye.taskBoardView'
const savedView = () => { try { return localStorage.getItem(BOARD_VIEW) === 'graph' ? 'graph' : 'list' } catch { return 'list' } }

// Tasks ride on Workspace cards. The service enforces the rules (tasks.mjs); this file shows them:
// a board on the home page, a task panel on the card page and a dialog to create or edit a task.

const TASK_STATES: TaskState[] = ['ready', 'working', 'review', 'verified', 'approved']
const STATE_LABELS: Record<TaskState, string> = { ready: 'Ready', working: 'In progress', review: 'Awaiting review', verified: 'Verified in game', approved: 'Approved' }
const stateLabel = (state: TaskState, kind: WorkspaceTask['kind'] = 'game') => t(state === 'verified' && kind === 'other' ? 'Verified' : STATE_LABELS[state])
const EVIDENCE_KINDS = { game: 'Tried in the game', check: 'Checked', image: 'Image', build: 'Build' } as const
const cardUrl = (id: string) => `/workspace/cards/${encodeURIComponent(id)}/task`
const lines = (value: string) => value.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
const isAbsolute = (value: string) => /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(value)
const isLink = (value: string) => /^https?:\/\//i.test(value)
const day = (value: string) => new Date(value).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

/** The folder a task works in: its project, or the Workshop itself. */
function useTaskBase(task: WorkspaceTask | undefined, entities: WorkspaceEntity[]) {
  const { repo } = useDesktop()
  const project = task?.projectId ? entities.find(item => item.id === task.projectId)?.project : undefined
  return { base: project?.path || repo, project }
}

const resolvePath = (value: string, base: string) => isAbsolute(value) ? value : `${base.replace(/[\\/]+$/, '')}\\${value.replace(/\//g, '\\')}`

function openPath(value: string, base: string) {
  if (isLink(value)) { window.open(value, '_blank', 'noopener'); return }
  api<Preview>(`/preview?path=${encodeURIComponent(resolvePath(value, base))}`).then(setPreview).catch(reportError)
}

/** Home page: every open task by state. Archived cards stay off the board. */
export function TaskBoard({ entities, onCreate }: { entities: WorkspaceEntity[]; onCreate?: () => void }) {
  const tasks = entities.filter(entity => entity.task && entity.status !== 'archived')
  const { settings } = useDesktop()
  const [view, setView] = useState<'list' | 'graph'>(savedView)
  const [chosen, setChosen] = useState('')
  if (!tasks.length) return null
  const roleName = (id: string) => settings.roles?.find(role => role.id === id)?.name || id
  const show = (next: 'list' | 'graph') => { setView(next); try { localStorage.setItem(BOARD_VIEW, next) } catch { /* yalnızca bu oturum */ } }
  // The graph shows one task: the chosen one, else the one being worked on, else the newest.
  const graphed = tasks.find(entity => entity.id === chosen) || tasks.find(entity => entity.task!.state === 'working') || [...tasks].sort((a, b) => String(b.updated).localeCompare(String(a.updated)))[0]
  return <section className="home-section task-board-section">
    <div className="section-head">
      <span className="section-title">{'\u{1F3AF}'} {t('Card tasks')}</span>
      <span className="section-count">{tasks.length}</span>
      <span className="task-view-switch" role="group" aria-label={t('Task view')}><button type="button" aria-pressed={view === 'list'} onClick={() => show('list')}>{t('List')}</button><button type="button" aria-pressed={view === 'graph'} onClick={() => show('graph')}>{t('Graph')}</button></span>
      {onCreate && <button className="task-board-new" onClick={onCreate}>+ {t('New task')}</button>}
    </div>
    {view === 'graph' ? <>
      <div className="task-graph-picker" role="tablist" aria-label={t('Task to show')}>{tasks.map(entity => <button key={entity.id} type="button" role="tab" aria-selected={entity.id === graphed.id} onClick={() => setChosen(entity.id)}><span className={`task-dot ${entity.task!.state}`} />{entity.title}</button>)}</div>
      <div className="task-graph-embed"><Suspense fallback={<p className="desk-muted">{t('Loading…')}</p>}><TaskGraph key={graphed.id} entity={graphed} entities={entities} /></Suspense></div>
    </> : <div className="task-board">{TASK_STATES.map(state => {
      const column = tasks.filter(entity => entity.task!.state === state)
      return <div key={state} className={`task-column ${state}`}>
        <h3><span className={`task-dot ${state}`} />{t(STATE_LABELS[state])}<b>{column.length}</b></h3>
        {column.map(entity => {
          const task = entity.task!
          const done = task.criteria.filter(item => item.done).length
          return <a key={entity.id} className="task-tile" href={entityHash(entity.id)} data-entity={entity.id}>
            <strong>{entity.title}</strong>
            {task.goal && <span className="task-tile-goal">{task.goal}</span>}
            <span className="task-tile-meta">
              {task.state === 'verified' && task.kind === 'other' && <em>{t('Verified')}</em>}
              {task.owner && <span title={t('Owner role')}>{roleName(task.owner)}</span>}
              {task.criteria.length > 0 && <span title={t('Acceptance criteria')}>☑ {done}/{task.criteria.length}</span>}
              {task.chats.length > 0 && <span title={t('Linked chats')}>💬 {task.chats.length}</span>}
              {task.evidence.length > 0 && <span title={t('Evidence')}>🔎 {task.evidence.length}</span>}
              {task.approval && <span className="task-approved">✓ {t('Approved')}</span>}
            </span>
          </a>
        })}
      </div>
    })}</div>}
  </section>
}

/** Card page: goal, criteria, links, evidence and the separate user approval. */
export function TaskPanel({ entity, entities }: { entity: WorkspaceEntity; entities: WorkspaceEntity[] }) {
  const task = entity.task!
  const { sessions, settings, connected } = useDesktop()
  const { base, project } = useTaskBase(task, entities)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState('')
  const [evidence, setEvidence] = useState({ text: '', path: '', kind: (task.kind === 'game' ? 'game' : 'check') as keyof typeof EVIDENCE_KINDS })
  const [linking, setLinking] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [packing, setPacking] = useState(false)
  const [graphing, setGraphing] = useState(false)
  const run = (key: string, action: () => Promise<unknown>) => { setBusy(key); return action().catch(reportError).finally(() => setBusy('')) }
  const patch = (value: Partial<WorkspaceTask>) => run('patch', () => api(cardUrl(entity.id), value, 'PATCH'))
  const roles = settings.roles || []
  const role = roles.find(item => item.id === task.owner)
  const live = (id: string) => sessions.find(item => item.id === id && item.open !== false)
  const linkable = sessions.filter(item => item.open !== false && item.agent !== 'shell' && !task.chats.some(chat => chat.id === item.id))
  const link = (session: ChatSession) => patch({ chats: [...task.chats, { id: session.id, name: session.name, agent: session.agent }] })
  const start = (roleId: string) => run('start', async () => {
    const session = await api<ChatSession>('/sessions', roleId ? { role: roleId, cwd: base, name: entity.title } : { agent: settings.defaultAgent, cwd: base, name: entity.title })
    await api(cardUrl(entity.id), { chats: [...task.chats, { id: session.id, name: session.name, agent: session.agent }] }, 'PATCH')
  })
  const addEvidence = (event: React.FormEvent) => {
    event.preventDefault()
    void run('evidence', () => api(`${cardUrl(entity.id)}/evidence`, { text: evidence.text, path: evidence.path || undefined, kind: evidence.kind })).then(() => setEvidence(value => ({ ...value, text: '', path: '' })))
  }
  const verifiedLabel = stateLabel('verified', task.kind)
  if (!isDesktop) return null
  return <section className={`task-panel${collapsed ? ' collapsed' : ''}`} aria-label={t('Task')}>
    <header className="task-panel-head">
      <button type="button" className="task-collapse" onClick={() => setCollapsed(value => !value)} aria-expanded={!collapsed} title={collapsed ? t('Show the task') : t('Hide the task')}>{collapsed ? '▸' : '▾'}</button>
      <ol className="task-steps">{TASK_STATES.map((state, index) => {
        const current = TASK_STATES.indexOf(task.state)
        const label = stateLabel(state, task.kind)
        const manual = state !== 'approved' && state !== task.state && (state !== 'verified' || task.evidence.length > 0)
        return <li key={state} className={`${state === task.state ? 'current' : ''} ${index < current ? 'past' : ''}`}>
          {manual ? <button type="button" disabled={!!busy} onClick={() => patch({ state })} title={t('Move the task here')}>{label}</button> : <span title={state === 'approved' ? t('Only you approve, with the button below.') : state === 'verified' && !task.evidence.length ? t('Add evidence first.') : undefined}>{label}</span>}
        </li>
      })}</ol>
      <button type="button" className="task-graph-open" onClick={() => setGraphing(true)} title={t('Parts, review gates and the latest build on one canvas')}>{t('Open the graph')}</button>
      <button type="button" className="desk-icon" onClick={() => setEditing(true)} title={t('Edit task')} aria-label={t('Edit task')}><Icon name="settings" size={14} /></button>
    </header>
    {!collapsed && <div className="task-body">
      <div className="task-col">
        <h4>{t('Goal')}</h4>
        <p className="task-goal">{task.goal || <i>{t('No goal written yet.')}</i>}</p>
        {task.criteria.length > 0 && <><h4>{t('Acceptance criteria')}</h4>
          <ul className="task-criteria">{task.criteria.map((item, index) => <li key={index}><label><input type="checkbox" checked={item.done} disabled={!!busy} onChange={() => patch({ criteria: task.criteria.map((other, position) => position === index ? { ...other, done: !other.done } : other) })} /><span>{item.text}</span></label></li>)}</ul></>}
        <dl className="task-facts">
          <dt>{t('Owner role')}</dt><dd>{role ? <><AgentLogo agent={role.agent} size={12} />{role.name}</> : task.owner || t('Not assigned')}</dd>
          <dt>{t('Works in')}</dt><dd title={base}>{project ? entities.find(item => item.id === task.projectId)?.title : t('Workshop')}</dd>
          {task.reference && <><dt>{t('Reference')}</dt><dd><button type="button" className="task-link" onClick={() => openPath(task.reference, base)} title={task.reference}>{task.reference}</button></dd></>}
        </dl>
        {task.files.length > 0 && <><h4>{t('Related files')}</h4>
          <ul className="task-files">{task.files.map(file => <li key={file}><button type="button" className="task-link" onClick={() => openPath(file, base)} title={file}>{file}</button><button type="button" className="task-x" onClick={() => patch({ files: task.files.filter(item => item !== file) })} aria-label={t('Remove')}>×</button></li>)}</ul></>}
      </div>
      <div className="task-col">
        <h4>{t('Linked chats')}</h4>
        <div className="task-chats">
          {task.chats.map(chat => { const session = live(chat.id); return <span key={chat.id} className={`task-chat${session ? '' : ' closed'}`}>
            <button type="button" disabled={!session} onClick={() => session && api(`/sessions/${session.id}/focus`, {}).catch(reportError)} title={session ? t('Show this chat') : t('This chat is closed.')}>{session ? <SessionLogo session={session} size={12} /> : null}<span>{session?.name || chat.name || chat.id}</span>{session?.activity === 'working' && <i className="task-dot working" />}</button>
            <button type="button" className="task-x" onClick={() => patch({ chats: task.chats.filter(item => item.id !== chat.id) })} aria-label={t('Unlink')}>×</button>
          </span> })}
          {!task.chats.length && <small>{t('No chat yet. A chat that finishes its turn moves the task to review; it never approves it.')}</small>}
        </div>
        <div className="task-chat-actions">
          <select disabled={!connected || !!busy} value="" onChange={event => { if (event.target.value !== '-') start(event.target.value === '*' ? '' : event.target.value) }} aria-label={t('Start a chat for this task')}>
            <option value="" disabled>{busy === 'start' ? t('Opening…') : t('Start a chat…')}</option>
            {task.owner && role && <option value={role.id}>{role.name} ({t('owner')})</option>}
            {roles.filter(item => item.id !== task.owner).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            <option value="*">{t('Default agent')}</option>
          </select>
          {linkable.length > 0 && (linking
            ? <select autoFocus value="" onBlur={() => setLinking(false)} onChange={event => { const session = linkable.find(item => item.id === event.target.value); setLinking(false); if (session) link(session) }} aria-label={t('Link an open chat')}><option value="" disabled>{t('Choose a chat…')}</option>{linkable.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
            : <button type="button" onClick={() => setLinking(true)}>{t('Link an open chat')}</button>)}
          <button type="button" onClick={() => setPacking(true)} title={t('Choose what the chat should know about this task')}>{t('Context package')}</button>
        </div>
        <TaskFeedback task={task} base={base} />
        <h4>{t('Evidence')}</h4>
        <ul className="task-evidence">{task.evidence.map(item => <li key={item.id}>
          <span className="task-evidence-kind">{t(EVIDENCE_KINDS[item.kind] || item.kind)}</span>
          <span className="task-evidence-text">{item.text}{item.path && <> · <button type="button" className="task-link" onClick={() => openPath(item.path!, base)} title={item.path}>{item.path.split(/[\\/]/).pop()}</button></>}{(item.build || item.source) && <small> · {[item.build, item.source].filter(Boolean).join(' · ')}</small>}</span>
          <small>{day(item.at)}</small>
          <button type="button" className="task-x" onClick={() => run('evidence', () => api(`${cardUrl(entity.id)}/evidence`, { id: item.id }, 'DELETE'))} aria-label={t('Remove')}>×</button>
        </li>)}{!task.evidence.length && <li className="task-empty">{t(task.kind === 'game' ? 'No evidence yet. Record what you saw in the game.' : 'No evidence yet. Record how the result was checked.')}</li>}</ul>
        <form className="task-evidence-form" onSubmit={addEvidence}>
          <select value={evidence.kind} onChange={event => setEvidence(value => ({ ...value, kind: event.target.value as keyof typeof EVIDENCE_KINDS }))} aria-label={t('Evidence type')}>{Object.entries(EVIDENCE_KINDS).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}</select>
          <input value={evidence.text} onChange={event => setEvidence(value => ({ ...value, text: event.target.value }))} maxLength={600} placeholder={t('What did you check?')} aria-label={t('What did you check?')} />
          <input value={evidence.path} onChange={event => setEvidence(value => ({ ...value, path: event.target.value }))} maxLength={500} placeholder={t('File (optional)')} aria-label={t('File (optional)')} />
          <button disabled={!evidence.text.trim() || !!busy}>{t('Add')}</button>
        </form>
        <div className={`task-approval${task.approval ? ' given' : ''}`}>
          <div><h4>{t('Your approval')}</h4><small>{task.approval ? t('Approved on {date}. New work clears it.', { date: day(task.approval.at) }) : t('Evidence does not approve. Only you can, once the task is {verified}.', { verified: verifiedLabel.toLocaleLowerCase('tr') })}</small></div>
          {task.approval
            ? <button type="button" disabled={!!busy} onClick={() => run('approve', () => api(`${cardUrl(entity.id)}/approve`, { approved: false }))}>{t('Withdraw approval')}</button>
            : <button type="button" className="desk-primary" disabled={!!busy || task.state !== 'verified'} onClick={() => run('approve', () => api(`${cardUrl(entity.id)}/approve`, { approved: true }))}>{t('Approve')}</button>}
        </div>
      </div>
      <ProductionPanel entity={entity} />
    </div>}
    {editing && <TaskDialog entity={entity} entities={entities} close={() => setEditing(false)} />}
    {packing && <ContextPack entity={entity} close={() => setPacking(false)} />}
    {graphing && <Suspense fallback={null}><TaskGraphDialog entity={entity} entities={entities} close={() => setGraphing(false)} /></Suspense>}
  </section>
}

function Thumb({ path, alt }: { path: string; alt: string }) {
  const url = useFileUrl(path)
  return url ? <img src={url} alt={alt} loading="lazy" /> : <span className="task-thumb-missing">{url === null ? t('File not found') : ''}</span>
}

/** Before = the first screenshot that got feedback; after = the newest image (later feedback or image evidence). */
function TaskFeedback({ task, base }: { task: WorkspaceTask; base: string }) {
  const items = task.feedback || []
  const [comparing, setComparing] = useState(false)
  const images = task.evidence.filter(item => item.kind === 'image' && item.path).map(item => ({ at: item.at, path: resolvePath(item.path!, base) }))
  const newest = [...items.slice(1).map(item => ({ at: item.at, path: item.source })), ...images].sort((a, b) => a.at.localeCompare(b.at))
  const later = newest[newest.length - 1]
  const before = useFileUrl(comparing ? items[0]?.source : null), after = useFileUrl(comparing ? later?.path : null)
  if (!items.length) return null
  return <>
    <h4>{t('Visual feedback')}{later && <button type="button" className="task-compare" onClick={() => setComparing(true)}>{t('Before / after')}</button>}</h4>
    <ul className="task-feedback">{items.map(item => <li key={item.id}>
      <button type="button" className="task-thumb" onClick={() => openPath(item.image, base)} title={t('Open the marked image')}><Thumb path={item.image} alt={t('Marked screenshot')} /></button>
      <span><small>{day(item.at)}</small>{item.note.split('\n').filter(line => /^\d+\. /.test(line)).slice(0, 3).map(line => <span key={line}>{line}</span>)}</span>
    </li>)}</ul>
    {comparing && createPortal(<div className="desk-scrim" onClick={() => setComparing(false)}><div className="desk-dialog task-compare-dialog" role="dialog" aria-label={t('Before / after')} onClick={event => event.stopPropagation()}>
      <div className="desk-dialog-heading"><div><h2>{t('Before / after')}</h2></div><button type="button" className="desk-icon" onClick={() => setComparing(false)} aria-label={t('Close')}><Icon name="close" /></button></div>
      {before && after ? <CompareImages before={before} after={after} beforeLabel={t('Before')} afterLabel={t('After')} /> : <p className="desk-muted">{before === null || after === null ? t('File not found') : t('Loading…')}</p>}
    </div></div>, document.body)}
  </>
}

/** Create a task card, turn a card into a task, or edit a task's fields. */
export function TaskDialog({ entity, entities, close }: { entity?: WorkspaceEntity; entities: WorkspaceEntity[]; close: () => void }) {
  const task = entity?.task
  const { settings } = useDesktop()
  const projects = entities.filter(item => item.project && item.status !== 'archived')
  const [title, setTitle] = useState('')
  const [goal, setGoal] = useState(task?.goal || '')
  const [criteria, setCriteria] = useState((task?.criteria || []).map(item => item.text).join('\n'))
  const [reference, setReference] = useState(task?.reference || '')
  const [owner, setOwner] = useState(task?.owner || '')
  const [projectId, setProjectId] = useState(task?.projectId || (entity?.project ? entity.id : ''))
  const [kind, setKind] = useState<WorkspaceTask['kind'] | ''>(task?.kind || '')
  const [files, setFiles] = useState((task?.files || []).join('\n'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    // Keep the done marks of criteria whose text did not change.
    const done = new Map((task?.criteria || []).map(item => [item.text, item.done]))
    const fields = { goal, criteria: lines(criteria).map(text => ({ text, done: done.get(text) === true })), reference, owner, projectId, files: lines(files), kind: kind || (projectId ? 'game' : 'other') }
    try {
      if (entity) await api(cardUrl(entity.id), fields, 'PATCH')
      else {
        const made = await api<WorkspaceEntity>('/workspace/cards', { title, description: lines(goal)[0]?.slice(0, 400) || '', category: 'task', task: fields })
        window.location.hash = entityHash(made.id)
      }
      close()
    } catch (error) { setError(message(error)); setBusy(false) }
  }
  return <div className="desk-scrim" onClick={close}><form className="desk-dialog card-dialog task-dialog" onClick={event => event.stopPropagation()} onSubmit={save}>
    <div className="desk-dialog-heading"><div>{entity && <span className="desk-eyebrow">{entity.title}</span>}<h2>{entity ? (task ? t('Edit task') : t('Track as a task')) : t('New task')}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>
    {!entity && <label className="desk-field">{t('Title')}<input autoFocus value={title} onChange={event => setTitle(event.target.value)} maxLength={120} required placeholder={t('e.g. Jump feels right')} /></label>}
    <label className="desk-field">{t('Goal')}<textarea autoFocus={!!entity} value={goal} onChange={event => setGoal(event.target.value)} rows={3} maxLength={2000} placeholder={t('What should be true when this is done?')} /></label>
    <label className="desk-field">{t('Acceptance criteria')}<textarea value={criteria} onChange={event => setCriteria(event.target.value)} rows={4} placeholder={t('One per line')} /></label>
    <div className="task-dialog-row">
      <label className="desk-field">{t('Owner role')}<select value={owner} onChange={event => setOwner(event.target.value)}><option value="">{t('Not assigned')}</option>{(settings.roles || []).map(role => <option key={role.id} value={role.id}>{role.name}</option>)}</select></label>
      <label className="desk-field">{t('Works in')}<select value={projectId} onChange={event => setProjectId(event.target.value)}><option value="">{t('Workshop')}</option>{projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
    </div>
    <label className="desk-field">{t('Verification')}<select value={kind || (projectId ? 'game' : 'other')} onChange={event => setKind(event.target.value as WorkspaceTask['kind'])}><option value="game">{t('Verified in the game')}</option><option value="other">{t('Verified another way (not a game task)')}</option></select></label>
    <label className="desk-field">{t('Reference')}<input value={reference} onChange={event => setReference(event.target.value)} maxLength={500} placeholder={t('Chosen reference: a file path or link')} /></label>
    <label className="desk-field">{t('Related files')}<textarea value={files} onChange={event => setFiles(event.target.value)} rows={3} placeholder={t('One path per line, relative to the project')} /></label>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <button className="desk-primary" disabled={busy || (!entity && !title.trim())}>{entity ? t('Save') : t('Create task')}<Icon name="arrow" size={16} /></button>
  </form></div>
}
