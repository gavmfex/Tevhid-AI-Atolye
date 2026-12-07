import { useCallback, useEffect, useState } from 'react'
import { t } from '../i18n'
import type { Asset, AssetStage } from './types'
import { api, reportError } from './client'

// A file's history in the Assets screen's detail (2026-10-24): which tracked assets of the version chain
// (AssetsPanel.tsx, desktop/service/assets.mjs) record this very file, at which stage, approved or used
// in the game, and where it came from. A file not tracked yet is added to the chain in one click; a
// chat that wrote it (Yeni eklenenler) fills in the tool and the note.

const STAGE_LABELS: Record<AssetStage, string> = { concept: 'Concept', source: 'Blender source', export: 'Export', prefab: 'Unity prefab', evidence: 'In-game proof' }
const same = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase()
const day = (value: string) => new Date(value).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export interface HistoryBy { name: string; agent: string; item: string }

export default function AssetHistory({ projectId, path, title, by }: { projectId: string; path: string; title: string; by?: HistoryBy }) {
  const base = `/projects/${encodeURIComponent(projectId)}/assets`
  const [assets, setAssets] = useState<Asset[] | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api<{ assets: Asset[] }>(base).then(value => setAssets(value.assets)).catch(() => setAssets([])), [base])
  useEffect(() => { void load() }, [load])
  const rows = (assets || []).flatMap(asset => asset.versions.filter(version => same(version.path, path)).map(version => ({ asset, version })))
  const track = async () => {
    setBusy(true)
    try {
      const asset = await api<Asset>(base, { name: title, kind: 'other' })
      const agent = by ? (by.agent === 'codex' ? 'Codex' : by.agent === 'claude' ? 'Claude' : by.agent) : ''
      await api(`${base}/${asset.id}/versions`, { stage: 'export', path, tool: agent, note: by ? [by.item, by.name].filter(Boolean).join(' · ') : '' })
      await load()
    } catch (error) { reportError(error) } finally { setBusy(false) }
  }
  if (!assets) return null
  return <>
    <h3>{'\u{1F4DC}'} {t('History')}</h3>
    {rows.length ? <ul className="as-history">{rows.map(({ asset, version }) => {
      const approved = asset.approved[version.stage]?.version === version.id
      const used = asset.inGame?.version === version.id
      return <li key={`${asset.id}:${version.id}`}>
        <b>{asset.name}</b><span>{t(STAGE_LABELS[version.stage])} · v{version.number}{approved ? ` · ${t('approved by you')}` : ''}{used ? ` · ${t('used in the game')}` : ''}</span>
        <small>{day(version.at)}{version.tool ? ` · ${version.tool}` : ''}{version.job ? ` · ${t('job {id}', { id: version.job })}` : ''}{version.note ? ` · ${version.note}` : ''}</small>
        {version.prompt && <details><summary>{t('Prompt')}</summary><p>{version.prompt}</p></details>}
      </li>
    })}</ul> : <p className="as-muted">{t('Not in the version chain yet.')} <button type="button" className="as-text-button" disabled={busy} onClick={() => void track()}>{t('Add to the version chain')}</button></p>}
  </>
}
