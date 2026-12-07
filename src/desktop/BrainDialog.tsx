import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceEntity } from '../types'
import { api, onServiceEvent } from './client'
import { Icon } from './Icons'
import { t } from '../i18n'
import './brain.css'

type Place = 'core' | 'file'
type Unit = { kind: 'whole' | 'intro' | 'sub' | 'item'; title: string | null; tokens: number; place: Place; preview: string }
type Section = { title: string; tokens: number; units: Unit[] }
export type BrainStatus = {
  managed: boolean; loads: number; heavy: boolean; codexLimit: number
  claude: { tokens: number; bytes: number } | null
  agents: { tokens: number; bytes: number; same: boolean } | null
  preamble: { tokens: number }
  sections: Section[]
  index: { file: string; line: string }[]
  details: { file: string; tokens: number }[]
  sync: 'unmanaged' | 'same' | 'copy-to-agents' | 'copy-to-claude' | 'conflict'
  rules?: Rule[]
}
type Rule = { slug: string; file: string; name: string; globs: string[]; text: string; tokens: number }

// Starting points for file-scoped rules, by project kind; the user edits the patterns freely.
const rulePresets: Record<string, [string, string][]> = {
  unity: [['C# scripts', 'Assets/**/*.cs'], ['Editor tools', 'Assets/**/Editor/**/*.cs'], ['Scenes and prefabs', 'Assets/**/*.unity, Assets/**/*.prefab'], ['UI Toolkit', 'Assets/**/*.uxml, Assets/**/*.uss'], ['Shaders', 'Assets/**/*.shader, Assets/**/*.shadergraph, Assets/**/*.hlsl']],
  expo: [['Screens and components', 'src/**/*.{js,jsx,ts,tsx}'], ['App configuration', 'app.config.js, app.json, eas.json'], ['Android build', 'android/**']],
  'react-native': [['Screens and components', 'src/**/*.{js,jsx,ts,tsx}'], ['Android build', 'android/**']],
}

const formatTokens = (value: number) => value >= 1000 ? `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}K` : String(value)
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

/** The brain status of one project card; refreshed when an agent edits the guide. */
export function useBrain(id: string) {
  const [status, setStatus] = useState<BrainStatus | null>(null)
  const load = useCallback(() => api<BrainStatus>(`/projects/${encodeURIComponent(id)}/brain`).then(setStatus).catch(() => setStatus(null)), [id])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  useEffect(() => onServiceEvent(event => { if (event.type === 'brain-changed' && event.cardId === id) void load() }), [id, load])
  return { status, setStatus, reload: load }
}

/** The small badge on a project card: what every new chat in this project loads. */
export function BrainBadge({ entity }: { entity: WorkspaceEntity }) {
  const { status, setStatus, reload } = useBrain(entity.id)
  const [open, setOpen] = useState(false)
  if (!status) return null
  const missing = !status.claude && !status.agents
  const tone = status.sync === 'conflict' ? 'conflict' : missing ? 'missing' : status.heavy ? 'heavy' : status.managed ? 'ok' : 'plain'
  const label = missing ? t('No brain') : t('Brain ≈{n}', { n: formatTokens(status.loads) })
  const title = status.sync === 'conflict' ? t('CLAUDE.md and AGENTS.md were both changed. Open to choose one.')
    : missing ? t('This project has no guide for the agents yet.')
    : t('Every new chat in this project loads about {n} tokens of guide before you type anything.', { n: formatTokens(status.loads) })
  return <>
    <button className={`brain-badge ${tone}`} onClick={() => setOpen(true)} title={title}><Icon name="skills" size={13} />{label}</button>
    {open && <BrainDialog entity={entity} status={status} onStatus={setStatus} close={() => { setOpen(false); void reload() }} />}
  </>
}

