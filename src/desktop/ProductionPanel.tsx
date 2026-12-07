import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceEntity } from '../types'
import type { Preview } from './types'
import { api, onServiceEvent, reportError, setPreview, useDesktop } from './client'
import { AgentLogo, Icon } from './Icons'
import { t } from '../i18n'
import './annotator.css'
import './context-pack.css'
import './production.css'

// Production recipes on a task: the project skills as visible steps. The user picks each step's
// role, previews its prompt and sends it; outputs and paid job ids come back through the step's
// manifest (desktop/service/production.mjs). Approved outputs flow to the next step.

type File = { path: string; sha256: string; size: number; attempt: number; approvedAt?: string; state?: 'ok' | 'changed' | 'missing' }
type Job = { provider: string; id: string; status: 'pending' | 'done' | 'failed' | 'timeout'; attempt: number }
type Step = { key: string; title: string; skill: string; skillPath: string; paid?: boolean; role: string; status: 'pending' | 'running' | 'review' | 'approved' | 'failed'; attempts: number; chat: string | null; outputs: File[]; approved: File[]; jobs: Job[]; note: string; inputs: string[]; manifest: string }
type ProductionState = { id: string; recipe: string; title: string; steps: Step[] }
type Recipes = Record<string, { title: string; steps: { title: string; skill: string; paid: boolean }[] }>
const STATUS: Record<Step['status'], string> = { pending: 'Waiting', running: 'In progress', review: 'Outputs to review', approved: 'Approved', failed: 'Failed' }
const name = (file: string) => file.split(/[\\/]/).pop()
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const openFile = (file: string) => api<Preview>(`/preview?path=${encodeURIComponent(file)}`).then(setPreview).catch(reportError)

export default function ProductionPanel({ entity }: { entity: WorkspaceEntity }) {
  const base = `/workspace/cards/${encodeURIComponent(entity.id)}/production`
  const [state, setState] = useState<{ production: ProductionState | null; recipes?: Recipes } | null>(null)
  const [recipe, setRecipe] = useState('')
  const [starting, setStarting] = useState<Step | null>(null)
  const load = useCallback(() => api<{ production: ProductionState | null; recipes?: Recipes }>(base).then(setState).catch(reportError), [base])
  useEffect(() => { void load() }, [load, entity.updated])
  useEffect(() => onServiceEvent(event => { if (event.type === 'workspace-changed') void load() }), [load])
  if (!state) return null
  const run = (action: () => Promise<unknown>) => action().then(load).catch(reportError)
  if (!state.production) {
    const recipes = state.recipes || {}
    return <section className="production"><h4>{t('Production recipe')}</h4>
      <p className="production-help">{t('Connect the project skills as visible steps. You pick the role for each step; nothing runs or costs money until you send a step.')}</p>
      <div className="production-choose">
        <select value={recipe} onChange={event => setRecipe(event.target.value)} aria-label={t('Recipe')}><option value="">{t('Choose a recipe…')}</option>{Object.entries(recipes).map(([key, value]) => <option key={key} value={key}>{value.title}</option>)}</select>
        <button type="button" disabled={!recipe} onClick={() => run(() => api(base, { recipe }))}>{t('Use this recipe')}</button>
      </div>
      {recipe && <ol className="production-outline">{recipes[recipe].steps.map(step => <li key={step.title}>{step.title}<small> · {step.skill}{step.paid ? ` · ${t('may cost money')}` : ''}</small></li>)}</ol>}
    </section>
  }
  const production = state.production
  return <section className="production"><h4>{t('Production recipe')} · {production.title}</h4>
    <ol className="production-steps">{production.steps.map((step, index) => <StepRow key={step.key} index={index} step={step} base={base} reload={load} onStart={() => setStarting(step)} />)}</ol>
    {starting && <StartStep entity={entity} base={base} step={starting} close={() => { setStarting(null); void load() }} />}
  </section>
}

