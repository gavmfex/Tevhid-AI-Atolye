import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceEntity, WorkspaceState } from '../types'
import type { BuildRecipe, BuildRun } from './types'
import { api, onServiceEvent, reportError, useDesktop } from './client'
import { Icon } from './Icons'
import { useFileUrl } from './fileUrl'
import Annotator from './Annotator'
import { t } from '../i18n'
import './builds.css'

// Build → run → show the result on a project page. The service does the work and keeps the record
// (desktop/service/builds.mjs); this panel shows the stage, a short error summary and the result.
// Full logs open only on request.

type Device = { serial: string; state: string; model: string; emulator: boolean }
const STAGES: BuildRun['stage'][] = ['checking', 'building', 'installing', 'launching', 'capturing']
const STAGE_LABELS: Record<BuildRun['stage'], string> = { checking: 'Checks', building: 'Build', installing: 'Install', launching: 'Launch', capturing: 'Screenshot' }
const STATE_LABELS: Record<BuildRun['state'], string> = { running: 'Running', succeeded: 'Succeeded', failed: 'Failed', cancelled: 'Cancelled' }
const folderKey = (value: string) => value.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase()
const time = (value: string) => new Date(value).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const megabytes = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
const stagesFor = (recipe: BuildRecipe) => STAGES.filter(stage => stage === 'checking' || (stage === 'building' ? !!recipe.build.command : recipe.run.target === 'android' && (stage !== 'capturing' || recipe.run.capture)))

function useRuns(projectId: string) {
  const [runs, setRuns] = useState<BuildRun[]>([])
  const load = useCallback(() => api<BuildRun[]>(`/projects/${encodeURIComponent(projectId)}/builds`).then(setRuns).catch(reportError), [projectId])
  useEffect(() => { void load() }, [load])
  useEffect(() => onServiceEvent(event => {
    const run = event.run
    if (event.type !== 'build' || !run || run.projectId !== projectId) return
    setRuns(current => [run, ...current.filter(item => item.id !== run.id)].slice(0, 10))
  }), [projectId])
  return runs
}

export default function BuildPanel({ entity }: { entity: WorkspaceEntity }) {
  const project = entity.project!
  const recipe = project.recipe
  const runs = useRuns(entity.id)
  const { sessions, connected } = useDesktop()
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState(false)
  // The bell opens a finished build's details; the project page may mount just after the request.
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [serial, setSerial] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const latest = runs[0]
  const running = latest?.state === 'running'
  const android = recipe?.run.target === 'android'
  useEffect(() => {
    if (!android || !open) return
    api<{ android: Device[] }>('/screens').then(value => setDevices(value.android.filter(device => device.state === 'device'))).catch(() => setDevices([]))
  }, [android, open])
  const chosen = devices?.find(device => device.serial === (serial || recipe?.run.serial)) || (!serial && !recipe?.run.serial ? devices?.find(device => device.emulator) || devices?.[0] : undefined)
  const physical = !!chosen && !chosen.emulator
  // Agents working in this project may still change files while a build reads them.
  const working = sessions.filter(item => item.activity === 'working' && (folderKey(item.cwd) === folderKey(project.path) || folderKey(item.cwd).startsWith(folderKey(project.path) + '\\')))
  const start = () => { setBusy(true); api(`/projects/${encodeURIComponent(entity.id)}/builds`, { serial: chosen?.serial, allowDevice: physical && consent }).then(() => { setOpen(true); setConsent(false) }).catch(reportError).finally(() => setBusy(false)) }

  return <section className={`build-panel ${latest ? latest.state : ''}`} aria-label={t('Build and run')}>
    <div className="build-bar">
      <button type="button" className="build-toggle" onClick={() => setOpen(value => !value)} aria-expanded={open}>{open ? '▾' : '▸'} <Icon name="play" size={12} />{t('Build and run')}</button>
      {latest && <span className={`build-chip ${latest.state}`}>{t(STATE_LABELS[latest.state])}{latest.state === 'running' ? ` · ${t(STAGE_LABELS[latest.stage])}` : ''}</span>}
      {latest?.source && <small title={t('Source version this run built')}>{latest.source.label}</small>}
      <span className="build-actions">
        {recipe && !running && <button type="button" className="build-start" disabled={!connected || busy || (physical && !consent && open)} onClick={() => { if (physical && !consent) { setOpen(true); return } start() }}>{latest && latest.state !== 'succeeded' ? t('Retry') : t('Build and run')}</button>}
        {running && <button type="button" onClick={() => api(`/builds/${latest.id}/cancel`, {}).catch(reportError)}>{t('Stop the build')}</button>}
        <button type="button" onClick={() => setEditing(true)}>{recipe ? t('Recipe') : t('Add a recipe')}</button>
      </span>
    </div>
    {open && <div className="build-body">
      {!recipe && <p className="desk-muted">{t('Save how this project is built and where it runs. Nothing runs until you press Build and run.')}</p>}
      {recipe && android && <div className="build-device">
        <label>{t('Device')}<select value={chosen?.serial || ''} onChange={event => { setSerial(event.target.value); setConsent(false) }}>
          {!devices?.length && <option value="">{devices ? t('No Android device ready') : t('Looking for devices…')}</option>}
          {devices?.map(device => <option key={device.serial} value={device.serial}>{device.model} · {device.emulator ? t('emulator') : t('physical device')}</option>)}
        </select></label>
        {physical && <label className="build-consent"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />{t('Install and open the app on this physical device for this run')}</label>}
      </div>}
      {working.length > 0 && <p className="build-warning">{t('{names} is working in this project; files may change during the build. Nothing is interrupted.', { names: working.map(item => item.name).join(', ') })}</p>}
      {latest ? <RunView run={latest} entity={entity} /> : recipe && <p className="desk-muted">{t('No runs yet.')}</p>}
      {runs.length > 1 && <details className="build-history"><summary>{t('Earlier runs')}</summary><ul>{runs.slice(1, 6).map(run => <li key={run.id}><span className={`build-chip ${run.state}`}>{t(STATE_LABELS[run.state])}</span><small>{time(run.startedAt)} · {run.source?.label || ''}</small>{run.error && <small className="build-error-line" title={run.error}>{run.error}</small>}</li>)}</ul></details>}
    </div>}
    {editing && <RecipeDialog entity={entity} close={() => setEditing(false)} />}
  </section>
}

