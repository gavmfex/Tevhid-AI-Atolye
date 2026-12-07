import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { api, onServiceEvent, openWithDraft, useDesktop } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'
import './learning.css'

/**
 * Self-improving skills ("Learned"): the Workshop's shared skills and each project's Brain files as
 * a stack of file cards, the lessons agents proposed for them, and the log of applied changes with
 * undo. Nothing here calls an AI: a proposal is a file an agent wrote in a turn the user started,
 * and "Learn from this chat" only puts a message in the composer for the user to send.
 *
 * Adapted from Genex Desktop (MIT, (c) 2026 genex.games): the review of staged self changes in
 * src/renderer/ui/ProposalsTable.tsx and panels/ReviewPanel.tsx, and the learning line in
 * src/renderer/chat/LearningSummary.tsx. Service side: desktop/service/learning.mjs.
 */

type FileState = 'unchanged' | 'edited' | 'updated'
type Kind = 'skill' | 'brain' | 'rule' | 'profile'
interface LearnFile { root: string; rootTitle: string; path: string; name: string; kind: Kind; size: number; modified: string; state: FileState; at: string | null; proposals: number; git: boolean }
interface ProposalSummary { id: string; key: string; root: string; rootTitle: string; target: string | null; kind: Kind | null; title: string; rationale: string; chat: string | null; createdAt: string; edits: number; error: string | null }
interface LogEntry { id: string; at: string; root: string; rootTitle: string; path: string; kind: Kind; title: string; rationale: string; chat: string | null; proposal: string; edited: boolean; added: number; removed: number; undoneAt: string | null }
interface EditNote { root: string; rootTitle: string; path: string; name: string; at: string; git: boolean }
interface Overview { roots: { id: string; title: string; path: string; workshop: boolean }[]; files: LearnFile[]; proposals: ProposalSummary[]; log: LogEntry[]; edits: EditNote[] }
type DiffLine = { tone: 'add' | 'del' | 'ctx' | 'gap'; text: string; old?: number; new?: number }
interface ProposalPreview extends ProposalSummary { fits: boolean; problem: string | null; current: string | null; hash?: string; result: string | null; diff: DiffLine[] }
type Selection = { root: string; path: string; proposal: string | null }

const MAX_LINES = 2000
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const KIND_LABEL: Record<Kind, string> = { skill: 'Skill', brain: 'Brain file', rule: 'Scoped rule', profile: 'From the work journal' }
const KIND_ORDER: Record<Kind, number> = { profile: -1, skill: 0, brain: 1, rule: 2 }

function when(at: string) {
  const minutes = Math.round((Date.now() - Date.parse(at)) / 60000)
  if (minutes < 1) return t('just now')
  if (minutes < 60) return t('{n} min ago', { n: minutes })
  if (minutes < 48 * 60) return t('{n} h ago', { n: Math.round(minutes / 60) })
  return t('{n} d ago', { n: Math.round(minutes / 1440) })
}

/** `skills/<b>plan</b>/SKILL.md`, `bilgi/<b>mimari.md</b>`: the part a person recognises in bold. */
function FilePath({ path }: { path: string }) {
  const skill = /^\.agents\/skills\/([^/]+)\/(.+)$/.exec(path)
  if (skill) return <span className="learn-path" title={path}><span>skills/</span><b>{skill[1]}</b><span>/{skill[2]}</span></span>
  const brain = /^\.atolye\/(bilgi|kurallar)\/(.+)$/.exec(path)
  if (brain) return <span className="learn-path" title={path}><span>{brain[1]}/</span><b>{brain[2]}</b></span>
  return <span className="learn-path" title={path}><b>{path}</b></span>
}

