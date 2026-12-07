import { useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import { api, desktopState, reportError, setPreview, uploadFile, useDesktop } from './client'
import type { FileEntry, Folder, Preview } from './types'
import { Icon } from './Icons'
import MarkdownDocument from '../components/MarkdownDocument'
import WorkspaceSettings from './WorkspaceSettings'
import McpPanel from './McpPanel'
import { ZoomImage } from '../components/ImagePreview'
import { t } from '../i18n'
import { commandText } from '../i18n/commands'
import ProjectsPanel from './ProjectsPanel'
import DefterPanel from './Defter'
import { LearningRail, LearningView } from './Learning'

export function FilePreview({ file }: { file: Preview }) {
  return <div className="file-preview"><header><span><Icon name="files" size={16} /><strong title={file.name}>{file.name}</strong><small>{Math.max(1, Math.round(file.size / 1024)).toLocaleString()} KB</small></span><div><button className="desk-icon" onClick={() => api('/reveal', { path: file.path }).catch(reportError)} title={t('Show in Explorer')}><Icon name="external" size={17} /></button><button className="desk-icon" onClick={() => setPreview(null)} title={t('Back to Workspace')} aria-label={t('Close file preview')}><Icon name="close" size={18} /></button></div></header><div className={`file-preview-body ${file.kind}`}>
    {file.kind === 'text' && (/\.md$/i.test(file.name) ? <MarkdownDocument key={`${file.path}:${file.revision}`} file={file} /> : <pre>{file.text}</pre>)}
    {file.kind === 'document' && <iframe src={file.url} title={file.name} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads" />}
    {file.kind === 'image' && <ZoomImage src={file.url} alt={file.name} />}
    {file.kind === 'video' && <video src={file.url} controls />}
    {file.kind === 'audio' && <audio src={file.url} controls />}
    {file.kind === 'unsupported' && <div className="file-unsupported"><Icon name="files" size={38} /><h2>{file.name}</h2><p>{file.reason}</p><button className="desk-secondary" onClick={() => api('/reveal', { path: file.path }).catch(reportError)}>{t('Show in Explorer')}</button></div>}
  </div></div>
}

const pathKey = (path: string) => path.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase()
// Main workshop folders keep their real names on disk; the panel shows a Turkish label beside them.
const folderLabels: Record<string, string> = { inbox: 'Inbox', projects: 'Project plans', workspace: 'Cards and reports', knowledge: 'Knowledge', processes: 'Processes', context: 'Context' }
/** Turkish label for a main folder (at the workshop root) or a skill folder (inside a skills folder). */
function friendlyName(name: string, parent: string) {
  if (pathKey(parent).endsWith('/skills')) return commandText(name)?.title || null
  const label = folderLabels[name]
  return label && pathKey(desktopState().repo) === pathKey(parent) ? t(label) : null
}
const fileName = (path: string) => path.replace(/[\\/]$/, '').split(/[\\/]/).pop() || path
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
function RevealFolder({ path, name }: { path: string; name: string }) {
  return <button className="file-reveal" title={t('Open {name} in Explorer', { name })} aria-label={t('Open {name} in Explorer', { name })} onClick={event => { event.stopPropagation(); api('/reveal', { path }).catch(reportError) }}><Icon name="external" size={14} /></button>
}
type TreeControls = {
  expanded: Set<string>; selected: string; dropTarget: string; query: string; revision: number
  toggle: (path: string) => void
  preview: (entry: FileEntry) => void
  drag: (event: DragEvent, path: string, directory: boolean) => void
  dropProps: (path: string) => {
    onDragOver: (event: DragEvent) => void
    onDragLeave: (event: DragEvent) => void
    onDrop: (event: DragEvent) => void
  }
}

function FolderBranch({ path, mode = 'all', depth = 1, ancestors = [], tree, onLoad }: {
  path: string; mode?: 'main' | 'all'; depth?: number; ancestors?: string[]; tree: TreeControls; onLoad?: (folder: Folder) => void
}) {
  const [folder, setFolder] = useState<Folder | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    api<Folder>(`/files?path=${encodeURIComponent(path)}&mode=${mode}`).then(value => {
      if (!abort.signal.aborted) { setFolder(value); setError(''); onLoad?.(value) }
    }).catch(error => { if (!abort.signal.aborted) setError(message(error)) })
    return () => abort.abort()
  }, [path, mode, tree.revision, onLoad])
  if (error) return <p className="file-tree-note desk-error-inline">{error}</p>
  if (!folder) return <p className="file-tree-note">{t('Loading folder…')}</p>
  if (ancestors.includes(pathKey(folder.path))) return <p className="file-tree-note">{t('Linked folder already shown above.')}</p>
  if (depth > 20) return <button className="file-tree-note" onClick={() => api('/reveal', { path }).catch(reportError)}>{t('Open this deep folder in Explorer')}</button>
  const entries = folder.entries.filter(entry => entry.directory || entry.name.toLowerCase().includes(tree.query.toLowerCase()))
  return <div role="group" {...tree.dropProps(folder.path)}>{entries.map(entry => {
    const expanded = tree.expanded.has(pathKey(entry.path))
    return <div role="none" key={entry.path}>
      <div role="none" className={`file-entry ${entry.directory ? 'has-reveal' : ''}`} {...(entry.directory ? tree.dropProps(entry.path) : {})}>
      <button role="treeitem" data-path={entry.path} aria-level={depth + 1} aria-expanded={entry.directory ? expanded : undefined} aria-selected={pathKey(tree.selected) === pathKey(entry.path)}
        className={`file-row ${entry.directory ? 'directory' : ''} ${pathKey(tree.selected) === pathKey(entry.path) ? 'selected' : ''} ${tree.dropTarget === pathKey(entry.path) ? 'drop-target' : ''}`}
        style={{ paddingLeft: 8 + Math.min(depth, 10) * 14 }} title={entry.path}
        onClick={() => entry.directory ? tree.toggle(entry.path) : tree.preview(entry)}
        draggable onDragStart={event => tree.drag(event, entry.path, entry.directory)}
        {...tree.dropProps(entry.directory ? entry.path : folder.path)}>
        <Icon name="arrow" size={11} style={{ visibility: entry.directory ? 'visible' : 'hidden', transform: expanded ? 'rotate(90deg)' : undefined }} />
        <Icon name={entry.directory ? 'folder' : 'files'} size={15} /><span>{(entry.directory && friendlyName(entry.name, folder.path)) || entry.name}{entry.directory && friendlyName(entry.name, folder.path) && <em className="file-real-name">{entry.name}</em>}</span>
        {!entry.directory && <small>{entry.size < 1024 * 1024 ? `${Math.max(1, Math.round(entry.size / 1024))}k` : `${(entry.size / (1024 * 1024)).toFixed(1)}m`}</small>}
      </button>
      {entry.directory && <RevealFolder path={entry.path} name={entry.name} />}
      </div>
      {entry.directory && expanded && <FolderBranch path={entry.path} depth={depth + 1} ancestors={[...ancestors, pathKey(folder.path)]} tree={tree} />}
    </div>
  })}{!entries.length && <p className="file-tree-note" style={{ paddingLeft: 22 + depth * 14 }}>{tree.query ? t('No matching files.') : t('Empty folder · drop files here')}</p>}
    {folder.truncated && <p className="file-tree-note">{t('First 1,500 entries shown. Open Explorer for the complete folder.')}</p>}
  </div>
}