export function BrainDialog({ entity, status, onStatus, close }: { entity: WorkspaceEntity; status: BrainStatus; onStatus: (value: BrainStatus) => void; close: () => void }) {
  const suggested = (value: BrainStatus) => value.sections.map(section => section.units.map(unit => unit.place))
  const [places, setPlaces] = useState<Place[][]>(() => suggested(status))
  // A new status (after a split or a sync) brings new parts: start again from its suggestions.
  const [seen, setSeen] = useState(status)
  if (seen !== status) { setSeen(status); setPlaces(suggested(status)) }
  const [openSections, setOpenSections] = useState<Set<number>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState<{ before: number; after: number; backups: string[] } | null>(null)
  const route = `/projects/${encodeURIComponent(entity.id)}/brain`
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) }, [close])

  // What the guide will cost per chat after the split: kept parts plus about 40 tokens per index line.
  const after = useMemo(() => {
    let total = status.preamble.tokens + 120
    const indexed = new Set(status.index.map(item => item.file))
    status.sections.forEach((section, s) => {
      const kept = section.units.filter((_, u) => places[s]?.[u] !== 'file')
      if (kept.length) total += kept.reduce((sum, unit) => sum + unit.tokens, 0) + 8
      if (kept.length < section.units.length) indexed.add(section.title)
    })
    return total + indexed.size * 40
  }, [places, status])
  const moving = places.some(row => row.includes('file'))
  const missing = !status.claude && !status.agents

  const run = async (action: () => Promise<BrainStatus & { before?: number; after?: number; backups?: string[] }>) => {
    setBusy(true); setError('')
    try {
      const result = await action()
      onStatus(result)
      if (result.before != null && result.after != null) setDone({ before: result.before, after: result.after, backups: result.backups || [] })
    } catch (error) { setError(message(error)) } finally { setBusy(false) }
  }
  const setSection = (s: number, place: Place) => setPlaces(rows => rows.map((row, i) => i === s ? row.map(() => place) : row))
  const setUnit = (s: number, u: number, place: Place) => setPlaces(rows => rows.map((row, i) => i === s ? row.map((value, j) => j === u ? place : value) : row))
  const toggleOpen = (s: number) => setOpenSections(value => { const next = new Set(value); if (next.has(s)) next.delete(s); else next.add(s); return next })

  const placeSwitch = (value: Place | 'mixed', set: (place: Place) => void, small = false) => <span className={`brain-switch${small ? ' small' : ''}`} role="group">
    <button type="button" className={value === 'core' ? 'on' : ''} onClick={() => set('core')} title={t('Loaded in every chat')}>{t('Every chat')}</button>
    <button type="button" className={value === 'file' ? 'on' : ''} onClick={() => set('file')} title={t('Moved to a detail file the agent reads only when needed')}>{t('When needed')}</button>
  </span>

  return createPortal(<div className="desk-scrim brain-scrim" onClick={close}><div className="desk-dialog brain-dialog" role="dialog" aria-label={t('Project brain')} onClick={event => event.stopPropagation()}>
    <div className="desk-dialog-heading"><div><span className="desk-eyebrow">{entity.title}</span><h2>{t('Project brain')}</h2></div><button type="button" className="desk-icon" onClick={close} aria-label={t('Close')}><Icon name="close" /></button></div>

    {missing ? <div className="brain-empty">
      <p>{t('This project has no CLAUDE.md or AGENTS.md. Create a short starting guide that Claude and Codex both read; fill in the blanks later.')}</p>
      <button className="brain-primary" disabled={busy} onClick={() => void run(() => api<BrainStatus>(`${route}/create`, {}))}>{busy ? t('Creating…') : t('Create brain')}</button>
    </div> : <>
      <div className="brain-meter">
        <div><small>{t('Loaded by every new chat now')}</small><strong className={status.heavy ? 'heavy' : ''}>≈{formatTokens(status.loads)} {t('tokens')}</strong></div>
        {moving && <><span aria-hidden="true">→</span><div><small>{t('After the split')}</small><strong className="good">≈{formatTokens(after)} {t('tokens')}</strong></div></>}
      </div>
      <ul className="brain-agents">
        <li>Claude · <code>CLAUDE.md</code> {status.claude ? <span>≈{formatTokens(status.claude.tokens)}</span> : <em>{t('missing')}</em>}</li>
        <li>Codex · <code>AGENTS.md</code> {status.agents ? <span>≈{formatTokens(status.agents.tokens)}{status.agents.bytes > status.codexLimit ? ` · ${t('Codex reads only the first 32 KB')}` : ''}{!status.agents.same && status.claude ? ` · ${t('different from CLAUDE.md')}` : ''}</span> : <em>{t('missing: Codex does not know this project')}</em>}</li>
      </ul>
      {status.sync === 'conflict' && <div className="brain-conflict" role="alert">
        <p>{t('CLAUDE.md and AGENTS.md were both changed since the last copy. Choose the one to keep; the other is backed up.')}</p>
        <div><button disabled={busy} onClick={() => void run(() => api<BrainStatus>(`${route}/sync`, { prefer: 'CLAUDE.md' }))}>{t('Keep CLAUDE.md')}</button><button disabled={busy} onClick={() => void run(() => api<BrainStatus>(`${route}/sync`, { prefer: 'AGENTS.md' }))}>{t('Keep AGENTS.md')}</button></div>
      </div>}
      {done && <p className="brain-done">{t('Done: every new chat now loads ≈{after} tokens instead of ≈{before}. The original is in {backup}.', { after: formatTokens(done.after), before: formatTokens(done.before), backup: done.backups[0] || '.atolye/yedek/' })}</p>}

      <p className="brain-help">{t('Choose what every chat needs. Parts marked "When needed" move to .atolye/bilgi/ and the guide keeps one line pointing to them, so the agent reads them only for related work.')}</p>
      <div className="brain-sections">
        {status.sections.map((section, s) => {
          const row = places[s] || []
          const value: Place | 'mixed' = row.every(place => place === 'core') ? 'core' : row.every(place => place === 'file') ? 'file' : 'mixed'
          const split = section.units.length > 1
          const keptCount = row.filter(place => place === 'core').length
          return <div key={s} className={`brain-section ${value}`}>
            <div className="brain-section-row">
              {split ? <button type="button" className="brain-expand" onClick={() => toggleOpen(s)} aria-expanded={openSections.has(s)}>{openSections.has(s) ? '▾' : '▸'}</button> : <span className="brain-expand" />}
              <span className="brain-title" title={section.title}>{section.title}{split && <small>{t('{kept} of {total} parts in every chat', { kept: keptCount, total: section.units.length })}</small>}</span>
              <span className="brain-tokens">≈{formatTokens(section.tokens)}</span>
              {placeSwitch(value, place => setSection(s, place))}
            </div>
            {split && openSections.has(s) && <div className="brain-units">{section.units.map((unit, u) => <div key={u} className={`brain-unit ${row[u]}`}>
              <span className="brain-title" title={unit.preview}>{unit.title || (unit.kind === 'intro' ? t('Opening text') : unit.preview)}<small>{unit.title ? unit.preview : ''}</small></span>
              <span className="brain-tokens">≈{formatTokens(unit.tokens)}</span>
              {placeSwitch(row[u], place => setUnit(s, u, place), true)}
            </div>)}</div>}
          </div>
        })}
      </div>
      <ScopedRules entity={entity} status={status} onStatus={onStatus} />
      {status.details.length > 0 && <details className="brain-details"><summary>{t('Detail files ({n})', { n: status.details.length })}</summary><ul>{status.details.map(item => <li key={item.file}><code>{item.file}</code><span>≈{formatTokens(item.tokens)}</span></li>)}</ul></details>}
      <p className="brain-note">{t('No AI is used and no tokens are spent: this only rearranges files. The original guide is copied to .atolye/yedek/ first, and nothing is deleted. CLAUDE.md and AGENTS.md stay identical; when an agent edits one, the Workshop copies it to the other.')}</p>
    </>}
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    {!missing && <div className="brain-actions">
      <button type="button" onClick={close}>{t('Close')}</button>
      {(moving || !status.managed || status.sync !== 'same') && <button type="button" className="brain-primary" disabled={busy || status.sync === 'conflict'} onClick={() => void run(() => api(route, { places }))}>{busy ? t('Working…') : moving ? t('Split and sync') : t('Sync for Codex')}</button>}
    </div>}
  </div></div>, document.body)
}