// ── Shared state: the overview, the open file and whether the big view shows ─────────────────
let data: Overview | null = null
let selection: Selection | null = null
let viewOpen = false
let failed = ''
type Snapshot = { data: Overview | null; selection: Selection | null; viewOpen: boolean; failed: string }
let snapshot: Snapshot = { data, selection, viewOpen, failed }
const listeners = new Set<() => void>()
const emit = () => { snapshot = { data, selection, viewOpen, failed }; listeners.forEach(listener => listener()) }
let loading: Promise<void> | null = null
function loadLearning() {
  loading ??= api<Overview>('/learning').then(value => { data = value; failed = '' }).catch(error => { failed = message(error) }).finally(() => { loading = null; emit() })
  return loading
}
function openLearning(root: string, path: string, proposal: string | null = null) { selection = { root, path, proposal }; viewOpen = true; emit() }
function closeLearning() { viewOpen = false; emit() }
/** After a proposal is applied or discarded the card shows the file again. */
const forgetProposal = (root: string, path: string) => { selection = { root, path, proposal: null } }
function useLearning() {
  useEffect(() => { if (!data) void loadLearning() }, [])
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => snapshot)
}
// The rail's refresh button (FilesRail.tsx) asks for a fresh look.
window.addEventListener('atolye-learning-refresh', () => { void loadLearning() })
onServiceEvent(event => { if ((event.type === 'learning-changed' || (event.type === 'connected' && data)) && listeners.size) void loadLearning() })

const fileStatus = (file: LearnFile | undefined, proposals: number): { tone: string; text: string } => {
  if (proposals > 0) return { tone: 'proposal', text: proposals === 1 ? t('Proposal waiting') : t('{n} proposals waiting', { n: proposals }) }
  if (file?.state === 'updated' && file.at) return { tone: 'updated', text: `${t('Updated')} · ${when(file.at)}` }
  if (file?.state === 'edited' && file.at) return { tone: 'edited', text: `${t('File edited')} · ${when(file.at)}${file.git ? ` · ${t('not committed')}` : ''}` }
  return { tone: 'unchanged', text: t('Unchanged') }
}

/** The Skills panel's "Learned" view on the right rail: learn button, waiting proposals, files and the log. */
export function LearningRail() {
  const { data: overview, selection: current, viewOpen: open, failed: error } = useLearning()
  const state = useDesktop()
  const session = state.sessions.find(item => item.id === state.selectedId && item.agent !== 'shell' && item.status !== 'exited')
  const [note, setNote] = useState('')
  const learn = async () => {
    if (!session) return
    try {
      const { text } = await api<{ text: string }>('/learning/prompt', { cwd: session.cwd, sessionId: session.id })
      openWithDraft(session.id, text)
      setNote(t('Ready in the message box of {name}. Read it and send it yourself.', { name: session.name }))
    } catch (reason) { setNote(message(reason)) }
  }
  const groups = useMemo(() => (overview?.roots || []).map(root => ({ root, files: overview!.files.filter(file => file.root === root.id).sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name)) })).filter(group => group.files.length), [overview])
  const waiting = overview?.proposals || []
  return <div className="learn-rail">
    <div className="learn-learn">
      <button type="button" className="learn-primary" disabled={!session} onClick={() => void learn()} title={session ? t('Puts a short request in the selected chat’s message box; nothing is sent until you send it') : t('Select a chat first')}><Icon name="skills" size={14} />{t('Learn from this chat')}</button>
      <small>{t('≈1-2K tokens, only when you send it')}{session ? ` · ${session.name}` : ''}</small>
      {note && <p role="status">{note}</p>}
    </div>
    {error && <p className="learn-note error">{error}</p>}
    {!overview ? !error && <p className="learn-note">{t('Loading…')}</p> : <div className="learn-scroll">
      {waiting.length > 0 && <section><h3>{t('Waiting proposals')}<span className="learn-count">{waiting.length}</span></h3>
        {waiting.map(item => <button key={item.key} type="button" className={`learn-row ${current?.proposal === item.id && open ? 'selected' : ''}`} disabled={!item.target} onClick={() => item.target && openLearning(item.root, item.target, item.id)} title={item.error || item.rationale || item.title}>
          <i className={`learn-dot ${item.error ? 'error' : 'proposal'}`} /><span><b>{item.title}</b><small>{item.error ? item.error : `${item.rootTitle} · ${item.target}`}</small></span><small>{when(item.createdAt)}</small>
        </button>)}
      </section>}
      {groups.map(({ root, files }) => <section key={root.id}><h3 title={root.path}>{root.workshop ? t('Shared skills') : root.title}</h3>
        {files.map(file => {
          const status = fileStatus(file, file.proposals)
          return <button key={file.path} type="button" className={`learn-row ${open && current?.root === file.root && current.path === file.path ? 'selected' : ''}`} onClick={() => openLearning(file.root, file.path)} title={`${file.path}\n${status.text}`}>
            <i className={`learn-dot ${status.tone}`} /><span><b>{file.name}</b>{file.kind !== 'skill' && <small>{t(KIND_LABEL[file.kind])}</small>}</span>{file.at && status.tone !== 'unchanged' && <small>{when(file.at)}</small>}
          </button>
        })}
      </section>)}
      {!groups.length && <p className="learn-note">{t('No skills or Brain files found yet.')}</p>}
      <section><h3>{t('Learning log')}</h3>
        {!overview.log.length && !overview.edits.length && <p className="learn-note">{t('Applied lessons and recent edits of these files appear here.')}</p>}
        {overview.log.slice(0, 15).map(entry => <button key={entry.id} type="button" className={`learn-row log ${entry.undoneAt ? 'undone' : ''}`} onClick={() => openLearning(entry.root, entry.path)} title={entry.rationale || entry.title}>
          <i className={`learn-dot ${entry.undoneAt ? 'unchanged' : 'updated'}`} /><span><b>{entry.title}</b><small>{entry.undoneAt ? t('Undone') : t('Applied')} · {entry.path.split('/').slice(-2).join('/')}</small></span><small>{when(entry.at)}</small>
        </button>)}
        {overview.edits.slice(0, 8).map(edit => <button key={`${edit.root}:${edit.path}`} type="button" className="learn-row log" onClick={() => openLearning(edit.root, edit.path)} title={edit.path}>
          <i className="learn-dot edited" /><span><b>{edit.name}</b><small>{edit.git ? t('Edited by hand or by an agent · not committed') : t('Edited by hand or by an agent')}</small></span><small>{when(edit.at)}</small>
        </button>)}
      </section>
    </div>}
  </div>
}