function RunView({ run, entity }: { run: BuildRun; entity: WorkspaceEntity }) {
  const [log, setLog] = useState<string | null>(null)
  const [marking, setMarking] = useState(false)
  const shot = useFileUrl(run.screenshot)
  const stages = stagesFor(run.recipe)
  const current = stages.indexOf(run.stage)
  const proven = run.state === 'succeeded' && !run.unbuilt && (!run.artifact || run.artifact.fresh)
  const loadLog = () => api<{ text: string }>(`/builds/${run.id}/log?tail=300`).then(value => setLog(value.text)).catch(reportError)
  const showing = log !== null
  // An open log refreshes once the run ends.
  useEffect(() => { if (showing && run.state !== 'running') api<{ text: string }>(`/builds/${run.id}/log?tail=300`).then(value => setLog(value.text)).catch(() => {}) }, [showing, run.state, run.id])
  return <div className="build-run">
    <ol className="build-stages">{stages.map((stage, index) => <li key={stage} className={index < current || (index === current && run.state === 'succeeded') ? 'done' : index === current ? run.state : ''}>{t(STAGE_LABELS[stage])}</li>)}</ol>
    {run.error && <p className="build-error" role="alert">{run.error}</p>}
    {run.summary.length > 0 && run.state === 'failed' && <pre className="build-summary">{run.summary.join('\n')}</pre>}
    <dl className="build-facts">
      <dt>{t('Started')}</dt><dd>{time(run.startedAt)}{run.endedAt ? ` · ${Math.max(1, Math.round((Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000))} s` : ''}</dd>
      {run.source && <><dt>{t('Source')}</dt><dd>{run.source.label}</dd></>}
      {run.artifact && <><dt>{t('Output')}</dt><dd title={run.artifact.path}>{run.artifact.path.split(/[\\/]/).pop()} · {megabytes(run.artifact.size)} · <code title={run.artifact.sha256}>{run.artifact.sha256.slice(0, 10)}</code> · {run.artifact.fresh ? t('made in this run') : t('older file, not counted')}</dd></>}
      {run.device && <><dt>{t('Device')}</dt><dd>{run.device.model} · {run.device.emulator ? t('emulator') : t('physical device')}{run.package ? ` · ${run.package}` : ''}</dd></>}
    </dl>
    {run.unbuilt && run.state === 'succeeded' && <p className="build-warning">{t('No build command: an existing file was used, so this run does not prove a new build.')}</p>}
    {shot && <div className="build-shot"><img src={shot} alt={t('Screenshot after launch')} /><button type="button" onClick={() => setMarking(true)}>{t('Mark up and send')}</button></div>}
    <div className="build-run-actions">
      {proven && <EvidenceButton run={run} entity={entity} />}
      <button type="button" onClick={() => log === null ? void loadLog() : setLog(null)}>{log === null ? t('Show log') : t('Hide log')}</button>
    </div>
    {log !== null && <pre className="build-log">{log || t('The log is empty.')}</pre>}
    {marking && run.screenshot && <Annotator source={run.screenshot} label={`${entity.title} · ${run.id}`} close={() => setMarking(false)} done={() => setMarking(false)} />}
  </div>
}

