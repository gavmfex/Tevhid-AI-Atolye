import { useCallback, useEffect, useState } from 'react'
import { t } from '../i18n'
import { api, pickFolder, reportError } from './client'
import './blender-bridge.css'

// Blender → Unity, a tab of a Unity game's Assets screen (2026-10-24): the folder Blender exports to,
// its FBX/GLB files measured against the project's mobile limits, and a button that copies the chosen
// ones into the game's Assets/Atolye/Modeller (desktop/service/blender-bridge.mjs). How to export from
// Blender for a clean root (rotation 0, scale 1) is said on the tab; Unity's import defaults are kept.

interface Export { name: string; size: number; mtime: number; imported: boolean; outdated: boolean; findings: string[] }
interface Bridge { source: string; target: string; files: Export[] }

const size = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
const when = (ms: number) => new Date(ms).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export default function BlenderBridge({ projectId }: { projectId: string }) {
  const base = `/projects/${encodeURIComponent(projectId)}/blender`
  const [bridge, setBridge] = useState<Bridge | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const load = useCallback(() => api<Bridge>(base).then(setBridge).catch(reportError), [base])
  useEffect(() => { void load() }, [load])
  const run = (action: () => Promise<unknown>) => { setBusy(true); return action().catch(reportError).finally(() => setBusy(false)) }
  const choose = () => pickFolder(bridge?.source || undefined).then(folder => folder && run(() => api<Bridge>(`${base}/source`, { source: folder }).then(setBridge)))
  const bring = (names: string[]) => run(() => api<{ copied: string[] }>(`${base}/bring`, { names }).then(result => {
    setDone(t('{n} models copied into {folder}. Unity imports them when it next has focus.', { n: result.copied.length, folder: bridge!.target })); setPicked(new Set()); return load()
  }))
  const toggle = (name: string) => setPicked(current => { const next = new Set(current); if (next.has(name)) next.delete(name); else next.add(name); return next })
  if (!bridge) return <p className="as-note">{t('Loading…')}</p>
  return <section className="bb">
    <p className="as-lead">{t('Export from Blender into one folder; the Workshop measures each model against your limits and copies the ones you choose into the game.')}</p>
    <div className="bb-bar">
      <button type="button" className="as-text-button" disabled={busy} onClick={() => void choose()}>{'\u{1F4C2}'} {bridge.source ? t('Change the export folder') : t('Choose the Blender export folder')}</button>
      {bridge.source && <code title={bridge.source}>{bridge.source}</code>}
      <span className="bb-sp" />
      {bridge.source && <button type="button" className="as-text-button" disabled={busy} onClick={() => void load()}>{t('Scan again')}</button>}
    </div>
    <p className="bb-script">{t('In Blender, export FBX with Apply Scalings "FBX All" and Apply Transform on: the model then arrives in Unity upright, at its size, with rotation 0 and scale 1.')}</p>
    {done && <p className="bb-done" role="status">{done}</p>}
    {bridge.source && !bridge.files.length && <p className="as-muted">{t('No FBX, GLB or glTF in this folder yet.')}</p>}
    {bridge.files.length > 0 && <>
      <ul className="bb-list">{bridge.files.map(file => <li key={file.name} className={file.findings.length ? 'warn' : ''}>
        <label><input type="checkbox" checked={picked.has(file.name)} onChange={() => toggle(file.name)} /><b>{file.name}</b></label>
        <span>{size(file.size)} · {when(file.mtime)}</span>
        {file.imported && <em className={file.outdated ? 'bb-pill newer' : 'bb-pill'}>{file.outdated ? t('Newer than the copy in the game') : t('In the game')}</em>}
        {file.findings.map(text => <em key={text} className="bb-pill warn">{'\u{26A0}\u{FE0F}'} {text}</em>)}
      </li>)}</ul>
      <div className="bb-bar"><span className="bb-sp" /><button type="button" className="as-text-button" disabled={busy || !picked.size} onClick={() => void bring([...picked])}>{t('Copy {n} into Unity', { n: picked.size })}</button></div>
    </>}
  </section>
}