function StepRow({ step, index, base, reload, onStart }: { step: Step; index: number; base: string; reload: () => Promise<unknown>; onStart: () => void }) {
  const { settings } = useDesktop()
  const roles = settings.roles || []
  const [picked, setPicked] = useState<string[]>([])
  const [error, setError] = useState('')
  const run = (action: () => Promise<unknown>) => { setError(''); return action().then(reload).catch(value => setError(message(value))) }
  const url = `${base}/${step.key}`
  const changed = step.approved.filter(file => file.state && file.state !== 'ok')
  const openJobs = step.jobs.filter(job => job.status === 'pending' || job.status === 'timeout')
  return <li className={`production-step ${step.status}`} data-step={step.key}>
    <div className="production-step-head">
      <span className="production-number">{index + 1}</span>
      <strong>{step.title}</strong>
      <button type="button" className="task-link" onClick={() => void openFile(step.skillPath)} title={step.skillPath}>{step.skill}</button>
      {step.paid && <em className="asset-badge warn">{t('may cost money')}</em>}
      <span className={`build-chip ${step.status === 'approved' ? 'succeeded' : step.status === 'failed' ? 'failed' : step.status === 'running' ? 'running' : ''}`}>{t(STATUS[step.status])}{step.attempts > 1 ? ` · ${t('try {count}', { count: step.attempts })}` : ''}</span>
    </div>
    <div className="production-step-body">
      <label className="production-role">{t('Role')}<select value={step.role} onChange={event => void run(() => api(`${url}/role`, { role: event.target.value }))} aria-label={t('Role for {step}', { step: step.title })}>
        <option value="">{t('Choose a role…')}</option>{roles.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
      </select>{(() => { const role = roles.find(item => item.id === step.role); return role ? <small><AgentLogo agent={role.agent} size={11} /> {role.agent === 'claude' ? 'Claude' : 'Codex'}{role.model !== 'auto' ? ` · ${role.model}` : ''}</small> : null })()}</label>
      {step.inputs.length > 0 && <small className="production-meta">{t('Inputs')}: {step.inputs.map(name).join(', ')}</small>}
      {step.approved.length > 0 && <div className="production-files"><small>{t('Approved')}:</small>{step.approved.map(file => <button type="button" key={file.path} className={`production-file ${file.state || ''}`} onClick={() => void openFile(file.path)} title={file.path}>{name(file.path)}{file.state === 'changed' ? ` ⚠ ${t('changed')}` : file.state === 'missing' ? ` ⚠ ${t('file missing')}` : ''}</button>)}</div>}
      {changed.length > 0 && <p className="build-warning">{t('An approved output changed or disappeared after approval. Check it before going on.')}</p>}
      {step.status === 'review' && <div className="production-review"><small>{t('Outputs of try {count}', { count: step.attempts })}:</small>{step.outputs.map(file => <label key={file.path}><input type="checkbox" checked={picked.includes(file.path)} onChange={event => setPicked(current => event.target.checked ? [...current, file.path] : current.filter(item => item !== file.path))} /><button type="button" className="task-link" onClick={() => void openFile(file.path)} title={file.path}>{name(file.path)}</button></label>)}</div>}
      {step.jobs.length > 0 && <small className="production-meta">{t('Paid jobs')}: {step.jobs.map(job => `${job.provider} · ${job.id} (${job.status})`).join(', ')}</small>}
      {step.note && <small className="production-meta">{step.note}</small>}
      {error && <p className="desk-error-inline" role="alert">{error}</p>}
      <div className="production-actions">
        {(step.status === 'pending') && <button type="button" className="production-primary" disabled={!step.role} onClick={onStart} title={step.role ? undefined : t('Choose a role first')}>{t('Start…')}</button>}
        {step.status === 'running' && <button type="button" onClick={() => void run(() => api(`${url}/manifest`, {}))}>{t('Read the manifest')}</button>}
        {step.status === 'review' && <button type="button" className="production-primary" disabled={!picked.length} onClick={() => void run(() => api(`${url}/approve`, { paths: picked })).then(() => setPicked([]))}>{t('Approve selected')}</button>}
        {(step.status === 'running' || step.status === 'review') && <button type="button" onClick={() => void run(() => api(`${url}/fail`, {}))}>{t('Mark failed')}</button>}
        {(step.status === 'failed' || step.status === 'approved' || step.status === 'review') && <button type="button" onClick={() => void run(() => api(`${url}/retry`, {}))}>{t('Run again')}</button>}
        {openJobs.length > 0 && step.status === 'pending' && <small className="production-meta">{t('The retry continues the recorded paid jobs instead of starting new ones.')}</small>}
      </div>
    </div>
  </li>
}

function StartStep({ entity, base, step, close }: { entity: WorkspaceEntity; base: string; step: Step; close: () => void }) {
  const { sessions } = useDesktop()
  const chats = sessions.filter(item => item.open !== false && item.agent !== 'shell')
  const [prompt, setPrompt] = useState<{ text: string; hash: string } | null>(null)
  const [chatId, setChatId] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { api<{ text: string; hash: string }>(`${base}/${step.key}/prompt`, {}).then(setPrompt).catch(value => setError(message(value))) }, [base, step.key])
  const send = (submit: boolean) => {
    if (!prompt) return
    setBusy(submit ? 'send' : 'add'); setError('')
    api(`${base}/${step.key}/start`, { hash: prompt.hash, chatId: chatId || undefined, paidConsent: consent, submit }).then(close).catch(value => { setError(message(value)); setBusy('') })
  }
  return createPortal(<div className="desk-scrim" onClick={close}><div className="desk-dialog context-dialog" role="dialog" aria-label={t('Start step')} onClick={event => event.stopPropagation()}>
    <div className="desk-dialog-heading"><div><span className="desk-eyebrow">{entity.title}</span><h2>{step.title}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>
    <p className="recipe-hint">{t('This is the exact message the chat receives. The agent writes its outputs and paid job ids to the manifest; you approve the outputs.')}</p>
    <pre className="annotator-message context-text">{prompt?.text || error || t('Loading…')}</pre>
    <div className="context-foot">
      <label>{t('Chat')}<select aria-label={t('Chat')} value={chatId} onChange={event => setChatId(event.target.value)}><option value="">{t('New chat with the step’s role')}</option>{chats.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    </div>
    {step.paid && <label className="build-consent production-consent"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />{t('This step may start paid generation. I allow it for this run.')}</label>}
    {error && prompt && <p className="desk-error-inline" role="alert">{error}</p>}
    <div className="annotator-send">
      <button type="button" disabled={!prompt || !!busy || (step.paid && !consent)} onClick={() => send(false)}>{busy === 'add' ? t('Adding…') : t('Add to chat')}</button>
      <button type="button" className="desk-primary" disabled={!prompt || !!busy || (step.paid && !consent)} onClick={() => send(true)}>{busy === 'send' ? t('Sending…') : t('Add and send')}</button>
    </div>
  </div></div>, document.body)
}
