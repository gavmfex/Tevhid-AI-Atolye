import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './client'
import { AgentLogo, Icon } from './Icons'
import type { AgentId } from './types'
import './mcp.css'
import { t } from '../i18n'

type Check = { status: 'available' | 'agent-auth' | 'timeout' | 'unavailable'; toolCount: number | null; moreTools?: boolean; checkedAt: string; stale?: boolean }
type Server = {
  id: string; name: string; client: 'codex' | 'claude' | 'kimi' | 'cursor'; scope: string; enabled: boolean
  readiness: string; transport: string; endpoint: string; executable: string | null; plugin: string | null
  sources: { scope: string; path: string; effective: boolean }[]; missingEnv: string[]; credentialNames: string[]; canCheck: boolean; canToggle?: boolean; canLogin?: boolean; copyTo?: 'claude' | 'codex' | null; connection: Check | null
}
type Inventory = { scannedAt: string; servers: Server[]; sources: { client: string; scope: string; path: string }[]; problems: { path: string; message: string }[] }
const clients = { codex: 'Codex', claude: 'Claude', kimi: 'Kimi', cursor: 'Cursor' }
const scopes: Record<string, string> = { project: 'Project', local: 'Project · this PC', global: 'Global', plugin: 'Plugin', managed: 'Managed' }
const stateLabel: Record<string, string> = { configured: 'Enabled', disabled: 'Disabled', managed: 'Host managed', 'missing-env': 'Needs setup', 'missing-command': 'Not installed', approval: 'Needs approval' }
const checkLabel: Record<string, string> = { available: 'Available', 'agent-auth': 'Check login in agent', timeout: 'Timed out', unavailable: 'Not reachable' }

