import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, reportError, selectChat, setPreview } from './client'
import type { Preview } from './types'
import type { WorkspaceEntity as Entity } from '../types'
import { AgentLogo, Icon } from './Icons'
import { t } from '../i18n'
import './defter.css'

type Git = { repo: false; parent: string | null } | {
  repo: true; branch: string | null; changes: { staged: number; modified: number; untracked: number; total: number }
  files: { status: string; path: string }[]; last: { hash: string; date: string; subject: string } | null
  upstream: { ahead: number; behind: number } | null; remotes: string[]; initialized?: { files: number; wroteIgnore: boolean }
}
type Summary = {
  project: { id: string; title: string; path: string; kind: string }
  git: Git; warnings: string[]
  trees: { kind: string; scenes: { path: string; inBuild: boolean; enabled: boolean }[]; written: string[] | null; folder: string }
  obsidian: { vault: string | null; linked: boolean }; notebook: boolean
}
type TreeNode = { name: string; active: boolean; components: string[]; prefab: string | boolean | null; children: TreeNode[] }
type SearchResult = {
  files: { path: string; full: string; line: number; text: string; projectId: string; projectTitle: string }[]
  chats: { key: string; projectId: string; title: string; appName: string; workshopId: string | null; agent: 'claude' | 'codex'; at: string; role: 'user' | 'assistant'; text: string }[]
  truncated: boolean
}

/** Opens the project-wide search window (also Ctrl+Shift+F outside a terminal). */
const openSearch = () => window.dispatchEvent(new Event('atolye-search'))
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const join = (...parts: string[]) => parts.join('\\').replace(/[\\/]+/g, '\\')
const preview = (file: string) => api<Preview>(`/preview?path=${encodeURIComponent(file)}`).then(setPreview).catch(reportError)
const day = (value: string) => new Date(value).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })


function Tree({ nodes, level = 0 }: { nodes: TreeNode[]; level?: number }) {
  return <ul className="defter-tree">{nodes.map((node, index) => <TreeRow key={`${node.name}-${index}`} node={node} level={level} />)}</ul>
}
function TreeRow({ node, level }: { node: TreeNode; level: number }) {
  const [open, setOpen] = useState(level < 1)
  return <li>
    <button className={`defter-node${node.active ? '' : ' inactive'}`} onClick={() => setOpen(value => !value)} style={{ paddingLeft: 4 + level * 12 }} title={node.components.join(', ')}>
      <Icon name="arrow" size={9} style={{ visibility: node.children.length ? 'visible' : 'hidden', transform: open ? 'rotate(90deg)' : undefined }} />
      {node.prefab && <span className="defter-prefab" title={typeof node.prefab === 'string' ? node.prefab : t('Prefab')}>▣</span>}
      <span>{node.name}</span>{node.components.length > 0 && <small>{node.components.join(', ')}</small>}
    </button>
    {open && node.children.length > 0 && <Tree nodes={node.children} level={level + 1} />}
  </li>
}

function SceneTree({ id, path }: { id: string; path: string }) {
  const [tree, setTree] = useState<{ roots: TreeNode[]; count: number; truncated: boolean } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api<{ roots: TreeNode[]; count: number; truncated: boolean }>(`/defter/${encodeURIComponent(id)}/scene?path=${encodeURIComponent(path)}`).then(setTree).catch(error => setError(message(error))) }, [id, path])
  if (error) return <p className="desk-error-inline">{error}</p>
  if (!tree) return <p className="defter-note">{t('Reading the scene file…')}</p>
  return <div className="defter-scene"><p className="defter-note">{t('{n} objects · from the saved scene file; unsaved changes in Unity are not shown.', { n: tree.count })}</p><Tree nodes={tree.roots} /></div>
}

