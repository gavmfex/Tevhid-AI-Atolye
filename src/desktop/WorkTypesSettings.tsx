import { useEffect, useState } from 'react'
import { api, saveWorkspaceSettings, useDesktop } from './client'
import type { WorkType } from './types'
import type { ModelOption } from './AgentComposer'
import { workTypePermissions } from './workTypes'
import ToolNamesInput from './ToolNamesInput'
import './work-types.css'

export default function WorkTypesSettings() {
  const { settings } = useDesktop()
  const signature = JSON.stringify(settings.workTypes || [])
  const [seen, setSeen] = useState(signature)
  const [saved, setSaved] = useState(settings.workTypes)
  const [types, setTypes] = useState<WorkType[]>(settings.workTypes || [])
  const [selected, setSelected] = useState(types[0]?.id || '')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [models, setModels] = useState<Record<string, ModelOption[]>>({})
  if (seen !== signature) { setSeen(signature); setSaved(settings.workTypes); setTypes(settings.workTypes || []) }
  useEffect(() => {
    let live = true
    for (const agent of ['codex', 'claude']) api<ModelOption[]>(`/models/${agent}`).then(list => { if (live) setModels(value => ({ ...value, [agent]: list })) }).catch(() => {})
    return () => { live = false }
  }, [])
  const current = types.find(type => type.id === selected) || types[0]
  const update = (patch: Partial<WorkType>) => { setStatus(''); setTypes(list => list.map(type => type.id === current?.id ? { ...type, ...patch } : type)) }
  const dirty = JSON.stringify(types) !== JSON.stringify(saved || [])
  const save = async () => {
    setBusy(true); setStatus('')
    try { await saveWorkspaceSettings({ workTypes: types }); setStatus('Kaydedildi. Yeni sohbetler bu seçimlerle başlar.') }
    catch (error) { setStatus(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  return <div className="work-types-settings">
    <div className="wt-layout">
      <nav className="wt-list" aria-label="Düzenlenecek iş türü">
        {types.map(type => <button type="button" key={type.id} aria-pressed={type.id === current?.id} onClick={() => setSelected(type.id)}><b>{type.name || 'Adsız tür'}</b><small>{type.description}</small></button>)}
        <button type="button" disabled={busy || types.length >= 40} onClick={() => {
          const id = `tur-${crypto.randomUUID()}`
          setTypes(list => [...list, { id, name: 'Yeni iş türü', description: '', agent: 'codex', model: 'auto', effort: 'auto', permissionMode: 'full-access', mcp: [], skill: '', message: 'Proje rehberi: {projeRehberi}\n\nTek hedef: ' }]); setSelected(id); setStatus('')
        }}>+ İş türü ekle</button>
      </nav>
      {current ? <fieldset className="wt-editor" disabled={busy}>
        <label>Ad<input aria-label="İş türünün adı" value={current.name} maxLength={60} onChange={event => update({ name: event.target.value })} /></label>
        <label>Kısa açıklama<input value={current.description} maxLength={160} onChange={event => update({ description: event.target.value })} /></label>
        <div className="wt-fields">
          <label>Ajan<select aria-label="Ajan" value={current.agent} onChange={event => { const agent = event.target.value as WorkType['agent']; update({ agent, model: 'auto', effort: 'auto', permissionMode: agent === 'codex' ? 'full-access' : 'bypassPermissions' }) }}><option value="codex">Codex</option><option value="claude">Claude Code</option></select></label>
          <label>Model<select aria-label="Model" value={current.model} onChange={event => update({ model: event.target.value, effort: 'auto' })}><option value="auto">Otomatik</option>{(models[current.agent] || []).map(model => <option key={model.id} value={model.id}>{model.name}</option>)}{current.model !== 'auto' && !models[current.agent]?.some(model => model.id === current.model) && <option value={current.model}>{current.model}</option>}</select></label>
          <label>İzin<select aria-label="İzin" value={current.permissionMode} onChange={event => update({ permissionMode: event.target.value })}>{workTypePermissions(current.agent).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Düşünme<select aria-label="Düşünme" value={current.effort} onChange={event => update({ effort: event.target.value })}>{[['auto', 'Otomatik'], ['low', 'Düşük'], ['medium', 'Orta'], ['high', 'Yüksek'], ['xhigh', 'Çok yüksek'], ['max', 'En yüksek'], ['ultra', 'Ultra']].map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        </div>
        <label>Araç bağlantıları (MCP)<ToolNamesInput key={current.id} label="İş türünün araçları" value={current.mcp} onChange={mcp => update({ mcp })} placeholder="blender" /></label>
        <label>Giriş becerisi<input value={current.skill} onChange={event => update({ skill: event.target.value })} /></label>
        <label>İlk mesaj şablonu<textarea rows={6} value={current.message} onChange={event => update({ message: event.target.value })} /></label>
        <small>{'{beceri} giriş becerisinin, {projeRehberi} seçili projenin rehberinin yoluyla dolar.'}</small>
        <button type="button" className="wt-remove" onClick={() => { setTypes(list => list.filter(type => type.id !== current.id)); setStatus('') }}>İş türünü sil</button>
      </fieldset> : <p>Henüz iş türü yok. Yeni bir tür ekleyebilirsin.</p>}
    </div>
    <footer className="wt-save"><small>Roller ve üretim tarifleri kendi yerlerinde durur.</small><button type="button" className="primary" disabled={busy || !dirty || types.some(type => !type.name.trim())} onClick={() => void save()}>{busy ? 'Kaydediliyor…' : 'Değişiklikleri kaydet'}</button></footer>
    {status && <p role="status">{status}</p>}
  </div>
}
