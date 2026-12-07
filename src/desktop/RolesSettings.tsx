import { useEffect, useState } from 'react'
import { api, useDesktop } from './client'
import type { AgentRole } from './types'
import type { ModelOption } from './AgentComposer'
import { AgentLogo } from './Icons'
import { t } from '../i18n'
import './roles.css'

type McpServer = { name: string; client: string; enabled: boolean; plugin: string | null }
const EFFORTS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max']
const effortLabel: Record<string, string> = { auto: 'Automatic', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Very high', max: 'Maximum', ultra: 'Ultra' }
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const newId = () => `rol-${Math.random().toString(36).slice(2, 7)}`
const has = (list: string[], name: string) => list.some(item => item.toLowerCase() === name.toLowerCase())

/**
 * Settings section: which MCP servers start in Workshop chats (one switch each, saved at once), and
 * under it, folded away, which agent, model and servers each kind of work uses.
 */
export default function RolesSettings() {
  const { settings } = useDesktop()
  const [servers, setServers] = useState<string[]>([])
  useEffect(() => {
    // One entry per name: Claude and Codex may spell the same server differently (unityMCP, UnityMCP).
    api<{ servers: McpServer[] }>('/mcp').then(value => {
      const names: string[] = []
      for (const server of value.servers) if (server.enabled && !server.plugin && !['node_repl', 'cua_repl'].includes(server.name) && (server.client === 'claude' || server.client === 'codex') && !has(names, server.name)) names.push(server.name)
      setServers(names.sort((a, b) => a.localeCompare(b)))
    }).catch(() => {})
  }, [])
  return <>
    <McpAllow servers={servers} saved={settings.mcpAllow ?? null} />
    <Roles servers={servers} allow={settings.mcpAllow ?? null} saved={settings.roles || []} />
  </>
}

/** The Workshop-wide list: a switch per server, and "No limit" apart. Each change is saved at once. */
function McpAllow({ servers, saved }: { servers: string[]; saved: string[] | null }) {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const save = async (value: string[] | null) => {
    setBusy(true); setStatus('')
    try { await api('/settings', { mcpAllow: value }); setStatus(t('Saved. New chats use it.')) } catch (error) { setStatus(message(error)) } finally { setBusy(false) }
  }
  const toggle = (name: string, on: boolean) => {
    const current = saved ?? servers
    void save(on ? [...current.filter(item => !has([name], item)), name] : current.filter(item => !has([name], item)))
  }
  return <div className="mcp-allow">
    <h4>{t('Tools in chats (MCP)')}</h4>
    <p className="settings-hint">{t('Only the switched-on tools start in Workshop chats. Everything else, including claude.ai connectors such as Higgsfield and Notion, stays off and costs no tokens.')}</p>
    {servers.map(name => <label className="setting-row" key={name}>
      <span><b>{name}</b></span>
      <input type="checkbox" role="switch" aria-label={name} checked={saved == null || has(saved, name)} disabled={busy} onChange={event => toggle(name, event.target.checked)} />
    </label>)}
    {!servers.length && <p className="settings-hint">{t('No MCP server is set up on this computer.')}</p>}
    {!has(servers, 'blender') && <p className="settings-hint">{t('Blender has no MCP server here; agents run the Blender program itself, so nothing needs to be on.')}</p>}
    <label className="setting-row">
      <span><b>{t('No limit')}</b><small>{t('Every tool each agent has set up starts in every chat. Costs the most tokens.')}</small></span>
      <input type="checkbox" role="switch" checked={saved == null} disabled={busy} onChange={event => void save(event.target.checked ? null : [])} />
    </label>
    {status && <p className="role-status" role="status">{status}</p>}
  </div>
}

/** Roles, folded: most work never needs them. Saved with the Save button. */
function Roles({ servers, allow, saved }: { servers: string[]; allow: string[] | null; saved: AgentRole[] }) {
  const [roles, setRoles] = useState<AgentRole[]>(saved)
  const [seen, setSeen] = useState(saved)
  if (seen !== saved) { setSeen(saved); setRoles(saved) }
  const [models, setModels] = useState<Record<string, ModelOption[]>>({})
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  useEffect(() => {
    for (const agent of ['claude', 'codex']) api<ModelOption[]>(`/models/${agent}`).then(list => setModels(value => ({ ...value, [agent]: list }))).catch(() => {})
  }, [])
  const dirty = JSON.stringify(roles) !== JSON.stringify(saved)
  const update = (index: number, patch: Partial<AgentRole>) => { setStatus(''); setRoles(list => list.map((role, i) => i === index ? { ...role, ...patch } : role)) }
  const save = async (value: AgentRole[] | null) => {
    setBusy(true); setStatus('')
    try { await api('/settings', { roles: value }); setStatus(t('Saved. New role chats use it.')) } catch (error) { setStatus(message(error)) } finally { setBusy(false) }
  }
  const toggleServer = (index: number, name: string, on: boolean) => {
    const current = roles[index].mcp ?? []
    update(index, { mcp: on ? [...current, name] : current.filter(item => !has([name], item)) })
  }

  return <details className="roles-settings">
    <summary>{t('Agent roles')}<small>{t('Optional: which AI, model and tools each kind of work starts with.')}</small></summary>
    <p className="settings-hint">{t('Project cards start role chats with these settings. A role can use the tool list above or its own.')}</p>
    {roles.map((role, index) => {
      const list = models[role.agent] || []
      const efforts = role.model === 'auto' ? EFFORTS : ['auto', ...(list.find(model => model.id === role.model)?.efforts || EFFORTS.slice(1))]
      const own = role.mcp != null
      const effective = own ? servers.filter(name => has(role.mcp || [], name)) : allow == null ? servers : servers.filter(name => has(allow, name))
      return <div className="role-row" key={role.id}>
        <div className="role-line">
          <AgentLogo agent={role.agent} size={15} />
          <input value={role.name} maxLength={40} onChange={event => update(index, { name: event.target.value })} aria-label={t('Role name')} />
          <button type="button" className="role-remove" onClick={() => setRoles(value => value.filter((_, i) => i !== index))} aria-label={t('Remove role {name}', { name: role.name })} title={t('Remove role')}>×</button>
        </div>
        <div className="role-pickers">
          <label><small>{t('Agent')}</small><select value={role.agent} onChange={event => update(index, { agent: event.target.value as AgentRole['agent'], model: 'auto', effort: 'auto' })}><option value="claude">Claude</option><option value="codex">Codex</option></select></label>
          <label><small>{t('Model')}</small><select value={role.model} onChange={event => update(index, { model: event.target.value, effort: 'auto' })}>
            <option value="auto">{t('Automatic')}</option>
            {list.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
            {role.model !== 'auto' && !list.some(model => model.id === role.model) && <option value={role.model}>{role.model}</option>}
          </select></label>
          <label><small>{t('Effort')}</small><select value={role.effort} onChange={event => update(index, { effort: event.target.value })}>{efforts.map(effort => <option key={effort} value={effort}>{t(effortLabel[effort] || effort)}</option>)}</select></label>
        </div>
        <div className="role-mcp" role="group" aria-label={t('MCP servers for {name}', { name: role.name })}>
          <label><input type="checkbox" checked={!own} onChange={event => update(index, { mcp: event.target.checked ? null : effective })} />{t('Use the tool list above')}</label>
          {own && servers.map(name => <label key={name}><input type="checkbox" checked={has(role.mcp || [], name)} onChange={event => toggleServer(index, name, event.target.checked)} />{name}</label>)}
          <small>{effective.length ? t('Starts with: {names}', { names: effective.join(', ') }) : t('No MCP servers')}</small>
        </div>
      </div>
    })}
    <div className="role-actions">
      <button type="button" onClick={() => { setStatus(''); setRoles(value => [...value, { id: newId(), name: t('New role'), agent: 'claude', model: 'auto', effort: 'auto', mcp: [] }]) }}>{t('Add role')}</button>
      <button type="button" onClick={() => void save(null)} disabled={busy}>{t('Restore defaults')}</button>
      <button type="button" className="primary" onClick={() => void save(roles)} disabled={busy || !dirty}>{busy ? t('Saving…') : t('Save')}</button>
    </div>
    {status && <p className="role-status" role="status">{status}</p>}
  </details>
}
