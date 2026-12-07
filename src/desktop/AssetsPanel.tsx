import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceEntity } from '../types'
import type { Asset, AssetStage, AssetVersion, Preview } from './types'
import { api, reportError, setPreview } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'
import './assets.css'

// The asset chain, a tab of the Assets screen (AssetsScreen.tsx): approved concept → Blender source →
// export → Unity prefab → proof in the game. The service keeps the register and checks files
// (desktop/service/assets.mjs); this tab shows latest, approved and in-game versions and makes
// broken links visible.

const STAGES: AssetStage[] = ['concept', 'source', 'export', 'prefab', 'evidence']
const STAGE_LABELS: Record<AssetStage, string> = { concept: 'Concept', source: 'Blender source', export: 'Export', prefab: 'Unity prefab', evidence: 'In-game proof' }
const KINDS: Record<string, string> = { character: 'Character', prop: 'Prop', environment: 'Environment', vfx: 'Effect', ui: 'Interface', other: 'Other' }
const short = (version: string | null | undefined) => version ? `v${version.split('-').pop()}` : ''
const day = (value: string) => new Date(value).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const isAbsolute = (value: string) => /^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(value)
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

function useAssets(projectId: string) {
  const [assets, setAssets] = useState<Asset[] | null>(null)
  const load = useCallback(() => api<{ assets: Asset[] }>(`/projects/${encodeURIComponent(projectId)}/assets`).then(value => setAssets(value.assets)).catch(reportError), [projectId])
  useEffect(() => { void load() }, [load])
  return { assets, load }
}

/** The version chain tab of the Assets screen: each tracked asset from concept to proof in the game. */
export default function AssetChain({ entity }: { entity: WorkspaceEntity }) {
  const { assets, load } = useAssets(entity.id)
  const [selected, setSelected] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const problems = (assets || []).filter(asset => asset.versions.some(version => version.state !== 'ok' || version.findings?.length) || asset.noSource || (asset.inGameState && asset.inGameState !== 'ok')).length
  const current = assets?.find(asset => asset.id === selected)
  return <section className="assets-panel" aria-label={t('Asset chain')}>
    <div className="assets-bar">
      <p className="desk-muted">{t('Track each asset from the approved concept to proof in the game. Files are only read, never moved or changed.')}</p>
      {assets && <small>{t('{count} assets', { count: assets.length })}</small>}
      {problems > 0 && <span className="asset-badge bad">{t('{count} need attention', { count: problems })}</span>}
      <span className="build-actions"><button type="button" onClick={() => setCreating(true)}>{t('New asset')}</button></span>
    </div>
    {!!assets?.length && <div className="assets-body">
      <div className="assets-table" role="table" aria-label={t('Asset chain')}>
          <div className="assets-row head" role="row"><span role="columnheader">{t('Asset')}</span>{STAGES.map(stage => <span key={stage} role="columnheader">{t(STAGE_LABELS[stage])}</span>)}</div>
          {assets.map(asset => <button type="button" key={asset.id} className="assets-row" role="row" onClick={() => setSelected(asset.id)} data-asset={asset.id}>
            <span role="cell" className="asset-name"><strong>{asset.name}</strong><small>{t(KINDS[asset.kind] || asset.kind)}{asset.noSource ? ` · ${t('no editable source')}` : ''}</small></span>
            {STAGES.map(stage => <StageCell key={stage} asset={asset} stage={stage} />)}
          </button>)}
      </div>
    </div>}
    {creating && <AssetDialog entity={entity} close={() => setCreating(false)} saved={id => { setCreating(false); void load().then(() => setSelected(id)) }} />}
    {current && <AssetDetail entity={entity} asset={current} close={() => setSelected(null)} reload={load} />}
  </section>
}