function GitSection({ summary, reload }: { summary: Summary; reload: () => void }) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [files, setFiles] = useState(false)
  const git = summary.git
  const start = async () => {
    setBusy(true); setError('')
    try { await api(`/defter/${encodeURIComponent(summary.project.id)}/git-init`, {}); setConfirm(false); reload() } catch (error) { setError(message(error)) } finally { setBusy(false) }
  }
  return <section className="defter-section">
    <h3><Icon name="branch" size={14} />{t('Version control')}</h3>
    {git.repo ? <>
      <p className="defter-line"><strong>{git.branch || t('detached')}</strong>{git.upstream && <span title={t('Commits not yet sent / not yet received')}> ↑{git.upstream.ahead} ↓{git.upstream.behind}</span>}{!git.remotes.length && <span className="defter-muted"> · {t('no remote (local only)')}</span>}</p>
      {git.last && <p className="defter-line defter-muted" title={git.last.date}><code>{git.last.hash}</code> {git.last.subject} · {day(git.last.date)}</p>}
      {git.changes.total ? <button className="defter-link" onClick={() => setFiles(value => !value)}>{t('{n} uncommitted changes', { n: git.changes.total })}{git.changes.untracked ? ` · ${t('{n} new', { n: git.changes.untracked })}` : ''} {files ? '▾' : '▸'}</button> : <p className="defter-line defter-good">{t('Everything is committed.')}</p>}
      {files && <ul className="defter-files">{git.files.map(file => <li key={file.path}><code>{file.status}</code><span title={file.path}>{file.path}</span></li>)}{git.changes.total > git.files.length && <li className="defter-muted">{t('+{n} more', { n: git.changes.total - git.files.length })}</li>}</ul>}
    </> : git.parent ? <p className="defter-note">{t('This folder is inside another Git repository: {path}', { path: git.parent })}</p> : <>
      <p className="defter-warn"><Icon name="warning" size={13} />{t('No version control. Agent changes are kept only in Workshop checkpoints (14 days).')}</p>
      {confirm ? <div className="defter-confirm">
        <p>{t('This writes a .gitignore that fits the project (generated folders such as Library and Builds stay out), starts Git with branch main and makes a first commit on this computer. Nothing is uploaded.')}</p>
        <div><button onClick={() => setConfirm(false)}>{t('Cancel')}</button><button className="defter-primary" disabled={busy} onClick={() => void start()}>{busy ? t('Committing… (a big project takes a minute)') : t('Start version control')}</button></div>
      </div> : <button className="defter-primary" onClick={() => setConfirm(true)}>{t('Start version control…')}</button>}
    </>}
    {summary.warnings.map(text => <p key={text} className="defter-warn"><Icon name="warning" size={13} />{text}</p>)}
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
  </section>
}