/**
 * File-scoped rules, as in Cursor: Claude loads one only when it reads or edits a matching file
 * (.claude/rules/ with `paths:`), Codex sees one line per rule in the guide and reads it on demand.
 */
function ScopedRules({ entity, status, onStatus }: { entity: WorkspaceEntity; status: BrainStatus; onStatus: (value: BrainStatus) => void }) {
  const rules = status.rules || []
  const [editing, setEditing] = useState<{ slug?: string; name: string; globs: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const route = `/projects/${encodeURIComponent(entity.id)}/brain/rules`
  const presets = rulePresets[entity.project?.kind || ''] || []
  const save = async (action: () => Promise<BrainStatus & { codex: string }>) => {
    setBusy(true); setError('')
    try {
      const result = await action()
      onStatus(result); setEditing(null)
      setNote(result.codex === 'unmanaged' && result.rules?.length ? t('Claude has the rules. For Codex, sync the guide first (the button below), then save a rule again.') : '')
    } catch (error) { setError(message(error)) } finally { setBusy(false) }
  }
  return <details className="brain-details brain-rules" open={rules.length > 0 || !!editing}>
    <summary>{t('Scoped rules ({n})', { n: rules.length })}</summary>
    <p className="brain-help">{t('Rules for some files only, such as C# scripts or scenes. Claude loads one by itself when it opens a matching file (0 tokens until then); Codex sees one line per rule in the guide and reads it when needed.')}</p>
    {rules.length > 0 && <ul className="brain-rule-list">{rules.map(rule => <li key={rule.slug}>
      <span className="brain-title" title={rule.text}>{rule.name}<small>{rule.globs.map(glob => <code key={glob}>{glob}</code>)}</small></span>
      <span className="brain-tokens">≈{formatTokens(rule.tokens)}</span>
      <button type="button" className="desk-icon" disabled={busy} onClick={() => setEditing({ slug: rule.slug, name: rule.name, globs: rule.globs.join(', '), text: rule.text })} title={t('Edit')} aria-label={t('Edit')}><Icon name="settings" size={13} /></button>
      <button type="button" className="desk-icon" disabled={busy} onClick={() => void save(() => api(route, { slug: rule.slug }, 'DELETE'))} title={t('Delete rule')} aria-label={t('Delete rule')}><Icon name="close" size={13} /></button>
    </li>)}</ul>}
    {editing ? <form className="brain-rule-form" onSubmit={event => { event.preventDefault(); void save(() => api(route, { slug: editing.slug, name: editing.name, globs: editing.globs, text: editing.text })) }}>
      {!editing.slug && presets.length > 0 && <div className="brain-rule-presets">{presets.map(([name, globs]) => <button type="button" key={name} onClick={() => setEditing({ ...editing, name: editing.name || t(name), globs })}>{t(name)}</button>)}</div>}
      <label>{t('Name')}<input value={editing.name} onChange={event => setEditing({ ...editing, name: event.target.value })} placeholder={t('e.g. C# scripts')} /></label>
      <label>{t('Files (comma separated)')}<input value={editing.globs} onChange={event => setEditing({ ...editing, globs: event.target.value })} placeholder={presets[0]?.[1] || 'Assets/**/*.cs'} spellCheck={false} /></label>
      <label>{t('Rule')}<textarea value={editing.text} onChange={event => setEditing({ ...editing, text: event.target.value })} rows={6} placeholder={t('Short and concrete: what to do and what never to do with these files.')} /></label>
      <div className="brain-actions"><button type="button" onClick={() => { setEditing(null); setError('') }}>{t('Cancel')}</button><button type="submit" className="brain-primary" disabled={busy}>{busy ? t('Working…') : t('Save rule')}</button></div>
    </form> : <button type="button" className="brain-rule-add" onClick={() => setEditing({ name: '', globs: '', text: '' })}><Icon name="plus" size={13} />{t('New rule')}</button>}
    {note && <p className="brain-note">{note}</p>}
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
  </details>
}