function treeKeys(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="treeitem"]'))
  const current = rows.indexOf(document.activeElement as HTMLButtonElement)
  if (current < 0) return
  event.preventDefault()
  const row = rows[current], expanded = row.getAttribute('aria-expanded')
  if (event.key === 'ArrowRight' && expanded === 'false') return row.click()
  if (event.key === 'ArrowLeft' && expanded === 'true' && current > 0) return row.click()
  let next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : current + (event.key === 'ArrowUp' ? -1 : 1)
  if (event.key === 'ArrowLeft') {
    next = current - 1
    while (next > 0 && Number(rows[next].getAttribute('aria-level')) >= Number(row.getAttribute('aria-level'))) next--
  }
  rows[Math.max(0, Math.min(rows.length - 1, next))]?.focus()
}

export default function FilesRail() {
  const { repo } = useDesktop()
  const storageKey = `atolye.files.${pathKey(repo)}`
  // Layout B: no rail to see an open panel from, so tool panels start closed and open from Settings.
  const [open, setOpen] = useState(false)
  const [panel, setPanel] = useState<'projects' | 'defter' | 'files' | 'skills' | 'mcp' | 'settings'>('files')
  // The Skills panel either browses the skill folders or shows what was learned (Learning.tsx).
  const [skillView, setSkillView] = useState<'browse' | 'learned'>(() => localStorage.getItem(`${storageKey}.skillView`) === 'learned' ? 'learned' : 'browse')
  const learned = panel === 'skills' && skillView === 'learned'
  const [root, setRoot] = useState(repo)
  const [typedPath, setTypedPath] = useState(repo)
  const [rootFolder, setRootFolder] = useState<Folder | null>(null)
  const [mode, setMode] = useState<'main' | 'all'>('main')
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try { const saved: unknown = JSON.parse(localStorage.getItem(`${storageKey}.expanded`) || '[]'); return new Set(Array.isArray(saved) ? saved.filter(item => typeof item === 'string') : []) } catch { return new Set() }
  })
  const [selected, setSelected] = useState(repo)
  const [destination, setDestination] = useState(repo)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [revision, setRevision] = useState(0)
  const [dropTarget, setDropTarget] = useState('')
  const [copying, setCopying] = useState(false)
  const copyLock = useRef(false)
  const internalDrag = useRef<{ path: string; directory: boolean; handled: boolean } | null>(null)
  const recycleLock = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const refresh = useCallback(() => setRevision(value => value + 1), [])
  const loaded = useCallback((folder: Folder) => setRootFolder(folder), [])
  useEffect(() => { localStorage.setItem(`${storageKey}.skillView`, skillView) }, [storageKey, skillView])
  useEffect(() => { localStorage.setItem(`${storageKey}.expanded`, JSON.stringify([...expanded].slice(-300))) }, [storageKey, expanded])
  useEffect(() => {
    if (!open) return
    window.addEventListener('focus', refresh)
    const timer = window.setInterval(refresh, 10000)
    return () => { window.removeEventListener('focus', refresh); clearInterval(timer) }
  }, [open, refresh])
  useEffect(() => {
    const complete = (event: Event) => {
      const result = (event as CustomEvent<{ dropped: boolean; error?: string }>).detail
      if (result.error) setError(result.error)
      const gesture = internalDrag.current
      window.setTimeout(() => {
        if (internalDrag.current !== gesture) return
        if (!gesture?.handled) setStatus(result.dropped ? t('Path handed to the destination.') : '')
        internalDrag.current = null
      }, 150)
    }
    const recycled = (event: Event) => {
      const result = (event as CustomEvent<{ path: string; recycled: boolean; error?: string }>).detail
      recycleLock.current = false
      if (result.error) { setError(result.error); setStatus(''); return }
      setStatus(t('{name} moved to Recycle Bin.', { name: fileName(result.path) }))
      const preview = desktopState().preview
      if (preview && (pathKey(preview.path) === pathKey(result.path) || pathKey(preview.path).startsWith(pathKey(result.path) + '/'))) setPreview(null)
      const parent = result.path.replace(/[\\/][^\\/]+$/, '')
      setSelected(parent); setDestination(parent); refresh()
    }
    window.addEventListener('atolye-native-drag-result', complete)
    window.addEventListener('atolye-recycle-result', recycled)
    return () => { window.removeEventListener('atolye-native-drag-result', complete); window.removeEventListener('atolye-recycle-result', recycled) }
  }, [refresh])
  const navigate = (path: string) => { setRoot(path); setTypedPath(path); setSelected(path); setDestination(path); if (pathKey(path) !== pathKey(root)) setRootFolder(null); setQuery(''); setError('') }
  const showPanel = (next: 'projects' | 'defter' | 'files' | 'skills' | 'mcp' | 'settings') => {
    if (open && panel === next) { setOpen(false); return }
    if (next === 'skills') { setMode('all'); navigate(`${repo}/.claude/skills`) }
    if (next === 'files' && panel !== 'files') { setMode('main'); navigate(repo) }
    setPanel(next); setOpen(true)
  }
  // Other parts of the window (e.g. the message box's MCP menu) open a panel here and keep it open.
  const showPanelRef = useRef(showPanel)
  useEffect(() => { showPanelRef.current = next => { if (!(open && panel === next)) showPanel(next) } })
  useEffect(() => {
    const request = (event: Event) => showPanelRef.current((event as CustomEvent<'projects' | 'defter' | 'files' | 'skills' | 'mcp' | 'settings'>).detail)
    window.addEventListener('atolye-rail-panel', request)
    return () => window.removeEventListener('atolye-rail-panel', request)
  }, [])
  const toggle = (path: string) => {
    setSelected(path); setDestination(path)
    setExpanded(current => { const next = new Set(current), key = pathKey(path); if (next.has(key)) next.delete(key); else next.add(key); return next })
  }
  const copy = useCallback(async (files: File[], folder: string) => {
    if (copyLock.current || !files.length) return
    if (files.length > 100) { setError(t('Copy up to 100 files at a time.')); return }
    if (files.some(file => file.size > 1024 * 1024 * 1024)) { setError(t('Choose files of 1 GB or less.')); return }
    copyLock.current = true; setCopying(true); setError(''); setDropTarget('')
    let count = 0, renamed = 0
    try {
      for (const file of files) {
        setStatus(t('Copying {current} of {total} to {folder}…', { current: count + 1, total: files.length, folder: fileName(folder) }))
        const result = await uploadFile(file, folder)
        count++; if (result.renamed) renamed++
      }
      setStatus(t(count === 1 ? 'Copied 1 file to {folder}.' : 'Copied {count} files to {folder}.', { count, folder: fileName(folder) }) + (renamed ? ' ' + t('Existing files kept; copies renamed.') : ''))
    } catch (error) { setError(message(error)); setStatus(count ? t('Copied {count} of {total} files before the error.', { count, total: files.length }) : '') }
    finally {
      copyLock.current = false; setCopying(false); setSelected(folder); setDestination(folder)
      setExpanded(current => new Set([...current, pathKey(folder)])); refresh()
    }
  }, [refresh])
  const dropFiles = useCallback(async (event: DragEvent, folder: string) => {
    event.preventDefault(); event.stopPropagation(); setDropTarget('')
    const gesture = internalDrag.current
    if (gesture) {
      gesture.handled = true
      if (gesture.directory) { setStatus(''); setError(t('Drop folders into Chats to insert their paths. Use Explorer to move folders.')); return }
      if (copyLock.current) return
      copyLock.current = true; setCopying(true); setError('')
      try {
        const result = await api<{ path: string; moved: boolean }>('/files/move', { path: gesture.path, folder })
        setStatus(result.moved ? t('Moved {name} to {folder}.', { name: fileName(result.path), folder: fileName(folder) }) : '')
        if (result.moved) { setSelected(result.path); setDestination(folder); setExpanded(current => new Set([...current, pathKey(folder)])) }
      } catch (error) { setError(message(error)); setStatus('') }
      finally { copyLock.current = false; setCopying(false); refresh() }
      return
    }
    if (Array.from(event.dataTransfer.items).some(item => item.webkitGetAsEntry?.()?.isDirectory)) { setError(t('Drop individual files into a folder. Folder transfers are available in Explorer.')); return }
    await copy(Array.from(event.dataTransfer.files), folder)
  }, [copy, refresh])
  const deleteKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Delete') { treeKeys(event); return }
    event.preventDefault(); event.stopPropagation()
    const path = (event.target as HTMLElement).closest('[role="treeitem"]')?.getAttribute('data-path')
    if (event.repeat || !path || recycleLock.current || copyLock.current) return
    recycleLock.current = true; setError(''); setStatus(t('Moving {name} to Recycle Bin…', { name: fileName(path) }))
    api('/files/recycle', { path }).catch(error => { recycleLock.current = false; setError(message(error)); setStatus('') })
  }
  const dropProps = (folder: string) => ({
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = copyLock.current ? 'none' : 'copy'; setDropTarget(pathKey(folder))
    },
    onDragLeave: (event: DragEvent) => {
      event.stopPropagation()
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget('')
    },
    onDrop: (event: DragEvent) => {
      // eslint-disable-next-line react-hooks/refs -- This returned event handler runs on a user drop, never during render.
      void dropFiles(event, folder)
    },
  })
  const tree: TreeControls = {
    expanded, selected, dropTarget, query, revision, toggle, dropProps,
    preview: entry => { setSelected(entry.path); setDestination(entry.path.replace(/[\\/][^\\/]+$/, '')); api<Preview>(`/preview?path=${encodeURIComponent(entry.path)}`).then(setPreview).catch(reportError) },
    drag: (event, path, directory) => {
      // Hand the held mouse gesture to Windows OLE with real file paths.
      event.preventDefault(); internalDrag.current = { path, directory, handled: false }; setError(''); setStatus(directory ? t('Drop into Chats to insert this folder path. Esc cancels.') : t('Drop into Chats to insert a path, or into another folder to move. Esc cancels.'))
      api('/files/drag', { paths: [path] }).catch(error => { internalDrag.current = null; setError(message(error)); setStatus('') })
    },
  }
  return <aside className={`files-container ${open ? 'expanded' : ''}`}>
    {open && panel === 'settings' && <WorkspaceSettings onClose={() => setOpen(false)} />}
    {open && panel === 'mcp' && <McpPanel onClose={() => setOpen(false)} />}
    {open && panel === 'projects' && <ProjectsPanel onClose={() => setOpen(false)} />}
    {open && panel === 'defter' && <DefterPanel onClose={() => setOpen(false)} />}
    {open && (panel === 'files' || panel === 'skills') && <div className="files-panel"><header><h2>{panel === 'skills' ? t('Skills') : t('Files')}</h2><div>
      {!learned && <button className="desk-icon" disabled={copying} onClick={() => input.current?.click()} title={t('Copy files into {folder}', { folder: fileName(destination) })} aria-label={t('Add files')}><Icon name="plus" size={16} /></button>}
      <button className="desk-icon" onClick={() => learned ? window.dispatchEvent(new Event('atolye-learning-refresh')) : refresh()} title={learned ? t('Refresh') : t('Refresh files')}><Icon name="refresh" size={15} /></button><button className="desk-icon" onClick={() => setOpen(false)} title={t('Collapse files')}><Icon name="close" size={17} /></button>
    </div></header>
      <input ref={input} type="file" multiple hidden onChange={event => { void copy(Array.from(event.target.files || []), destination); event.target.value = '' }} />
      {panel === 'skills' && <div className="skill-views" role="group" aria-label={t('Skills view')}><button type="button" aria-pressed={!learned} onClick={() => setSkillView('browse')}>{t('Browse')}</button><button type="button" aria-pressed={learned} onClick={() => setSkillView('learned')}>{t('Learned')}</button></div>}
      {learned ? <LearningRail /> : <>
      {panel === 'files' ? <><div className="file-mode"><button className={mode === 'main' ? 'selected' : ''} onClick={() => { setMode('main'); navigate(repo) }}>{t('Main folders')}</button><button className={mode === 'all' ? 'selected' : ''} onClick={() => setMode('all')}>{t('All files')}</button></div>
      <div className="file-shortcuts">{['inbox', 'projects', 'workspace', 'knowledge', 'processes'].map(name => <button key={name} {...dropProps(`${repo}/${name}`)} className={dropTarget === pathKey(`${repo}/${name}`) ? 'drop-target' : ''} onClick={() => { navigate(repo); const path = `${repo}/${name}`; setExpanded(current => new Set([...current, pathKey(path)])); setSelected(path); setDestination(path) }}><Icon name="folder" size={14} /><span title={name}>{t(folderLabels[name])}</span></button>)}</div></> : <div className="skill-locations">{[['Claude', '.claude/skills'], ['Codex', '.agents/skills'], ['Knowledge', 'knowledge'], ['Processes', 'processes']].map(([label, path]) => <button key={path} aria-pressed={pathKey(root) === pathKey(`${repo}/${path}`)} onClick={() => { setMode('all'); navigate(`${repo}/${path}`) }}>{t(label)}</button>)}<p>{t('Project skills · open a SKILL.md to read or edit.')}</p></div>}
      <form className="file-path" onSubmit={event => { event.preventDefault(); setMode('all'); navigate(typedPath) }}><button type="button" title={t('Parent folder')} onClick={() => { setMode('all'); navigate(rootFolder?.parent || repo) }}><Icon name="up" size={15} /></button><input value={typedPath} onChange={event => setTypedPath(event.target.value)} spellCheck={false} aria-label={t('Folder path')} /><button type="submit" title={t('Open folder')}><Icon name="arrow" size={14} /></button></form>
      <div className="file-filter"><Icon name="search" size={14} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Filter file names…')} aria-label={t('Filter file names in expanded folders')} /></div>
      <div className={`file-list ${dropTarget === pathKey(destination) ? 'drop-area' : ''}`} role="tree" aria-label={t('Folder tree')} onKeyDown={deleteKey} {...dropProps(destination)}>
        <div role="none" className="file-entry has-reveal" {...dropProps(root)}><button role="treeitem" aria-level={1} aria-expanded="true" aria-selected={pathKey(selected) === pathKey(root)} className={`file-row file-root-row ${dropTarget === pathKey(root) ? 'drop-target' : ''}`} onClick={() => { setSelected(root); setDestination(root) }} {...dropProps(root)} title={root}><Icon name="arrow" size={11} style={{ transform: 'rotate(90deg)' }} /><Icon name="folder" size={15} /><span>{pathKey(root) === pathKey(repo) ? t('Workshop') : fileName(root)}</span></button><RevealFolder path={root} name={pathKey(root) === pathKey(repo) ? t('Workshop') : fileName(root)} /></div>
        <FolderBranch key={`${root}:${mode}`} path={root} mode={mode} tree={tree} onLoad={loaded} />
      </div>
      <div className="file-transfer-status" aria-live="polite">{error && <p className="desk-error-inline">{error}</p>}{status && <p>{status}</p>}<small title={destination}>{copying ? t('Transferring files…') : t('Drag to move · Delete to Recycle Bin')}</small></div>
      <footer><button onClick={() => navigate(repo)}>{t('Workshop root')}</button></footer>
      </>}
    </div>}
    <LearningView />
    {/* No button rail any more (layout B): the left bar's Settings opens these panels. */}
  </aside>
}