function StageCell({ asset, stage }: { asset: Asset; stage: AssetStage }) {
  const status = asset.status[stage]
  const latest = asset.versions.find(version => version.id === status.latest)
  const label = `${t(STAGE_LABELS[stage])}: `
  if (!latest) return <span role="cell" className="asset-cell empty" data-label={label}>—</span>
  const used = asset.inGame && asset.versions.find(version => version.id === asset.inGame!.version)?.stage === stage
  return <span role="cell" className={`asset-cell ${latest.state}`} data-label={label}>
    <b>{short(latest.id)}</b>
    {latest.state === 'missing' && <em className="asset-badge bad">{t('file missing')}</em>}
    {latest.state === 'changed' && <em className="asset-badge warn">{t('changed')}</em>}
    {!!latest.findings?.length && latest.state === 'ok' && <em className="asset-badge warn" title={latest.findings.join('\n')}>{latest.findings.length} ⚠</em>}
    {status.approved && <em className={`asset-badge ${status.approvalValid ? 'ok' : 'warn'}`} title={status.approvalValid ? t('Approved by you') : t('The approved file changed or is missing')}>✓ {short(status.approved)}{status.approvalValid ? '' : ' ⚠'}</em>}
    {status.newerThanApproved && <em className="asset-badge info">{t('newer')}</em>}
    {used && <em className={`asset-badge ${asset.inGameState === 'ok' ? 'game' : 'bad'}`}>🎮 {short(asset.inGame!.version)}</em>}
  </span>
}

function AssetDialog({ entity, asset, close, saved }: { entity: WorkspaceEntity; asset?: Asset; close: () => void; saved: (id: string) => void }) {
  const [name, setName] = useState(asset?.name || '')
  const [kind, setKind] = useState(asset?.kind || 'character')
  const [budget, setBudget] = useState({ triangles: asset?.budget.triangles || '', materials: asset?.budget.materials || '', textureSize: asset?.budget.textureSize || '', heightMin: asset?.budget.heightMin || '', heightMax: asset?.budget.heightMax || '', rig: !!asset?.budget.rig })
  const [error, setError] = useState('')
  const base = `/projects/${encodeURIComponent(entity.id)}/assets`
  const save = (event: React.FormEvent) => {
    event.preventDefault(); setError('')
    const body = { name, kind, budget: { ...budget, triangles: Number(budget.triangles) || 0, materials: Number(budget.materials) || 0, textureSize: Number(budget.textureSize) || 0, heightMin: Number(budget.heightMin) || 0, heightMax: Number(budget.heightMax) || 0 } }
    const request = asset ? api<Asset>(`${base}/${asset.id}`, body, 'PATCH') : api<Asset>(base, body)
    request.then(value => saved(value.id)).catch(value => setError(message(value)))
  }
  const field = (key: 'triangles' | 'materials' | 'textureSize' | 'heightMin' | 'heightMax', label: string, step = '1') => <label className="desk-field">{t(label)}<input type="number" min={0} step={step} value={budget[key]} onChange={event => setBudget(value => ({ ...value, [key]: event.target.value }))} placeholder={t('none')} /></label>
  return createPortal(<div className="desk-scrim" onClick={close}><form className="desk-dialog asset-dialog" onClick={event => event.stopPropagation()} onSubmit={save}>
    <div className="desk-dialog-heading"><div><span className="desk-eyebrow">{entity.title}</span><h2>{asset ? t('Edit asset') : t('New asset')}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>
    <div className="asset-grid">
      <label className="desk-field">{t('Name')}<input autoFocus value={name} onChange={event => setName(event.target.value)} maxLength={120} required /></label>
      <label className="desk-field">{t('Kind')}<select value={kind} onChange={event => setKind(event.target.value)}>{Object.entries(KINDS).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}</select></label>
    </div>
    <p className="recipe-hint">{t('Budgets are optional and yours to set; without one nothing is compared.')}</p>
    <div className="asset-grid three">{field('triangles', 'Max triangles')}{field('materials', 'Max materials')}{field('textureSize', 'Max texture size (px)')}{field('heightMin', 'Min height (m)', '0.01')}{field('heightMax', 'Max height (m)', '0.01')}</div>
    <label className="recipe-check"><input type="checkbox" checked={budget.rig} onChange={event => setBudget(value => ({ ...value, rig: event.target.checked }))} />{t('Needs a rig')}</label>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    <button className="desk-primary">{t('Save')}<Icon name="arrow" size={16} /></button>
  </form></div>, document.body)
}