/** Records this exact run (its id and source version) on a task as build evidence. */
function EvidenceButton({ run, entity }: { run: BuildRun; entity: WorkspaceEntity }) {
  const [tasks, setTasks] = useState<WorkspaceEntity[] | null>(null)
  const [done, setDone] = useState('')
  const load = () => api<WorkspaceState>('/workspace').then(value => setTasks(value.entities.filter(item => item.task && item.status !== 'archived' && (!item.task.projectId || item.task.projectId === entity.id)))).catch(reportError)
  const add = (task: WorkspaceEntity) => {
    const text = [t('Build and run succeeded'), run.artifact && run.artifact.path.split(/[\\/]/).pop(), run.device?.model].filter(Boolean).join(' · ')
    api(`/workspace/cards/${encodeURIComponent(task.id)}/task/evidence`, { text, kind: 'build', path: run.screenshot || run.artifact?.path, build: run.id, source: run.source?.label }).then(() => { setDone(task.title); setTasks(null) }).catch(reportError)
  }
  if (done) return <small className="build-done">{t('Added to "{task}".', { task: done })}</small>
  if (!tasks) return <button type="button" onClick={() => void load()}>{t('Add as task evidence')}</button>
  return <select autoFocus value="" onChange={event => { const task = tasks.find(item => item.id === event.target.value); if (task) add(task) }} onBlur={() => setTasks(null)} aria-label={t('Add as task evidence')}>
    <option value="" disabled>{tasks.length ? t('Choose a task…') : t('No task for this project')}</option>
    {tasks.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
  </select>
}

/** A suggested recipe; `script` is Unity's build script the recipe calls. */
interface Preset { kind: string | null; command: string; output: string; note: string; script?: { path: string; exists: boolean } }

function RecipeDialog({ entity, close }: { entity: WorkspaceEntity; close: () => void }) {
  const current = entity.project!.recipe
  const [command, setCommand] = useState(current?.build.command || '')
  const [output, setOutput] = useState(current?.build.output || '')
  const [timeout, setTimeoutMinutes] = useState(current?.build.timeoutMinutes || 30)
  const [target, setTarget] = useState<BuildRecipe['run']['target']>(current?.run.target || 'none')
  const [capture, setCapture] = useState(current?.run.capture !== false)
  const [wait, setWait] = useState(current?.run.waitSeconds ?? 6)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Hazır tarif: the service suggests a command for the project's kind (desktop/service/build-presets.mjs).
  const [preset, setPreset] = useState<Preset | null>(null)
  const base = `/projects/${encodeURIComponent(entity.id)}/recipe`
  const suggest = () => api<Preset>(`${base}/suggest`).then(value => {
    setPreset(value)
    if (value.command) { setCommand(value.command); setOutput(value.output); setTarget('android'); setCapture(true) }
  }).catch(reportError)
  const addScript = () => api(`${base}/unity-script`, {}).then(suggest).catch(reportError)
  const save = (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    api(`/projects/${encodeURIComponent(entity.id)}/recipe`, { build: { command, output, timeoutMinutes: timeout }, run: { target, serial: current?.run.serial || '', capture, waitSeconds: wait } }).then(close).catch(value => { setError(value instanceof Error ? value.message : String(value)); setBusy(false) })
  }
  return createPortal(<div className="desk-scrim" onClick={close}><form className="desk-dialog recipe-dialog" onClick={event => event.stopPropagation()} onSubmit={save}>
    <div className="desk-dialog-heading"><div><span className="desk-eyebrow">{entity.title}</span><h2>{t('Build and run recipe')}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>
    <div className="recipe-preset">
      <button type="button" onClick={() => void suggest()}>{'\u{2728}'} {t('Ready recipe')}</button>
      {preset?.note && <small>{preset.note}</small>}
      {preset?.script && !preset.script.exists && <button type="button" onClick={() => void addScript()}>{t('Add the build script ({path})', { path: preset.script.path })}</button>}
    </div>
    <label className="desk-field">{t('Build command')}<textarea value={command} onChange={event => setCommand(event.target.value)} rows={3} placeholder={entity.project!.kind === 'unity' ? '"C:\\Program Files\\Unity\\Hub\\Editor\\<sürüm>\\Editor\\Unity.exe" -batchmode -quit -projectPath . -executeMethod Derleme.Android -logFile -' : 'npm run build'} /></label>
    <p className="recipe-hint">{t('Runs in the project folder. A Unity batch build does not start while the editor has the project open; the Workshop never closes the editor.')}</p>
    <div className="recipe-row">
      <label className="desk-field">{t('Output file')}<input value={output} onChange={event => setOutput(event.target.value)} placeholder="Builds/oyun.apk" /></label>
      <label className="desk-field">{t('Time limit (minutes)')}<input type="number" min={1} max={180} value={timeout} onChange={event => setTimeoutMinutes(Number(event.target.value))} /></label>
    </div>
    <div className="recipe-row">
      <label className="desk-field">{t('Run on')}<select value={target} onChange={event => setTarget(event.target.value as BuildRecipe['run']['target'])}><option value="none">{t('Build only')}</option><option value="android">{t('Android device or emulator')}</option></select></label>
      {target === 'android' && <label className="desk-field">{t('Screenshot after (seconds)')}<input type="number" min={0} max={60} value={wait} disabled={!capture} onChange={event => setWait(Number(event.target.value))} /></label>}
    </div>
    {target === 'android' && <label className="recipe-check"><input type="checkbox" checked={capture} onChange={event => setCapture(event.target.checked)} />{t('Take a screenshot after launch')}</label>}
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <button className="desk-primary" disabled={busy}>{t('Save')}<Icon name="arrow" size={16} /></button>
  </form></div>, document.body)
}