function TreesSection({ summary, reload }: { summary: Summary; reload: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [scene, setScene] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const { trees, project } = summary
  const write = async () => {
    setBusy(true); setError('')
    try { await api(`/defter/${encodeURIComponent(project.id)}/trees`, {}); reload() } catch (error) { setError(message(error)) } finally { setBusy(false) }
  }
  const scenes = all ? trees.scenes : trees.scenes.filter(item => item.inBuild)
  return <section className="defter-section">
    <h3><Icon name="tree" size={14} />{t('Project trees')}</h3>
    <p className="defter-note">{trees.written ? t('{n} files in .atolye/agaclar/, kept current automatically. Agents read them instead of asking Unity.', { n: trees.written.length }) : t('Scene hierarchies and a code map written to .atolye/agaclar/, so agents read the structure instead of asking Unity (fewer MCP calls).')}</p>
    <div className="defter-actions">
      <button className={trees.written ? '' : 'defter-primary'} disabled={busy} onClick={() => void write()}>{busy ? t('Writing…') : trees.written ? t('Update now') : t('Write the trees')}</button>
      {trees.written?.includes('kod-haritasi.md') && <button onClick={() => void preview(join(trees.folder, 'kod-haritasi.md'))}>{t('Code map')}</button>}
    </div>
    {project.kind === 'unity' && trees.scenes.length > 0 && <>
      <div className="defter-scenes">{scenes.map(item => <button key={item.path} className={scene === item.path ? 'selected' : ''} onClick={() => setScene(scene === item.path ? null : item.path)} title={item.path}>{item.path.split('/').pop()?.replace(/\.unity$/, '')}{item.inBuild && !item.enabled && <small> · {t('off')}</small>}</button>)}
        {trees.scenes.some(item => !item.inBuild) && <button className="defter-more" onClick={() => setAll(value => !value)}>{all ? t('Build scenes only') : t('All scenes ({n})', { n: trees.scenes.length })}</button>}</div>
      {scene && <SceneTree key={scene} id={project.id} path={scene} />}
    </>}
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
  </section>
}

function ObsidianSection({ summary, reload }: { summary: Summary; reload: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { obsidian, project } = summary
  const open = async () => {
    setBusy(true); setError('')
    try { await api(`/defter/${encodeURIComponent(project.id)}/obsidian`, {}); reload() } catch (error) { setError(message(error)) } finally { setBusy(false) }
  }
  return <section className="defter-section">
    <h3><Icon name="defter" size={14} />{t('Notebook and Obsidian')}</h3>
    <p className="defter-note">{t('The notebook page (.atolye/Defter.md) links guide details, scoped rules, handoff notes and trees.')}</p>
    <div className="defter-actions">
      {summary.notebook && <button onClick={() => void preview(join(project.path, '.atolye', 'Defter.md'))}>{t('Open the notebook page')}</button>}
      <button className="defter-primary" disabled={busy || !obsidian.vault} onClick={() => void open()} title={obsidian.vault ? t('Vault: {name}', { name: obsidian.vault }) : t('No Obsidian vault was found.')}>{busy ? t('Opening…') : t('Open in Obsidian')}</button>
    </div>
    <p className="defter-note">{obsidian.vault ? obsidian.linked ? t('Linked in the "{vault}" vault under Atölye/. It is a link, not a copy: deleting it inside Obsidian deletes the notebook files too.', { vault: obsidian.vault }) : t('The first time, a link folder Atölye/{name} is added to the "{vault}" vault; nothing is copied.', { vault: obsidian.vault, name: project.title }) : t('Obsidian has no vault yet. Open Obsidian once and create one.')}</p>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
  </section>
}

/** Right-rail panel: one project's notebook — version control, trees, Obsidian and search. */
export default function DefterPanel({ onClose }: { onClose: () => void }) {
  const [projects, setProjects] = useState<Entity[] | null>(null)
  const [selected, setSelected] = useState(() => { try { return localStorage.getItem('atolye.defter.project') || '' } catch { return '' } })
  const [summary, setSummary] = useState<Summary | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api<{ entities: Entity[] }>('/workspace').then(value => setProjects(value.entities.filter(item => item.project && item.status !== 'archived'))).catch(error => setError(message(error))) }, [])
  const id = projects?.some(item => item.id === selected) ? selected : projects?.[0]?.id || ''
  const load = useCallback(() => { if (id) api<Summary>(`/defter/${encodeURIComponent(id)}`).then(value => { setSummary(value); setError('') }).catch(error => setError(message(error))) }, [id])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  // A summary of the previously chosen project is not shown while the new one loads.
  const current = summary?.project.id === id ? summary : null
  const choose = (value: string) => { setSelected(value); try { localStorage.setItem('atolye.defter.project', value) } catch { /* yalnızca bu oturum */ } }
  return <div className="files-panel defter-panel"><header><h2>{t('Project notebook')}</h2><div>
    <button className="desk-icon" onClick={load} title={t('Refresh')}><Icon name="refresh" size={15} /></button>
    <button className="desk-icon" onClick={onClose} aria-label={t('Close')}><Icon name="close" size={17} /></button>
  </div></header>
    <div className="defter-top">
      {projects && projects.length > 1 && <select value={id} onChange={event => choose(event.target.value)} aria-label={t('Project')}>{projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select>}
      <button className="defter-search" onClick={openSearch}><Icon name="search" size={13} />{t('Search the projects')}<kbd>Ctrl+Shift+F</kbd></button>
    </div>
    <div className="projects-scroll">
      {projects && !projects.length && <p className="desk-muted">{t('Add your projects from the Projects panel first.')}</p>}
      {id && !current && !error && <p className="desk-muted">{t('Reading the project…')}</p>}
      {current && <><GitSection summary={current} reload={load} /><TreesSection summary={current} reload={load} /><ObsidianSection summary={current} reload={load} /></>}
      {error && <p className="desk-error-inline" role="alert">{error}</p>}
    </div>
  </div>
}

/** Project-wide search over code, notebooks and past conversations; opens with Ctrl+Shift+F. */
export function SearchDialog() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [project, setProject] = useState('')
  const [projects, setProjects] = useState<Entity[]>([])
  const [result, setResult] = useState<SearchResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const show = () => { setOpen(true); window.setTimeout(() => input.current?.select(), 30) }
    const key = (event: KeyboardEvent) => {
      // Inside a terminal the same keys search that chat's screen.
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyF' && !(event.target as HTMLElement | null)?.closest('.xterm')) { event.preventDefault(); show() }
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('atolye-search', show); window.addEventListener('keydown', key)
    return () => { window.removeEventListener('atolye-search', show); window.removeEventListener('keydown', key) }
  }, [])
  useEffect(() => { if (open) api<{ entities: Entity[] }>('/workspace').then(value => setProjects(value.entities.filter(item => item.project && item.status !== 'archived'))).catch(() => {}) }, [open])
  const run = async (event?: React.FormEvent) => {
    event?.preventDefault()
    if (query.trim().length < 2) return
    setBusy(true); setError('')
    try { setResult(await api<SearchResult>(`/search?q=${encodeURIComponent(query.trim())}${project ? `&project=${encodeURIComponent(project)}` : ''}`)) } catch (error) { setError(message(error)) } finally { setBusy(false) }
  }
  if (!open) return null
  const groups = new Map<string, SearchResult['files']>()
  for (const hit of result?.files || []) groups.set(hit.full, [...(groups.get(hit.full) || []), hit])
  return createPortal(<div className="desk-scrim" onClick={() => setOpen(false)}><div className="desk-dialog search-dialog" role="dialog" aria-label={t('Search the projects')} onClick={event => event.stopPropagation()}>
    <form className="search-bar" onSubmit={event => void run(event)}>
      <Icon name="search" size={16} /><input ref={input} autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Search code, notebooks and past chats…')} />
      <select value={project} onChange={event => setProject(event.target.value)} aria-label={t('Project')}><option value="">{t('All projects')}</option>{projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select>
      <button type="submit" disabled={busy || query.trim().length < 2}>{busy ? t('Searching…') : t('Search')}</button>
    </form>
    <p className="defter-note">{t('Read from the files on this computer; no tokens are spent. Library, Builds and node_modules are skipped.')}</p>
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    {result && <div className="search-results">
      <section><h3>{t('Files ({n})', { n: result.files.length })}{result.truncated && <small> · {t('first results only')}</small>}</h3>
        {[...groups].map(([file, hits]) => <div key={file} className="search-file">
          <button className="search-file-name" onClick={() => void preview(file)} title={file}><Icon name="files" size={13} /><span>{hits[0].path}</span><small>{hits[0].projectTitle}</small></button>
          {hits.map(hit => <button key={hit.line} className="search-line" onClick={() => void preview(file)}><code>{hit.line}</code><span>{hit.text}</span></button>)}
        </div>)}
        {!result.files.length && <p className="defter-note">{t('No file contains this.')}</p>}
      </section>
      <section><h3>{t('Past chats ({n})', { n: result.chats.length })}</h3>
        {result.chats.map((hit, index) => <button key={`${hit.key}-${index}`} className="search-chat" disabled={!hit.workshopId} onClick={() => { if (!hit.workshopId) return; selectChat(hit.workshopId); api(`/sessions/${hit.workshopId}/focus`, {}).catch(reportError); setOpen(false) }}>
          <AgentLogo agent={hit.agent} size={14} /><span><strong>{hit.title}</strong><small>{hit.appName} · {hit.role === 'user' ? t('request') : t('answer')} · {day(hit.at)}</small><em>{hit.text}</em></span>
        </button>)}
        {!result.chats.length && <p className="defter-note">{t('No conversation in the last 30 days mentions this.')}</p>}
      </section>
    </div>}
  </div></div>, document.body)
}