function checkSummary(version: AssetVersion) {
  const check = version.check
  if (!check) return ''
  const parts: string[] = []
  if (check.triangles !== undefined) parts.push(t('{count} triangles', { count: check.triangles.toLocaleString('tr-TR') }))
  if (check.size) parts.push(`${check.size.map(value => value.toFixed(2)).join(' × ')} m`)
  if (check.materials !== undefined) parts.push(t('{count} materials', { count: check.materials }))
  if (check.largestTexture) parts.push(t('texture {size} px', { size: check.largestTexture }))
  if (check.width && check.height) parts.push(`${check.width}×${check.height} px`)
  if (check.rig !== undefined) parts.push(check.rig ? t('rig') : t('no rig'))
  if (check.references !== undefined) parts.push(t('{count} references', { count: check.references }))
  if (check.hint) parts.push(t('FBX: checked by file names only'))
  return parts.join(' · ')
}

function AssetDetail({ entity, asset, close, reload }: { entity: WorkspaceEntity; asset: Asset; close: () => void; reload: () => Promise<unknown> }) {
  const base = `/projects/${encodeURIComponent(entity.id)}/assets/${asset.id}`
  const [stage, setStage] = useState<AssetStage>(() => STAGES.find(item => !asset.status[item].latest) || 'export')
  const [file, setFile] = useState('')
  const [from, setFrom] = useState('')
  const [note, setNote] = useState('')
  // Where it came from: the tool or AI, its job id and the prompt (all optional).
  const [origin, setOrigin] = useState({ tool: '', job: '', prompt: '' })
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const run = (key: string, action: () => Promise<unknown>) => { setBusy(key); setError(''); return action().then(reload).catch(value => setError(message(value))).finally(() => setBusy('')) }
  const earlier = asset.versions.filter(version => STAGES.indexOf(version.stage) < STAGES.indexOf(stage))
  const open = (version: AssetVersion) => api<Preview>(`/preview?path=${encodeURIComponent(isAbsolute(version.path) ? version.path : `${entity.project!.path.replace(/[\\/]+$/, '')}\\${version.path.replace(/\//g, '\\')}`)}`).then(setPreview).catch(reportError)
  const add = (event: React.FormEvent) => { event.preventDefault(); void run('add', () => api(`${base}/versions`, { stage, path: file, from: from || undefined, note, ...origin })).then(() => { setFile(''); setNote(''); setOrigin({ tool: '', job: '', prompt: '' }) }) }
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !editing) close() }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [close, editing])
  return createPortal(<div className="desk-scrim" onClick={close}><div className="desk-dialog asset-detail" role="dialog" aria-label={asset.name} onClick={event => event.stopPropagation()}>
    <div className="desk-dialog-heading"><div><span className="desk-eyebrow">{entity.title} · {t(KINDS[asset.kind] || asset.kind)}</span><h2>{asset.name}</h2></div><span className="asset-head-actions"><button type="button" onClick={() => setEditing(true)}>{t('Name and budget')}</button><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></span></div>
    {asset.noSource && <p className="build-warning">{t('This asset has an export or prefab but no editable source on disk.')}</p>}
    {asset.inGameState && asset.inGameState !== 'ok' && <p className="build-error">{t(asset.inGameState === 'missing' ? 'The version marked as used in the game is missing.' : 'The version marked as used in the game has changed since it was marked.')}</p>}
    <div className="asset-stages">{STAGES.map(item => {
      const versions = asset.versions.filter(version => version.stage === item)
      const status = asset.status[item]
      return <section key={item} className="asset-stage" data-stage={item}>
        <h3>{t(STAGE_LABELS[item])}<small>{versions.length ? t('latest {version}', { version: short(status.latest) }) : t('none yet')}</small></h3>
        <ul>{[...versions].reverse().map(version => {
          const approved = status.approved === version.id
          const used = asset.inGame?.version === version.id
          return <li key={version.id} className={version.state} data-version={version.id}>
            <div className="asset-version-head">
              <b>{short(version.id)}</b>
              <button type="button" className="task-link" onClick={() => void open(version)} title={version.path} disabled={version.state === 'missing'}>{version.path.split(/[\\/]/).pop()}</button>
              {version.state === 'missing' && <em className="asset-badge bad">{t('file missing')}</em>}
              {version.state === 'changed' && <em className="asset-badge warn">{t('changed since recorded')}</em>}
              {approved && <em className={`asset-badge ${status.approvalValid ? 'ok' : 'warn'}`}>{status.approvalValid ? t('approved by you') : t('approval no longer matches the file')}</em>}
              {used && <em className="asset-badge game">{t('used in the game')}</em>}
            </div>
            <small className="asset-meta">{day(version.at)} · <code title={version.sha256}>{version.sha256.slice(0, 10)}</code>{version.from ? ` · ${t('from {version}', { version: `${t(STAGE_LABELS[version.from.replace(/-\d+$/, '') as AssetStage] || version.from)} ${short(version.from)}` })}` : ''}{version.note ? ` · ${version.note}` : ''}</small>
            {checkSummary(version) && <small className="asset-meta">{checkSummary(version)}</small>}
            {(version.tool || version.job || version.note) && <small className="asset-meta">{[version.tool, version.job ? t('job {id}', { id: version.job }) : '', version.note].filter(Boolean).join(' · ')}</small>}
            {version.prompt && <details className="asset-prompt"><summary>{t('Prompt')}</summary><p>{version.prompt}</p></details>}
            {!!version.findings?.length && <ul className="asset-findings">{version.findings.map(text => <li key={text}>{text}</li>)}</ul>}
            <div className="asset-version-actions">
              {approved ? <button type="button" disabled={!!busy} onClick={() => void run('approve', () => api(`${base}/approve`, { stage: item, approved: false }))}>{t('Withdraw approval')}</button>
                : <button type="button" disabled={!!busy || version.state !== 'ok'} onClick={() => void run('approve', () => api(`${base}/approve`, { stage: item, version: version.id }))}>{t('Approve this version')}</button>}
              {(item === 'export' || item === 'prefab') && (used ? <button type="button" disabled={!!busy} onClick={() => void run('game', () => api(`${base}/in-game`, { version: null }))}>{t('Not used in the game')}</button>
                : <button type="button" disabled={!!busy || version.state === 'missing'} onClick={() => void run('game', () => api(`${base}/in-game`, { version: version.id }))}>{t('Used in the game')}</button>)}
              {version.state !== 'missing' && <button type="button" disabled={!!busy} onClick={() => void run('check', () => api(`${base}/recheck`, { version: version.id }))}>{t('Check again')}</button>}
            </div>
          </li>
        })}</ul>
      </section>
    })}</div>
    <form className="asset-add" onSubmit={add}>
      <h3>{t('Record a version')}</h3>
      <div className="asset-grid three">
        <label className="desk-field">{t('Stage')}<select value={stage} onChange={event => { setStage(event.target.value as AssetStage); setFrom('') }}>{STAGES.map(item => <option key={item} value={item}>{t(STAGE_LABELS[item])}</option>)}</select></label>
        <label className="desk-field asset-path">{t('File')}<input value={file} onChange={event => setFile(event.target.value)} placeholder="Assets/Modeller/karakter.glb" required /></label>
        <label className="desk-field">{t('Made from')}<select value={from} onChange={event => setFrom(event.target.value)}><option value="">{t('Not linked')}</option>{earlier.map(version => <option key={version.id} value={version.id}>{t(STAGE_LABELS[version.stage])} {short(version.id)}</option>)}</select></label>
      </div>
      <label className="desk-field">{t('Note')}<input value={note} onChange={event => setNote(event.target.value)} maxLength={400} /></label>
      <div className="asset-grid three">
        <label className="desk-field">{t('Made with')}<input value={origin.tool} onChange={event => setOrigin({ ...origin, tool: event.target.value })} maxLength={60} list="asset-tools" placeholder="fal.ai, Higgsfield, Blender…" /></label>
        <label className="desk-field">{t('Job number')}<input value={origin.job} onChange={event => setOrigin({ ...origin, job: event.target.value })} maxLength={120} /></label>
      </div>
      <datalist id="asset-tools">{['fal.ai', 'Higgsfield', 'Blender', 'Unity', 'Claude', 'Codex', 'Aseprite', 'Photoshop'].map(name => <option key={name} value={name} />)}</datalist>
      <label className="desk-field">{t('Prompt')}<textarea value={origin.prompt} onChange={event => setOrigin({ ...origin, prompt: event.target.value })} maxLength={2000} rows={2} /></label>
      {error && <p className="desk-error-inline" role="alert">{error}</p>}
      <button className="desk-primary" disabled={!!busy || !file.trim()}>{busy === 'add' ? t('Checking…') : t('Record')}</button>
    </form>
    {editing && <AssetDialog entity={entity} asset={asset} close={() => setEditing(false)} saved={() => { setEditing(false); void reload() }} />}
  </div></div>, document.body)
}