function Lines({ lines }: { lines: DiffLine[] }) {
  return <div className="learn-lines" role="table" aria-label={t('Line changes')}>{lines.map((line, index) => line.tone === 'gap'
    ? <div key={index} className="learn-line gap"><span className="learn-num">⋯</span><span className="learn-text" /></div>
    : <div key={index} className={`learn-line ${line.tone}`}><span className="learn-num">{line.new ?? line.old}</span><span className="learn-sign">{line.tone === 'add' ? '+' : line.tone === 'del' ? '−' : ''}</span><span className="learn-text">{line.text || ' '}</span></div>)}</div>
}

/** The full-surface view: the stack of file cards, the proposal on the front card, and its history. */
function LearningSurface({ overview, selected }: { overview: Overview; selected: Selection }) {
  const { root, path } = selected
  const file = overview.files.find(item => item.root === root && item.path === path)
  const proposals = overview.proposals.filter(item => item.root === root && item.target === path)
  const proposalId = proposals.some(item => item.id === selected.proposal) ? selected.proposal : proposals[0]?.id || null
  const history = overview.log.filter(entry => entry.root === root && entry.path === path)
  const siblings = overview.files.filter(item => item.root === root && item.kind === (file?.kind || 'skill'))
  const at = siblings.findIndex(item => item.path === path)
  const behind = siblings.length > 1 ? [1, 2].map(step => siblings[(at + step) % siblings.length]).filter((item, index, list) => item.path !== path && list.findIndex(other => other.path === item.path) === index) : []
  const [text, setText] = useState<{ key: string; value: string | null; error: string }>({ key: '', value: null, error: '' })
  const [preview, setPreview] = useState<ProposalPreview | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState<string | null>(null)
  const [opened, setOpened] = useState<{ id: string; diff: DiffLine[] } | null>(null)
  const revision = `${root}:${path}:${file?.modified || ''}`
  useEffect(() => {
    let live = true
    api<{ text: string; truncated: boolean }>(`/learning/file?${new URLSearchParams({ root, path })}`).then(value => { if (live) setText({ key: revision, value: value.text, error: '' }) }).catch(reason => { if (live) setText({ key: revision, value: null, error: message(reason) }) })
    return () => { live = false }
  }, [root, path, revision])
  useEffect(() => {
    let live = true
    if (proposalId) api<ProposalPreview>(`/learning/proposal?${new URLSearchParams({ root, id: proposalId })}`).then(value => { if (live) setPreview(value) }).catch(reason => { if (live) setNote(message(reason)) })
    return () => { live = false }
  }, [root, proposalId, revision])
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && editing === null) closeLearning() }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) }, [editing])

  const shown = preview && preview.id === proposalId ? preview : null
  const act = async (work: () => Promise<string>) => {
    setBusy(true); setNote('')
    try { setNote(await work()); await loadLearning() } catch (reason) { setNote(message(reason)) } finally { setBusy(false) }
  }
  const apply = () => act(async () => {
    await api('/learning/apply', { root, id: proposalId, ...(editing !== null ? { text: editing, hash: shown?.hash } : {}) })
    setEditing(null); setPreview(null); forgetProposal(root, path)
    return t('Applied. You can undo it from the history below.')
  })
  const discard = () => act(async () => { await api('/learning/discard', { root, id: proposalId }); setEditing(null); setPreview(null); forgetProposal(root, path); return t('Proposal discarded. Its file is kept in .atolye/oneriler/.arsiv.') })
  const undo = (id: string, force = false) => act(async () => {
    const result = await api<{ undone: boolean; conflict: boolean }>('/learning/undo', { id, force })
    if (result.conflict) { setConfirm(id); return '' }
    setConfirm(null); return t('Undone: the earlier text is back.')
  })
  const toggleDiff = (id: string) => { if (opened?.id === id) { setOpened(null); return } api<{ diff: DiffLine[] }>(`/learning/change?id=${encodeURIComponent(id)}`).then(value => setOpened({ id, diff: value.diff })).catch(reason => setNote(message(reason))) }

  const status = fileStatus(file, proposals.length)
  const plain = text.key === revision && text.value !== null ? text.value.split('\n') : null
  return <section className="learn-surface" aria-label={t('Self-improving skills')}>
    <header>
      <span><Icon name="skills" size={16} /><strong>{t('Self-improving skills')}</strong><small>{t('Agents propose lessons; no file changes until you apply one. Nothing runs in the background.')}</small></span>
      <button className="desk-icon" onClick={closeLearning} title={`${t('Close')} · Esc`} aria-label={t('Close')}><Icon name="close" size={17} /></button>
    </header>
    <div className="learn-body">
      {proposals.length > 1 && <div className="learn-chips" role="tablist" aria-label={t('Proposals for this file')}>{proposals.map(item => <button key={item.id} type="button" role="tab" aria-selected={item.id === proposalId} onClick={() => { setEditing(null); setNote(''); openLearning(root, path, item.id) }}>{item.title}</button>)}</div>}
      <div className="learn-stack" style={{ paddingTop: 10 + behind.length * 40 }}>
        {behind.map((item, index) => <button key={item.path} type="button" className={`learn-card back back-${index + 1}`} onClick={() => openLearning(item.root, item.path)} title={t('Open {name}', { name: item.path })} aria-label={t('Open {name}', { name: item.path })}>
          <div className="learn-card-head"><Icon name="files" size={14} /><FilePath path={item.path} /></div>
        </button>).reverse()}
        <article className="learn-card front">
          <div className="learn-card-head"><Icon name="files" size={15} /><FilePath path={path} /><span className="learn-kind">{file ? t(KIND_LABEL[file.kind]) : ''}{file && file.rootTitle && file.kind !== 'skill' ? ` · ${file.rootTitle}` : ''}</span></div>
          {proposalId && shown && <div className={`learn-band ${shown.fits ? '' : 'stale'}`}>
            <b>{shown.title}</b>
            {shown.rationale && <p>{shown.rationale}</p>}
            <small>{[shown.chat && t('Chat {id}', { id: shown.chat.slice(0, 8) }), when(shown.createdAt), shown.edits ? t('{n} edits', { n: shown.edits }) : t('whole text')].filter(Boolean).join(' · ')}</small>
            {shown.problem && <p className="learn-problem" role="alert">{shown.problem}</p>}
          </div>}
          <div className="learn-card-body">
            {editing !== null ? <textarea className="learn-editor" value={editing} onChange={event => setEditing(event.target.value)} spellCheck={false} aria-label={t('Text after the change')} autoFocus />
              : proposalId && shown?.fits ? <Lines lines={shown.diff} />
              : text.error && text.key === revision ? <p className="learn-note error">{text.error}</p>
              : plain ? <Lines lines={plain.slice(0, MAX_LINES).map((line, index) => ({ tone: 'ctx', text: line, new: index + 1 }))} />
              : <p className="learn-note">{t('Loading…')}</p>}
            {editing === null && !(proposalId && shown?.fits) && plain && plain.length > MAX_LINES && <p className="learn-note">{t('Only the first {n} lines are shown.', { n: MAX_LINES })}</p>}
          </div>
          <footer className="learn-card-foot">
            <span className={`learn-status ${status.tone}`}><i className={`learn-dot ${status.tone}`} />{status.text}</span>
            {proposalId && <span className="learn-actions">
              {editing !== null ? <><button type="button" onClick={() => setEditing(null)} disabled={busy}>{t('Cancel')}</button><button type="button" className="learn-primary" onClick={() => void apply()} disabled={busy}>{t('Apply')}</button></>
                : <><button type="button" onClick={() => void discard()} disabled={busy} title={t('Moves the proposal to the archive; the file is not changed')}>{t('Discard proposal')}</button><button type="button" onClick={() => setEditing(shown?.result ?? shown?.current ?? '')} disabled={busy || !shown || shown.current === null} title={t('Edit the text before applying')}>{t('Edit')}</button><button type="button" className="learn-primary" onClick={() => void apply()} disabled={busy || !shown?.fits}>{t('Apply')}</button></>}
            </span>}
          </footer>
        </article>
      </div>
      {note && <p className="learn-note status" role="status">{note}</p>}
      <section className="learn-history" aria-label={t('Changes to this file')}>
        <h3>{t('Changes to this file')}</h3>
        {file?.state === 'edited' && file.at && <div className="learn-history-row"><i className="learn-dot edited" /><span><b>{t('Edited by hand or by an agent')}</b><small>{when(file.at)}{file.git ? ` · ${t('not committed')}` : ''}</small></span></div>}
        {history.map(entry => <div key={entry.id} className={`learn-history-item ${entry.undoneAt ? 'undone' : ''}`}>
          <div className="learn-history-row"><i className={`learn-dot ${entry.undoneAt ? 'unchanged' : 'updated'}`} /><span><b>{entry.title}</b><small>{[`+${entry.added} −${entry.removed}`, when(entry.at), entry.edited && t('edited before applying'), entry.undoneAt && `${t('Undone')} · ${when(entry.undoneAt)}`].filter(Boolean).join(' · ')}</small>{entry.rationale && <small className="learn-why">{entry.rationale}</small>}</span>
            <span className="learn-actions"><button type="button" onClick={() => toggleDiff(entry.id)} aria-expanded={opened?.id === entry.id}>{t('Show diff')}</button>{!entry.undoneAt && <button type="button" onClick={() => void undo(entry.id)} disabled={busy}>{t('Undo')}</button>}</span>
          </div>
          {confirm === entry.id && <div className="learn-confirm" role="alert"><p>{t('This file was changed again after the lesson was applied. Undoing puts back the text from before the lesson and removes those later edits too.')}</p><span><button type="button" onClick={() => setConfirm(null)} disabled={busy}>{t('Cancel')}</button><button type="button" className="danger" onClick={() => void undo(entry.id, true)} disabled={busy}>{t('Undo anyway')}</button></span></div>}
          {opened?.id === entry.id && <div className="learn-history-diff"><Lines lines={opened.diff} /></div>}
        </div>)}
        {!history.length && file?.state !== 'edited' && <p className="learn-note">{t('No lesson has been applied to this file yet.')}</p>}
      </section>
    </div>
  </section>
}

/**
 * Mounted once by the rail. While a file is open it covers the chat panel and the Workshop surface
 * (everything left of the rail and its panel), so the card stack gets the room it needs.
 */
export function LearningView() {
  const { data: overview, selection: selected, viewOpen: open } = useLearning()
  const [right, setRight] = useState(48)
  useEffect(() => {
    const rail = open ? document.querySelector('.files-container') : null
    if (!rail) return
    const observer = new ResizeObserver(() => setRight(Math.round(rail.getBoundingClientRect().width)))
    observer.observe(rail)
    return () => observer.disconnect()
  }, [open])
  if (!open || !overview || !selected) return null
  const view = <div className="learn-cover" style={{ right }}><LearningSurface key={`${selected.root}:${selected.path}`} overview={overview} selected={selected} /></div>
  const host = document.querySelector('.desktop-root')
  return host ? createPortal(view, host) : view
}