export default function McpPanel({ onClose }: { onClose: () => void }) {
  const [inventory, setInventory] = useState<Inventory | null>(null)
  const [client, setClient] = useState('all')
  const [scope, setScope] = useState('all')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const generation = useRef(0)
  const invalidate = useCallback(() => { generation.current++ }, [])
  const refresh = useCallback(async () => {
    const request = ++generation.current
    try { const result = await api<Inventory>('/mcp'); if (request === generation.current) { setInventory(result); setError('') } }
    catch (error) { if (request === generation.current) setError(error instanceof Error ? error.message : String(error)) }
  }, [])
  useEffect(() => {
    void Promise.resolve().then(refresh); const onFocus = () => { void refresh() }; window.addEventListener('focus', onFocus)
    const timer = window.setInterval(onFocus, 30000)
    return () => { invalidate(); window.removeEventListener('focus', onFocus); clearInterval(timer) }
  }, [refresh, invalidate])
  const [switched, setSwitched] = useState('')
  const setEnabled = async (server: Server, enabled: boolean) => {
    setBusy(value => new Set([...value, server.id])); setError('')
    try { await api('/mcp/enabled', { id: server.id, enabled }); setSwitched(server.id); await refresh() }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(value => { const next = new Set(value); next.delete(server.id); return next }) }
  }
  /** Give the other agent the same server (written to its user configuration). */
  const copy = async (server: Server) => {
    setBusy(value => new Set([...value, server.id])); setError('')
    try { await api('/mcp/copy', { id: server.id }); setSwitched(server.id); await refresh() }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(value => { const next = new Set(value); next.delete(server.id); return next }) }
  }
  // Claude Code's own MCP sign-in (desktop/service/mcp.mjs auth, addWeb): the browser opens, the answer shows here.
  const [signed, setSigned] = useState<{ id: string; ok: boolean; output: string } | null>(null)
  const signIn = async (server: Server, action: 'login' | 'logout') => {
    setBusy(value => new Set([...value, server.id])); setError(''); setSigned(null)
    try { const result = await api<{ ok: boolean; output: string }>('/mcp/auth', { id: server.id, action }); setSigned({ id: server.id, ...result }); await refresh() }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(value => { const next = new Set(value); next.delete(server.id); return next }) }
  }
  const [webForm, setWebForm] = useState(false)
  const [web, setWeb] = useState({ name: '', url: '' })
  const [webResult, setWebResult] = useState<{ ok: boolean; output: string } | null>(null)
  const [webBusy, setWebBusy] = useState(false)
  const addWeb = async () => {
    setWebBusy(true); setError(''); setWebResult(null)
    try { const result = await api<{ ok: boolean; output: string }>('/mcp/add-web', web); setWebResult(result); if (result.ok) { setWeb({ name: '', url: '' }); await refresh() } }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setWebBusy(false) }
  }
  const copyTarget = (server: Server) => server.copyTo && !(inventory?.servers || []).some(item => item.client === server.copyTo && item.name.toLowerCase() === server.name.toLowerCase()) ? server.copyTo : null
  const check = async (server: Server) => {
    setBusy(value => new Set([...value, server.id])); setError('')
    try { await api('/mcp/check', { id: server.id }); await refresh() }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(value => { const next = new Set(value); next.delete(server.id); return next }) }
  }
  const visible = (inventory?.servers || []).filter(server => (client === 'all' || server.client === client)
    && (scope === 'all' || (scope === 'project' ? ['project', 'local'].includes(server.scope) : server.scope === scope))
    && `${server.name} ${server.endpoint} ${server.plugin || ''}`.toLowerCase().includes(query.toLowerCase()))
  return <div className="files-panel mcp-panel"><header><h2>MCP</h2><div>
    <button className="desk-icon" onClick={() => void refresh()} title={t('Refresh MCP configurations')} aria-label={t('Refresh MCP configurations')}><Icon name="refresh" size={15} /></button>
    <button className="desk-icon" onClick={onClose} aria-label={t('Close MCP')}><Icon name="close" size={17} /></button>
  </div></header>
    <div className="mcp-summary"><strong>{inventory ? t('{count} enabled connections', { count: inventory.servers.filter(server => server.enabled).length }) : t('Reading configurations…')}</strong><p>{t('Tools available to your agents. Check a server to see whether it responds now.')}</p></div>
    <div className="mcp-filters"><label>{t('Agent')}<select aria-label={t('Filter MCP by agent')} value={client} onChange={event => setClient(event.target.value)}><option value="all">{t('All agents')}</option>{Object.entries(clients).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label><label>{t('Stored in')}<select aria-label={t('Filter MCP by scope')} value={scope} onChange={event => setScope(event.target.value)}><option value="all">{t('All locations')}</option><option value="project">{t('This project')}</option><option value="global">{t('Global')}</option><option value="plugin">{t('Plugins')}</option></select></label></div>
    <div className="file-filter"><Icon name="search" size={14} /><input aria-label={t('Find MCP')} placeholder={t('Find a server…')} value={query} onChange={event => setQuery(event.target.value)} /></div>
    <div className="mcp-scroll">
      {error && <p className="desk-error-inline" role="alert">{error}</p>}
      {inventory?.problems.map(problem => <p key={problem.path} className="mcp-problem">{problem.message}<small>{problem.path}</small></p>)}
      {visible.map(server => <article className="mcp-server" key={server.id} data-mcp-id={server.id}>
        <div className="mcp-server-title"><span className="mcp-provider">{server.client === 'cursor' ? <Icon name="terminal" size={16} /> : <AgentLogo agent={server.client as AgentId} size={16} />}</span><h3>{server.name}</h3><span className={`mcp-state ${server.readiness}`}>{t(stateLabel[server.readiness] || server.readiness)}</span>{server.canToggle && <label className="mcp-switch" title={server.enabled ? t('Turn off without deleting') : t('Turn on')}><input type="checkbox" role="switch" checked={server.enabled} disabled={busy.has(server.id)} onChange={event => void setEnabled(server, event.target.checked)} aria-label={t('{name} on or off', { name: server.name })} /><i /></label>}</div>
        <p className="mcp-subtitle">{clients[server.client]}<span>·</span>{t(scopes[server.scope] || server.scope)}<span>·</span>{server.transport === 'stdio' ? t('Local process') : server.transport.toUpperCase()}</p>
        <p className="mcp-endpoint" title={server.endpoint || server.executable || ''}>{server.endpoint || server.executable}</p>
        {switched === server.id && <p className="mcp-note">{server.client === 'claude' && server.scope !== 'project' ? t('Saved for the Workshop and its projects. Open chats see it after they restart.') : t('Saved. Open chats see it after they restart.')}</p>}
        {server.missingEnv.length > 0 && <p className="mcp-note">{t('Add to .env: {names}', { names: server.missingEnv.join(', ') })}</p>}
        {server.readiness === 'missing-command' && <p className="mcp-note">{t('Install this server on this computer.')}</p>}
        {server.readiness === 'approval' && <p className="mcp-note">{t('Approve this project server in Claude.')}</p>}
        {server.plugin && <p className="mcp-note">{t('Provided by {plugin}.', { plugin: server.plugin })}</p>}
        <div className="mcp-check"><span className={server.connection?.status === 'available' && !server.connection.stale ? 'available' : ''}>{busy.has(server.id) ? t('Checking…') : server.connection ? `${server.connection.stale ? t('Last check:') + ' ' : ''}${t(checkLabel[server.connection.status])}` : t('Connection not checked')}{!busy.has(server.id) && server.connection?.toolCount != null && <small>{t('{count} tools', { count: `${server.connection.toolCount}${server.connection.moreTools ? '+' : ''}` })}</small>}</span>
          {copyTarget(server) && <button onClick={() => void copy(server)} disabled={busy.has(server.id)} title={t('Write the same server into the {agent} settings', { agent: clients[copyTarget(server)!] })}>{t('Add to {agent}', { agent: clients[copyTarget(server)!] })}</button>}
          {server.canCheck && <button onClick={() => void check(server)} disabled={busy.has(server.id) || busy.size >= 2} aria-label={t('Check {name} for {agent}', { name: server.name, agent: clients[server.client] })}>{t('Check')}</button>}
        </div>
        {server.canLogin && <div className="mcp-login">
          <button onClick={() => void signIn(server, 'login')} disabled={busy.has(server.id)} title={t('claude mcp login: sign in to this server in the browser')}>{t('Sign in')}</button>
          <button onClick={() => void signIn(server, 'logout')} disabled={busy.has(server.id)} title={t('claude mcp logout: forget this server’s sign-in')}>{t('Sign out')}</button>
          {busy.has(server.id) && <small>{t('Finish the steps in the browser…')}</small>}
        </div>}
        {signed?.id === server.id && <p className={`mcp-note${signed.ok ? '' : ' mcp-fail'}`}>{signed.output || (signed.ok ? t('Done.') : t('It did not work.'))}</p>}
        {server.connection && <p className="mcp-check-time">{t('Checked {time}', { time: new Date(server.connection.checkedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) })}</p>}
        {server.connection?.status === 'agent-auth' && <p className="mcp-note">{t('This check cannot reuse the agent’s private login. Use /mcp in that agent to see its authenticated connection.')}</p>}
        {server.connection?.status === 'unavailable' && <p className="mcp-note">{t('The server did not complete the MCP handshake. A local companion app may need to be running.')}</p>}
        <details className="mcp-sources"><summary>{t('Configuration')}{server.sources.length > 1 ? ` · ${t('{count} locations', { count: server.sources.length })}` : ''}</summary>{server.sources.map(source => <div key={source.path}><span>{t(scopes[source.scope] || source.scope)}{source.effective ? ` · ${t('effective source')}` : ` · ${t('lower priority')}`}</span><code>{source.path}</code><button onClick={() => api('/reveal', { path: source.path }).catch(error => setError(String(error.message || error)))}>{t('Show in Explorer')} <Icon name="external" size={12} /></button></div>)}{server.credentialNames.length > 0 && <p>{t('Credentials are hidden.')}</p>}</details>
      </article>)}
      {inventory && !visible.length && <p className="mcp-empty">{t('No MCP servers match these filters.')}</p>}
    </div>
    <div className="mcp-web">
      {!webForm ? <button onClick={() => setWebForm(true)} title={t('claude mcp add --web: finish adding a connector on claude.ai')}><Icon name="plus" size={13} />{t('Add a connector through claude.ai')}</button>
        : <form onSubmit={event => { event.preventDefault(); void addWeb() }}>
          <input aria-label={t('Connector name')} placeholder={t('Name (e.g. notion)')} value={web.name} onChange={event => setWeb({ ...web, name: event.target.value })} />
          <input aria-label={t('Server address')} placeholder="https://…" value={web.url} onChange={event => setWeb({ ...web, url: event.target.value })} />
          <button type="submit" disabled={webBusy || !web.name.trim() || !web.url.trim()}>{webBusy ? t('Waiting for the browser…') : t('Add')}</button>
          <button type="button" onClick={() => { setWebForm(false); setWebResult(null) }}>{t('Cancel')}</button>
        </form>}
      {webResult && <p className={`mcp-note${webResult.ok ? '' : ' mcp-fail'}`}>{webResult.output || (webResult.ok ? t('Done.') : t('It did not work.'))}</p>}
    </div>
    <footer className="mcp-footer"><p>{t('Enabled means configured. A check opens its own temporary connection; each chat keeps its own MCP session. Desktop app connectors are managed by their host.')}</p><button onClick={() => { navigator.clipboard.writeText('/mcp').then(() => setCopied(true)).catch(error => setError(String(error.message || error))) }}>{copied ? t('Copied /mcp') : t('Copy /mcp for chat status')}</button></footer>
  </div>
}
